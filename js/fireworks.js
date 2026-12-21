// v0.4 結尾的真實感煙火（GPU 粒子）。
//  火花：一個 THREE.Points（ShaderMaterial）。每顆粒子的狀態全部在頂點 shader 用 uTime 算（CPU 每幀不迭代粒子）：
//   position＝出生位置、aV＝初速(xyz)＋阻力 k(w)、aT＝出生時間／壽命／大小／種類（0 火箭與尾焰、1 球形火花、2 閃爍尾巴 glitter）、
//   aCol＝顏色、aX＝重力倍率／閃爍相位。
//   位置＝p0 + v·(1−e^(−kΔt))/k − 重力·(Δt − (1−e^(−kΔt))/k)/k（線性阻力的解析解：火花很快減速，最後以終端速度慢慢往下飄）。
//   亮度＝淡入 0.05 s，之後 (1−Δt/life)^1.6；glitter 再乘 sin(uTime·40＋相位) 的 step（一閃一閃）。剛出生時偏白熱。
//  粒子池＝環狀緩衝 12,000 顆；每次發射只上傳新的那一段（BufferAttribute.addUpdateRange）。同時存活上限 7,000 顆。
//  爆開瞬間的天空閃光：另一個小小的 instanced 四邊形 mesh（最多 24 片，0.35 秒）。不用大顆 GL_POINTS：Quest 上點的中心
//   一出畫面整顆就消失、點大小也有上限（glow.js 開頭的說明）。所以整組煙火是 2 個 draw call。
//  爆開時脈衝式提高月光（DirectionalLight）與半球光的強度並染成煙火色，stop() 一定精確還原；不新增任何 THREE.Light。
import * as THREE from 'three';
import { sayId } from './audio.js';

const PULSE_MAX = 2.0; // v0.4.1：屋頂照亮的光脈衝峰值（v0.4 是 +1.2，這版 +2.0；每發 0.95～1.4 × 大小）
// v0.5：火花加拖尾（每顆主火花後面跟 TRAIL_N 顆延遲出生的影子，走同一條軌跡 → 看起來是一條條光痕），粒子池放大
const POOL = 26000, MAX_ALIVE = 20000, FLASH_N = 24, FLASH_LIFE = 0.4, NB = 100, TRAIL_N = 2, TRAIL_DT = 0.045;
const COL = { red: [1, 0.16, 0.1], gold: [1, 0.68, 0.22], green: [0.22, 1, 0.32], violet: [0.55, 0.36, 1], pink: [1, 0.4, 0.7], white: [1, 0.94, 0.86], orange: [1, 0.42, 0.08] };
const NAMES = Object.keys(COL);
const rnd = (a, b) => a + Math.random() * (b - a), pick = (a) => a[Math.floor(Math.random() * a.length)];

const VS = /* glsl */`
uniform float uTime;
uniform float uViewH;
attribute vec4 aV;
attribute vec4 aT;
attribute vec3 aCol;
attribute vec2 aX;
varying vec3 vCol;
void main() {
  float dt = uTime - aT.x;
  if (dt < 0.0 || dt > aT.y) { gl_Position = vec4(0.0, 0.0, -2.0, 1.0); gl_PointSize = 0.0; vCol = vec3(0.0); return; }
  float k = max(aV.w, 0.02), f = (1.0 - exp(-k * dt)) / k;
  vec3 p = position + aV.xyz * f;
  p.y -= 9.8 * aX.x * (dt - f) / k;
  float a = smoothstep(0.0, 0.05, dt) * pow(1.0 - dt / aT.y, 1.6);
  if (aT.w > 1.5) a *= 0.2 + 0.8 * step(0.0, sin(uTime * 40.0 + aX.y));
  vCol = mix(aCol, vec3(1.0, 0.93, 0.8) * 1.5, 0.6 * (1.0 - smoothstep(0.0, 0.3, dt))) * a;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float px = aT.z * (0.55 + 0.45 * a) * projectionMatrix[1][1] * uViewH * 0.5 / max(0.1, -mv.z);
  vCol *= min(1.0, px * px);                    // 比 1 像素還小的就變暗（不會閃爍成一顆顆亮點）
  gl_PointSize = clamp(px, 1.0, 64.0);
}`;
const FS = /* glsl */`
varying vec3 vCol;
void main() {
  vec2 d = gl_PointCoord - 0.5; float r2 = dot(d, d) * 4.0;
  if (r2 > 1.0) discard;
  gl_FragColor = vec4(vCol * exp(-r2 * 4.0) + vec3(exp(-r2 * 26.0)) * dot(vCol, vec3(0.33)) * 0.8, 1.0);
  #include <colorspace_fragment>
}`;
const FVS = /* glsl */`
uniform float uTime;
attribute vec3 aP;
attribute vec2 aF;
attribute vec3 aC;
varying vec2 vUv;
varying vec3 vCol;
void main() {
  float dt = uTime - aF.x, a = (dt < 0.0 || dt > ${FLASH_LIFE.toFixed(2)}) ? 0.0 : smoothstep(0.0, 0.03, dt) * pow(1.0 - dt / ${FLASH_LIFE.toFixed(2)}, 2.0);
  vUv = position.xy + 0.5; vCol = aC * a * 0.4;
  vec4 mv = modelViewMatrix * vec4(aP, 1.0);
  mv.xy += position.xy * aF.y * step(0.0001, a);
  gl_Position = projectionMatrix * mv;
}`;
const FFS = /* glsl */`
varying vec2 vUv;
varying vec3 vCol;
void main() {
  float r = length(vUv - 0.5) * 2.0;
  gl_FragColor = vec4(vCol * exp(-r * r * 4.0) * max(0.0, 1.0 - r), 1.0);
  #include <colorspace_fragment>
}`;

/** createFireworks({ scene, camera, lights: { hemi, moon, warm }, town, sfx, fast })
 *  → { group, start({ duration }), stop(), update(dt, t), simulate(sec, dt), onFirstBurst(cb), active, stats } */
export function createFireworks({ scene, camera, lights = {}, town = null, sfx = null, fast = false }) {
  const group = new THREE.Group(); group.name = 'fireworks'; group.visible = false; scene.add(group);
  // ---- 火花粒子池 ----
  const P0 = new Float32Array(POOL * 3), V = new Float32Array(POOL * 4), T = new Float32Array(POOL * 4), C = new Float32Array(POOL * 3), X = new Float32Array(POOL * 2);
  const geo = new THREE.BufferGeometry(), mk = (a, n) => new THREE.BufferAttribute(a, n).setUsage(THREE.DynamicDrawUsage);
  const attrs = [['position', P0, 3], ['aV', V, 4], ['aT', T, 4], ['aCol', C, 3], ['aX', X, 2]].map(([n, a, s]) => { const b = mk(a, s); geo.setAttribute(n, b); return b; });
  const uTime = { value: 0 }, uViewH = { value: 1000 };
  const mat = new THREE.ShaderMaterial({ uniforms: { uTime, uViewH }, vertexShader: VS, fragmentShader: FS, transparent: true, depthWrite: false, depthTest: true, blending: THREE.AdditiveBlending, fog: false, toneMapped: false });
  const points = new THREE.Points(geo, mat); points.name = 'fireworks-sparks'; points.frustumCulled = false; points.renderOrder = 4; points.raycast = () => {};
  const _vp = new THREE.Vector4();
  points.onBeforeRender = (r) => { r.getCurrentViewport(_vp); if (_vp.w > 0 && _vp.w !== uViewH.value) { uViewH.value = _vp.w; mat.uniformsNeedUpdate = true; } }; // VR 每隻眼睛的實際像素高
  group.add(points);
  // ---- 爆開閃光（instanced 四邊形）----
  const FP = new Float32Array(FLASH_N * 3), FF = new Float32Array(FLASH_N * 2), FC = new Float32Array(FLASH_N * 3);
  const fgeo = new THREE.InstancedBufferGeometry(), quad = new THREE.PlaneGeometry(1, 1);
  fgeo.index = quad.index; fgeo.setAttribute('position', quad.attributes.position);
  const fattrs = [['aP', FP, 3], ['aF', FF, 2], ['aC', FC, 3]].map(([n, a, s]) => { const b = new THREE.InstancedBufferAttribute(a, s).setUsage(THREE.DynamicDrawUsage); fgeo.setAttribute(n, b); return b; });
  fgeo.instanceCount = FLASH_N;
  const flash = new THREE.Mesh(fgeo, new THREE.ShaderMaterial({ uniforms: { uTime }, vertexShader: FVS, fragmentShader: FFS, transparent: true, depthWrite: false, depthTest: true, blending: THREE.AdditiveBlending, fog: false, toneMapped: false }));
  flash.name = 'fireworks-flash'; flash.frustumCulled = false; flash.renderOrder = 3; flash.raycast = () => {}; group.add(flash);

  // ---- 狀態 ----
  let head = 0, dStart = -1, dCount = 0, fHead = 0, ft = 0, running = false, active = false, endT = Infinity, lastBurst = -1;
  let alive = 0, maxAlive = 0, bursts = 0, pb = 0, sched = [], si = 0, firstCbs = [], firstDone = false, voiced = false;
  const buckets = new Int32Array(NB), rockets = [], pulses = [];
  const origin = new THREE.Vector3(); let yaw0 = 0;
  const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _r = new THREE.Vector3(), _up = new THREE.Vector3(), _cc = new THREE.Color();

  function resetPool() {
    for (let i = 0; i < POOL; i++) { T[i * 4] = -1e4; T[i * 4 + 1] = 0; }
    for (const a of attrs) { a.clearUpdateRanges(); a.needsUpdate = true; }
    FF.fill(0); for (let i = 0; i < FLASH_N; i++) FF[i * 2] = -1e4; for (const a of fattrs) a.needsUpdate = true;
    head = 0; dStart = -1; dCount = 0; fHead = 0; alive = 0; buckets.fill(0); pb = 0;
  }
  // 寫一顆粒子到環狀緩衝（t0 可以是這一幀之內的過去時間，GPU 算出來的位置還是對的）
  function emit(px, py, pz, vx, vy, vz, k, t0, life, size, kind, c, gs, ph = Math.random() * 6.283) {
    const i = head; head = (head + 1) % POOL; if (dStart < 0) dStart = i; dCount++;
    P0[i * 3] = px; P0[i * 3 + 1] = py; P0[i * 3 + 2] = pz;
    V[i * 4] = vx; V[i * 4 + 1] = vy; V[i * 4 + 2] = vz; V[i * 4 + 3] = k;
    T[i * 4] = t0; T[i * 4 + 1] = life; T[i * 4 + 2] = kind ? size * SZ : size; T[i * 4 + 3] = kind;
    C[i * 3] = c[0]; C[i * 3 + 1] = c[1]; C[i * 3 + 2] = c[2]; X[i * 2] = gs; X[i * 2 + 1] = ph;
    alive++; buckets[Math.floor((t0 + life) * 10) % NB]++;
  }
  // v0.5：主火花＋拖尾影子（延遲出生、同一條路徑、越後面越暗越小）。解析解的位置只跟 dt 有關，所以影子剛好落在主火花走過的地方
  const _tc = [0, 0, 0];
  function spark(px, py, pz, vx, vy, vz, k, t0, life, size, kind, c, gs) {
    const ph = Math.random() * 6.283;
    emit(px, py, pz, vx, vy, vz, k, t0, life, size, kind, c, gs, ph);
    for (let j = 1; j <= TRAIL_N; j++) {
      const f = j === 1 ? 0.55 : 0.28; _tc[0] = c[0] * f; _tc[1] = c[1] * f; _tc[2] = c[2] * f;
      emit(px, py, pz, vx, vy, vz, k, t0 + j * TRAIL_DT, life * (1 - 0.12 * j), size * (1 - 0.22 * j), kind, _tc, gs, ph);
    }
  }
  function flush() { // 只上傳這一幀新寫的那一段（環狀繞回時分兩段）
    if (dCount <= 0) return;
    const segs = dCount >= POOL ? [[0, POOL]] : dStart + dCount <= POOL ? [[dStart, dCount]] : [[dStart, POOL - dStart], [0, dCount - (POOL - dStart)]];
    for (const a of attrs) { for (const [s, n] of segs) a.addUpdateRange(s * a.itemSize, n * a.itemSize); a.needsUpdate = true; }
    dStart = -1; dCount = 0;
  }
  const room = (n) => alive + n <= MAX_ALIVE;
  const panOf = (p) => { camera.getWorldPosition(_a); camera.getWorldDirection(_b); _r.set(-_b.z, 0, _b.x).normalize(); _b.copy(p).sub(_a); const d = _b.length(); return { d, pan: d > 0 ? _r.dot(_b) / d : 0 }; };

  // ---- 火箭：y(s) = H·(1−(1−s)²)，s = t/T（一開始最快、到頂速度 0）；初速 = 2H/T ≈ 55～70 m/s ----
  const SZ = 1.3; // 火花半徑變大後粒子也放大一點（kind 1、2；火箭不變），免得變稀
  const CNT = 1.35; // 半徑放大後粒子數 ×1.35（面積變大，免得太稀）；不影響三角形（Points）
  const RS = 1.75, EL_MIN = 24, AZ_MAX = 45; // v0.4.1：爆開半徑 ×1.75；爆點仰角 25～45°；水平方位 ±60°（以玩家「放的當下」的頭朝向為準）
  let lastYaw = 0;
  function headYaw() { camera.getWorldDirection(_b); if (_b.x * _b.x + _b.z * _b.z > 0.04) lastYaw = Math.atan2(-_b.x, -_b.z); return lastYaw; }
  function launch(e) {
    camera.getWorldPosition(origin); const yaw = headYaw();
    // 正前方是那棟放大的薑餅屋（屋頂約擋到仰角 37°）：75% 放在左右兩側（偏離正前方 15～60°，仰角 25～45°），25% 放在屋頂正上方（偏 ±15°，仰角 38～45°），都在 ±60° 以內
    // v0.5：更集中在視野裡：40% 在屋頂正上方（±18°、仰角 40～48°），其他在左右 18～AZ_MAX°、仰角 24～42°（原本 ±60°，常常跑到視野邊緣外）
    const center = Math.random() < 0.4, off = center ? rnd(-18, 18) : (Math.random() < 0.5 ? -1 : 1) * rnd(18, AZ_MAX);
    const az = yaw + off * Math.PI / 180, dist = rnd(32, 50), el = (center ? rnd(40, 48) : rnd(EL_MIN, 42)) * Math.PI / 180;
    const x = origin.x - Math.sin(az) * dist, z = origin.z - Math.cos(az) * dist, H = origin.y + dist * Math.tan(el), Tf = Math.max(1.0, H / rnd(32, 42)); // H = 爆點高度（仰角是從頭看爆點的角度）；火箭初速 2H/Tf ≈ 65～85 m/s
    rockets.push({ t0: e.t, T: Tf, H, x, z, dx: rnd(-3, 3), dz: rnd(-3, 3), next: e.t, e });
    const s = panOf(_a.set(x, 0, z)); try { sfx && sfx.fireworkLaunch && sfx.fireworkLaunch(s.d, s.pan); } catch (_) { /* 沒聲音也沒關係 */ }
    if (!voiced) { voiced = true; sayId('fireworks', { hint: false }).catch(() => {}); } // manifest 沒有這個 id 就安靜略過
  }
  const HEAD_C = [1, 0.9, 0.7], TRAIL_C = [1, 0.62, 0.28];
  function stepRocket(r) { // 每 0.02 秒：火箭頭一顆大亮點＋3 顆尾焰
    const end = r.t0 + r.T;
    while (r.next <= Math.min(ft, end)) {
      const s = (r.next - r.t0) / r.T, y = r.H * (1 - (1 - s) * (1 - s)), vy = 2 * r.H * (1 - s) / r.T, x = r.x + r.dx * s, z = r.z + r.dz * s;
      if (room(4)) {
        emit(x, y, z, 0, 0, 0, 1, r.next, 0.06, 0.9, 0, HEAD_C, 0);
        for (let j = 0; j < 3; j++) emit(x, y, z, rnd(-1.2, 1.2), -vy * 0.04 + rnd(-1, 0.6), rnd(-1.2, 1.2), 2.5, r.next, rnd(0.5, 0.9), 0.4, 0, TRAIL_C, 0.35);
      }
      r.next += 0.02;
    }
    if (ft >= end) { burst(r.x + r.dx, r.H, r.z + r.dz, r.e, end); return false; }
    return true;
  }

  // ---- 爆開 ----
  function sphereDir(o) { const u = Math.random() * 2 - 1, a = Math.random() * 6.283, q = Math.sqrt(1 - u * u); o.set(q * Math.cos(a), u, q * Math.sin(a)); return o; }
  function burst(x, y, z, e, t0) {
    const big = e.big || 1, st = e.style, c1 = COL[e.c1], c2 = COL[e.c2], d = _up;
    const want = { sphere: 320, chrys: 640, willow: 420, double: 330, heart: 150, ring: 200 }[st] * big * CNT * (1 + TRAIL_N);
    let k = Math.min(1, (MAX_ALIVE - alive) / want); if (k < 0.3) return; // 太多了：這一發不放（不會出聲）
    const life = rnd(1.8, 3.2), sp = rnd(14, 22) * Math.sqrt(big) * RS;
    if (st === 'sphere' || st === 'double' || st === 'chrys') {
      const n = Math.round((st === 'chrys' ? rnd(150, 185) : st === 'double' ? 200 : rnd(220, 320)) * big * CNT * k);
      for (let i = 0; i < n; i++) {
        sphereDir(d); const s = sp * rnd(0.92, 1.04), L = life * rnd(0.85, 1.1), c = st === 'sphere' && e.c2 !== e.c1 && i % 4 === 0 ? c2 : c1;
        spark(x, y, z, d.x * s, d.y * s, d.z * s, 1.6, t0, L, 0.6 * big, 1, c, 0.55);
        if (st === 'chrys') { const m = 2 + (i & 1); for (let j = 0; j < m; j++) { const s2 = s * rnd(0.5, 0.9); emit(x, y, z, d.x * s2, d.y * s2, d.z * s2, 1.9, t0 + rnd(0.05, 0.25), L * rnd(0.9, 1.15), 0.32, 2, COL.white, 0.7); } }
      }
      if (st === 'double') { const n2 = Math.round(110 * big * CNT * k); for (let i = 0; i < n2; i++) { sphereDir(d); const s = sp * 0.5 * rnd(0.9, 1.05); spark(x, y, z, d.x * s, d.y * s, d.z * s, 1.6, t0 + 0.04, life * 0.85, 0.52, 1, c2, 0.5); } }
    } else if (st === 'willow') { // 柳枝：慢、長壽命、金色、往下垂（重力倍率 1）＋金色 glitter
      const n = Math.round(rnd(170, 210) * big * CNT * k);
      for (let i = 0; i < n; i++) {
        sphereDir(d); const s = rnd(9, 13) * Math.sqrt(big) * RS, L = rnd(3.2, 3.8);
        spark(x, y, z, d.x * s, d.y * s + 2, d.z * s, 0.9, t0, L, 0.55 * big, 1, COL.gold, 1.0);
        emit(x, y, z, d.x * s * 0.8, d.y * s * 0.8 + 2, d.z * s * 0.8, 1.0, t0 + rnd(0.1, 0.4), L * 0.9, 0.3, 2, [1, 0.8, 0.45], 1.0);
      }
    } else if (st === 'ring') { // v0.5 圓環：大致面向玩家、隨機傾斜的一圈＋中心一小團白色閃光
      camera.getWorldPosition(_a); _r.set(x - _a.x, 0, z - _a.z).normalize(); // 環的法線 ≈ 玩家 → 爆點
      const nrm = _a.copy(_r).applyAxisAngle(_b.set(0, 1, 0), rnd(-0.5, 0.5)); nrm.y = rnd(-0.6, 0.6); nrm.normalize();
      const u = _r.set(0, 1, 0).cross(nrm).normalize(), v = _b.copy(nrm).cross(u).normalize();
      const n = Math.round(130 * big * CNT * k), s0 = sp * 0.95;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * 6.283, ca = Math.cos(a), sa = Math.sin(a), s = s0 * rnd(0.97, 1.03);
        spark(x, y, z, (u.x * ca + v.x * sa) * s, (u.y * ca + v.y * sa) * s, (u.z * ca + v.z * sa) * s, 1.6, t0, life, 0.62 * big, 1, i % 2 ? c1 : c2, 0.35);
      }
      for (let i = 0; i < 40 * k; i++) { sphereDir(d); const s = sp * rnd(0.15, 0.35); emit(x, y, z, d.x * s, d.y * s, d.z * s, 2.2, t0 + rnd(0.05, 0.3), life * 0.8, 0.3, 2, COL.white, 0.6); }
    } else { // 心形：在面向玩家的直立平面上
      camera.getWorldPosition(_a); _r.set(x - _a.x, 0, z - _a.z).normalize(); _r.set(_r.z, 0, -_r.x); // 右方向
      const n = Math.round(150 * big * CNT * k);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * 6.283, hx = 16 * Math.pow(Math.sin(a), 3) / 17, hy = (13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a)) / 17, s = 17 * RS * rnd(0.97, 1.03);
        spark(x, y, z, _r.x * hx * s + rnd(-0.6, 0.6), hy * s, _r.z * hx * s + rnd(-0.6, 0.6), 1.6, t0, life, 0.6, 1, i % 3 ? c1 : c2, 0.25);
      }
    }
    bursts++; lastBurst = t0;
    // 天空閃一下
    const fi = fHead; fHead = (fHead + 1) % FLASH_N; FP.set([x, y, z], fi * 3); FF[fi * 2] = t0; FF[fi * 2 + 1] = rnd(25, 40) * Math.min(1.3, big) * 1.3; FC.set(c1, fi * 3); /* 閃光四邊形只放大 1.3 倍（再大整片天空會變白） */
    for (const a of fattrs) a.needsUpdate = true;
    pulses.push({ t0, peak: Math.min(PULSE_MAX, rnd(0.95, 1.4) * big), c: c1 });
    const s = panOf(_a.set(x, y, z)); try { sfx && sfx.fireworkBoom && sfx.fireworkBoom(s.d, big * (st === 'willow' ? 1.1 : 1), s.pan); } catch (_) { /* 略過 */ }
    if (!firstDone) { firstDone = true; for (const f of firstCbs) try { f(); } catch (err) { console.warn('onFirstBurst', err); } }
  }

  // ---- 燈光脈衝：0.08 秒升到峰值、之後指數衰減（時間常數 0.18 秒，約 0.5 秒後幾乎看不出來）；多發取 max，夾在 +1.2 ----
  const { hemi = null, moon = null } = lights; let base = null, lit = false, curAdd = 0;
  const tint = new THREE.Color();
  function applyLights() {
    let add = 0, best = null;
    for (let i = pulses.length - 1; i >= 0; i--) {
      const p = pulses[i], a = ft - p.t0; if (a > 1.5) { pulses.splice(i, 1); continue; } if (a < 0) continue;
      const v = p.peak * (a < 0.08 ? a / 0.08 : Math.exp(-(a - 0.08) / 0.18)); if (v > add) { add = v; best = p; }
    }
    add = Math.min(PULSE_MAX, add); curAdd = add;
    if (!base) return;
    if (add < 0.004) { if (lit) restoreLights(); return; }
    lit = true; tint.setRGB(best.c[0], best.c[1], best.c[2]);
    for (const [L, b] of [[moon, base.moon], [hemi, base.hemi]]) {
      if (!L) continue; const I = b.i + add; // 顏色＝(原色×原強度＋煙火色×增加量)／總強度
      L.intensity = I; _cc.copy(b.c).multiplyScalar(b.i); _cc.r += tint.r * add; _cc.g += tint.g * add; _cc.b += tint.b * add; L.color.copy(_cc.multiplyScalar(1 / Math.max(1e-4, I)));
    }
  }
  function restoreLights() {
    if (!base) return;
    if (moon) { moon.color.copy(base.moon.c); moon.intensity = base.moon.i; } if (hemi) { hemi.color.copy(base.hemi.c); hemi.intensity = base.hemi.i; }
    lit = false; curAdd = 0;
  }

  // ---- 節奏：t=0 一發；之後每 0.9～1.4 秒一發（偶爾 2 連發）；duration−3.2 秒起「最後一波大合放」約 3 秒 10～14 發 ----
  function makeSchedule(duration) {
    const S = [], st = () => { const r = Math.random(); return r < 0.28 ? 'sphere' : r < 0.5 ? 'chrys' : r < 0.66 ? 'double' : r < 0.8 ? 'ring' : r < 0.94 ? 'willow' : 'heart'; };
    const col = () => pick(NAMES); let hearts = 0;
    const add = (t, style, big = 1) => { if (style === 'heart' && hearts++ > 0) style = 'sphere'; let c1 = col(), c2 = col(); if (style === 'heart') { c1 = 'pink'; c2 = 'red'; } S.push({ t, style, big, c1, c2 }); };
    const fin = Math.max(1.5, duration - 3.2);
    add(0, 'sphere');
    for (let t = rnd(0.9, 1.4); t < fin - 0.6; t += rnd(0.9, 1.4)) { add(t, st()); if (Math.random() < 0.2) add(t + rnd(0.18, 0.35), st()); }
    const n = 10 + Math.floor(Math.random() * 5);
    for (let i = 0; i < n; i++) { const t = fin + (i / (n - 1)) * 2.7 + rnd(-0.08, 0.08), last = i >= n - 3; add(Math.max(fin, t), last ? 'willow' : Math.random() < 0.55 ? 'sphere' : 'chrys', last ? 1.3 : 1.15); }
    S[S.length - 1].big = 1.5; // 最大的一發（金色柳枝）收尾
    return S.sort((a, b) => a.t - b.t);
  }

  resetPool();

  function update(dt) {
    if (!group.visible || !(dt > 0)) return;
    ft += dt;
    if (running) {
      while (si < sched.length && sched[si].t <= ft) launch(sched[si++]);
      for (let i = rockets.length - 1; i >= 0; i--) if (!stepRocket(rockets[i])) rockets.splice(i, 1);
      if (si >= sched.length && !rockets.length && active) { if (endT === Infinity) endT = Math.max(lastBurst, 0) + 2.0; if (ft >= endT) active = false; }
    }
    const nb = Math.floor(ft * 10); while (pb < nb) { const b = pb % NB; alive -= buckets[b]; buckets[b] = 0; pb++; } // 估計還活著的粒子數
    if (alive < 0) alive = 0; if (alive > maxAlive) maxAlive = alive;
    flush(); uTime.value = ft; applyLights();
    if (!active && !alive && !lit) { running = false; group.visible = false; } // 放完、火花都落完：整組藏起來（不再每幀畫空的粒子池）
  }

  return {
    group, points, flash,
    get active() { return active; },
    get stats() { return { bursts, particlesAlive: alive, maxAlive, drawCalls: 2, rockets: rockets.length, t: ft, lightAdd: curAdd, scheduled: sched.length }; },
    onFirstBurst(cb) { if (typeof cb === 'function') firstCbs.push(cb); },
    start({ duration = 17 } = {}) {
      this.stop();
      base = { moon: moon ? { c: moon.color.clone(), i: moon.intensity } : null, hemi: hemi ? { c: hemi.color.clone(), i: hemi.intensity } : null }; // 記下原本的燈光（stop 時精確還原）
      camera.getWorldPosition(origin); camera.getWorldDirection(_b); yaw0 = Math.atan2(-_b.x, -_b.z);
      ft = 0; uTime.value = 0; sched = makeSchedule(duration); si = 0; endT = Infinity; lastBurst = -1; bursts = 0; maxAlive = 0; firstDone = false; voiced = false;
      running = true; active = true; group.visible = true;
    },
    stop() {
      running = false; active = false; rockets.length = 0; pulses.length = 0; sched = []; si = 0;
      restoreLights(); base = null; resetPool(); group.visible = false;
    },
    update(dt /* , t */) { update(dt); },
    // 測試用：以固定 dt（預設 1/60）步進 sec 秒（headless 一幀很慢，用這個把時間軸跑完）
    simulate(sec, sdt = 1 / 60) { const n = Math.max(0, Math.round(sec / sdt)); for (let i = 0; i < n; i++) update(sdt); return this.stats; },
  };
}
