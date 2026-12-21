// HUD：桌機是 DOM，VR 是屋子上方的 3D 面板（canvas 貼圖）。3D 面板都在 vrGroup 裡，只有 XR presenting 時顯示（setXR）。
// 3D 面板放在 playArea 裡，所以調整高度時會跟著屋子，不會黏在臉上。
import * as THREE from 'three';
import { sfx } from './audio.js';

const FONT = "'Noto Sans TC','PingFang TC','Microsoft JhengHei',sans-serif";
const $ = (id) => document.getElementById(id);

function rrect(g, x, y, w, h, r) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}
// 字太長就縮小字級，讓整行塞進 maxW
function fitFont(g, text, weight, size, maxW) {
  g.font = `${weight} ${size}px ${FONT}`; const w = g.measureText(text).width;
  if (w > maxW) g.font = `${weight} ${Math.max(20, Math.floor(size * maxW / w))}px ${FONT}`;
}
// 3D 面板：一張 canvas 貼圖貼在平面上
function makePanel(w, h, px) {
  const c = document.createElement('canvas'); c.width = px; c.height = Math.round(px * h / w);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  // v0.2：所有 3D 面板都不做深度測試、最後畫（renderOrder 20），不會再「鑲在薑餅屋裡」看不到；射線只打面板本身，所以仍按得到
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, transparent: true, fog: false, toneMapped: false, depthTest: false, depthWrite: false }));
  mesh.renderOrder = 20;
  return { mesh, c, g: c.getContext('2d'), tex };
}

export function createHUD({ colors, fast }) {
  const group = new THREE.Group(); group.name = 'hud';
  const cb = { next: () => {}, tool: () => {}, color: () => {}, skip: () => {} };

  // ---- DOM ----
  // 工具／顏色格子改由 js/palette.js 的左下角快捷欄負責；setTool/setColor 轉給 attachPalette 接上的快捷欄
  const elTimer = $('timer'), elHint = $('bigHint'), elHeight = $('heightLabel'), elNext = $('nextBtn');
  let palette = null; void colors;
  elNext.addEventListener('click', () => cb.next());
  const elCard = $('introCard'), elCardIco = $('introIco'), elCardTxt = $('introTxt'), elSkip = $('skipBtn'), elInfo = $('spectator');
  elSkip.addEventListener('click', () => cb.skip());

  // ---- 3D 面板 ----
  const timerP = makePanel(0.62, 0.24, 512); timerP.mesh.position.set(0, 2.2, -1.5);
  const hintP = makePanel(1.0, 0.26, 1024); hintP.mesh.position.set(0, 1.82, -1.2); hintP.mesh.visible = false;
  const nextP = makePanel(0.5, 0.18, 512); nextP.mesh.position.set(0.18, 1.12, -0.42); nextP.mesh.renderOrder = 22; // 在玩家和屋子（前牆 z≈-0.75）之間，偏右下 nextP.mesh.visible = false;
  const cardP = makePanel(1.1, 0.55, 1024); cardP.mesh.position.set(0, 2.0, -1.15); cardP.mesh.visible = false;   // 介紹卡／倒數大字（屋子上方）
  const skipP = makePanel(0.46, 0.17, 512); skipP.mesh.position.set(-0.62, 1.05, -0.55); skipP.mesh.renderOrder = 22; skipP.mesh.visible = false; // 「跳過導引」（屋子左邊）
  const infoP = makePanel(0.62, 0.075, 512); infoP.mesh.position.set(0, 2.03, -1.5);                                // 旁觀資訊（計時面板下方一行小字）
  const vrGroup = new THREE.Group(); vrGroup.name = 'hud-vr'; vrGroup.visible = false;
  vrGroup.add(timerP.mesh, hintP.mesh, nextP.mesh, cardP.mesh, skipP.mesh, infoP.mesh); group.add(vrGroup);
  let facing = [timerP.mesh, hintP.mesh, nextP.mesh, cardP.mesh, skipP.mesh, infoP.mesh];

  let timerWall = null, infoPop = 0, timerKey = '', timerWarn = false, hintT = 0, hintDur = 0, nextLabel = '下一步 ▶', nextHover = false, skipHover = false, sticky = null, infoKey = '', xrOn = false, cardOn = false, anchorRy = 0;
  const _wp = new THREE.Vector3();
  function drawTimer(text, warn) {
    const { g, c, tex } = timerP; g.clearRect(0, 0, c.width, c.height);
    g.fillStyle = 'rgba(20,18,40,0.72)'; rrect(g, 6, 6, c.width - 12, c.height - 12, 44); g.fill();
    g.lineWidth = 8; g.strokeStyle = warn ? '#ff8a6b' : '#ffe9a8'; g.stroke();
    g.fillStyle = warn ? '#ff7a5c' : '#fff3c4'; g.textAlign = 'center'; g.textBaseline = 'middle'; fitFont(g, '⏱ ' + text, 800, 150, c.width - 110);
    g.fillText('⏱ ' + text, c.width / 2, c.height / 2 + 6); tex.needsUpdate = true;
  }
  function drawHint(icon, text) {
    const { g, c, tex } = hintP; g.clearRect(0, 0, c.width, c.height);
    g.fillStyle = 'rgba(30,24,60,0.8)'; rrect(g, 6, 6, c.width - 12, c.height - 12, 52); g.fill();
    g.lineWidth = 8; g.strokeStyle = '#ffd98a'; g.stroke();
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#fff'; fitFont(g, icon + ' ' + text, 700, 140, c.width - 90);
    g.fillText(icon + ' ' + text, c.width / 2, c.height / 2 + 6); tex.needsUpdate = true;
  }
  function drawNext() {
    const { g, c, tex } = nextP; g.clearRect(0, 0, c.width, c.height);
    g.fillStyle = nextHover ? '#ff8a3d' : '#ff6a2d'; rrect(g, 6, 6, c.width - 12, c.height - 12, 60); g.fill();
    g.lineWidth = 10; g.strokeStyle = '#fff3c4'; g.stroke();
    g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; fitFont(g, nextLabel, 800, 96, c.width - 130); // v0.3：左右留 65 px 邊距，字多就縮小
    g.fillText(nextLabel, c.width / 2, c.height / 2 + 6); tex.needsUpdate = true;
  }
  function drawSkip() {
    const { g, c, tex } = skipP; g.clearRect(0, 0, c.width, c.height);
    g.fillStyle = skipHover ? '#7a68c8' : '#5a4a9a'; rrect(g, 6, 6, c.width - 12, c.height - 12, 60); g.fill();
    g.lineWidth = 10; g.strokeStyle = '#fff3c4'; g.stroke();
    g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; fitFont(g, '跳過導引 ⏭', 800, 84, c.width - 120);
    g.fillText('跳過導引 ⏭', c.width / 2, c.height / 2 + 6); tex.needsUpdate = true;
  }
  function drawCard(icon, text) {
    const { g, c, tex } = cardP; g.clearRect(0, 0, c.width, c.height);
    g.fillStyle = 'rgba(40,30,80,0.88)'; rrect(g, 8, 8, c.width - 16, c.height - 16, 80); g.fill();
    g.lineWidth = 12; g.strokeStyle = '#ffd98a'; g.stroke();
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#fff';
    if (text) { g.font = `800 230px ${FONT}`; g.fillText(icon, c.width / 2, 185); fitFont(g, text, 800, 120, c.width - 110); g.fillText(text, c.width / 2, 405); }
    else { g.fillStyle = '#fff3c4'; g.font = `800 400px ${FONT}`; g.fillText(icon, c.width / 2, c.height / 2 + 20); }
    tex.needsUpdate = true;
  }
  function drawInfo(text) {
    const { g, c, tex } = infoP; g.clearRect(0, 0, c.width, c.height);
    g.fillStyle = 'rgba(20,18,40,0.66)'; rrect(g, 4, 4, c.width - 8, c.height - 8, 24); g.fill();
    g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; fitFont(g, text, 700, 34, c.width - 56);
    g.fillText(text, c.width / 2, c.height / 2 + 2); tex.needsUpdate = true;
  }
  drawTimer('5:00', false); drawNext(); drawSkip();

  // ---- v0.5：VR 面板跟著玩家的眼睛高度（小朋友和大人身高不同，原本固定高度會太高或太低看不到）----
  // 提示＋介紹卡：「懶跟隨」——放在頭的水平前方、略高於視線；頭轉超過約 26° 才慢慢轉過來（不會黏在臉上晃）。
  // 下一步／跳過導引：位置不動（還在屋子前面、按得到），只把高度調到視線下方約 0.28 m。
  // 倒數（沒掛在牆上時）：視線上方約 0.85 m（在提示面板上面，不重疊），但不低於屋頂（台座上 1.9 m）。距離與大小都乘上遊玩空間縮放（rig scale）。
  const FOLLOW = [ // [面板, 距離(m), 高於視線(m), 縮放]
    { p: hintP, d: 0.8, dy: 0.17, k: 0.58, on: () => hintDur > 0 },
    { p: cardP, d: 0.95, dy: 0.12, k: 0.6, on: () => cardOn },
  ];
  const _hp = new THREE.Vector3(), _hf = new THREE.Vector3(), _hs = new THREE.Vector3(), _ht = new THREE.Vector3();
  let fYaw = null, fTurning = false;
  const wrapA = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  function setWorldY(mesh, y, k) { // 只改世界高度（平滑），x/z 不動
    mesh.getWorldPosition(_ht); const cur = _ht.y; _ht.y = cur + (y - cur) * k; mesh.parent.worldToLocal(_ht); mesh.position.copy(_ht);
  }
  function followHead(dt, cam, baseY = 0) {
    cam.getWorldPosition(_hp); cam.getWorldDirection(_hf); cam.getWorldScale(_hs); const rs = _hs.x || 1;
    group.updateWorldMatrix(true, true);
    const k = 1 - Math.exp(-6 * dt);
    if (_hf.x * _hf.x + _hf.z * _hf.z > 0.02) {
      const yaw = Math.atan2(-_hf.x, -_hf.z);
      if (fYaw === null) fYaw = yaw;
      const diff = wrapA(yaw - fYaw);
      if (Math.abs(diff) > 0.45) fTurning = true; else if (Math.abs(diff) < 0.04) fTurning = false;
      if (fTurning) fYaw = wrapA(fYaw + diff * (1 - Math.exp(-4 * dt)));
    }
    const anyOn = FOLLOW.some((f) => f.on());
    if (!anyOn) fYaw = null; // 下次出現時直接放在正前方
    for (const f of FOLLOW) {
      if (!f.on()) continue; const m = f.p.mesh;
      _ht.set(_hp.x - Math.sin(fYaw) * f.d * rs, _hp.y + f.dy * rs, _hp.z - Math.cos(fYaw) * f.d * rs);
      m.parent.worldToLocal(_ht);
      if (m.userData.fresh !== true) { m.position.copy(_ht); m.userData.fresh = true; } else m.position.lerp(_ht, k);
      m.scale.multiplyScalar(f.k * rs);
    }
    for (const f of FOLLOW) if (!f.on()) f.p.mesh.userData.fresh = false;
    if (nextP.mesh.visible) setWorldY(nextP.mesh, Math.max(0.55, _hp.y - 0.28 * rs), k);
    if (skipP.mesh.visible) setWorldY(skipP.mesh, Math.max(0.55, _hp.y - 0.3 * rs), k);
    if (!timerWall) {
      setWorldY(timerP.mesh, Math.max(1.95 + baseY, _hp.y + 0.85 * rs), k);
      timerP.mesh.getWorldPosition(_ht); _ht.y -= 0.17; infoP.mesh.parent.worldToLocal(_ht); infoP.mesh.position.y = _ht.y;
    }
  }

  const hud = {
    group, vrGroup, nextMesh: nextP.mesh, timerMesh: timerP.mesh, hintMesh: hintP.mesh, cardMesh: cardP.mesh, skipMesh: skipP.mesh, infoMesh: infoP.mesh,
    onSkip(f) { cb.skip = f; },
    // 整組 3D 面板搬到別的地方（第 3 段：屋子放大後玩家站在屋外／屋內）。座標是 playArea 區域座標，ry = 繞 Y 的朝向
    setAnchor(x = 0, y = 0, z = 0, ry = 0) { group.position.set(x, y, z); group.rotation.y = ry; anchorRy = ry; group.updateMatrixWorld(true); },
    // 桌機（非 XR presenting）只用 DOM；進 VR 只用 3D 面板
    setXR(on) { if (on === xrOn) return; xrOn = on; vrGroup.visible = on; document.body.classList.toggle('xr', on); },
    // 介紹卡／倒數：text 空字串時只顯示一個超大字（3、2、1）
    showCard(icon, text = '') {
      elCardIco.textContent = icon; elCardTxt.textContent = text; elCard.classList.toggle('big', !text);
      elCard.classList.remove('show'); void elCard.offsetWidth; elCard.classList.add('show');
      drawCard(icon, text); cardP.mesh.visible = true; cardOn = true;
    },
    hideCard() { if (!cardOn) return; cardOn = false; elCard.classList.remove('show'); cardP.mesh.visible = false; },
    showSkip(on) { skipP.mesh.visible = on; elSkip.classList.toggle('show', on); },
    setSkipHover(v) { if (v !== skipHover) { skipHover = v; drawSkip(); } },
    // 常駐提示（導引用）：其他短提示結束後會自動換回來；傳 null 取消
    setSticky(icon, text, silent = false) {
      if (!icon) { sticky = null; hud.hideHint(); return; }
      sticky = [icon, text]; hud.showHint(icon, text, { duration: Infinity, silent });
    },
    // 旁觀資訊列：已貼飾品 N 個｜糖霜 N 條｜剩 m:ss
    setInfo(placed, strokes, sec) {
      const s = Math.max(0, Math.ceil(sec)), key = placed + '|' + strokes + '|' + s; if (key === infoKey) return; infoKey = key;
      const text = `已貼飾品 ${placed} 個｜糖霜 ${strokes} 條｜剩 ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
      elInfo.textContent = text; drawInfo(text);
    },
    // v0.4.1：房子上的 3D 資訊小標籤（VR／?vrhud=1）可整個藏起來——結尾（煙火／雪橇／祝福字／拍照）會疊在祝福字上。桌機側邊的 DOM 旁觀資訊列不動
    setInfoVisible(on) { infoP.mesh.visible = !!on; },
    // v0.3 第 7 項：貼成功時，資訊列跳一下（DOM 加 class 重播動畫；3D 面板縮放脈衝）
    popInfo() { elInfo.classList.remove('pop'); void elInfo.offsetWidth; elInfo.classList.add('pop'); infoPop = 0.5; },
    // v0.3 第 3 項：屋內倒數放大、固定在壁爐上方的牆上（world = 世界座標，ry = 面向，k = 放大倍數）；world = null 回到跟著屋子的位置
    setTimerWall(world, ry = 0, k = 1) {
      facing = facing.filter((m) => m !== timerP.mesh); timerWall = null; timerP.mesh.scale.setScalar(1); timerP.mesh.position.set(0, 2.2, -1.5); infoP.mesh.position.set(0, 2.03, -1.5);
      if (!world) { facing.unshift(timerP.mesh); timerP.mesh.rotation.y = 0; return; }
      timerWall = { pos: world.clone(), ry, k }; group.updateMatrixWorld(true); hud.updateTimerWall();
    },
    updateTimerWall() {
      if (!timerWall) return; group.updateMatrixWorld(true);
      _wp.copy(timerWall.pos); group.worldToLocal(_wp); timerP.mesh.position.copy(_wp); timerP.mesh.rotation.y = timerWall.ry - anchorRy; timerP.mesh.scale.setScalar(timerWall.k * (timerWarn ? 1 + 0.04 * Math.sin(performance.now() / 330) : 1));
    },
    onNext(f) { cb.next = f; }, onTool(f) { cb.tool = f; }, onColor(f) { cb.color = f; },
    setTimer(sec, warn) {
      const s = Math.max(0, Math.ceil(sec)), text = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'), key = text + (warn ? 'w' : '');
      if (key === timerKey) return; timerKey = key;
      elTimer.textContent = '⏱ ' + text; elTimer.classList.toggle('warn', !!warn); timerWarn = warn; drawTimer(text, warn);
    },
    setHeight(cm) { elHeight.textContent = '高度 ' + (cm > 0 ? '+' : '') + cm; },
    attachPalette(p) { palette = p; },
    setTool(t) { if (palette) palette.setTool(t); },
    setColor(i) { if (palette) palette.setColor(i); },
    // 大提示：大圖示＋短繁中字。duration 秒後淡出；silent 不播提示音
    showHint(icon, text, { duration = 3.4, silent = false } = {}) {
      if (!silent) sfx.hint();
      elHint.innerHTML = ''; const a = document.createElement('span'); a.className = 'ico'; a.textContent = icon;
      const b = document.createElement('span'); b.textContent = text; elHint.append(a, b);
      elHint.classList.remove('show'); void elHint.offsetWidth; elHint.classList.add('show');
      drawHint(icon, text); hintP.mesh.visible = true; hintT = 0; hintDur = duration;
    },
    hideHint() {
      if (sticky) { hud.showHint(sticky[0], sticky[1], { duration: Infinity, silent: true }); return; }
      elHint.classList.remove('show'); hintP.mesh.visible = false; hintDur = 0;
    },
    showNext(on, label) {
      if (label) { nextLabel = label; drawNext(); elNext.textContent = label; }
      nextP.mesh.visible = on; elNext.classList.toggle('show', on);
    },
    setNextHover(v) { if (v !== nextHover) { nextHover = v; drawNext(); } },
    showTimer(on) { timerP.mesh.visible = on; elTimer.style.display = on ? '' : 'none'; },
    // 每幀：提示淡出、溫和的放大縮小（不閃爍）；面板朝向玩家（只轉 Y）
    update(dt, t, camPos, worldPos, cam = null) {
      if (hintDur > 0) {
        hintT += dt; const s = 1 + 0.04 * Math.sin(hintT * 3.2);
        hintP.mesh.scale.setScalar(s * Math.min(1, 0.6 + hintT * 4));
        if (hintT > hintDur) hud.hideHint();
      }
      if (cardOn) cardP.mesh.scale.setScalar(1 + 0.03 * Math.sin(t * 2.6)); // 週期約 2.4 秒的呼吸
      if (skipP.mesh.visible) skipP.mesh.scale.setScalar(1 + 0.025 * Math.sin(t * 2.2));
      if (infoPop > 0) { infoPop -= dt; infoP.mesh.scale.setScalar(1 + 0.35 * Math.sin(Math.PI * (1 - Math.max(0, infoPop) / 0.5))); }
      if (!xrOn) return;
      if (timerWall) hud.updateTimerWall(); else { const ts = timerWarn ? 1 + 0.05 * Math.sin(t * 3) : 1; timerP.mesh.scale.setScalar(ts); }
      if (cam) followHead(dt, cam, worldPos ? worldPos.y : 0);
      if (camPos) for (const m of facing) {
        m.getWorldPosition(_wp); m.rotation.y = Math.atan2(camPos.x - _wp.x, camPos.z - _wp.z) - anchorRy;
      }
    },
  };
  return hud;
}
