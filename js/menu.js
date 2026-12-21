// v0.3 第 14 項：「我畫好了」確認框＋大人選單（⚙️）。
//   mode：'none' | 'confirm'（你畫好了嗎？5 秒沒操作自動關，遊戲照常進行）| 'adult'（大人選單，遊戲與倒數暫停）| 'hold'（按住 2 秒確認）。
//   桌機：置中的 DOM 卡片（滑鼠點、左鍵按住）；VR（或 ?vrhud=1）：3D 面板，開啟那一刻放在頭的正前方 0.9 m、略低於視線，之後固定不動。
//   VR 操作：射線指著按鈕＋主要動作（扳機／捏合，s.primary 由 input.js 統一）；完全不讀握把和 A/B/X/Y。
//   menu.js 只負責畫面與判斷，真正的動作（下一關、重來、回主畫面）由 main.js 傳進來的 actions 執行。
import * as THREE from 'three';

const FONT = "'Noto Sans TC','PingFang TC','Microsoft JhengHei',sans-serif";
const CW = 1024, CH = 840, PW = 0.62, PH = PW * CH / CW; // canvas 像素／面板公尺
const DIST = 0.9, DROP = 0.12, AUTO_SEC = 5, HOLD_SEC = 2, MIN_FONT = 56;
const C = { cream: '#fff6e3', title: '#5a3a20', green: '#4caf50', grey: '#cfcfcf', orange: '#ff8a3d', blue: '#4a90e2' };
const _ray = new THREE.Raycaster(), _hits = [], _v = new THREE.Vector3(), _d = new THREE.Vector3();

function rrect(g, x, y, w, h, r) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}
// 字太長就縮小（不小於 MIN_FONT），整行塞進 maxW
function fitText(g, text, weight, size, maxW) {
  g.font = `${weight} ${size}px ${FONT}`; const w = g.measureText(text).width;
  if (w > maxW) g.font = `${weight} ${Math.max(MIN_FONT, Math.floor(size * maxW / w))}px ${FONT}`;
}
// 圓圈進度（餅圖）：底圈半透明白、已完成的扇形實心白
function ring(g, cx, cy, r, p) {
  g.fillStyle = 'rgba(255,255,255,0.32)'; g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill();
  if (p > 0) { g.fillStyle = '#fff'; g.beginPath(); g.moveTo(cx, cy); g.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, p)); g.closePath(); g.fill(); }
  g.lineWidth = 5; g.strokeStyle = '#fff'; g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.stroke();
}

// 各模式的版面：title、按鈕 [id, 文字, 底色, 字色, x, y, w, h]（y 是卡片內座標）、卡片高度
function layout(mode, holdKind) {
  if (mode === 'confirm') return { title: '你畫好了嗎？🎨', h: 660, btns: [
    ['yes', '✅ 好了，下一關！', C.green, '#fff', 112, 220, 800, 170], ['no', '✏️ 我還要畫', C.grey, '#444', 112, 435, 800, 170]] };
  if (mode === 'adult') return { title: '大人選單 👨‍👩‍👧', h: 780, btns: [
    ['restart', '🔄 這關重來', C.orange, '#fff', 162, 215, 700, 150], ['home', '🏠 回到主畫面', C.blue, '#fff', 162, 395, 700, 150], ['close', '✖ 關閉', C.grey, '#444', 162, 575, 700, 150]] };
  if (mode === 'hold') {
    const home = holdKind === 'home';
    return { title: home ? '按住不放，回到主畫面' : '按住不放，重來', h: 720, btns: [
      ['hold', (home ? '🏠' : '🔄') + ' 按住 2 秒…', home ? C.blue : C.orange, '#fff', 112, 215, 800, 200], ['close', '✖ 取消', C.grey, '#444', 262, 500, 500, 140]] };
  }
  return { title: '', h: 0, btns: [] };
}

export function createMenu({ G, camera, scene, say = () => {}, sfx = {}, vr = () => false, desk = () => true, actions = {} }) {
  let mode = 'none', holdKind = 'restart', autoLeft = 0, holdT = 0, hover = null, dirty = true, oy = 0;
  const lastUV = new Map(); // 每個來源上一幀打在面板上的 uv（判斷「在框上移動」）
  let vrHolding = false, domHolding = false;
  const armed = new Set(), prev = new Map(); // armed：在 hold 模式「按下時正指著按住鈕」的來源；prev：上一幀的 primary（判斷按下邊緣）
  const click = () => { try { sfx.click && sfx.click(); } catch (_) { /* 沒聲音也沒關係 */ } };

  // ---- VR 3D 面板（canvas 貼圖；和 hud.js makePanel 同樣設定） ----
  const canvas = document.createElement('canvas'); canvas.width = CW; canvas.height = CH;
  const g = canvas.getContext('2d'), tex = new THREE.CanvasTexture(canvas); tex.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(PW, PH), new THREE.MeshBasicMaterial({ map: tex, transparent: true, fog: false, toneMapped: false, depthTest: false, depthWrite: false }));
  mesh.renderOrder = 30; mesh.name = 'menu'; mesh.visible = false; scene.add(mesh);

  function drawVR() {
    const L = layout(mode, holdKind); g.clearRect(0, 0, CW, CH);
    if (!L.h) { tex.needsUpdate = true; return; }
    g.fillStyle = C.cream; rrect(g, 8, oy + 8, CW - 16, L.h - 16, 64); g.fill(); g.lineWidth = 10; g.strokeStyle = '#f2d9a6'; g.stroke();
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = C.title; fitText(g, L.title, 800, 78, CW * 0.84); g.fillText(L.title, CW / 2, oy + 120);
    for (const [id, text, bg, fg, x, y, w, h] of L.btns) {
      const hv = hover === id, by = oy + y;
      g.fillStyle = bg; g.globalAlpha = hv ? 1 : 0.93; rrect(g, x, by, w, h, 44); g.fill(); g.globalAlpha = 1;
      if (hv) { g.lineWidth = 12; g.strokeStyle = '#ffd77a'; g.stroke(); }
      g.fillStyle = fg; g.textAlign = 'center';
      if (id === 'hold') { // 左邊圓圈進度、右邊文字
        const r = h * 0.3, rx = x + w * 0.08 + r; ring(g, rx, by + h / 2, r, holdT / HOLD_SEC);
        const tx0 = rx + r + 24, tw = x + w * 0.92 - tx0; fitText(g, text, 800, 72, tw); g.fillStyle = fg; g.fillText(text, tx0 + tw / 2, by + h / 2 + 4);
      } else { fitText(g, text, 800, 70, w * 0.84); g.fillText(text, x + w / 2, by + h / 2 + 4); }
    }
    tex.needsUpdate = true;
  }
  // uv → 按鈕 id（沒打到按鈕 = null）
  function buttonAt(uv) {
    const x = uv.x * CW, y = (1 - uv.y) * CH;
    for (const b of layout(mode, holdKind).btns) if (x >= b[4] && x <= b[4] + b[6] && y >= oy + b[5] && y <= oy + b[5] + b[7]) return b[0];
    return null;
  }
  // 開啟那一刻：用相機位置＋頭的水平朝向算一次世界座標（之後固定不動；rig 有縮放時跟著放大）
  function place() {
    const rs = G.rig ? G.rig.scale.x : 1;
    camera.getWorldPosition(_v); camera.getWorldDirection(_d); _d.y = 0; if (_d.lengthSq() < 1e-6) _d.set(0, 0, -1); _d.normalize();
    mesh.position.copy(_v).addScaledVector(_d, DIST * rs); mesh.position.y -= DROP * rs; mesh.scale.setScalar(rs);
    mesh.lookAt(_v); mesh.updateMatrixWorld(true);
  }

  // ---- 桌機 DOM 卡片 ----
  const domEl = document.createElement('div'); domEl.id = 'gbMenu';
  const card = document.createElement('div'); card.className = 'gbm-card';
  const title = document.createElement('div'); title.className = 'gbm-title';
  const box = document.createElement('div'); box.className = 'gbm-btns';
  card.append(title, box); domEl.appendChild(card); (document.getElementById('hud') || document.body).appendChild(domEl);
  let domRing = null;
  const stop = (e) => { e.stopPropagation(); };
  for (const ev of ['pointerdown', 'mousedown', 'click', 'wheel']) domEl.addEventListener(ev, stop); // 不穿透到遊戲畫面
  domEl.addEventListener('pointermove', () => { if (mode === 'confirm') autoLeft = AUTO_SEC; });
  function buildDom() {
    const L = layout(mode, holdKind); title.textContent = L.title; box.textContent = ''; domRing = null; domHolding = false;
    domEl.classList.toggle('dim', mode === 'adult' || mode === 'hold');
    for (const [id, text, bg, fg] of L.btns) {
      const b = document.createElement('button'); b.className = 'gbm-btn'; b.style.background = bg; b.style.color = fg; b.dataset.id = id;
      if (id === 'hold') {
        const rc = document.createElement('canvas'); rc.width = rc.height = 64; rc.className = 'gbm-ring'; domRing = rc;
        const sp = document.createElement('span'); sp.textContent = text; b.append(rc, sp);
        b.addEventListener('pointerdown', (e) => { if (e.button === 0) { domHolding = true; try { b.setPointerCapture(e.pointerId); } catch (_) { /* 沒關係 */ } } });
        const up = () => { domHolding = false; };
        b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); b.addEventListener('lostpointercapture', up);
        b.addEventListener('pointerleave', up);
      } else {
        const sp = document.createElement('span'); sp.textContent = text; b.appendChild(sp);
        b.addEventListener('click', (e) => { e.stopPropagation(); b.blur(); activate(id); });
      }
      box.appendChild(b);
    }
    drawDomRing();
  }
  function drawDomRing() { if (!domRing) return; const rg = domRing.getContext('2d'); rg.clearRect(0, 0, 64, 64); ring(rg, 32, 32, 26, holdT / HOLD_SEC); }

  function setMode(m) {
    mode = m; oy = (CH - layout(m, holdKind).h) / 2; hover = null; holdT = 0; armed.clear(); vrHolding = domHolding = false; dirty = true; lastUV.clear();
    domEl.classList.toggle('show', m !== 'none'); if (m !== 'none') buildDom();
  }
  function opened() { // 開啟時：記下每個來源目前的 primary（還按著的扳機不算新的一次按下）
    prev.clear(); if (G.input) for (const s of G.input.sources) prev.set(s, !!s.primary);
    if (desk() && document.pointerLockElement) { try { document.exitPointerLock(); } catch (_) { /* 沒鎖定 */ } } // 桌機：放開滑鼠才點得到卡片
    if (actions.onOpen) actions.onOpen();
  }
  function activate(id) {
    if (mode === 'confirm') {
      if (id === 'yes') { click(); setMode('none'); if (actions.finish) actions.finish(); }
      else if (id === 'no') { click(); setMode('none'); }
    } else if (mode === 'adult') {
      if (id === 'restart' || id === 'home') { click(); holdKind = id; setMode('hold'); }
      else if (id === 'close') { click(); setMode('none'); }
    } else if (mode === 'hold' && id === 'close') { click(); setMode('adult'); }
  }
  function doHold() { const k = holdKind; setMode('none'); click(); if (k === 'home') { if (actions.home) actions.home(); } else if (actions.restart) actions.restart(); }

  // 桌機 Esc：開／關大人選單（pointer lock 時瀏覽器會先吃掉 Esc，這裡只處理真的收到的 keydown）
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.repeat) return;
    if (mode === 'adult' || mode === 'hold') menu.close(); else menu.openAdult();
  });

  const menu = {
    mesh, domEl,
    get open() { return mode !== 'none'; },
    get paused() { return mode === 'adult' || mode === 'hold'; },
    get mode() { return mode; },
    askFinish() {
      if (mode !== 'none') return false;
      place(); setMode('confirm'); autoLeft = AUTO_SEC; opened(); say('你畫好了嗎？'); return true;
    },
    openAdult() {
      if (mode === 'adult' || mode === 'hold') return false;
      if (G.state && G.state() === 'title') return false;
      if (mode === 'none') place();
      setMode('adult'); opened(); return true;
    },
    close() { if (mode === 'none') return false; setMode('none'); return true; },
    // input.js 每幀呼叫（選單開著時）：射線打面板 → hover、按下邊緣 = 點按鈕；hold 模式判斷是否按住且指著按住鈕
    handleInput(sources) {
      if (mode === 'none') return;
      const on3D = vr(); mesh.visible = on3D; let hv = null, moved = false; vrHolding = false;
      for (const s of sources) {
        const was = prev.get(s) || false, p = !!(s.active && s.primary); prev.set(s, p);
        if (!s.active || !on3D || (s.kind === 'desktop' && desk())) { armed.delete(s); continue; }
        const h = s.hand; _ray.set(h.pos, h.dir); _ray.far = 5 * (G.rig ? G.rig.scale.x : 1); _hits.length = 0; _ray.intersectObject(mesh, false, _hits);
        let id = null;
        if (_hits.length && _hits[0].uv) {
          const uv = _hits[0].uv; id = buttonAt(uv); s.lineLen = _hits[0].distance; s.lineOp = id ? 0.9 : 0.5;
          const lu = lastUV.get(s); if (lu && Math.abs(uv.x - lu.x) + Math.abs(uv.y - lu.y) > 0.004) moved = true;
          if (lu) lu.copy(uv); else lastUV.set(s, uv.clone());
        } else lastUV.delete(s);
        if (id && (!hv || s.kind !== 'desktop')) hv = id;
        if (p && !was && id) { // 按下邊緣
          if (mode === 'hold' && id === 'hold') armed.add(s); else activate(id);
          if (mode === 'none') return;
        }
        if (mode === 'hold' && armed.has(s)) { if (p && id === 'hold') vrHolding = true; else armed.delete(s); } // 放開或離開按鈕 = 取消（要重新按）
      }
      if (moved && mode === 'confirm') autoLeft = AUTO_SEC;
      if (hv !== hover) { hover = hv; dirty = true; if (mode === 'confirm' && hv) autoLeft = AUTO_SEC; }
    },
    // 每幀（main.js，在 input.update 之後）：rdt = 真實經過時間
    update(dt, rdt) {
      const show3D = mode !== 'none' && vr();
      mesh.visible = show3D; domEl.classList.toggle('hide', !desk());
      if (mode === 'none') return;
      if (mode === 'confirm') { autoLeft -= rdt; if (autoLeft <= 0) { setMode('none'); return; } }
      if (mode === 'hold') {
        const hp = vrHolding || domHolding, before = holdT;
        holdT = hp ? holdT + rdt : 0;
        if (holdT !== before) { dirty = true; drawDomRing(); }
        if (holdT >= HOLD_SEC) { doHold(); return; }
      }
      if (dirty && show3D) { dirty = false; drawVR(); }
    },
    // 測試用：按鈕中心的世界座標（面板沒開或沒有這顆 = null）
    buttonWorld(id) {
      const b = layout(mode, holdKind).btns.find((x) => x[0] === id); if (!b) return null;
      const px = b[4] + b[6] / 2, py = (CH - layout(mode, holdKind).h) / 2 + b[5] + b[7] / 2;
      mesh.updateMatrixWorld(true); return mesh.localToWorld(new THREE.Vector3((px / CW - 0.5) * PW, (0.5 - py / CH) * PH, 0));
    },
    debug: {
      get state() { return { mode, paused: menu.paused, holdProgress: Math.min(1, holdT / HOLD_SEC), autoCloseLeft: mode === 'confirm' ? Math.max(0, autoLeft) : 0, hover, holdKind, panel3D: mesh.visible }; },
    },
  };
  return menu;
}
