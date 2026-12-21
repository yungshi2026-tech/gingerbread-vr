// 收尾（'finale'）：大雪花＋成果照（v0.4：煙火改由 fireworks.js 負責）。
//  拍照：兩台固定的拍照相機（屋外全景、屋內高處角落）→ 1280×960 的 WebGLRenderTarget → 讀像素 → canvas → PNG dataURL。
//  上傳：拍完後 POST 到同源的 `upload`（server.py 存到電腦的 photos\）；失敗／逾時就退回瀏覽器下載。
//  照片顯示：VR 是玩家右前方的拍立得面板（兩張並排）；桌機是 DOM 卡片（兩張小圖，各有 💾 下載）。
import * as THREE from 'three';
import { softDotTexture } from './textures.js';

const PW = 1280, PH = 960, NSNOW = 420, SNOW_BOX = 26, SNOW_H = 13;
const FONT = "'Noto Sans TC','PingFang TC','Microsoft JhengHei',sans-serif";
const srgb = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
const pad2 = (n) => String(n).padStart(2, '0');

// inside = { setup() → restore 函式, pose(cam) }：拍屋內照前把屋內切成看得見、擺好相機（stage3 提供）
// onUpload(results, okCount) = 上傳全部結束後呼叫
export function createFinale({ renderer, scene, center, inside = null, onUpload = null }) {
  // ---- v0.4：煙火移到 fireworks.js（由 stage3 控制），這裡只留大雪花 ----
  const dot = softDotTexture();
  let running = false;
  // ---- 比較大的雪花 ----
  const sPos = new Float32Array(NSNOW * 3), sVel = new Float32Array(NSNOW);
  for (let i = 0; i < NSNOW; i++) { sPos[i * 3] = center.x + (Math.random() - 0.5) * SNOW_BOX; sPos[i * 3 + 1] = Math.random() * SNOW_H; sPos[i * 3 + 2] = center.z + 3 + (Math.random() - 0.5) * SNOW_BOX; sVel[i] = 0.5 + Math.random() * 0.6; }
  const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.BufferAttribute(sPos, 3));
  const snow = new THREE.Points(sg, new THREE.PointsMaterial({ size: 0.2, map: dot, transparent: true, opacity: 0.85, depthWrite: false }));
  snow.frustumCulled = false; snow.visible = false; snow.name = 'big-snow'; scene.add(snow);

  // ---- 拍照 ----
  const photoCam = new THREE.PerspectiveCamera(78, PW / PH, 0.1, 400);
  photoCam.position.set(center.x, 2.2, center.z + 7.6); photoCam.lookAt(center.x, 4.2, center.z); // 在街燈圈裡面（燈串不會擋到鏡頭），廣角框住整棟屋子＋天空 photoCam.updateMatrixWorld(true);
  const insideCam = new THREE.PerspectiveCamera(80, PW / PH, 0.05, 60); insideCam.name = 'photo-cam-inside';
  let rt = null, half = false, buf = null, lut = null, lastPhoto = null, lastName = '', lastDate = '', lastPhotos = [], uploadResults = [], upTok = 0;
  const shots = [0, 1].map(() => { const c = document.createElement('canvas'); c.width = PW; c.height = PH; return c; });
  function initRT() {
    const ext = renderer.extensions; half = !!(renderer.capabilities.isWebGL2 !== false && (ext.has('EXT_color_buffer_float') || ext.has('EXT_color_buffer_half_float')));
    rt = new THREE.WebGLRenderTarget(PW, PH, { type: half ? THREE.HalfFloatType : THREE.UnsignedByteType, samples: 4, depthBuffer: true });
    buf = half ? new Uint16Array(PW * PH * 4) : new Uint8Array(PW * PH * 4);
    // render target 的輸出是線性色彩：查表轉成 sRGB（半浮點精度夠，暗部不會有色階）
    lut = new Uint8Array(half ? 65536 : 256);
    for (let i = 0; i < lut.length; i++) { const v = half ? THREE.DataUtils.fromHalfFloat(i) : i / 255; lut[i] = v > 0 ? Math.round(srgb(Math.min(1, v)) * 255) : 0; }
  }
  function render(cam, shot) { // render-to-target → 讀回 → sRGB 查表 → canvas → PNG dataURL
    const prev = renderer.getRenderTarget(), xrOn = renderer.xr.enabled;
    renderer.xr.enabled = false; // XR 中要暫時關掉，才會用拍照相機渲染
    try { renderer.setRenderTarget(rt); renderer.clear(); renderer.render(scene, cam); renderer.readRenderTargetPixels(rt, 0, 0, PW, PH, buf); }
    finally { renderer.setRenderTarget(prev); renderer.xr.enabled = xrOn; }
    const g = shot.getContext('2d'), img = g.createImageData(PW, PH), d = img.data;
    for (let y = 0; y < PH; y++) { // 上下顛倒讀回來
      let s = (PH - 1 - y) * PW * 4, o = y * PW * 4;
      for (let x = 0; x < PW; x++, s += 4, o += 4) { d[o] = lut[buf[s]]; d[o + 1] = lut[buf[s + 1]]; d[o + 2] = lut[buf[s + 2]]; d[o + 3] = 255; }
    }
    g.putImageData(img, 0, 0); return shot.toDataURL('image/png');
  }
  function takePhotos() {
    try {
      if (!rt) initRT();
      const n = new Date(), stamp = `${n.getFullYear()}${pad2(n.getMonth() + 1)}${pad2(n.getDate())}-${pad2(n.getHours())}${pad2(n.getMinutes())}${pad2(n.getSeconds())}`;
      const photos = [], was = panel.visible; panel.visible = false;
      try {
        photos.push({ name: `gingerbread-${stamp}-outside.png`, dataURL: render(photoCam, shots[0]), kind: 'outside' });
        if (inside) { // 屋內：暫時把屋內打開、大雪花藏起來，拍完全部還原
          const sv = snow.visible; let restore = null;
          try {
            restore = inside.setup(); snow.visible = false;
            inside.pose(insideCam); insideCam.updateMatrixWorld(true); scene.updateMatrixWorld(true);
            photos.push({ name: `gingerbread-${stamp}-inside.png`, dataURL: render(insideCam, shots[1]), kind: 'inside' });
          } catch (e) { console.warn('inside photo', e); }
          finally { snow.visible = sv; try { if (typeof restore === 'function') restore(); } catch (_) { /* 還原失敗也不影響 */ } }
        }
      } finally { panel.visible = was; }
      lastPhotos = photos; lastPhoto = photos[0].dataURL; lastName = photos[0].name;
      lastDate = `${n.getFullYear()}/${pad2(n.getMonth() + 1)}/${pad2(n.getDate())}`;
      drawPanel(); fillCard(); uploadAll(photos);
      return photos;
    } catch (e) { console.warn('takePhotos', e); return []; } // 拍照失敗不影響遊戲
  }
  function takePhoto() { const p = takePhotos(); return p.length ? p[0].dataURL : null; }

  // ---- 自動上傳（不 await 在每幀裡；失敗就退回瀏覽器下載）----
  function download(p) {
    try { const a = document.createElement('a'); a.href = p.dataURL; a.download = p.name; a.style.display = 'none'; document.body.appendChild(a); a.click(); setTimeout(() => a.remove(), 1000); } catch (_) { /* VR 裡下載沒反應也沒關係 */ }
  }
  async function uploadOne(p) {
    let res;
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null, to = setTimeout(() => ctl && ctl.abort(), 3000);
    try {
      const blob = await (await fetch(p.dataURL)).blob();
      const headers = { 'Content-Type': 'image/png' }, k = new URLSearchParams(location.search).get('k'); if (k) headers['X-Upload-Key'] = k;
      headers['X-Photo-Kind'] = p.kind === 'inside' ? 'indoor' : 'outdoor'; const kid = new URLSearchParams(location.search).get('kid'); if (kid) headers['X-Kid'] = encodeURIComponent(kid); // v0.3 第 12 項：server 依小朋友號碼＋屋外／屋內命名（號碼由 server 再過濾一次）
      const r = await fetch(new URL('upload', location.href), { method: 'POST', body: blob, headers, signal: ctl ? ctl.signal : undefined, cache: 'no-store' });
      if (r.status === 200) { const j = await r.json().catch(() => null); res = j && j.ok ? 'ok ' + j.file : 'bad-response'; } else res = 'http ' + r.status;
    } catch (e) { res = e && e.name === 'AbortError' ? 'timeout' : 'error ' + ((e && e.message) || e); }
    finally { clearTimeout(to); }
    if (!res.startsWith('ok')) { download(p); res += ' → download'; }
    return res;
  }
  function uploadAll(photos) {
    const tok = ++upTok; uploadResults = photos.map(() => 'pending');
    Promise.all(photos.map((p, i) => uploadOne(p).catch(() => 'error').then((r) => { if (tok === upTok) uploadResults[i] = r; return r; })))
      .then((rs) => { if (tok === upTok && onUpload) try { onUpload(rs, rs.filter((r) => r.startsWith('ok')).length); } catch (_) { /* 提示失敗不影響 */ } });
  }

  // ---- VR 的拍立得面板（糖霜相框）----
  const pc = document.createElement('canvas'); pc.width = 1280; pc.height = 1010; const pg2 = pc.getContext('2d');
  const ptex = new THREE.CanvasTexture(pc); ptex.colorSpace = THREE.SRGBColorSpace;
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(1.12, 0.8838), new THREE.MeshBasicMaterial({ map: ptex, transparent: true, fog: false, depthTest: false, depthWrite: false })); panel.visible = false; panel.name = 'photo-panel'; panel.renderOrder = 20; scene.add(panel);
  // v0.3：字太長就縮小字級，左右留邊距
  const fit = (g, text, weight, size, maxW) => { g.font = `${weight} ${size}px ${FONT}`; const w = g.measureText(text).width; if (w > maxW) g.font = `${weight} ${Math.max(18, Math.floor(size * maxW / w))}px ${FONT}`; };
  function drawPanel() {
    const g = pg2, W = pc.width, H = pc.height; g.clearRect(0, 0, W, H);
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#fff3c4'; g.strokeStyle = 'rgba(30,20,60,0.9)'; g.lineWidth = 12; g.lineJoin = 'round'; fit(g, '🎄 聖誕快樂！', 800, 84, W - 160);
    g.strokeText('🎄 聖誕快樂！', W / 2, 66); g.fillText('🎄 聖誕快樂！', W / 2, 66);
    g.fillStyle = '#fbf8f2'; g.beginPath(); g.roundRect ? g.roundRect(24, 130, W - 48, H - 150, 36) : g.rect(24, 130, W - 48, H - 150); g.fill();
    g.fillStyle = '#ffffff'; for (let x = 54; x < W - 30; x += 60) { g.beginPath(); g.arc(x, 132, 26, 0, Math.PI * 2); g.fill(); g.beginPath(); g.arc(x, H - 22, 22, 0, Math.PI * 2); g.fill(); } // 糖霜波浪邊
    g.fillStyle = '#ff8fb8'; for (let x = 84; x < W - 30; x += 120) { g.beginPath(); g.arc(x, 128, 9, 0, Math.PI * 2); g.fill(); }
    const pw = 560, ph = pw * PH / PW, LABEL = { outside: '🏠 屋外', inside: '🎄 屋內' }; // 兩張並排
    for (let i = 0; i < 2; i++) {
      const x = 54 + i * (pw + 52), p = lastPhotos[i]; g.fillStyle = '#1c2a4a'; g.fillRect(x, 172, pw, ph);
      if (p) { g.drawImage(shots[i], x, 172, pw, ph); g.fillStyle = '#a8612c'; fit(g, LABEL[p.kind] || '', 800, 34, pw - 40); g.fillText(LABEL[p.kind] || '', x + pw / 2, 172 + ph + 34); }
    }
    g.fillStyle = '#7a3b1c'; fit(g, '我的聖誕薑餅屋', 800, 50, W - 160); g.fillText('我的聖誕薑餅屋', W / 2, 172 + ph + 100); fit(g, lastDate, 700, 34, W - 160); g.fillStyle = '#a8612c'; g.fillText(lastDate, W / 2, 172 + ph + 152);
    if (replayOn) { // v0.4 第 2 項：「再玩一次」直接放在卡片裡、日期那一列下面
      const bw = 600, bh = 124, bx = W / 2 - bw / 2, by = 172 + ph + 152 + 54;
      g.fillStyle = replayHover ? '#ff8a4d' : '#ff6a2d'; g.strokeStyle = replayHover ? '#ffffff' : '#fff3c4'; g.lineWidth = 10;
      g.beginPath(); g.roundRect ? g.roundRect(bx, by, bw, bh, 62) : g.rect(bx, by, bw, bh); g.fill(); g.stroke();
      g.fillStyle = '#ffffff'; fit(g, '🔁 再玩一次', 800, 64, bw - 90); g.fillText('🔁 再玩一次', W / 2, by + bh / 2 + 3);
    }
    ptex.needsUpdate = true;
  }
  let replayOn = false, replayHover = false, onReplay = null;
  // 卡片上「再玩一次」的射線碰撞面（不可見）：位置對應 drawPanel 裡按鈕的畫素位置
  const replayHit = new THREE.Mesh(new THREE.PlaneGeometry(600 * 1.12 / 1280, 124 * 1.12 / 1280), new THREE.MeshBasicMaterial({ visible: false }));
  { const ph0 = 560 * PH / PW, cy = 172 + ph0 + 152 + 54 + 62; replayHit.position.set(0, (1010 / 2 - cy) * 1.12 / 1280, 0.004); panel.add(replayHit); }
  // ---- 桌機的照片卡片（DOM）----
  const el = document.createElement('div'); el.id = 'photoCard';
  const elTitle = document.createElement('div'); elTitle.className = 'title'; elTitle.textContent = '🎄 聖誕快樂！';
  const elRow = document.createElement('div'); elRow.style.cssText = 'display:flex;gap:10px;';
  const elFig = [0, 1].map(() => {
    const f = document.createElement('div'); f.style.cssText = 'flex:1 1 0;min-width:0;display:none;';
    const img = document.createElement('img'); img.alt = '成果照';
    const a = document.createElement('a'); a.className = 'save'; a.style.cssText = 'margin-top:8px;padding:6px 12px;font-size:17px;';
    f.append(img, a); elRow.appendChild(f); return { f, img, a };
  });
  const elCap = document.createElement('div'); elCap.className = 'cap';
  el.style.width = 'min(440px, 32vw)';
  const elReplay = document.createElement('button'); elReplay.className = 'replay'; elReplay.type = 'button'; elReplay.textContent = '🔁 再玩一次'; elReplay.style.display = 'none';
  elReplay.addEventListener('click', (e) => { e.stopPropagation(); if (onReplay) onReplay(); });
  el.append(elTitle, elRow, elCap, elReplay); (document.getElementById('hud') || document.body).appendChild(el);
  function fillCard() {
    elFig.forEach((o, i) => {
      const p = lastPhotos[i]; o.f.style.display = p ? 'block' : 'none'; if (!p) return;
      o.img.src = p.dataURL; o.img.alt = p.kind === 'inside' ? '屋內成果照' : '屋外成果照'; o.a.href = p.dataURL; o.a.download = p.name;
      o.a.textContent = p.kind === 'inside' ? '💾 屋內' : '💾 屋外';
    });
    elCap.textContent = '我的聖誕薑餅屋　' + lastDate;
  }

  return {
    // v0.4 第 2 項：卡片裡的「再玩一次」。replayBtn 給 G.button()（VR 射線／捏合），桌機是卡片裡的 DOM 按鈕
    get hasCard() { return !!lastPhoto; }, replayBtn: { mesh: replayHit, click: () => { if (onReplay) onReplay(); }, setHover(v) { if (v !== replayHover) { replayHover = v; if (replayOn) drawPanel(); } } },
    onReplay(f) { onReplay = f; }, setReplay(on) { replayOn = !!on; elReplay.style.display = on ? '' : 'none'; replayHover = false; drawPanel(); },
    photoCam, insideCam, panel, get lastPhoto() { return lastPhoto; }, get lastPhotos() { return lastPhotos; }, get uploadResults() { return uploadResults.slice(); }, takePhotos, get lastName() { return lastName; }, get running() { return running; }, takePhoto,
    start() { running = true; snow.visible = true; },
    stop() { running = false; snow.visible = false; panel.visible = false; el.classList.remove('show'); replayOn = false; elReplay.style.display = 'none'; },
    // 顯示照片：VR 面板放在玩家正前方偏右一點、略低於視線（不擋天空與屋子）：方位 yaw − 0.3、1.45 m、頭高 − 0.15 m、縮放 0.85
    //  （head = 頭的位置，yaw：0 朝 -Z）；桌機顯示 DOM 卡片（右側）
    showPhoto(head, yaw) {
      const a = yaw - 0.3; panel.position.set(head.x - Math.sin(a) * 1.45, head.y - 0.15, head.z - Math.cos(a) * 1.45); panel.rotation.set(0, a, 0); panel.scale.setScalar(0.85);
      panel.visible = renderer.xr.isPresenting; el.classList.toggle('show', !!lastPhoto);
      if (lastPhoto && document.pointerLockElement) try { document.exitPointerLock(); } catch (_) { /* 沒鎖定就算了 */ }
    },
    update(dt) {
      if (!running) return;
      panel.visible = panel.visible || (renderer.xr.isPresenting && !!lastPhoto && el.classList.contains('show'));
      for (let i = 0; i < NSNOW; i++) { const o = i * 3; sPos[o + 1] -= sVel[i] * dt; sPos[o] += Math.sin(sPos[o + 1] * 0.7 + i) * 0.15 * dt; if (sPos[o + 1] < 0) sPos[o + 1] += SNOW_H; }
      sg.attributes.position.needsUpdate = true;
    },
  };
}
