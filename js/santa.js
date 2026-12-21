// 結尾彩蛋：聖誕老公公坐雪橇＋5 隻麋鹿（領頭紅鼻子）的發光剪影，從一棟屋頂後面升起、掠過玩家正前方上空、降到另一棟屋頂後面飛走；
// 一路灑下星光粉，落在屋頂和雪地上閃一下再淡掉。雪橇飛走後，正前方出現「祝大家聖誕快樂」貼圖大字（assets/text/merry.png），周圍點綴小星光。
//  draw calls：剪影 2（halo、body）＋星點 1（glow.js instanced：鼻子光、雪橇光、星光粉、文字星光共用）＋祝福字 1 = 4。
//  v0.4：剪影與星點都做深度測試（近處屋頂、樹會擋住雪橇）；剪影依距離往霧色混、變淡（手動算，不用 THREE 內建 fog）；
//   路線用世界座標（每趟開始取一次頭的位置與水平朝向）：A 左前方屋頂後方 → B 正前方偏上（仰角約 22°～32°、約 22 m、不被擋）→ C 右前方屋頂後方。
//  v0.3「一定要被看到」保留：前奏 2.4 秒（鈴鐺＋「抬頭看！」）；視線與「頭→雪橇」夾角 < 40° 算在看、> 55° 超過 0.8 秒降速到 0.3 倍；
//   一趟看不到 1.5 秒就 0.8 秒後反方向再飛（最多 3 趟，重飛時重新取頭朝向）；最後一趟飛完（雪橇已在屋頂後面）才出字。
//  文字時間軸（speed = 1，xt 從 0 開始）：0～0.9 秒淡入彈出、停留呼吸、HOLD_END 起 1.2 秒淡出上浮、END 結束（'fall' = 淡出那段）。
//  每幀不配置新物件：全部用預先配置好的 Float32Array 和暫存向量。
//  v0.5：雪橇改成卡通動畫（assets/sprites/sleigh.png，12 格麋鹿奔跑循環，tools/gen-sleigh.py 產生）；圖載入失敗才用原本的發光剪影。
import * as THREE from 'three';
import { createGlowSprites } from './glow.js';
import { say, sleighBells } from './audio.js';

const DEG = Math.PI / 180, TAU = Math.PI * 2;
const FLY = 7, FLY_MAX = 9.5, TXT_IN = 0.9, HOLD_END = 9.6, FADE_OUT = 1.2, END = 11.0;
const TAIL = 600, SPARK = 160, EMIT = 45, TEXT_D = 14, TEXT_UP = 8.2, TEXT_HMAX = 6 /* v0.5：字抬高（仰角約 30°，在屋頂上方的天空，不再壓在屋頂上）、可以再大一點 */, TEXT_URL = 'assets/text/merry.png';
const SIL_LEN = 12; // 雪橇＋5 隻麋鹿整體長度（公尺）：在 B（約 22 m）視角約 30°，遠處自然變小
const SPR_URL = 'assets/sprites/sleigh', SPR_LEN = 9, SPR_FPS = 16; // v0.5 卡通雪橇：1 隻麋鹿＋雪橇，整體寬約 9 m；奔跑每秒 16 格（原動畫速度）
const PRE = 2.4, GAP = 0.8, MAX_PASSES = 3, LOOK_ON = 40, LOOK_OFF = 55, AWAY_SEC = 0.8, SLOW = 0.3, SLOW_K = 2, LOOK_NEED = 1.5;
const OX = 4.3, OY = 1.2; // 剪影設計座標的中心（雪橇在左、麋鹿往 +X）
// v0.5 卡通雪橇圖：網頁一開就開始下載（約 1.4 MB），整個遊戲共用一份（每次結尾建立雪橇時不重抓、不釋放）
let sprLoad = null;
function loadSprite() {
  if (!sprLoad) sprLoad = fetch(SPR_URL + '.json').then((r) => (r.ok ? r.json() : Promise.reject(new Error('sleigh.json ' + r.status))))
    .then((m) => new Promise((res, rej) => { new THREE.TextureLoader().load(SPR_URL + '.png', (tx) => {
      tx.colorSpace = THREE.SRGBColorSpace; tx.repeat.set(m.frameW / m.sheetW, m.frameH / m.sheetH); tx.anisotropy = 4; res({ m, tx });
    }, undefined, rej); }))
    .catch((e) => { console.warn('santa: 卡通雪橇載入失敗，改用發光剪影', e); return null; });
  return sprLoad;
}
try { loadSprite(); } catch (_) { /* 沒有 fetch 的環境就算了 */ }
const FALL_G = 1.2;       // 星光粉的「重力」（m/s²），下落速度上限 0.8～2.5 m/s

// ---------- 剪影：頂點 shader 做腿的擺動＋光暈層的外擴 ----------
const SVS = /* glsl */`
uniform float uTime;
uniform float uPad;
attribute vec3 aCol;
attribute vec4 aLeg;    // xy = 髖關節（旋轉中心）、z = 相位、w = 1 表示這是腿
attribute vec2 aCenter; // 這個部件的中心（光暈層從中心往外擴 uPad）
varying vec3 vCol;
void main() {
  vec2 p = position.xy;
  p += sign(p - aCenter) * uPad;
  if (aLeg.w > 0.5) {
    float a = 0.55 * sin(uTime * 6.0 + aLeg.z); // 約 1 Hz 的奔跑擺腿
    float c = cos(a), s = sin(a); vec2 q = p - aLeg.xy;
    p = aLeg.xy + vec2(c * q.x - s * q.y, s * q.x + c * q.y);
  }
  vCol = aCol;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 0.0, 1.0);
}`;
const SFS = /* glsl */`
uniform vec3 uTint;
uniform float uOpacity;
varying vec3 vCol;
void main() {
  gl_FragColor = vec4(vCol * uTint * uOpacity, 1.0);
  #include <colorspace_fragment>
}`;

function buildSilhouette() {
  const P = [], C = [], L = [], CE = [], I = [], col = new THREE.Color();
  function add(shape, hex, k = 1, leg = null) {
    const g = new THREE.ShapeGeometry(shape, 10), p = g.attributes.position.array, idx = g.index.array, base = P.length / 3, n = p.length / 3;
    let cx = 0, cy = 0; for (let i = 0; i < n; i++) { cx += p[i * 3]; cy += p[i * 3 + 1]; } cx /= n; cy /= n;
    col.set(hex).multiplyScalar(k);
    for (let i = 0; i < n; i++) {
      P.push(p[i * 3] - OX, p[i * 3 + 1] - OY, 0); C.push(col.r, col.g, col.b); CE.push(cx - OX, cy - OY);
      if (leg) L.push(leg[0] - OX, leg[1] - OY, leg[2], 1); else L.push(0, 0, 0, 0);
    }
    for (let i = 0; i < idx.length; i++) I.push(base + idx[i]);
    g.dispose();
  }
  const poly = (pts) => { const s = new THREE.Shape(); s.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) s.lineTo(pts[i], pts[i + 1]); return s; };
  const quad = (ax, ay, bx, by, w) => { const dx = bx - ax, dy = by - ay, l = Math.hypot(dx, dy) || 1, nx = (-dy / l) * w / 2, ny = (dx / l) * w / 2; return poly([ax + nx, ay + ny, bx + nx, by + ny, bx - nx, by - ny, ax - nx, ay - ny]); };
  const ell = (cx, cy, rx, ry, rot = 0) => { const s = new THREE.Shape(); s.absellipse(cx, cy, rx, ry, 0, TAU, false, rot); return s; };
  const GOLD = 0xffc067, WHITE = 0xfff0c8, DEER = 0xffd27a, SACK = 0xffd88a, REIN = 0xffe0a0, NOSE = 0xff3020;

  // 雪橇：車身（後背高、前端捲起）＋滑板＋支柱
  const body = new THREE.Shape(); body.moveTo(-3.0, 0.35); body.lineTo(0.1, 0.35); body.quadraticCurveTo(0.65, 0.45, 0.55, 1.15); body.lineTo(0.3, 1.2);
  body.quadraticCurveTo(0.2, 0.9, -0.2, 0.85); body.lineTo(-2.3, 0.85); body.quadraticCurveTo(-2.4, 1.5, -2.85, 1.65); body.quadraticCurveTo(-3.25, 1.6, -3.15, 1.1); body.lineTo(-3.0, 0.35);
  add(body, GOLD, 0.62);
  const run = new THREE.Shape(); run.moveTo(-3.3, 0); run.lineTo(0.5, 0); run.quadraticCurveTo(1.15, 0.05, 1.05, 0.62); run.lineTo(0.93, 0.6); run.quadraticCurveTo(0.98, 0.16, 0.48, 0.12); run.lineTo(-3.3, 0.12);
  add(run, GOLD, 0.7);
  add(quad(-2.6, 0.1, -2.6, 0.4, 0.08), GOLD, 0.6); add(quad(-0.4, 0.1, -0.4, 0.4, 0.08), GOLD, 0.6);
  // 聖誕老公公：身體、頭、鬍子、帽子＋毛球、手拉韁繩；後面一大袋禮物
  add(ell(-2.35, 1.55, 0.55, 0.62), SACK, 0.45); add(quad(-2.35, 2.1, -2.25, 2.3, 0.18), SACK, 0.45);
  add(ell(-1.5, 1.3, 0.48, 0.5), WHITE, 0.55); add(ell(-1.3, 1.98, 0.25, 0.25), WHITE, 0.6);
  add(poly([-1.12, 1.95, -1.0, 1.7, -1.3, 1.62, -1.45, 1.8]), WHITE, 0.7);
  add(poly([-1.55, 2.12, -1.06, 2.18, -1.25, 2.45, -1.75, 2.62]), WHITE, 0.55); add(ell(-1.8, 2.6, 0.11, 0.11), WHITE, 0.8);
  add(quad(-1.4, 1.45, -0.85, 1.42, 0.15), WHITE, 0.55); add(ell(-0.82, 1.42, 0.1, 0.1), WHITE, 0.6);
  // 韁繩：手 → 第一隻麋鹿；麋鹿之間一條挽繩
  add(quad(-0.82, 1.45, 3.1, 1.15, 0.045), REIN, 0.55); add(quad(3.0, 1.12, 10.9, 1.12, 0.05), REIN, 0.45);
  // 麋鹿 × 5（i = 4 是領頭、紅鼻子）
  let nose = null;
  for (let i = 0; i < 5; i++) {
    const x = 1.9 + i * 2.0, ph = i * 0.9;
    add(ell(x + 0.7, 1.0, 0.68, 0.27), DEER, 0.55); add(ell(x + 1.15, 1.05, 0.3, 0.28), DEER, 0.55);
    add(quad(x + 1.15, 1.05, x + 1.5, 1.62, 0.24), DEER, 0.55); add(ell(x + 1.65, 1.66, 0.27, 0.13, -0.25), DEER, 0.6);
    add(quad(x + 1.48, 1.75, x + 1.38, 1.9, 0.07), DEER, 0.55); // 耳朵
    add(quad(x + 1.5, 1.76, x + 1.3, 2.25, 0.06), DEER, 0.6); add(quad(x + 1.38, 2.0, x + 1.55, 2.2, 0.05), DEER, 0.6); add(quad(x + 1.33, 2.15, x + 1.15, 2.32, 0.05), DEER, 0.6); // 鹿角
    add(quad(x + 0.05, 1.1, x - 0.12, 1.22, 0.1), DEER, 0.55); // 尾巴
    // 腿：前一對、後一對，前後相反相位；擺動在 shader
    for (const [hx, dx, p] of [[x + 1.1, 0.12, ph], [x + 1.0, 0.05, ph + 0.7], [x + 0.35, -0.1, ph + Math.PI], [x + 0.25, -0.15, ph + Math.PI + 0.7]])
      add(quad(hx, 0.95, hx + dx, 0.2, 0.1), DEER, 0.55, [hx, 0.95, p]);
    if (i === 4) { nose = new THREE.Vector3(x + 1.93, 1.6, 0).sub(new THREE.Vector3(OX, OY, 0)); add(ell(x + 1.93, 1.6, 0.1, 0.1), NOSE, 0.9); }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); geo.setAttribute('aCol', new THREE.Float32BufferAttribute(C, 3));
  geo.setAttribute('aLeg', new THREE.Float32BufferAttribute(L, 4)); geo.setAttribute('aCenter', new THREE.Float32BufferAttribute(CE, 2)); geo.setIndex(I);
  geo.computeBoundingBox(); const bb = geo.boundingBox, width = bb.max.x - bb.min.x; // 實際設計寬度（雪橇尾 → 領頭鹿鼻，約 15 單位）
  return { geo, nose, width, tail: new THREE.Vector3(-3.3 - OX, 0.6 - OY, 0), aura: new THREE.Vector3(-1.5 - OX, 1.2 - OY, 0) };
}

// ---------- 小鎮幾何（town.houses：世界座標 x,z、寬 w（區域 x）、深 d（區域 z）、屋簷高 h、屋頂高 rh、旋轉 ry、ridgeX = 屋脊左右向）----------
// 世界 → 房子區域座標（旋轉 −ry）；屋頂外伸範圍與 town.js 的屋簷線一致
const toLocal = (o, x, z, out) => { const dx = x - o.x, dz = z - o.z, c = Math.cos(o.ry || 0), s = Math.sin(o.ry || 0); out[0] = dx * c - dz * s; out[1] = dx * s + dz * c; return out; };
const roofEx = (o) => (o.ridgeX ? o.w * 0.58 : o.w * 0.57 + 0.03), roofEz = (o) => (o.ridgeX ? o.d * 0.65 + 0.03 : o.d * 0.55);
const roofTop = (o) => o.h + (o.rh || 1.5);
/** (x,z) 落在哪裡：屋頂表面高度（屋簷 → 屋脊線性），不在任何屋子上 = 雪地 0 */
function surfaceY(houses, x, z, tmp) {
  for (let i = 0; i < houses.length; i++) {
    const o = houses[i]; if (Math.abs(x - o.x) > o.rad + 2 || Math.abs(z - o.z) > o.rad + 2) continue;
    toLocal(o, x, z, tmp); const ex = roofEx(o) + 0.3, ez = roofEz(o) + 0.3;
    if (Math.abs(tmp[0]) < ex && Math.abs(tmp[1]) < ez) {
      const k = o.ridgeX ? Math.abs(tmp[1]) / ez : Math.abs(tmp[0]) / ex;
      return o.h + (o.rh || 1.5) * Math.max(0, 1 - k) + 0.05;
    }
  }
  return 0;
}
/** 線段 a→b 有沒有被某棟屋子的包圍盒（含屋頂外伸、高到屋脊）擋住 */
function segBlocked(houses, a, b, tmp) {
  for (let i = 0; i < houses.length; i++) {
    const o = houses[i]; toLocal(o, a.x, a.z, tmp); const ax = tmp[0], az = tmp[1]; toLocal(o, b.x, b.z, tmp);
    const d0 = tmp[0] - ax, d1 = b.y - a.y, d2 = tmp[1] - az;
    let t0 = 0, t1 = 1;
    const slab = (p, d, lo, hi) => {
      if (Math.abs(d) < 1e-9) return p >= lo && p <= hi;
      let u = (lo - p) / d, v = (hi - p) / d; if (u > v) { const w = u; u = v; v = w; }
      t0 = Math.max(t0, u); t1 = Math.min(t1, v); return t0 <= t1;
    };
    const ex = roofEx(o), ez = roofEz(o);
    if (slab(ax, d0, -ex, ex) && slab(a.y, d1, 0, roofTop(o)) && slab(az, d2, -ez, ez)) return true;
  }
  return false;
}

/** createSantaFlyby({ scene, camera, speed, onPhase, town, renderer? }) → { start(), update(dt, t), done, active, phase, t, passes, lookedSec, gaze, debugGaze(v), debug(), dispose() }
 *  speed = 2 時整段縮短一半（?fast=1）；onPhase(name) 在 phase 切換那一刻呼叫一次：'prelude' | 'flyby' | 'text' | 'fall' | 'done'
 *  town = createTown 的回傳（用 town.houses 找起降的屋頂、檢查遮擋、算星光粉落點）；沒給就只用雪地與固定方位。 */
export function createSantaFlyby({ scene, camera, speed = 1, onPhase = null, town = null, renderer = null }) {
  const houses = town && Array.isArray(town.houses) ? town.houses : [];
  const sil = buildSilhouette(), silS = SIL_LEN / (sil.width || 15), uTime = { value: 0 };
  const fog = scene.fog && scene.fog.isFog ? scene.fog : null;
  const FOG_N = fog ? fog.near : 12, FOG_F = fog ? fog.far : 65, fogCol = fog ? fog.color.clone() : new THREE.Color(0x6a6aa8);
  const BODY_T = new THREE.Color(1, 1, 1), HALO_T = new THREE.Color(0.6, 0.5, 0.3);
  const mkMat = (pad, c) => new THREE.ShaderMaterial({
    uniforms: { uTime, uPad: { value: pad }, uOpacity: { value: 0 }, uTint: { value: c.clone() } },
    vertexShader: SVS, fragmentShader: SFS, transparent: true, depthWrite: false, depthTest: true, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
  });
  const group = new THREE.Group(); group.name = 'santa-flyby'; group.visible = false;
  const halo = new THREE.Mesh(sil.geo, mkMat(0.16, HALO_T)), body = new THREE.Mesh(sil.geo, mkMat(0, BODY_T)); // 光暈層 = 外擴的淡色剪影
  halo.renderOrder = 4; body.renderOrder = 5; // 透明物件：一定在不透明的屋子之後畫，深度測試讓屋頂擋住雪橇
  for (const m of [halo, body]) { m.raycast = () => {}; m.userData.noRaycast = true; m.frustumCulled = false; group.add(m); }
  scene.add(group);
  const hU = halo.material.uniforms, bU = body.material.uniforms;
  // ---- v0.5 卡通雪橇 sprite：一張平面，貼圖用 offset 換格；原圖麋鹿在左往左跑 → UV 左右翻轉成往 +X（和剪影一樣） ----
  const sprW = sil.width * SPR_LEN / SIL_LEN; let sprH = sprW * 0.51; // 高度等讀到 sleigh.json 再修正
  const sprGeo = new THREE.PlaneGeometry(1, 1), uvA = sprGeo.attributes.uv;
  for (let i = 0; i < uvA.count; i++) uvA.setX(i, 1 - uvA.getX(i));
  const sprMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, depthTest: true, side: THREE.DoubleSide, fog: false, toneMapped: false });
  const spr = new THREE.Mesh(sprGeo, sprMat); spr.name = 'santa-sprite'; spr.renderOrder = 5; spr.visible = false; spr.raycast = () => {}; spr.userData.noRaycast = true; spr.frustumCulled = false;
  group.add(spr);
  let sprTex = null, sprMeta = null, sprReady = false, sprFrame = -1, animT = 0;
  const SPR_TAIL = new THREE.Vector3(), SPR_AURA = new THREE.Vector3(); // 星光粉出生點（雪橇尾）、暖光（聖誕老公公）：設計座標
  loadSprite().then((r) => {
    if (!r || disposed) return; const { m, tx } = r; sprTex = tx;
    sprMeta = m; sprH = sprW * m.frameH / m.frameW; spr.scale.set(sprW, sprH, 1);
    sprMat.map = tx; sprMat.needsUpdate = true; setFrame(0);
    SPR_TAIL.set(-0.46 * sprW, -0.3 * sprH, 0); SPR_AURA.set(-0.28 * sprW, 0.05 * sprH, 0); // 翻轉後雪橇在左（−X）
    sprReady = true; halo.visible = body.visible = false; spr.visible = true;
  });
  function setFrame(f) {
    if (!sprMeta || f === sprFrame) return; sprFrame = f; const m = sprMeta, c = f % m.cols, r = Math.floor(f / m.cols);
    sprTex.offset.set((c * m.cellW + m.pad) / m.sheetW, 1 - (r * m.cellH + m.pad + m.frameH) / m.sheetH);
  }

  // 星點：[0] 紅鼻子光、[1] 雪橇光、[2..2+TAIL) 星光粉、[2+TAIL..) 祝福字旁的小星光
  const NG = 2 + TAIL + SPARK, init = new Array(NG);
  for (let i = 0; i < NG; i++) init[i] = [0, -500, 0];
  const glow = createGlowSprites({ positions: init, colors: 0xffffff, size: 1, opacity: 1, fog: false, name: 'santa-stars', scales: new Array(NG).fill(0) });
  glow.visible = false; glow.renderOrder = 6; glow.material.depthTest = true; scene.add(glow); // 會被屋頂擋住（落在屋頂後面的星光粉看不到）
  const aP = glow.geometry.attributes.aPos, aC = glow.geometry.attributes.aColor, aS = glow.geometry.attributes.aScale;
  for (const a of [aP, aC, aS]) a.setUsage(THREE.DynamicDrawUsage);
  const gP = aP.array, gC = aC.array, gS = aS.array;

  // ---- 祝福字：預先畫好的 PNG 貼在 4:1 面板上；永遠畫在最上面；沒載入（或失敗）就只放星光 ----
  const txtGeo = new THREE.PlaneGeometry(4, 1), txtMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, depthTest: false, fog: false, toneMapped: false });
  const txt = new THREE.Mesh(txtGeo, txtMat); txt.name = 'santa-merry'; txt.visible = false; txt.renderOrder = 7; txt.raycast = () => {}; txt.userData.noRaycast = true;
  scene.add(txt);
  let tex = null, texReady = false, disposed = false;
  try {
    tex = new THREE.TextureLoader().load(TEXT_URL, (tx) => { if (disposed) return; texReady = true; txtMat.map = tx; txtMat.needsUpdate = true; },
      undefined, (e) => { texReady = false; console.warn('santa: 祝福字貼圖載入失敗，只放星光', (e && e.message) || e); });
    tex.colorSpace = THREE.SRGBColorSpace; tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter;
    let an = 8; try { if (renderer && renderer.capabilities) an = renderer.capabilities.getMaxAnisotropy() || 8; } catch (_) { /* 用 8 */ }
    tex.anisotropy = an;
  } catch (e) { tex = null; console.warn('santa: 無法載入祝福字', e); }

  // 星光粉（環狀緩衝）：落下 → 停在屋頂／雪地閃 0.6 秒 → 0.6 秒淡掉
  const tPos = new Float32Array(TAIL * 3), tVel = new Float32Array(TAIL * 3), tTerm = new Float32Array(TAIL), tGnd = new Float32Array(TAIL);
  const tAge = new Float32Array(TAIL), tLand = new Float32Array(TAIL), tLive = new Uint8Array(TAIL), tPh = new Float32Array(TAIL), tW = new Float32Array(TAIL), tSz = new Float32Array(TAIL), tCol = new Float32Array(TAIL * 3);
  for (let i = 0; i < TAIL; i++) { const w = i % 3 === 0; tCol[i * 3] = 1; tCol[i * 3 + 1] = w ? 0.95 : 0.8; tCol[i * 3 + 2] = w ? 0.85 : 0.45; tPh[i] = Math.random() * TAU; tW[i] = TAU / (1.1 + Math.random() * 0.9); }
  // 祝福字旁的小星光（字面板座標 x,y；負的 age = 還在等待出生）
  const sX = new Float32Array(SPARK), sY = new Float32Array(SPARK), sVX = new Float32Array(SPARK), sVY = new Float32Array(SPARK), sAge = new Float32Array(SPARK), sLife = new Float32Array(SPARK), sSz = new Float32Array(SPARK), sCol = new Float32Array(SPARK * 3);
  for (let i = 0; i < SPARK; i++) { const w = Math.random() < 0.4; sCol[i * 3] = 1; sCol[i * 3 + 1] = w ? 0.95 : 0.8; sCol[i * 3 + 2] = w ? 0.82 : 0.45; }

  const head = new THREE.Vector3(), fwd = new THREE.Vector3(), right = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), look = new THREE.Vector3();
  const _p = new THREE.Vector3(), _e = new THREE.Vector3(), _n = new THREE.Vector3(), _a = new THREE.Vector3(), _d = new THREE.Vector3(), pos = new THREE.Vector3(), tan = new THREE.Vector3();
  const tR = new THREE.Vector3(), tC = new THREE.Vector3(), tmp2 = [0, 0];
  const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()], false, 'centripetal');
  const [PA, PB, PC] = curve.points;
  let routeL = 1, routeS = 0, sB = 0.5, v0 = 1, passDur = FLY, flip = 1, fogK = 0, houseA = -1, houseC = -1;
  let active = false, done = false, total = 0, bellsOn = false, emitAcc = 0, tailNext = 0, panT = 0, txtW = 1, txtH = 0.25, txtAlpha = 0;
  // 趟次狀態：pre = 前奏剩餘秒數、gap = 兩趟之間的等待、tt = 這一趟經過的時間（不降速）
  let pre = 0, gap = 0, flying = false, tt = 0, dir = 1, passes = 0, looked = 0, away = 0, slow = 1, slowTo = 1, hoho = false;
  let gaze = 180, forceGaze = null, final = false, xt = -1, lastPhase = 'idle';
  const rnd = (a, b) => a + Math.random() * (b - a);
  const smooth = (x) => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };
  const backOut = (x) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); };
  const hide = (gi) => { gS[gi] = 0; gC[gi * 3] = gC[gi * 3 + 1] = gC[gi * 3 + 2] = 0; };
  const setG = (gi, x, y, z, s, r, g, b) => { gP[gi * 3] = x; gP[gi * 3 + 1] = y; gP[gi * 3 + 2] = z; gS[gi] = s; gC[gi * 3] = r; gC[gi * 3 + 1] = g; gC[gi * 3 + 2] = b; };
  const fogOf = (x, y, z) => smooth((Math.hypot(x - head.x, y - head.y, z - head.z) - FOG_N) / (FOG_F - FOG_N));
  const bells = (vol) => { try { sleighBells.start(vol); bellsOn = true; } catch (_) { /* 沒聲音也沒關係 */ } };
  const stopBells = () => { if (bellsOn) { bellsOn = false; try { sleighBells.stop(); } catch (_) { /* 沒聲音也沒關係 */ } } };
  const speak = (text, opts) => { try { say(text, opts); } catch (_) { /* 沒語音就算了 */ } };
  const readHead = () => { camera.updateMatrixWorld(); camera.getWorldPosition(head); };
  // 頭部水平朝向（寫進 out，不配置新物件）
  const headFwd = (out) => { camera.getWorldDirection(out); out.y = 0; if (out.lengthSq() < 1e-4) out.set(0, 0, -1); return out.normalize(); };
  const phaseNow = () => (done ? 'done' : !active ? 'idle' : pre > 0 ? 'prelude' : xt < 0 ? 'flyby' : xt < HOLD_END ? 'text' : 'fall');
  function emitPhase() {
    const p = phaseNow(); if (p === lastPhase) return; lastPhase = p;
    if (onPhase) { try { onPhase(p); } catch (e) { console.warn('santa onPhase', e); } }
  }

  // ---- 路線規劃（每趟開始一次）----
  // 起降點：在 az（相對正前方，右正）方位找最接近的屋子；屋子夠遠（≥35 m）就放在屋子正後方 4 m、屋簷上 y0～y1；
  // 小鎮的屋子都在 25 m 內 → 沿「頭→屋子」方向延伸到 55～70 m，高度壓在「頭→屋頂」視線以下：從玩家看正好躲在那棟屋頂後面，遠處透視自然變小。
  function anchor(az, out, y0, y1, aimK) {
    _d.copy(pf).multiplyScalar(Math.cos(az)).addScaledVector(pr, Math.sin(az));
    let best = -1, bs = 1e9;
    for (let i = 0; i < houses.length; i++) {
      const o = houses[i], dx = o.x - ph.x, dz = o.z - ph.z, dist = Math.hypot(dx, dz); if (dist < 8) continue;
      const ang = Math.acos(Math.max(-1, Math.min(1, (dx * _d.x + dz * _d.z) / dist))) / DEG; if (ang > 35) continue;
      const sc = ang + (dist < 35 ? (35 - dist) * 0.5 : dist > 70 ? dist - 70 : 0);
      if (sc < bs) { bs = sc; best = i; }
    }
    const D = rnd(55, 70);
    if (best < 0) { out.copy(ph).addScaledVector(_d, D); out.y = ph.y + rnd(y0, y1); return -1; }
    const o = houses[best], dx = o.x - ph.x, dz = o.z - ph.z, hd = Math.hypot(dx, dz), ux = dx / hd, uz = dz / hd;
    if (hd >= 35) { const back = Math.max(roofEx(o), roofEz(o)) + 4; out.set(o.x + ux * back, o.h + rnd(y0, y1), o.z + uz * back); return best; }
    for (const k of [aimK, aimK * 0.5, 0]) {
      const aim = o.h + (o.rh || 1.5) * k;
      out.set(ph.x + ux * D, ph.y + (aim - ph.y) * D / hd, ph.z + uz * D);
      if (segBlocked(houses, ph, out, tmp2)) break;
    }
    return best;
  }
  // 玩家正前方那棟放大的薑餅屋（scene 裡名為 'house'，不在 town.houses）：屋頂可能高到仰角 30° 以上。
  // 只在規劃路線時用：先用包圍盒粗篩，穿過包圍盒才對它的不透明 mesh 做 raycast（每趟最多幾十條射線，不在每幀做）。
  const _ray = new THREE.Raycaster(), _box = new THREE.Box3(), _box2 = new THREE.Box3(), _hits = [], _v = new THREE.Vector3();
  let bigHouse = null, bigOK = false;
  function bigBlocked(a, b) {
    if (!bigOK) return false;
    _v.copy(b).sub(a); const len = _v.length(); if (len < 1e-3) return false; _v.divideScalar(len);
    _ray.set(a, _v); _ray.near = 0.3; _ray.far = len; _ray.camera = camera;
    if (!_ray.ray.intersectBox(_box, _p) || _p.distanceTo(a) > len) return false;
    _hits.length = 0; _ray.intersectObject(bigHouse, true, _hits);
    for (let i = 0; i < _hits.length; i++) {
      const o = _hits[i].object, m = Array.isArray(o.material) ? o.material[0] : o.material;
      if (!o.isMesh || !m || m.visible === false || m.transparent || m.depthWrite === false) continue;
      let vis = true; for (let q = o; q; q = q.parent) if (!q.visible) { vis = false; break; }
      if (vis) return true;
    }
    return false;
  }
  const blocked = (a, b) => segBlocked(houses, a, b, tmp2) || bigBlocked(a, b);
  // B 與 B 附近那段曲線（t = 0.35～0.65）從頭看有沒有被擋住：sample 0 = B 本身，1～7 = 曲線上的點；一次只測一個點（規劃時分散到多幀）
  const sampleBlocked = (k) => { if (k === 0) return blocked(ph, PB); curve.getPoint(0.35 + (k - 1) * 0.05, _e); return blocked(ph, _e); };
  const speedF = (s) => 1 - 0.4 * Math.exp(-(((s - sB) / (0.18 * routeL)) ** 2)); // B 附近放慢
  // v0.4.1：路線規劃改成「分段、每幀只算一段」（原本一次算完 18～43 ms，會在雪橇出現的那一幀卡住）。
  //  start()／endPass() 一開始就 beginPlan()：凍結當下的頭位置與水平朝向（ph／pf／pr），之後在前奏（2.4 s）或兩趟之間的等待期間，
  //  update() 每幀 planTick() 跑一段：0 起降點 A → 1 大屋包圍盒 → 2 起降點 C → 3.. 每個仰角試一次 B（含 raycast）→ 4 弧長／速度／朝向。
  //  beginPass() 時若規劃好了、且頭沒走遠（< 1.5 m、轉向 < 25°）就直接用；沒好或頭動太多就補算剩下的（同步，少見）。
  let planMs = 0, planMsTotal = 0, planStage = -1, planFrames = 0, planMaxMs = 0, planBAz = 0, planBD = 0, planEl = 0, planK = 0, planSync = false, planChild = -1, planSub = 0; const planStack = [];
  const planLog = [], ph = new THREE.Vector3(), pf = new THREE.Vector3(0, 0, -1), pr = new THREE.Vector3(1, 0, 0);
  function beginPlan() { // 凍結規劃基準（頭位置、水平朝向），從階段 0 開始
    readHead(); headFwd(pf); pr.set(-pf.z, 0, pf.x); ph.copy(head);
    planLog.length = 0; planChild = -1; planSub = 0; planStage = 0; planMs = 0; planMsTotal = 0; planFrames = 0; planMaxMs = 0; planSync = false;
  }
  function planStageRun() { // 跑一段；回傳 true = 全部算完
    switch (planStage) {
      case 0: {
        houseA = anchor(-dir * rnd(55, 70) * DEG, PA, 1.5, 3, 0.5);
        planBAz = rnd(-8, 8) * DEG; planBD = rnd(20, 26); planEl = rnd(22, 32) * DEG; planK = 0;
        planStage = 1; return false;
      }
      case 1: { // 放大薑餅屋的包圍盒：一個物件一個物件合併（不用 Box3.setFromObject 整棵一次，要約 7 ms）
        if (planChild < 0) { // 開頭
          bigHouse = scene.getObjectByName('house'); bigOK = false; _box.makeEmpty();
          if (!bigHouse || !bigHouse.visible) { planStage = 2; return false; }
          try { bigHouse.updateMatrixWorld(true); } catch (_) { /* 略過 */ }
          planStack.length = 0; planStack.push(bigHouse); planChild = 0;
        }
        try {
          if (planStack.length) {
            const o = planStack.pop(), g = o.geometry;
            if (g && g.attributes && g.attributes.position) { if (g.boundingBox === null) g.computeBoundingBox(); if (g.boundingBox) { _box2.copy(g.boundingBox).applyMatrix4(o.matrixWorld); _box.union(_box2); } }
            for (let i = 0; i < o.children.length; i++) planStack.push(o.children[i]);
          }
          if (!planStack.length) { bigOK = !_box.isEmpty(); planChild = -1; planStage = 2; }
        } catch (_) { bigOK = false; planStack.length = 0; planChild = -1; planStage = 2; }
        return false;
      }
      case 2: houseC = anchor(dir * rnd(55, 70) * DEG, PC, 0.5, 2, 0.3); planStage = 3; return false;
      case 3: { // B：正前方 ±8°、直線距離 20～26 m、仰角 22°～32°（≈ 頭高 + 9～13 m）；被擋住就抬高 2°（最多 14 次）；每次呼叫只測 1 個取樣點
        if (planSub === 0) {
          _d.copy(pf).multiplyScalar(Math.cos(planBAz)).addScaledVector(pr, Math.sin(planBAz));
          PB.copy(ph).addScaledVector(_d, Math.cos(planEl) * planBD); PB.y = ph.y + Math.sin(planEl) * planBD;
        }
        if (sampleBlocked(planSub)) { if (++planK >= 14) { planStage = 4; planSub = 0; } else { planEl += 2 * DEG; planSub = 0; } }
        else if (++planSub >= 8) { planStage = 4; planSub = 0; }
        return false;
      }
      default: {
        curve.updateArcLengths(); const len = curve.getLengths(200); routeL = len[200] || 1; sB = len[100];
        let acc = 0; for (let i = 1; i <= 200; i++) acc += (len[i] - len[i - 1]) / speedF((len[i] + len[i - 1]) / 2);
        passDur = Math.max(FLY, Math.min(FLY_MAX, FLY * routeL / 90)); v0 = acc / passDur; routeS = 0;
        // 左右朝向：從 B 看過去，A→C 往右就麋鹿朝右
        const yaw = Math.atan2(ph.x - PB.x, ph.z - PB.z);
        flip = (PC.x - PA.x) * Math.cos(yaw) - (PC.z - PA.z) * Math.sin(yaw) >= 0 ? 1 : -1;
        planStage = 5; return true;
      }
    }
  }
  const PLAN_BUDGET = 1.5; // ms：每幀規劃最多花這麼久（再加最後一小步；單一小步通常 < 3 ms）
  function planTick(all = false) { // 每幀在預算內連續跑幾小步（all = true 時補算到底）；planMaxMs = 單一幀最大耗時
    const f0 = performance.now();
    while (planStage >= 0 && planStage < 5) {
      planStageRun();
      if (!all && performance.now() - f0 >= PLAN_BUDGET) break;
    }
    const fm = performance.now() - f0; planMsTotal += fm; planFrames++; if (fm > planMaxMs) planMaxMs = fm; planMs = planMaxMs; planLog.push(+fm.toFixed(1));
  }
  const planFresh = () => { // 規劃好之後頭有沒有走遠、轉太多
    readHead(); headFwd(_a);
    return Math.hypot(head.x - ph.x, head.z - ph.z) < 1.5 && _a.dot(pf) > Math.cos(25 * DEG);
  };


  // 星光粉出生：在雪橇尾巴附近；先預測落點（兩次迭代）決定停在哪個屋頂或雪地
  function spawn() {
    const k = tailNext; tailNext = (tailNext + 1) % TAIL; const o = k * 3, j = 0.5 * silS;
    const x = _e.x + (Math.random() - 0.5) * j, y = _e.y + (Math.random() - 0.5) * j, z = _e.z + (Math.random() - 0.5) * j;
    tPos[o] = x; tPos[o + 1] = y; tPos[o + 2] = z;
    tVel[o] = (Math.random() - 0.5) * 0.8; tVel[o + 1] = -0.1 - Math.random() * 0.3; tVel[o + 2] = (Math.random() - 0.5) * 0.8;
    tTerm[k] = rnd(0.8, 2.5);
    let g = 0;
    for (let it = 0; it < 2; it++) { const ft = Math.max(0, y - g) / tTerm[k] + tTerm[k] / (2 * FALL_G); g = surfaceY(houses, x + tVel[o] * ft, z + tVel[o + 2] * ft, tmp2); }
    tGnd[k] = g; tAge[k] = 0; tLand[k] = -1; tLive[k] = 1; tSz[k] = rnd(0.3, 0.6);
  }
  function finish() { active = false; done = true; flying = false; group.visible = false; glow.visible = false; txt.visible = false; stopBells(); }

  // 每一趟開始：這一刻才取頭的位置與水平朝向，規劃世界座標路線；第 3 趟一定是最後一趟
  function beginPass() {
    readHead(); headFwd(fwd); right.set(-fwd.z, 0, fwd.x);
    passes++; flying = true; tt = 0; looked = 0; away = 0; slow = slowTo = 1; hoho = false; emitAcc = 0;
    if (passes >= MAX_PASSES) final = true;
    if (planStage < 0 || !planFresh()) { beginPlan(); planSync = true; } // 沒預先規劃（或頭動太多）→ 現在補算
    planTick(true); planStage = -1; group.visible = true; bells(0.5);
  }
  // 文字階段開始：用當下頭朝向決定字的位置（之後固定不動）；寬約佔水平視野 55%，字高 ≤ 4.5 m
  function beginText() {
    xt = 0; readHead(); headFwd(_a);
    const hf = Math.min(100 * DEG, Math.max(60 * DEG, 2 * Math.atan(Math.tan((camera.fov || 70) * DEG / 2) * (camera.aspect || 1.5))));
    txtH = Math.min(TEXT_HMAX, 2 * TEXT_D * Math.tan(0.78 * hf / 2) / 4); txtW = txtH * 4;
    tC.copy(head).addScaledVector(_a, TEXT_D).addScaledVector(UP, TEXT_UP);
    const ry = Math.atan2(-_a.x, -_a.z); tR.set(Math.cos(ry), 0, -Math.sin(ry)); // 面板 +Z 朝玩家；tR = 面板右方
    txt.position.copy(tC); txt.rotation.set(Math.atan2(TEXT_UP, TEXT_D), ry, 0, 'YXZ'); /* v0.5：面板往後仰、正對抬頭的玩家（字不會被壓扁） */ txt.scale.set(txtW / 4, txtH, 1); txt.visible = false;
    for (let i = 0; i < SPARK; i++) { sAge[i] = -Math.random() * 1.2; sLife[i] = 0; hide(2 + TAIL + i); }
  }
  function sparkBorn(i) { // 出生在字面板外框附近（不貼合筆畫），緩緩往外漂
    const hw = txtW / 2, hh = txtH / 2, per = 2 * (hw + hh); let r = Math.random() * per, x, y, nx = 0, ny = 0;
    if (r < 2 * hw) { x = -hw + r; y = hh * 0.8; ny = 1; } else if ((r -= 2 * hw) < 2 * hw) { x = -hw + r; y = -hh * 0.8; ny = -1; }
    else if ((r -= 2 * hw) < hh * 2) { x = -hw * 0.95; y = -hh + r; nx = -1; } else { r -= 2 * hh; x = hw * 0.95; y = -hh + r; nx = 1; }
    const off = rnd(-0.15, 0.4) * txtH;
    sX[i] = x + nx * off + (Math.random() - 0.5) * 0.3; sY[i] = y + ny * off + (Math.random() - 0.5) * 0.3;
    const l = Math.hypot(sX[i] / hw, sY[i] / hh) || 1, v = rnd(0.12, 0.3);
    sVX[i] = (sX[i] / hw) / l * v; sVY[i] = (sY[i] / hh) / l * v + 0.05;
    sAge[i] = 0; sLife[i] = rnd(0.6, 1.4); sSz[i] = txtH * rnd(0.08, 0.16);
  }
  // 一趟飛完（雪橇已經躲到終點屋頂後面）：沒看夠就反方向再飛一趟（最多 3 趟），否則開始出字
  function endPass() {
    flying = false; group.visible = false; hide(0); hide(1);
    if (!final && looked < LOOK_NEED && passes < MAX_PASSES) {
      dir = -dir; gap = GAP; beginPlan(); bells(0.15); speak('快抬頭看！', { id: 'look_up', hint: false });
    } else { final = true; stopBells(); beginText(); }
  }

  const api = {
    get active() { return active; }, get done() { return done; }, get t() { return total; },
    get phase() { return phaseNow(); },
    get passes() { return passes; }, get lookedSec() { return looked; }, get gaze() { return gaze; },
    /** 測試用：v 為角度數字時強制把 gaze 當成 v；null = 取消 */
    debugGaze(v) { forceGaze = typeof v === 'number' && Number.isFinite(v) ? v : null; },
    start() {
      readHead(); headFwd(fwd); right.set(-fwd.z, 0, fwd.x);
      tLive.fill(0); for (let i = 0; i < NG; i++) hide(i);
      active = true; done = false; total = 0; emitAcc = 0; panT = 0; pre = PRE; gap = 0; flying = false; passes = 0; dir = 1;
      beginPlan(); final = false; xt = -1; gaze = 180; looked = 0; away = 0; slow = slowTo = 1; lastPhase = 'idle'; txt.visible = false;
      group.visible = false; glow.visible = true; aP.needsUpdate = aC.needsUpdate = aS.needsUpdate = true;
      // 前奏：鈴鐺從小聲開始（之後每趟開始再變大）＋提醒抬頭；雪橇還沒出現
      bells(0.15); speak('抬頭看！', { id: 'look_up', hint: false });
      emitPhase();
    },
    update(dt, t) {
      if (!active) return;
      uTime.value = t; const sd = dt * speed; total += sd;
      if (planStage >= 0 && planStage < 5 && !flying) planTick(); // 前奏／兩趟之間：每幀算一段路線
      if (pre > 0) { pre -= sd; if (pre <= 0) { pre = 0; beginPass(); } }
      else if (gap > 0) { gap -= sd; if (gap <= 0) { gap = 0; beginPass(); } }
      if (xt >= 0) { xt += sd; if (xt >= END) { finish(); emitPhase(); return; } }
      readHead();
      // ---- 雪橇＋麋鹿：沿世界座標曲線前進，面向相機（只繞 Y）、依前進方向左右翻轉＋俯仰 ----
      if (flying) {
        tt += sd; camera.getWorldDirection(look);
        const u = Math.min(1, routeS / routeL); curve.getPointAt(u, pos);
        const u2 = Math.min(1, u + 0.003); curve.getPointAt(u2, tan); curve.getPointAt(u2 - 0.003, _d); tan.sub(_d); // 前進方向（getTangentAt 內部會配置新向量，不用）
        const yaw = Math.atan2(head.x - pos.x, head.z - pos.z), side = tan.x * Math.cos(yaw) - tan.z * Math.sin(yaw);
        if (side > 0.25) flip = 1; else if (side < -0.25) flip = -1; // 幾乎正對／背對玩家飛時維持原本朝向（不亂翻）
        const pitch = Math.max(-15 * DEG, Math.min(15 * DEG, Math.atan2(tan.y, Math.hypot(tan.x, tan.z))));
        group.position.copy(pos); group.rotation.set(0, yaw, pitch * flip); group.scale.set(silS * flip, silS, silS); group.updateMatrixWorld(true);
        // ---- 霧：遠時小、淡、偏藍；近時清楚、亮 ----
        fogK = fogOf(pos.x, pos.y, pos.z);
        bU.uTint.value.copy(BODY_T).lerp(fogCol, fogK * 0.65); hU.uTint.value.copy(HALO_T).lerp(fogCol, fogK * 0.65);
        // ---- 注視偵測：視線 vs 頭→雪橇 ----
        _p.copy(pos).sub(head).normalize();
        gaze = forceGaze !== null ? forceGaze : Math.acos(Math.max(-1, Math.min(1, look.dot(_p)))) / DEG;
        if (gaze < LOOK_ON) { looked += sd; slowTo = 1; }
        if (gaze > LOOK_OFF) { away += sd; if (away > AWAY_SEC) slowTo = SLOW; } else away = 0;
        slow += (slowTo - slow) * (1 - Math.exp(-SLOW_K * sd)); // 平滑趨近，不突變
        routeS += v0 * speedF(routeS) * sd * slow;
        // 若隱若現：週期 2.6 秒；頭尾 6% 路程淡入淡出（那時本來就躲在屋頂後面）
        const edge = 0.06 * routeL, env = smooth(routeS / edge) * smooth((routeL - routeS) / edge), shim = 0.85 + 0.15 * Math.sin(t * TAU / 2.6), fo = 1 - fogK * 0.35;
        bU.uOpacity.value = Math.min(1, env * shim) * fo; hU.uOpacity.value = env * shim * 0.8 * fo;
        if (sprReady) { // 卡通雪橇：遠處往霧色混一點、變淡；麋鹿奔跑換格（看不到而降速時跑慢一點）
          sprMat.opacity = env * fo; sprMat.color.setRGB(0.92, 0.92, 0.92).lerp(fogCol, fogK * 0.5);
          animT += sd * (0.5 + 0.5 * slow); setFrame(Math.floor(animT * SPR_FPS) % sprMeta.frames);
        }
        const gf = 1 - fogK * 0.5;
        _n.copy(sil.nose).applyMatrix4(group.matrixWorld); const nb = env * gf * (0.75 + 0.25 * Math.sin(t * TAU / 2.4));
        if (sprReady) hide(0); else setG(0, _n.x, _n.y, _n.z, 2.0 * silS, nb, 0.15 * nb, 0.1 * nb); // 卡通麋鹿沒有紅鼻子
        _n.copy(sprReady ? SPR_AURA : sil.aura).applyMatrix4(group.matrixWorld); const ak = sprReady ? 0.55 : 1, as = sprReady ? 4.5 : 7; setG(1, _n.x, _n.y, _n.z, as * silS, 0.26 * ak * env * gf, 0.19 * ak * env * gf, 0.1 * ak * env * gf); // 卡通雪橇：暖光小一點、淡一點（只是襯托）
        _e.copy(sprReady ? SPR_TAIL : sil.tail).applyMatrix4(group.matrixWorld);
        if (env > 0.05) { emitAcc += sd * slow * EMIT; while (emitAcc >= 1) { emitAcc -= 1; spawn(); } }
        panT -= dt; if (bellsOn && panT <= 0) { panT = 0.1; try { sleighBells.pan(Math.max(-1, Math.min(1, _p.dot(right)))); } catch (_) { /* 略過 */ } }
        if (!hoho && routeS >= sB) { hoho = true; speak('呵呵呵，聖誕快樂！', { volume: 0.6, hint: false }); }
        if (!final && looked >= LOOK_NEED) final = true; // 看夠了 → 這就是最後一趟
        if (routeS >= routeL) endPass();
      } else slow += (1 - slow) * (1 - Math.exp(-SLOW_K * sd));
      // ---- 星光粉：重力往下（上限 0.8～2.5 m/s）＋輕微漂移 → 停在屋頂／雪地閃 0.6 秒 → 0.6 秒淡掉 ----
      const psd = sd * slow;
      for (let i = 0; i < TAIL; i++) {
        const gi = 2 + i; if (!tLive[i]) continue;
        const o = i * 3; tAge[i] += psd; let b, s;
        if (tLand[i] < 0) {
          tVel[o + 1] = Math.max(-tTerm[i], tVel[o + 1] - FALL_G * psd);
          tPos[o] += (tVel[o] + 0.12 * Math.sin(t * 0.9 + tPh[i])) * psd; tPos[o + 1] += tVel[o + 1] * psd; tPos[o + 2] += tVel[o + 2] * psd;
          if (tPos[o + 1] <= tGnd[i]) { tPos[o + 1] = tGnd[i]; tLand[i] = 0; }
          const a = Math.min(1, tAge[i] / 6);
          b = Math.min(1, tAge[i] / 0.15) * (0.7 + 0.3 * Math.sin(t * tW[i] + tPh[i])) * (0.9 - 0.3 * a); s = tSz[i] * (1 - 0.35 * a);
          if (tAge[i] > 30) { tLive[i] = 0; hide(gi); continue; }
        } else {
          tLand[i] += psd; const L = tLand[i];
          if (L >= 1.2) { tLive[i] = 0; hide(gi); continue; }
          b = 0.8 * (0.7 + 0.3 * Math.sin(t * tW[i] * 1.3 + tPh[i])) * (L < 0.6 ? 1 : 1 - smooth((L - 0.6) / 0.6)); s = tSz[i] * 0.7; // 停住：略暗、略小
        }
        b *= 1 - 0.6 * fogOf(tPos[o], tPos[o + 1], tPos[o + 2]);
        setG(gi, tPos[o], tPos[o + 1], tPos[o + 2], s, tCol[o] * b, tCol[o + 1] * b, tCol[o + 2] * b);
      }
      // ---- 祝福字：0.9 秒淡入＋彈出 → 呼吸（0.92～1.0、週期 2.8 秒）→ 1.2 秒淡出＋上浮 0.4 m ----
      if (xt >= 0) {
        let a = 1, sc = 1, lift = 0;
        if (xt < TXT_IN) { const k = xt / TXT_IN; a = smooth(k); sc = 0.85 + 0.15 * backOut(k); }
        else if (xt >= HOLD_END) { const k = Math.min(1, (xt - HOLD_END) / FADE_OUT); a = 1 - smooth(k); lift = 0.4 * (1 - (1 - k) * (1 - k)); }
        txtAlpha = a;
        txt.visible = texReady && a > 0.001;
        if (txt.visible) {
          txtMat.opacity = a; txtMat.color.setScalar(0.96 + 0.04 * Math.sin(xt * TAU / 2.8));
          txt.position.copy(tC).addScaledVector(UP, lift); txt.scale.set(txtW / 4 * sc, txtH * sc, 1);
        }
        // 小星光：外框附近各自出生、閃一下（正弦）、往外漂；整體跟著字淡入淡出
        const sa = xt < HOLD_END ? smooth(xt / 0.6) : a;
        _n.set(-tR.z, 0, tR.x); // 面板法線（朝玩家）：比字稍微前面一點
        for (let i = 0; i < SPARK; i++) {
          const gi = 2 + TAIL + i;
          sAge[i] += sd;
          if (sAge[i] < 0) { if (gS[gi] !== 0) hide(gi); continue; }
          if (sLife[i] <= 0 || sAge[i] >= sLife[i]) {
            if (xt > HOLD_END + 0.5) { hide(gi); sLife[i] = 0; sAge[i] = -99; continue; }
            if (sLife[i] > 0) { sAge[i] = -Math.random() * 0.8; sLife[i] = 0; hide(gi); continue; }
            sparkBorn(i);
          }
          const x = (sX[i] + sVX[i] * sAge[i]) * sc, y = (sY[i] + sVY[i] * sAge[i]) * sc + lift, b = Math.sin(Math.PI * sAge[i] / sLife[i]) * sa * 0.85;
          setG(gi, tC.x + tR.x * x + _n.x * 0.1, tC.y + y, tC.z + tR.z * x + _n.z * 0.1, sSz[i], sCol[i * 3] * b, sCol[i * 3 + 1] * b, sCol[i * 3 + 2] * b);
        }
      }
      aP.needsUpdate = aC.needsUpdate = aS.needsUpdate = true;
      emitPhase();
    },
    /** 測試用：目前雪橇／路線／字／星光粉的狀態（會配置物件，只給測試呼叫） */
    debug() {
      const arr = (v) => [+v.x.toFixed(2), +v.y.toFixed(2), +v.z.toFixed(2)];
      _p.copy(pos).sub(head); const dist = _p.length(), hz = Math.hypot(_p.x, _p.z);
      let landed = 0, onRoof = 0, live = 0; const roofAt = [], snowAt = [];
      for (let i = 0; i < TAIL; i++) if (tLive[i]) { live++; if (tLand[i] >= 0 || tGnd[i] > 0.01) { const q = [+tPos[i * 3].toFixed(1), +tGnd[i].toFixed(2), +tPos[i * 3 + 2].toFixed(1)]; if (tLand[i] >= 0) landed++; if (tGnd[i] > 0.01) { if (tLand[i] >= 0) { onRoof++; if (roofAt.length < 8) roofAt.push(q); } } else if (tLand[i] >= 0 && snowAt.length < 4) snowAt.push(q); } }
      const az = Math.atan2(_p.x * right.x + _p.z * right.z, _p.x * fwd.x + _p.z * fwd.z) / DEG;
      return {
        phase: phaseNow(), passes, flying, u: routeS / routeL, pos: arr(pos), head: arr(head), dist: +dist.toFixed(2), elev: +(Math.atan2(_p.y, hz) / DEG).toFixed(1), az: +az.toFixed(1),
        sprite: { ready: sprReady, frame: sprFrame, opacity: +sprMat.opacity.toFixed(2), w: +(sprW * silS).toFixed(2), h: +(sprH * silS).toFixed(2) },
        occluded: flying ? blocked(head, pos) : null, fogK: +fogK.toFixed(3), flip, scale: +silS.toFixed(3), passDur: +passDur.toFixed(2), routeL: +routeL.toFixed(1),
        route: { A: arr(PA), B: arr(PB), C: arr(PC), houseA, houseC, Aoccluded: blocked(head, PA), Coccluded: blocked(head, PC), planMs: +planMs.toFixed(1), planMsTotal: +planMsTotal.toFixed(1), planFrames, planSync, stageMs: planLog.slice() },
        text: { ready: texReady, visible: txt.visible, alpha: +txtAlpha.toFixed(3), w: +txtW.toFixed(2), h: +txtH.toFixed(2), pos: arr(txt.position) },
        dust: { live, landed, onRoof, roofAt, snowAt }, xt: +xt.toFixed(2),
      };
    },
    dispose() {
      finish(); disposed = true; scene.remove(group); scene.remove(glow); scene.remove(txt);
      sil.geo.dispose(); body.material.dispose(); halo.material.dispose(); sprGeo.dispose(); sprMat.dispose(); // 卡通雪橇貼圖是共用的，不釋放
      txtGeo.dispose(); txtMat.dispose(); if (tex) tex.dispose();
      // glow.js 的四邊形 index／position 是所有光暈共用的：先拆掉再 dispose，避免把別人的 GPU buffer 一起刪掉（共用貼圖也不釋放）
      const g = glow.geometry; g.setIndex(null); g.deleteAttribute('position'); g.dispose(); glow.material.dispose();
    },
  };
  group.userData.api = api; // 測試入口（__gb.santaDbg 等）用 scene.getObjectByName('santa-flyby') 找到
  return api;
}
