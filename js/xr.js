// VR 輸入：兩隻手把（自己畫的簡單模型，不依賴網路）、手部追蹤（只用球形骨架，不載入任何網路模型）。
// 這裡只負責「裝置」：每幀把手把／追蹤手的姿勢、扳機、捏合距離填進 js/input.js 的來源 (source)，工具邏輯全部在 input.js。
// 只用扳機：握把（squeeze）和 A/B/X/Y 完全沒有接任何事件，也不讀它們的按鈕狀態。換色＝快捷欄點色塊、復原＝快捷欄的 ↩ 格子。
// 搖桿保留：左搖桿上下調高度、右搖桿左右分段轉向 30°、右搖桿往前推瞬移、左搖桿「按下去」長按 1 秒靜音／取消靜音。
// 左手腕上方有小地圖面板（G.minimap.mesh），再上方是快捷欄（G.palette.mesh）。
// 每隻手把上方 6 cm（追蹤手＝手腕上方）浮著目前工具的小圖示：4 張圖示＋外圈共用一張 atlas，外圈顏色＝工具顏色（🖌 時＝目前糖霜色）。擠花袋只在 🖌 時顯示。
import * as THREE from 'three';
import { XRHandModelFactory } from 'three/addons/webxr/XRHandModelFactory.js';
import { makeHand } from './decor.js';
import { ICING_COLORS } from './icing.js';

const _h = new THREE.Vector3(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _up = new THREE.Vector3(0, 1, 0), _m = new THREE.Matrix4();
const _fwd = new THREE.Vector3(0, 0, -1), _one = new THREE.Vector3(1, 1, 1);
const TOOL_ORDER = ['grab', 'pen', 'shoot', 'eraser'], TILES = TOOL_ORDER.length + 1, FINGERS = ['index-finger-tip', 'middle-finger-tip', 'ring-finger-tip', 'pinky-finger-tip'];
const FONT = "'Noto Sans TC','PingFang TC','Microsoft JhengHei',sans-serif";

// 工具圖示 atlas：4 格圖示（深色圓底＋emoji）＋第 5 格白色外圈（用材質顏色染色）
function makeAtlas(tools) {
  const S = 128, c = document.createElement('canvas'); c.width = S * TILES; c.height = S; const g = c.getContext('2d');
  g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `70px ${FONT}`;
  TOOL_ORDER.forEach((n, i) => {
    const cx = i * S + S / 2; g.fillStyle = 'rgba(24,20,48,0.9)'; g.beginPath(); g.arc(cx, S / 2, 50, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#fff'; g.fillText((tools[n] && tools[n].icon) || '?', cx, S / 2 + 5);
  });
  g.lineWidth = 11; g.strokeStyle = '#fff'; g.beginPath(); g.arc((TILES - 1) * S + S / 2, S / 2, 56, 0, Math.PI * 2); g.stroke();
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; return tex;
}

export function createXR(G) {
  const { renderer, rig, camera, input } = G; // 飾品系統用 G.decor（第一關／第二關會換）
  const handFactory = new XRHandModelFactory();
  const tipMat = new THREE.MeshLambertMaterial({ color: ICING_COLORS[0], emissive: ICING_COLORS[0], emissiveIntensity: 0.25 });
  const bodyMat = [new THREE.MeshLambertMaterial({ color: '#5a6ca8' }), new THREE.MeshLambertMaterial({ color: '#b8587a' })];
  const rayGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1)]);
  const atlas = makeAtlas(G.tools);
  const tile = (i) => { const t = atlas.clone(); t.repeat.set(1 / TILES, 1); t.offset.set(i / TILES, 0); t.needsUpdate = true; return t; };
  const ringTex = tile(TILES - 1);
  let turnReady = true, heightT = 0, muteHold = 0, muteFired = false, tpAim = false, tpBlock = false, penColor = ICING_COLORS[0];

  const pads = [0, 1].map((i) => {
    const c = renderer.xr.getController(i); rig.add(c);
    // 簡單手把：圓柱握柄＋圓球（0 = 左、1 = 右 依連線時的 handedness 決定顏色）
    const body = new THREE.Group(); c.add(body);
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.025, 0.1, 10), bodyMat[i]); stick.rotation.x = Math.PI / 2; stick.position.z = 0.05; body.add(stick);
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.03, 12, 8), bodyMat[i]); ball.position.z = 0.0; body.add(ball);
    // 擠花袋：袋身圓錐（朝後）＋筆尖（顏色跟糖霜色）
    const bag = new THREE.Group(); bag.visible = false; c.add(bag);
    const bagBody = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.2, 14), new THREE.MeshLambertMaterial({ color: '#f4efe6', emissive: '#222' })); bagBody.rotation.x = -Math.PI / 2; bagBody.position.z = 0.12; bag.add(bagBody);
    const nozzle = new THREE.Mesh(new THREE.ConeGeometry(0.014, 0.045, 10), tipMat); nozzle.rotation.x = Math.PI / 2; nozzle.position.z = -0.045; bag.add(nozzle);
    const line = new THREE.Line(rayGeo, new THREE.LineBasicMaterial({ color: 0xfff2b0, transparent: true, opacity: 0.5, depthWrite: false })); line.visible = false; c.add(line);
    // 目前工具的小圖示（掛在 rig 底下，每幀移到手把上方／手腕上方；Sprite 永遠面向相機）
    const badge = new THREE.Group(); badge.visible = false; badge.name = 'tool-badge'; rig.add(badge);
    const ring = new THREE.Sprite(new THREE.SpriteMaterial({ map: ringTex, transparent: true, depthTest: false, depthWrite: false, fog: false, toneMapped: false })); ring.scale.setScalar(0.05); ring.renderOrder = 22; badge.add(ring);
    const ico = new THREE.Sprite(new THREE.SpriteMaterial({ map: tile(0), transparent: true, depthTest: false, depthWrite: false, fog: false, toneMapped: false })); ico.scale.setScalar(0.05); ico.renderOrder = 23; badge.add(ico);
    const hand = makeHand({ snapMode: 'near', nearR: 0.14, maxRay: 1.2 }), side = i === 0 ? 'left' : 'right';
    const src = input.addSource({ id: 'pad-' + side, kind: 'pad', handed: side, hand });
    const pad = { c, hand, src, body, bag, line, badge, ring, ico, input: null, wrist: null, simOn: false, key: '' };
    c.addEventListener('connected', (e) => {
      pad.input = e.data; src.handed = e.data.handedness === 'left' || e.data.handedness === 'right' ? e.data.handedness : src.handed;
      src.kind = e.data.hand ? 'hand' : 'pad'; src.id = src.kind + '-' + src.handed; src.sim = null; input.release(src);
      if (e.data.hand && !pad.wrist) try { pad.wrist = renderer.xr.getHand(i); rig.add(pad.wrist); pad.wrist.add(handFactory.createHandModel(pad.wrist, 'spheres')); } catch (_) { /* 沒有手部模型也不報錯 */ }
      bodyMat[i].color.set(src.handed === 'left' ? '#5a6ca8' : '#b8587a');
      if (src.handed === 'left' && G.minimap) c.add(G.minimap.mesh); // 小地圖跟著左手
      if (src.handed === 'left' && G.palette) mountPalette(c);       // 快捷欄在小地圖上方（同一傾斜平面、不重疊）
    });
    c.addEventListener('disconnected', () => { pad.input = null; input.release(src); });
    // 扳機＝主要動作（追蹤手的捏合由下面的關節距離自己判斷，不用系統的 select）。這裡故意沒有 squeezestart / squeezeend。
    c.addEventListener('selectstart', () => { if (src.kind === 'pad') input.press(src); });
    c.addEventListener('selectend', () => input.release(src));
    return pad;
  });

  function snapTurn(dir) { // 繞頭部位置旋轉 rig
    camera.getWorldPosition(_h); _q.setFromAxisAngle(_up, dir * Math.PI / 6);
    rig.position.sub(_h).applyQuaternion(_q).add(_h); rig.quaternion.premultiply(_q); rig.updateMatrixWorld(true);
  }
  // 快捷欄面板：和小地圖同樣傾斜 60°，沿面板「上方」方向排在小地圖（0.13 m）之上，中間留 1 cm
  function mountPalette(c) {
    const m = G.palette.mesh, mm = G.minimap && G.minimap.mesh, h = m.geometry.parameters.height;
    const base = mm ? mm.position : _p.set(0, 0.075, 0.1), rx = mm ? mm.rotation.x : -Math.PI / 3, off = 0.065 + 0.01 + h / 2;
    m.position.set(base.x, base.y + Math.cos(rx) * off, base.z + Math.sin(rx) * off); m.rotation.x = rx; c.add(m);
  }
  // 依遊玩邊界縮放：XR 中 rig.scale = 1/k（世界看起來等比例變小），桌機恆為 1
  function applyScale() { const ps = G.playspace, s = ps && renderer.xr.isPresenting ? ps.rigScale : 1; rig.scale.setScalar(s); return s; }
  function setPenColor(i) { const c = ICING_COLORS[i]; tipMat.color.set(c); tipMat.emissive.set(c); penColor = c; }

  return {
    pads, setPenColor,
    // 每幀（VR 或桌機模擬手把時）：更新每個來源的姿勢、筆尖／指尖、捏合距離；搖桿。之後 main.js 會呼叫 input.update → late()
    update(dt) {
      const presenting = renderer.xr.isPresenting, playing = G.playing(), rs = rig.scale.x; // rs：rig 縮放（手把的區域長度 × rs = 世界長度）
      const tt = G.turntable; if (tt) tt.stick(0); // 左搖桿轉屋子：每幀先歸零，下面左手區塊再設定（沒有搖桿／抓著飾品 = 不轉）
      for (const pad of pads) {
        const { c, hand, src } = pad, sim = presenting ? null : src.sim;
        src.active = !!sim || (presenting && !!pad.input);
        if (!src.active) { if (pad.simOn) { pad.simOn = false; c.visible = false; } continue; }
        if (sim) { // 測試模擬：姿勢直接用世界座標，順便把手把模型搬過去（截圖看得到）
          hand.pos.copy(sim.pos); hand.quat.setFromUnitVectors(_fwd, sim.dir); src.raw = sim.primary;
          _m.compose(hand.pos, hand.quat, _one); c.matrix.copy(rig.matrixWorld).invert().multiply(_m); c.matrix.decompose(c.position, c.quaternion, c.scale);
          c.matrixWorldNeedsUpdate = true; c.visible = true; pad.simOn = true; c.updateWorldMatrix(true, true);
          if (src.handed === 'left' && G.palette && G.palette.mesh.parent !== c) mountPalette(c);
        } else { c.updateWorldMatrix(true, false); c.getWorldPosition(hand.pos); c.getWorldQuaternion(hand.quat); }
        hand.dir.set(0, 0, -1).applyQuaternion(hand.quat); hand.holdQuat.copy(hand.quat);
        if (src.kind === 'hand') { // 追蹤手：關節座標是 rig 區域座標（真實公尺）→ 捏合／握拳距離不受 rig 縮放影響
          const j = !sim && pad.wrist && pad.wrist.joints, th = j && j['thumb-tip'], ix = j && j['index-finger-tip'], wr = j && j.wrist;
          if (sim) { src.pinchDist = sim.pinchDist; src.fistDist = sim.fist ? 0.05 : 0.12; src.tip.copy(hand.pos).addScaledVector(hand.dir, 0.03 * rs); }
          else if (th && ix && wr && ix.visible) {
            src.pinchDist = th.position.distanceTo(ix.position); let f = 0, n = 0;
            for (const name of FINGERS) { const t = j[name]; if (t) { f += t.position.distanceTo(wr.position); n++; } }
            src.fistDist = n ? f / n : 1; src.tip.copy(ix.position).applyMatrix4(rig.matrixWorld);
          } else { src.pinchDist = src.fistDist = 1; src.tip.copy(hand.pos); }
          hand.hold.copy(src.tip); // 抓著的飾品跟著食指尖；畫線也從食指尖
        } else { src.tip.copy(hand.pos).addScaledVector(hand.dir, 0.06 * rs); hand.hold.copy(hand.pos).addScaledVector(hand.dir, 0.07 * rs); }
        // 搖桿（只讀 axes 和左搖桿按下 buttons[3]；A/B/X/Y 與握把都不讀）
        const gp = !sim && pad.input && pad.input.gamepad, ss = sim && sim.stick; if (!gp && !ss) continue;
        const bt = gp ? gp.buttons : null, sx = gp ? gp.axes[2] || 0 : ss[0], sy = gp ? gp.axes[3] || 0 : ss[1];
        if (playing && (hand.held || (G.drawn && G.drawn.holding(hand)))) { // 抓著飾品：這隻手的搖桿上下 = 連續縮放（每秒約 ×2，指數）；高度／瞬移／轉向暫停，放開後搖桿要先回中間
          if (hand.held && Math.abs(sy) > 0.2) G.decor.scaleHeld(hand, Math.pow(2, -sy * dt));
          if (src.handed === 'right') { if (tpAim) { tpAim = false; if (G.teleport) G.teleport.cancel(); } src.tp = false; turnReady = false; tpBlock = true; } else heightT = 1e9;
          continue;
        }
        // v0.4 第 3 項：左搖桿左右 = 轉屋子（連續值，左推 = 往左轉）；上下推太多（|sy| ≥ 0.5）就不算，避免和調高度互相誤觸
        if (src.handed === 'left' && tt && tt.enabled && Math.abs(sx) > 0.25 && Math.abs(sy) < 0.5) tt.stick(sx);
        if (src.handed === 'left' && playing) { // 高度（橫向推得比直向多時不調）
          heightT -= dt; if (Math.abs(sy) > 0.6 && Math.abs(sy) > Math.abs(sx) && heightT <= 0) { G.adjustHeight(sy < 0 ? 1 : -1); heightT = 0.35; } else if (Math.abs(sy) < 0.4) heightT = 0; else if (heightT > 1) heightT = 1e9; // 剛縮放完：等搖桿回中間
        }
        if (src.handed === 'right') { // 分段轉向；往前推 = 拋物線瞬移（放開就移動），由 G.teleport 決定哪裡可以落地
          const tp = G.teleport; if (tpBlock && Math.abs(sy) < 0.3) tpBlock = false;
          if (tp && tp.enabled()) { if (sy < -0.6 && !tpBlock) { tpAim = true; tp.aim(hand.pos, hand.dir); } else if (tpAim && sy > -0.3) { tpAim = false; tp.commit(); } }
          else if (tpAim) { tpAim = false; if (tp) tp.cancel(); }
          src.tp = tpAim; // 瞄準瞬移時不瞄準射擊
          if (Math.abs(sx) > 0.7 && turnReady) { snapTurn(sx > 0 ? -1 : 1); turnReady = false; } else if (Math.abs(sx) < 0.4) turnReady = true;
        }
        if (src.handed === 'left') { // 左搖桿按下長按 1 秒：靜音切換（任何狀態都可以）
          if (bt && bt[3] && bt[3].pressed) { muteHold += dt; if (muteHold >= 1 && !muteFired) { muteFired = true; G.toggleMute(); } } else { muteHold = 0; muteFired = false; }
        }
      }
    },
    // input.update 之後：射線、擠花袋、工具圖示（顯示 input 算好的結果）
    late() {
      const rs = rig.scale.x, tool = G.tool(), idx = Math.max(0, TOOL_ORDER.indexOf(tool));
      const pm = G.palette && G.palette.mesh, palOn = !!(pm && pm.visible && pm.parent && pm.parent.visible);
      if (palOn) pm.updateWorldMatrix(true, false);
      // badge 位置（rig 區域座標）是否在面板（含 8 cm 邊界、前後 25 cm）範圍內
      const nearPanel = (lp) => {
        if (!palOn) return false;
        _p.copy(lp).applyMatrix4(rig.matrixWorld); pm.worldToLocal(_p); const gp = pm.geometry.parameters, m = 0.08 * rs;
        return Math.abs(_p.x) < gp.width / 2 + m && Math.abs(_p.y) < gp.height / 2 + m && Math.abs(_p.z) < 0.25 * rs;
      };
      for (const pad of pads) {
        const { c, src } = pad;
        if (!src.active) { pad.badge.visible = false; pad.line.visible = false; continue; }
        const tracked = src.kind === 'hand';
        pad.body.visible = !tracked; pad.bag.visible = tool === 'pen' && !tracked; // 擠花袋只在 🖌 時出現
        // 射線：只在指著按鈕／快捷欄／可抓的飾品時顯示（長度是世界距離，射線掛在被 rig 放大的手把底下）
        pad.line.visible = src.lineLen > 0 && !src.drawing; pad.line.scale.z = Math.max(0.05, src.lineLen / rs); pad.line.material.opacity = src.lineOp;
        const wr = tracked && !src.sim && pad.wrist && pad.wrist.joints && pad.wrist.joints.wrist;
        pad.badge.position.copy(wr ? wr.position : c.position); pad.badge.position.y += 0.035; pad.badge.position.x += (src.handed === 'left' ? -0.04 : 0.04) * (rs ? 1 : 1);
        // v0.3：圖示縮小（3 cm）並偏向手的外側；左手（快捷欄在上面）不顯示；右手靠近左手面板（含面板外 8 cm）時隱藏，絕不擋住按鈕
        pad.badge.visible = !(src.handed === 'left' && palOn) && !nearPanel(pad.badge.position);
        pad.ring.scale.setScalar(0.03); pad.ico.scale.setScalar(0.03);
        const key = tool === 'pen' ? penColor : tool; // 內容變了才改材質（不每幀解析顏色字串）
        if (key !== pad.key) { pad.key = key; pad.ico.material.map.offset.x = idx / TILES; pad.ring.material.color.set(tool === 'pen' ? penColor : (G.tools[tool] && G.tools[tool].color) || '#ffffff'); }
      }
    },
    // 進入 / 離開 VR：重設 rig
    // 把玩家的頭放到 (x, z)、腳踩在 y；yaw（0 朝 -Z、π 朝 +Z）省略 = 不改朝向
    // center = { x, z }（可省略）：有給的話改成把「遊玩邊界中心」對到 center（玩家在房間裡走得到的範圍就以它為中心），
    // 不再把頭硬放到 (x, z)；瞬移不給 center = 頭直接落在目標點。rig.scale 一律在這裡套用（playspace 的 1/k）。
    placeAt(x, y, z, yaw, center) {
      const s = applyScale(), ps = G.playspace;
      if (yaw !== undefined) { _h.set(0, 0, -1).applyQuaternion(camera.quaternion); rig.quaternion.setFromAxisAngle(_up, yaw - Math.atan2(-_h.x, -_h.z)); }
      if (center && ps) { _p.set(ps.center.x, 0, ps.center.z); x = center.x; z = center.z; } else _p.set(camera.position.x, 0, camera.position.z);
      _p.multiplyScalar(s).applyQuaternion(rig.quaternion); rig.position.set(x - _p.x, y, z - _p.z); rig.updateMatrixWorld(true);
    },
    // 第一關（屋子在台座上）：朝向不轉，邊界中心對到「台座、擺飾桌、原本站位（原點）」三點的中心
    onSessionStart() {
      const s = applyScale(), ps = G.playspace, hp = G.house.root.position, tb = G.decor && G.decor.table;
      let cx = hp.x / 2, cz = hp.z / 2;
      if (tb) { tb.getWorldPosition(_h); cx = (hp.x + _h.x) / 3; cz = (hp.z + _h.z) / 3; }
      rig.quaternion.identity();
      if (ps) rig.position.set(cx - ps.center.x * s, 0, cz - ps.center.z * s); else rig.position.set(0, 0, 0);
      rig.updateMatrixWorld(true);
    },
    stopAll() { input.stopAll(); },
  };
}
