// 依 Quest 遊玩邊界縮放（v0.2 項目 6）。
// 小朋友家裡可能只有 2×2 m：讀 bounded-floor 的 boundsGeometry（或 ?space=2x2 手動指定），算出等比例係數
// k = clamp(min(w/3, d/3), 0.6, 1)。xr.js 的 placeAt / onSessionStart 會用 rig.scale = 1/k，並把「邊界中心」對到每個階段的遊玩中心。
// 這裡不呼叫 setReferenceSpaceType：three 的 reference space 一直是 local-floor，bounded-floor 只拿來讀多邊形。
// 座標：邊界多邊形存在 local-floor「實體」公尺座標（= rig 的區域座標，所以 camera.position 可以直接比）。
import * as THREE from 'three';
import { say } from './audio.js';

const NEED = { w: 3.0, d: 3.0 };          // 可走動的核心區（公尺）
const K_MIN = 0.6, DEFAULT = 2.5, MAX_PTS = 64;
const NEAR = 0.35, RESET = 0.6, WALL_H = 2; // 靠近提示距離、提示重置距離、圍牆高度
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function parseSpace(str) { // '2x2'、'2.5x2' → [w, d]；格式不對回傳 null
  const m = /^(\d+(?:\.\d+)?)[x×*,](\d+(?:\.\d+)?)$/i.exec(str || ''); if (!m) return null;
  const w = +m[1], d = +m[2]; return w > 0 && d > 0 ? [w, d] : null;
}

export function createPlaySpace({ renderer, rig, camera, hud }) {
  // raw = bounded-floor 座標的多邊形；pts = 轉到 local-floor 之後（x, z 交錯）。都預先配置，之後不再配置新物件
  const raw = new Float32Array(MAX_PTS * 2), pts = new Float32Array(MAX_PTS * 2), poly = new Float32Array(MAX_PTS * 2);
  let nRaw = 0, n = 0, nPoly = 0;
  const xf = [1, 0, 0, 0, 1, 0];           // bounded → local-floor 的 2D 仿射：x' = a·x + b·z + tx；z' = c·x + d·z + tz
  const size = { w: DEFAULT, d: DEFAULT }, center = { x: 0, z: 0 }, manual = { on: false, w: 0, d: 0 };
  let source = 'default', k = 1, session = null, boundedSpace = null, baseSpace = null;
  let needXf = false, xfTries = 0, near = false, dist = Infinity, hinted = false, opacity = 0, edge = -1;

  // ---------- 圍牆：一片 1×1 的平面（x、y 都是 0~1），每幀擺到最近的那段邊上；格線用 shader 畫（每 0.25 m 一條）----------
  const mat = new THREE.ShaderMaterial({
    uniforms: { uSize: { value: new THREE.Vector2(1, WALL_H) }, uHead: { value: new THREE.Vector2(0, 1.2) }, uOpacity: { value: 0 }, uColor: { value: new THREE.Color(0x4ff0ff) } },
    vertexShader: 'uniform vec2 uSize; varying vec2 vM; void main() { vM = uv * uSize; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: [
      'uniform vec2 uHead; uniform float uOpacity; uniform vec3 uColor; varying vec2 vM;',
      'void main() {',
      '  vec2 c = vM / 0.25, g = abs(fract(c - 0.5) - 0.5) / max(fwidth(c), vec2(1e-5));', // 到最近格線的距離（像素）
      '  float line = 1.0 - smoothstep(0.6, 2.0, min(g.x, g.y));',
      '  float fall = 1.0 - smoothstep(0.35, 1.5, distance(vM, uHead));',                 // 以頭的投影點為中心往外淡出
      '  float a = uOpacity * fall * (0.1 + 0.7 * line); if (a < 0.004) discard;',
      '  gl_FragColor = vec4(uColor, a);',
      '}'].join('\n'),
    transparent: true, depthTest: true, depthWrite: false, side: THREE.DoubleSide, fog: false, toneMapped: false,
  });
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).translate(0.5, 0.5, 0), mat);
  wall.name = 'playspaceWall'; wall.visible = false; wall.frustumCulled = false; wall.renderOrder = 15; rig.add(wall); // 掛在 rig 底下：跟著 rig 的位置／縮放

  // ---------- 多邊形與縮放 ----------
  function rect(arr, cx, cz, w, d) { arr[0] = cx - w / 2; arr[1] = cz - d / 2; arr[2] = cx + w / 2; arr[3] = cz - d / 2; arr[4] = cx + w / 2; arr[5] = cz + d / 2; arr[6] = cx - w / 2; arr[7] = cz + d / 2; return 4; }
  // 重算 size / source / k / center / pts；有變化就通知 api.onChange（main.js 接到後重新擺放玩家）
  function recompute(notify = true) {
    let minX = 0, maxX = 0, minZ = 0, maxZ = 0;
    if (nRaw >= 3) {
      minX = maxX = raw[0]; minZ = maxZ = raw[1];
      for (let i = 1; i < nRaw; i++) { const x = raw[i * 2], z = raw[i * 2 + 1]; if (x < minX) minX = x; if (x > maxX) maxX = x; if (z < minZ) minZ = z; if (z > maxZ) maxZ = z; }
    }
    const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2; // bounded 座標的邊界中心（沒有邊界 = 原點）
    if (manual.on) { source = 'manual'; size.w = manual.w; size.d = manual.d; nPoly = rect(poly, cx, cz, size.w, size.d); }
    else if (nRaw >= 3) { source = 'bounds'; size.w = maxX - minX; size.d = maxZ - minZ; poly.set(raw.subarray(0, nRaw * 2)); nPoly = nRaw; }
    else { source = 'default'; size.w = DEFAULT; size.d = DEFAULT; nPoly = rect(poly, 0, 0, DEFAULT, DEFAULT); }
    k = clamp(Math.min(size.w / NEED.w, size.d / NEED.d), K_MIN, 1);
    for (let i = 0; i < nPoly; i++) { const x = poly[i * 2], z = poly[i * 2 + 1]; pts[i * 2] = xf[0] * x + xf[1] * z + xf[2]; pts[i * 2 + 1] = xf[3] * x + xf[4] * z + xf[5]; }
    n = nPoly; center.x = xf[0] * cx + xf[1] * cz + xf[2]; center.z = xf[3] * cx + xf[4] * cz + xf[5];
    edge = -1;
    if (notify && api.onChange) api.onChange();
  }
  // 某一幀取 bounded-floor 相對 local-floor 的變換；取不到 pose 就假設兩者原點相同
  function updateXform(frame) {
    let m = null; baseSpace = renderer.xr.getReferenceSpace();
    try { const pose = boundedSpace && baseSpace && frame ? frame.getPose(boundedSpace, baseSpace) : null; if (pose) m = pose.transform.matrix; } catch (_) { /* 當成取不到 */ }
    if (!m && boundedSpace && ++xfTries < 30) return;     // 剛開始幾幀可能還沒有 pose：多試幾幀
    if (m) { xf[0] = m[0]; xf[1] = m[8]; xf[2] = m[12]; xf[3] = m[2]; xf[4] = m[10]; xf[5] = m[14]; }
    else { xf[0] = 1; xf[1] = 0; xf[2] = 0; xf[3] = 0; xf[4] = 1; xf[5] = 0; }
    needXf = false; recompute();
  }
  const onReset = () => { needXf = true; xfTries = 0; }; // 使用者重新定位（recenter）或邊界改變：下一幀重算

  function readBounds(space) {
    const g = space.boundsGeometry; nRaw = 0;
    if (g) for (let i = 0; i < g.length && nRaw < MAX_PTS; i++) { raw[nRaw * 2] = g[i].x; raw[nRaw * 2 + 1] = g[i].z; nRaw++; }
    if (nRaw < 3) nRaw = 0;
  }

  // ---------- 每幀：頭到邊界的最近距離 ----------
  // 回傳最近距離（頭在多邊形外面 = 0），順便記下最近的邊 edge 與頭在那條邊上的投影位置 along（公尺）
  let along = 0;
  function nearest(px, pz) {
    let best = Infinity, inside = false; edge = -1;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const ax = pts[j * 2], az = pts[j * 2 + 1], bx = pts[i * 2], bz = pts[i * 2 + 1], dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
      const t = l2 > 1e-8 ? clamp(((px - ax) * dx + (pz - az) * dz) / l2, 0, 1) : 0, ex = ax + dx * t - px, ez = az + dz * t - pz, d2 = ex * ex + ez * ez;
      if (d2 < best) { best = d2; edge = j; along = t * Math.sqrt(l2); }
      if ((az > pz) !== (bz > pz) && px < ax + (dx * (pz - az)) / dz) inside = !inside; // 射線法判斷在不在多邊形裡
    }
    return inside ? Math.sqrt(best) : 0;
  }
  function placeWall() {
    const j = edge, i = (edge + 1) % n, ax = pts[j * 2], az = pts[j * 2 + 1], dx = pts[i * 2] - ax, dz = pts[i * 2 + 1] - az, len = Math.hypot(dx, dz);
    wall.position.set(ax, 0, az); wall.rotation.y = Math.atan2(-dz, dx); wall.scale.set(len, WALL_H, 1);
    mat.uniforms.uSize.value.set(len, WALL_H); mat.uniforms.uHead.value.set(along, clamp(camera.position.y, 0.3, WALL_H - 0.2));
  }

  const api = {
    size, center, onChange: null, // onChange：尺寸／中心改變時呼叫（由 main.js 設定）
    get source() { return source; },
    get scale() { return k; },           // 世界看起來的比例（0.6~1）
    get rigScale() { return 1 / k; },    // rig.scale 要用的值（xr.js 只在 XR 中套用，桌機恆為 1）
    get near() { return near; },
    get wall() { return wall; },
    // 進入 VR：試著要 bounded-floor；不支援／沒設定邊界就用預設 2.5×2.5（或手動大小）
    onSessionStart(s) {
      session = s; boundedSpace = null; nRaw = 0; needXf = false; xfTries = 0; near = false; hinted = false; opacity = 0; wall.visible = false;
      xf[0] = 1; xf[1] = 0; xf[2] = 0; xf[3] = 0; xf[4] = 1; xf[5] = 0; recompute(false);
      if (!s || !s.requestReferenceSpace) return;
      baseSpace = renderer.xr.getReferenceSpace(); if (baseSpace && baseSpace.addEventListener) baseSpace.addEventListener('reset', onReset);
      s.requestReferenceSpace('bounded-floor').then((space) => {
        if (session !== s) return; // session 已經結束或換了
        boundedSpace = space; readBounds(space); space.addEventListener('reset', () => { if (boundedSpace === space) { readBounds(space); onReset(); } });
        needXf = true; xfTries = 0;
      }).catch(() => { /* 裝置不支援 bounded-floor：維持預設大小 */ });
    },
    onSessionEnd() { if (baseSpace && baseSpace.removeEventListener) baseSpace.removeEventListener('reset', onReset); session = null; boundedSpace = null; baseSpace = null; nRaw = 0; near = false; opacity = 0; wall.visible = false; recompute(false); },
    // XR 主迴圈每幀呼叫（frame 可以是 null）。預設大小（不知道真正的邊界在哪）不顯示圍牆，避免假警告
    update(frame, dt) {
      if (needXf) updateXform(frame);
      if (source === 'default' || n < 3) { near = false; dist = Infinity; if (wall.visible) { wall.visible = false; opacity = 0; } return; }
      dist = nearest(camera.position.x, camera.position.z); near = dist < NEAR; // camera.position = rig 區域座標 = local-floor 實體座標
      if (near && !hinted) { hinted = true; hud.showHint('🧱', '小心！快到邊界了', { silent: true, duration: 1.5 }); try { say('小心！快到邊界了', { hint: false }); } catch (_) { /* 沒聲音也沒關係 */ } }
      else if (dist > RESET) hinted = false;
      const target = clamp((NEAR - dist) / 0.2, 0, 1); opacity += (target - opacity) * Math.min(1, dt * 8); // 隨距離平滑淡入淡出，不閃爍
      if (opacity > 0.01 && edge >= 0) { placeWall(); mat.uniforms.uOpacity.value = opacity * 0.85; wall.visible = true; } else wall.visible = false;
    },
    // 手動大小（公尺）；不給或給 0 = 回到自動偵測
    setManual(w, d) {
      if (w > 0 && d > 0) { manual.on = true; manual.w = clamp(+w, 1, 12); manual.d = clamp(+d, 1, 12); } else manual.on = false;
      recompute(); return api.debugInfo();
    },
    debugInfo() { return { size: { w: +size.w.toFixed(3), d: +size.d.toFixed(3) }, source, scale: +k.toFixed(4), rigScale: +(rig.scale.x).toFixed(4), near, dist: Number.isFinite(dist) ? +dist.toFixed(3) : null, center: { x: +center.x.toFixed(3), z: +center.z.toFixed(3) }, points: n }; },
  };
  const q = parseSpace(new URLSearchParams(location.search).get('space'));
  if (q) { manual.on = true; manual.w = clamp(q[0], 1, 12); manual.d = clamp(q[1], 1, 12); }
  recompute(false);
  return api;
}
