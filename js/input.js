// 輸入抽象層：VR 手把、VR 追蹤手、桌機準心都變成同一種「來源」(source)，工具只看三個事件。
//   source = { id, kind:'pad'|'hand'|'desktop', handed, hand(decor 的 makeHand), primary, ray:{origin,dir}, tip, active, drawing, ... }
//   主要動作 primary：手把＝扳機；追蹤手＝捏合（< 1.8 cm 開始、> 3 cm 結束）或握拳（只有 ✋ 工具時算）；桌機＝左鍵。
//   握把（squeeze）和 A/B/X/Y 完全不讀：這裡沒有任何程式碼會看它們（inputSim 的 grip／buttons 也一樣被忽略）。
// 工具註冊表 G.tools = { grab, pen, shoot, eraser }：register(name, { start, hold, end, update?, icon, color, label })。
//   同時只有一種工具作用（G.tool()）。primaryStart 優先順序：3D 按鈕(G.button) > 快捷欄格子 > 目前的工具。
// v0.3 第 14 項：選單（G.menu：確認框／大人選單）開著時，這裡只處理選單——不啟動任何工具、不點快捷欄、不瞄準；
//   主要動作照樣算出 s.primary，交給 menu.handleInput(sources) 判斷射線指到哪顆按鈕、按下與按住。
// 每幀流程（main.js）：desktop.update / xr.update 先更新各來源的姿勢與原始訊號 → input.update(dt) 做 hover、事件分派、射擊瞄準 → xr.late() 畫射線與圖示。
import * as THREE from 'three';

const PINCH_ON = 0.018, PINCH_OFF = 0.03, FIST_ON = 0.07, FIST_OFF = 0.09, TOUCH_D = 0.015, TOUCH_CD = 0.4;
const VN = 6, VWIN = 0.1; // 手速：環狀緩衝樣本數、取樣時間窗（秒）
const _ray = new THREE.Raycaster(), _p = new THREE.Vector3(), _h = new THREE.Vector3(), _uv = new THREE.Vector2(), _hits = [];
// 提示文字：全部是「只要按扳機」的說法（追蹤手＝捏手指、桌機＝滑鼠）
const TEXT = {
  pad: { grab: '按扳機抓飾品', pen: '按住扳機畫線', shoot: '瞄準，按扳機發射', eraser: '橡皮擦', place: '拿到屋子旁，放開扳機貼上' },
  hand: { grab: '捏一下手指抓飾品', pen: '捏住手指畫線', shoot: '瞄準，捏一下手指發射', eraser: '橡皮擦', place: '拿到屋子旁，放開手指貼上' },
  desktop: { grab: '點一下拿飾品', pen: '按住滑鼠畫線', shoot: '點一下發射', eraser: '橡皮擦', place: '再點一下貼到屋子上' },
};

export function createInput(G) {
  const { renderer, camera, rig, icing, hud } = G;
  const sources = [], tools = (G.tools = {});
  const clearHover = (hand) => { if (hand.hovered) { hand.hovered.userData.hover = false; hand.hovered = null; } };

  function addSource({ id, kind, handed = 'right', hand }) {
    const s = { id, kind, handed, hand, primary: false, ray: { origin: hand.pos, dir: hand.dir }, tip: new THREE.Vector3(), active: false,
      raw: false, latch: false, pinch: false, fist: false, pinchDist: 1, fistDist: 1, drawing: false, hover: false, palCell: -1, touching: false, touchCd: 0, touchCell: -1,
      tp: false, tool: null, lineLen: 0, lineOp: 0.25, sim: null,
      // 追蹤手速度：hold 點（世界座標）的環狀緩衝，vel = 最近 0.1 秒的位移／時間（世界 m/s）
      vel: new THREE.Vector3(), vbuf: Array.from({ length: VN }, () => ({ p: new THREE.Vector3(), t: 0 })), vi: 0, vn: 0, vt: 0 };
    sources.push(s); return s;
  }
  // 每幀記一個樣本（不配置新物件）；樣本不足 2 個 = 0。0.1 秒內沒有舊樣本（卡頓）就用前一個樣本
  function trackVel(s, dt) {
    s.vt += dt; const nb = s.vbuf[s.vi]; nb.p.copy(s.hand.hold); nb.t = s.vt; s.vi = (s.vi + 1) % VN; if (s.vn < VN) s.vn++;
    if (s.sim && s.sim.vel) { s.vel.copy(s.sim.vel); return; }
    const ni = (s.vi + VN - 1) % VN; let ob = null;
    for (let k = 1; k < s.vn; k++) { const c = s.vbuf[(ni - k + VN) % VN]; if (ob && nb.t - c.t > VWIN) break; ob = c; }
    if (!ob || nb.t - ob.t < 1e-5) s.vel.set(0, 0, 0); else s.vel.subVectors(nb.p, ob.p).divideScalar(nb.t - ob.t);
  }
  const resetVel = (s) => { s.vn = 0; s.vel.set(0, 0, 0); };
  // 裝置回報原始訊號（扳機／左鍵）。latch：同一幀內按下又放開也算一次
  const press = (s) => { s.raw = true; s.latch = true; };
  const release = (s) => { s.raw = false; };
  function register(name, def) { tools[name] = { ...(tools[name] || {}), name, ...def }; return tools[name]; }

  // ---- 四個工具 ----
  register('grab', { // 按下抓（附近或射線指到的飾品），放開＝放下／貼上；桌機維持「點一下拿、再點一下放」
    icon: '✋', color: '#ffd98a', label: '拿',
    start(s) { const h = s.hand; if (h.held) { if (s.kind === 'desktop') G.decor.release(h); } else G.decor.grab(h); },
    end(s) {
      const h = s.hand; if (s.kind === 'desktop' || !h.held) return;
      // 第二關追蹤手：放開手指＝依手速丟出去，或靠近表面時直接貼上；shooter 沒處理（回傳 false）才走原本的放下
      const sh = G.shooter;
      if (s.kind === 'hand' && G.state() === 'level2' && sh && sh.enabled && sh.releaseHeld && sh.releaseHeld(h, s.vel)) return;
      G.decor.release(h);
    },
  });
  register('pen', { // 按住畫；手上拿著東西時不能畫。筆尖：手把＝擠花袋尖端、追蹤手＝食指尖、桌機＝準心指到的表面
    icon: '🖌', color: '#ffffff', label: '畫',
    start(s) { if (s.hand.held || icing.drawing) return; G.penBegin(); s.drawing = !!icing.drawing; },
    hold(s) {
      if (!s.drawing) return;
      if (s.kind === 'desktop') {
        const a = G.desktop.aim();
        if (a) icing.liftHit(a.point, a.normal, _h); else _h.copy(s.hand.pos).addScaledVector(s.hand.dir, 0.7);
      } else icing.liftTip(s.tip, _h);
      icing.add(_h);
    },
    end(s) { if (s.drawing) { s.drawing = false; G.penEnd(); } },
  });
  register('shoot', { // 第二關：把快捷欄選的飾品拋到瞄準的表面
    icon: '🎯', color: '#ff6a5c', label: '射',
    start(s) { if (G.shooter && G.state() === 'level2') G.shooter.fire(s.hand); },
  });
  register('eraser', { // 空殼：之後 drawn.js 會 register('eraser', {...}) 覆寫
    icon: '🧽', color: '#7fd0ff', label: '擦',
    start() { hud.showHint('🧽', '橡皮擦', { silent: true, duration: 1.2 }); },
  });

  function endTool(s) { const t = s.tool; s.tool = null; if (t && t.end) t.end(s); }
  function primaryStart(s) {
    s.tool = null;
    if (s.palCell >= 0 && G.palette && G.palette.cell(s.palCell)?.kind === 'gear') { G.paletteSelect(s.palCell, s.hand); return; } // ⚙️ 大人選單：開場介紹中也能開
    if (G.state() === 'intro') { G.skipIntro(); return; }
    if (s.ttHover && G.turntable) { G.turntable.press(s); return; } // v0.4：指著轉盤牌座 → 這次按下只用來轉屋子
    const btn = G.button(); if (btn && s.hover) { btn.click(); return; }
    if (s.palCell >= 0) { // 快捷欄：選工具／顏色／復原；選飾品 = 直接到手上，放開扳機就放下
      G.paletteSelect(s.palCell, s.hand); if (s.hand.held && G.tool() === 'grab') s.tool = tools.grab; return;
    }
    if (!G.playing()) return;
    const t = tools[G.tool()]; if (!t) return;
    s.tool = t; if (t.start) t.start(s);
  }

  function mode() { // 提示文字用：有追蹤手就 'hand'，有手把（或在 VR 裡）就 'pad'，否則 'desktop'
    let m = renderer.xr.isPresenting ? 'pad' : 'desktop';
    for (const s of sources) if (s.active && s.kind !== 'desktop') { if (s.kind === 'hand') return 'hand'; m = 'pad'; }
    return m;
  }
  const rank = (s) => (s.kind === 'desktop' ? 0 : s.handed === 'right' ? 2 : 1);

  // 選單開著：只更新主要動作（扳機／捏合／左鍵）的狀態，不啟動工具；還按著的工具照常結束
  function menuSource(s) {
    clearHover(s.hand); s.hover = false; s.palCell = -1; s.touching = false; s.touchCell = -1; s.lineLen = 0; s.lineOp = 0.25;
    let p;
    if (s.kind === 'hand') { s.pinch = s.pinch ? s.pinchDist < PINCH_OFF : s.pinchDist < PINCH_ON; s.fist = false; p = s.pinch; } else p = s.raw || s.latch;
    s.latch = false;
    if (p && !s.primary) { s.primary = true; s.tool = null; }
    else if (!p && s.primary) { s.primary = false; endTool(s); if (s.sim) s.sim.vel = null; }
  }

  function update(dt) {
    const menu = G.menu, mOpen = !!(menu && menu.open);
    const presenting = renderer.xr.isPresenting, playing = G.playing(), btn = G.button(), tool = G.tool(), rs = rig.scale.x;
    const tt = G.turntable, pal = G.palette, pm = pal && pal.mesh, palOk = !!(pm && pm.visible && pm.parent && pm.parent.visible);
    if (palOk) pm.updateWorldMatrix(true, false);
    let hovNext = false, hovSkip = false, hovOther = false, palHover = -1, aimSrc = null;
    for (const s of sources) {
      const hand = s.hand;
      if (s.kind === 'desktop') s.active = !presenting;
      if (!s.active) { // 來源不見了：結束進行中的動作
        if (s.primary) { s.primary = false; endTool(s); }
        s.raw = s.latch = s.pinch = s.fist = s.hover = false; s.palCell = -1; s.lineLen = 0; clearHover(hand); resetVel(s); continue;
      }
      if (s.kind === 'hand') trackVel(s, dt); else if (s.vn) resetVel(s); // 要在事件分派（放開）之前算好
      if (mOpen) { menuSource(s); continue; }
      if (playing && (tool === 'grab' || hand.held)) G.decor.updateHand(hand, dt); else clearHover(hand);
      // ---- 指著 3D 按鈕／快捷欄？ ----
      s.hover = false; s.palCell = -1; s.touching = false; s.lineLen = 0; s.lineOp = 0.25; if (s.touchCd > 0) s.touchCd -= dt;
      if (btn && !hand.held && !s.drawing && (s.kind !== 'desktop' || btn.desktop)) {
        _ray.set(hand.pos, hand.dir); _ray.far = 14; _hits.length = 0; _ray.intersectObject(btn.mesh, false, _hits);
        if (_hits.length) { s.hover = true; s.lineLen = _hits[0].distance; s.lineOp = 0.9; if (btn.mesh === hud.nextMesh) hovNext = true; else if (btn.mesh === hud.skipMesh) hovSkip = true; else if (btn.setHover) hovOther = true; }
        else if (!playing) s.lineLen = 1;
      }
      if (palOk && s.kind !== 'desktop' && s.handed !== 'left' && !s.hover && !s.drawing) { // 快捷欄掛在左手，用另一隻手指
        _ray.set(hand.pos, hand.dir); _ray.far = 0.8 * rs; _hits.length = 0; _ray.intersectObject(pm, false, _hits);
        if (_hits.length && _hits[0].uv) { s.palCell = pal.cellAt(_hits[0].uv); s.lineLen = _hits[0].distance; s.lineOp = s.palCell >= 0 ? 0.9 : 0.4; }
        if (s.kind === 'hand') { // 食指尖碰到格子（離面板 < 1.5 cm）＝選那格，0.4 秒冷卻；同一格要先離開面板才會再觸發
          const gp = pm.geometry.parameters; pm.worldToLocal(_p.copy(s.tip));
          if (Math.abs(_p.z) < TOUCH_D && Math.abs(_p.x) < gp.width / 2 && Math.abs(_p.y) < gp.height / 2) {
            s.touching = true; _uv.set(_p.x / gp.width + 0.5, _p.y / gp.height + 0.5); const cell = pal.cellAt(_uv);
            if (cell >= 0) { s.palCell = cell; if (s.touchCd <= 0 && cell !== s.touchCell) { s.touchCd = TOUCH_CD; s.touchCell = cell; G.paletteSelect(cell, hand); } } // 手指要離開再點才會重複觸發
          }
        }
        if (s.palCell > palHover) palHover = s.palCell;
      }
      if (!s.touching) s.touchCell = -1;
      // v0.4 第 3 項：轉盤牌座（3D 按鈕／快捷欄都沒指到時才看）：射線或食指尖 → s.hover、s.ttDir；抓著／畫畫中不算
      if (tt && !s.hover && s.palCell < 0 && !s.touching && !(G.drawn && G.drawn.holding(hand))) tt.probe(s); else s.ttDir = 0, s.ttTouch = s.ttHover = false;
      if (s.kind !== 'desktop' && !s.hover && s.palCell < 0 && playing && tool === 'grab' && !hand.held && hand.hovered && hand.rayCand) {
        s.lineLen = hand.pos.distanceTo(_p.copy(hand.hovered.userData.center).applyMatrix4(hand.hovered.matrixWorld)); s.lineOp = 0.9;
      }
      // ---- 主要動作 → 三個事件 ----
      let p;
      if (s.kind === 'hand') {
        s.pinch = s.pinch ? s.pinchDist < PINCH_OFF : s.pinchDist < PINCH_ON; s.fist = s.fist ? s.fistDist < FIST_OFF : s.fistDist < FIST_ON;
        p = (s.pinch || (tool === 'grab' && s.fist)) && !(s.touching && !s.primary); // 手指正在點快捷欄時不算捏合
      } else p = s.raw || s.latch;
      s.latch = false;
      if (p && !s.primary) { s.primary = true; primaryStart(s); }
      else if (p) { if (s.tool && s.tool.hold) s.tool.hold(s, dt); }
      else if (s.primary) { s.primary = false; endTool(s); if (s.sim) s.sim.vel = null; } // 模擬手速只用到放開那一幀
      const td = tools[tool]; if (td && td.update) td.update(s, dt);
      // 射擊瞄準的候選（每幀只有一個來源瞄準 → 最多一次 raycast）：VR 右手 > VR 左手 > 桌機準心
      if (!s.hover && s.palCell < 0 && !s.touching && !s.tp && (!aimSrc || rank(s) > rank(aimSrc))) aimSrc = s;
    }
    const sh = G.shooter;
    if (sh) { // 瞄準線只在 🎯 工具時出現
      const on = !mOpen && playing && tool === 'shoot' && G.state() === 'level2' && !!aimSrc;
      if (sh.aim(on ? aimSrc.hand : null) && aimSrc.kind !== 'desktop') aimSrc.lineLen = 0; // shooter 自己畫瞄準線
    }
    if (mOpen) menu.handleInput(sources); // 射線打選單面板、按下／按住（會設定 s.lineLen 畫射線）
    if (tt) tt.handleInput(mOpen ? null : sources); // 轉盤：哪個方向被按住（選單開著 = 全部放開）
    if (pal) pal.setHover(palHover);
    hud.setNextHover(hovNext); hud.setSkipHover(hovSkip); if (btn && btn.setHover) btn.setHover(hovOther);
  }

  // ---- 測試用：在桌機模擬一個 VR 手把／追蹤手（之後走的程式路徑和真的一樣；grip、buttons 故意完全不讀）----
  function sim(id, o) {
    const m = /^(pad|hand)-(left|right)$/.exec(String(id)); if (!m || renderer.xr.isPresenting) return null;
    const s = sources.find((x) => x.kind !== 'desktop' && x.handed === m[2]); if (!s) return null;
    if (o === null) { s.sim = null; s.raw = false; s.pinchDist = s.fistDist = 1; return null; }
    o = o || {};
    if (!s.sim) { // 預設：在相機前方 30 cm、朝相機的方向
      const dir = new THREE.Vector3(); camera.getWorldDirection(dir);
      s.sim = { primary: false, pinchDist: 0.1, fist: false, stick: null, pos: camera.getWorldPosition(new THREE.Vector3()).addScaledVector(dir, 0.3), dir };
    }
    const d = s.sim; s.kind = m[1]; s.id = id;
    if (o.pos) d.pos.fromArray(o.pos);
    if (o.dir) { d.dir.fromArray(o.dir); if (d.dir.lengthSq() < 1e-8) d.dir.set(0, 0, -1); d.dir.normalize(); }
    if ('primary' in o) { d.primary = !!o.primary; if (s.kind === 'hand' && !('pinchDist' in o)) d.pinchDist = o.primary ? 0.01 : 0.1; }
    if ('pinchDist' in o) d.pinchDist = +o.pinchDist;
    if ('fist' in o) d.fist = !!o.fist;
    if ('vel' in o) { // 模擬手速 [x,y,z]（世界 m/s）；null = 改回由位置變化計算
      if (o.vel) { if (!d.vel) d.vel = new THREE.Vector3(); d.vel.set(+o.vel[0] || 0, +o.vel[1] || 0, +o.vel[2] || 0); s.vel.copy(d.vel); } else d.vel = null;
    }
    if ('stick' in o) d.stick = o.stick ? [+o.stick[0] || 0, +o.stick[1] || 0] : null; // 模擬搖桿 [x, y]（y < 0 = 往前推）
    return s;
  }
  const stateOf = (s) => ({ id: s.id, kind: s.kind, handed: s.handed, active: s.active, primary: s.primary, tool: G.tool(), held: s.hand.held ? s.hand.held.userData.type : null,
    drawing: s.drawing, hover: s.hover, palCell: s.palCell, sim: !!s.sim, speed: s.vel.length() });

  return {
    sources, tools, addSource, press, release, register, update, mode, sim,
    // 提示：[圖示, 文字]（key = 工具名或 'place'；依目前模式換說法）
    hint(key, m = mode()) { const t = tools[key]; return [t ? t.icon : key === 'place' ? '⭐' : '❔', (TEXT[m] || TEXT.pad)[key] || (t && t.label) || key]; },
    simActive() { for (const s of sources) if (s.sim) return true; return false; },
    state: () => sources.map(stateOf),
    // 快捷欄「目前拿著什麼」要看的那隻手：VR 右手 > VR 左手 > 桌機
    mainHand() { let b = null; for (const s of sources) if (s.active && (!b || rank(s) > rank(b))) b = s; return b ? b.hand : null; },
    // 換工具之前：結束進行中的動作（停筆）、放下手上的飾品
    toolChanging() { for (const s of sources) { endTool(s); if (s.drawing) { s.drawing = false; G.penEnd(); } if (s.hand.held) G.decor.release(s.hand); } },
    // 關卡結束：停筆；還按著的扳機不再觸發任何工具
    stopAll() { for (const s of sources) { s.tool = null; if (s.drawing) { s.drawing = false; G.penEnd(); } } },
  };
}
