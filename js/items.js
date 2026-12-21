// 飾品（7 種，圓潤 Q 版、糖果亮面、微暖光）與擺飾桌：全部程式產生。每種飾品的 geometry / material 只建一次、所有實例共用。
// 飾品座標約定：+Z 是「正面」、-Z 是貼牆的背面；'up' 類（樹、燈）原點在底部、+Y 是上方。
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { woodTexture, softDotTexture } from './textures.js';

export const ITEM_TYPES = ['star', 'candy', 'cane', 'tree', 'light', 'ball', 'gingerman'];
export const ITEM_VARIANTS = { star: 2, candy: 3, cane: 2, tree: 1, light: 1, ball: 3, gingerman: 1 };
export const TABLE = { x: 0.85, z: -0.45, topY: 0.7, hw: 0.68, hd: 0.28, trayR: 0.083, trayX: [-0.555, -0.37, -0.185, 0, 0.185, 0.37, 0.555], trayZ: 0.02 };

const C = (h) => new THREE.Color(h);
const D = Math.PI / 180;
export const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// 頂點色幾何：只留 position/normal/color，非索引，方便合併
export function vc(g, hex, sx = 1, sy = 1, sz = 1) {
  if (g.index) g = g.toNonIndexed();
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal'].includes(k)) g.deleteAttribute(k);
  if (sx !== 1 || sy !== 1 || sz !== 1) g.scale(sx, sy, sz);
  const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g;
}
export const mv = (g, x, y, z, rx = 0, ry = 0, rz = 0) => { if (rx) g.rotateX(rx); if (ry) g.rotateY(ry); if (rz) g.rotateZ(rz); return g.translate(x, y, z); };

// 程式上色：fn(position, normal, uv, outColor)，在幾何自己的局部座標算（之後再 mv 擺位置）
const _p = new THREE.Vector3(), _n = new THREE.Vector3(), _uv = new THREE.Vector2(), _c = new THREE.Color();
export function paint(g, fn) {
  if (g.index) g = g.toNonIndexed();
  const P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv, n = P.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    _p.fromBufferAttribute(P, i); _n.fromBufferAttribute(N, i); if (U) _uv.fromBufferAttribute(U, i);
    fn(_p, _n, _uv, _c); a[i * 3] = _c.r; a[i * 3 + 1] = _c.g; a[i * 3 + 2] = _c.b;
  }
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal'].includes(k)) g.deleteAttribute(k);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g;
}
// 膨膨的 Extrude：大 bevel ＋ 合併頂點重算法線 → 邊緣是平滑圓弧；z 置中（前面在 z = depth/2 + bt）
export function puffy(pts, depth, bt, bs, seg) {
  const g0 = new THREE.ExtrudeGeometry(new THREE.Shape(pts), { depth, bevelEnabled: true, bevelThickness: bt, bevelSize: bs, bevelSegments: seg, curveSegments: 1 });
  g0.deleteAttribute('uv'); g0.deleteAttribute('normal');
  const g = mergeVertices(g0, 1e-6); g0.dispose(); g.computeVertexNormals();
  return g.translate(0, 0, -depth / 2);
}
const lathe = (prof, seg) => new THREE.LatheGeometry(prof.map(([x, y]) => new THREE.Vector2(x, y)), seg);

// 五角星輪廓：尖角用小圓弧（n 段）磨圓；n = 0 是普通尖角
function starPts(R, rt, ri, n) {
  const pts = [];
  for (let i = 0; i < 5; i++) {
    const a = Math.PI / 2 + i * 2 * Math.PI / 5, ai = a + Math.PI / 5;
    if (!n) pts.push(new THREE.Vector2(Math.cos(a) * R, Math.sin(a) * R));
    else for (let k = 0; k <= n; k++) { const b = a - 1 + 2 * k / n; pts.push(new THREE.Vector2(Math.cos(a) * (R - rt) + Math.cos(b) * rt, Math.sin(a) * (R - rt) + Math.sin(b) * rt)); }
    pts.push(new THREE.Vector2(Math.cos(ai) * ri, Math.sin(ai) * ri));
  }
  return pts;
}
// 小緞帶蝴蝶結（原點在結，面向 +Z）
function bow(col, s = 1) {
  const p = [mv(vc(new THREE.SphereGeometry(0.0034 * s, 6, 4), col, 1, 1, 0.7), 0, 0, 0.0015 * s)];
  for (const sx of [-1, 1]) {
    p.push(mv(vc(new THREE.SphereGeometry(0.0062 * s, 6, 4), col, 1.35, 0.8, 0.5), sx * 0.0072 * s, 0.001 * s, 0, 0, 0, sx * 0.35));
    p.push(mv(vc(new THREE.ConeGeometry(0.0024 * s, 0.009 * s, 4), col), sx * 0.0035 * s, -0.0058 * s, 0, 0, 0, sx * 0.45));
  }
  return mergeGeometries(p);
}

const GOLD = C('#ffb62a'), GOLD_HI = C('#fff0a8'), INK = '#2a1a12', BLUSH = '#ff7f95', WHITE = C('#fff8f2');
function starGeo(face) { // 膨膨圓角星；face = 笑臉星
  const g = paint(puffy(starPts(0.04, 0.011, 0.019, 4), 0.004, 0.007, 0.006, 4), (p, n, uv, c) =>
    c.lerpColors(GOLD, GOLD_HI, Math.min(1, smooth(0.2, 1, n.z) * 0.55 + smooth(-0.02, 0.04, p.y - p.x * 0.5) * 0.3)));
  if (!face) return g;
  const z = 0.009, parts = [g];
  for (const s of [-1, 1]) {
    parts.push(mv(vc(new THREE.SphereGeometry(0.0042, 6, 5), INK, 1, 1.15, 0.45), s * 0.0105, 0.004, z));
    parts.push(mv(vc(new THREE.SphereGeometry(0.0046, 6, 4), BLUSH, 1.3, 0.75, 0.3), s * 0.0145, -0.0035, z - 0.0004));
  }
  parts.push(mv(vc(new THREE.TorusGeometry(0.0062, 0.0014, 3, 8, Math.PI), INK), 0, -0.002, z + 0.0004, 0, 0, Math.PI));
  return mergeGeometries(parts);
}

const CANDY_V = [['#e8243a', '#2fae4e'], ['#1f9e48', '#e8243a'], ['#ff7fb0', '#f2c14e']];
function candyGeo(v) { // 棒棒糖：膨圓餅（Lathe 極座標網格，頂點色畫三臂螺旋）＋白棒＋緞帶
  const [col, rib] = CANDY_V[v % 3], R = 0.03, H = 0.0085, stripe = C(col), rs = [0, 0.2, 0.4, 0.6, 0.78, 0.92, 1], prof = [];
  const f = (r) => H * Math.pow(Math.max(0, 1 - r * r), 0.4);
  for (let i = 0; i < rs.length; i++) prof.push([rs[i] * R, -f(rs[i])]);
  for (let i = rs.length - 2; i >= 0; i--) prof.push([rs[i] * R, f(rs[i])]);
  const disc = paint(lathe(prof, 28).rotateX(Math.PI / 2), (p, n, uv, c) => {
    const rho = Math.hypot(p.x, p.y) / R, th = Math.atan2(p.y, p.x);
    c.lerpColors(WHITE, stripe, smooth(-0.3, 0.3, Math.sin(3 * th + rho * 8.5)));
  });
  return mergeGeometries([mv(disc, 0, 0.012, 0), mv(vc(new THREE.CylinderGeometry(0.0035, 0.0035, 0.042, 8, 1), '#fffaf0'), 0, -0.019, 0),
    mv(bow(rib), 0, -0.02, 0.004)]);
}

function caneGeo(withBow) { // J 形拐杖糖：飽滿管子＋紅白斜紋（頂點色）＋圓端蓋
  const pts = [], r = 0.0225, cy = 0.065, TR = 0.0095, red = C('#e01f35');
  for (let i = 0; i <= 5; i++) pts.push(new THREE.Vector3(0, (cy * i) / 5, 0));
  for (let i = 1; i <= 14; i++) { const a = Math.PI - (i / 14) * (Math.PI * 1.18); pts.push(new THREE.Vector3(r + Math.cos(a) * r, cy + Math.sin(a) * r, 0)); }
  const curve = new THREE.CatmullRomCurve3(pts);
  const tube = paint(new THREE.TubeGeometry(curve, 44, TR, 7), (p, n, uv, c) => c.lerpColors(WHITE, red, smooth(-0.25, 0.25, Math.sin((uv.x * 9 + uv.y) * Math.PI * 2))));
  const a = curve.getPoint(0), b = curve.getPoint(1);
  const parts = [tube, mv(vc(new THREE.SphereGeometry(TR, 7, 5), '#fff8f2'), a.x, a.y, a.z), mv(vc(new THREE.SphereGeometry(TR, 7, 5), '#e01f35'), b.x, b.y, b.z)];
  if (withBow) parts.push(mv(bow('#1f9a4a', 1.1), 0, 0.044, TR * 0.85));
  return mergeGeometries(parts).translate(-0.0225, -0.04, 0);
}

function tierGeo(r, h, snowT) { // 圓潤的一層樹：圓底邊、上半蓋雪（鋸齒狀糖霜滴）
  const g = lathe([[0, 0], [0.8, 0], [1, 0.08], [0.95, 0.22], [0.8, 0.38], [0.6, 0.55], [0.35, 0.78], [0, 1]].map(([a, b]) => [a * r, b * h]), 14);
  const green = C('#2e9c50'), dark = C('#1c7a3c'), snow = C('#fbfdff');
  return paint(g, (p, n, uv, c) => {
    const t = p.y / h, th = Math.atan2(p.x, p.z);
    c.lerpColors(dark, green, smooth(0, 0.5, t)).lerp(snow, smooth(-0.05, 0.05, t - snowT - 0.07 * Math.cos(7 * th)));
  });
}
function treeGeo() {
  const p = [mv(vc(new THREE.CylinderGeometry(0.008, 0.009, 0.014, 8, 1), '#8a5a30'), 0, 0.007, 0)];
  const L = [[0.037, 0.036, 0.012, 0.3], [0.029, 0.032, 0.034, 0.32], [0.021, 0.03, 0.054, 0.5]];
  for (const [r, h, y, s] of L) p.push(mv(tierGeo(r, h, s), 0, y, 0));
  const st = new THREE.ExtrudeGeometry(new THREE.Shape(starPts(0.011, 0, 0.0055, 0)), { depth: 0.003, bevelEnabled: true, bevelThickness: 0.0015, bevelSize: 0.001, bevelSegments: 1, curveSegments: 1 });
  p.push(mv(vc(st, '#ffd43a'), 0, 0.092, -0.0015));
  [[0, -0.7, '#e8243a'], [0, 0.8, '#f2c14e'], [1, 0.1, '#4fb6ff'], [2, -0.5, '#ff8fb8']].forEach(([i, ph, c]) => {
    const [r, h, y] = L[i], rr = r * 0.98 + 0.003;
    p.push(mv(vc(new THREE.SphereGeometry(0.0048, 6, 4), c), Math.sin(ph) * rr, y + 0.1 * h, Math.cos(ph) * rr));
  });
  return mergeGeometries(p).scale(0.85, 0.85, 0.85);
}

function lightGeo() { // 圓胖燈泡（暖色，越上越亮）＋金色螺紋燈頭
  const lo = C('#ffc65a'), hi = C('#fff4c8'), g0 = C('#6e5020'), g1 = C('#d6b060');
  const bulb = paint(lathe([[0.008, 0.016], [0.015, 0.021], [0.0205, 0.029], [0.0228, 0.039], [0.0218, 0.049], [0.0178, 0.057], [0.0105, 0.0625], [0, 0.064]], 16),
    (p, n, uv, c) => c.lerpColors(lo, hi, Math.min(1, smooth(0.02, 0.062, p.y) * 0.6 + Math.max(0, n.z) * 0.3)));
  const cap = paint(lathe([[0, 0], [0.0105, 0], [0.0122, 0.002], [0.0112, 0.005], [0.0124, 0.008], [0.0112, 0.011], [0.0124, 0.014], [0.0108, 0.018], [0.0085, 0.021]], 12),
    (p, n, uv, c) => c.lerpColors(g0, g1, 0.3 + 0.7 * smooth(-0.6, 0.6, n.y * 0.8 + n.z * 0.5)));
  return mergeGeometries([bulb, cap]);
}

const BALL_R = 0.028;
function ballGeo(v) { // 亮面吊球：0 紅底白雪花、1 金色斜紋、2 綠色＋金腰帶；金色吊頭＋細環
  const R = BALL_R, sph = new THREE.SphereGeometry(R, 20, 14);
  const hl = (n) => smooth(0.2, 1, n.z * 0.7 + n.y * 0.5 - n.x * 0.3);
  const body = v === 1
    ? paint(sph, (p, n, uv, c) => c.lerpColors(C('#d9a032'), C('#fff0c4'), smooth(-0.3, 0.3, Math.sin(Math.atan2(p.x, p.z) * 4 + (p.y / R) * 3))).lerp(WHITE, hl(n) * 0.25))
    : paint(sph, (p, n, uv, c) => c.lerpColors(C(v ? '#16773a' : '#c0182a'), C(v ? '#4cc46c' : '#ff4d55'), hl(n)));
  const parts = [body, mv(vc(new THREE.CylinderGeometry(0.0075, 0.009, 0.009, 10, 1), '#d9a83a'), 0, R + 0.0015, 0),
    mv(vc(new THREE.TorusGeometry(0.0045, 0.0013, 4, 10), '#f0c860'), 0, R + 0.0105, 0)];
  if (v === 0) {
    const q = new THREE.Quaternion(), Z = new THREE.Vector3(0, 0, 1);
    for (const [x, y, z] of [[-0.38, 0.32, 0.87], [0.45, -0.08, 0.89], [-0.05, -0.55, 0.83]]) {
      const d = new THREE.Vector3(x, y, z).normalize(), fl = [];
      for (let k = 0; k < 3; k++) fl.push(vc(new THREE.BoxGeometry(0.012, 0.0018, 0.0012), '#ffffff').rotateZ(k * Math.PI / 3));
      const g = mergeGeometries(fl).applyQuaternion(q.setFromUnitVectors(Z, d));
      parts.push(g.translate(d.x * (R + 0.0004), d.y * (R + 0.0004), d.z * (R + 0.0004)));
    }
  }
  if (v === 2) parts.push(mv(vc(new THREE.TorusGeometry(R * 1.01, 0.0022, 4, 24), '#f2c14e'), 0, 0, 0, Math.PI / 2));
  return mergeGeometries(parts);
}

function gingerPts() { // 薑餅人輪廓（頭、手、腳都是圓弧）
  const P = [], pt = (x, y) => P.push(new THREE.Vector2(x, y));
  const arc = (cx, cy, r, a0, a1, n) => { for (let k = 0; k <= n; k++) { const a = (a0 + (a1 - a0) * k / n) * D; pt(cx + Math.cos(a) * r, cy + Math.sin(a) * r); } };
  arc(0, 0.03, 0.0165, -60, 240, 9); pt(-0.0155, 0.0115);
  arc(-0.031, 0.0045, 0.0075, 90, 270, 3); pt(-0.0145, -0.005); pt(-0.0155, -0.019);
  arc(-0.0195, -0.039, 0.0088, 170, 360, 3); pt(0, -0.0225);
  arc(0.0195, -0.039, 0.0088, 180, 370, 3); pt(0.0155, -0.019); pt(0.0145, -0.005);
  arc(0.031, 0.0045, 0.0075, -90, 90, 3); pt(0.0155, 0.0115);
  return P;
}
function gingerGeo() { // 圓潤薑餅人：烤色邊緣較深＋白糖霜（手腳波紋、笑嘴）＋紅綠鈕扣＋眼睛腮紅
  const dark = C('#9a5524'), light = C('#d68d4c'), z = 0.009, ICE = '#fffaf2';
  const parts = [paint(puffy(gingerPts(), 0.006, 0.006, 0.0035, 3), (p, n, uv, c) => c.lerpColors(dark, light, smooth(0.1, 0.95, n.z)))];
  for (const [x, y, a] of [[-0.027, 0.0045, 180], [0.027, 0.0045, 0], [-0.0185, -0.034, -101], [0.0185, -0.034, -79]])
    parts.push(mv(vc(new THREE.TorusGeometry(0.0055, 0.0012, 3, 4, Math.PI), ICE), x, y, z, 0, 0, (a - 90) * D));
  parts.push(mv(vc(new THREE.TorusGeometry(0.005, 0.0011, 3, 8, Math.PI), ICE), 0, 0.0285, z + 0.0003, 0, 0, Math.PI));
  for (const s of [-1, 1]) {
    parts.push(mv(vc(new THREE.SphereGeometry(0.0026, 5, 4), INK, 1, 1.1, 0.5), s * 0.0055, 0.0335, z));
    parts.push(mv(vc(new THREE.SphereGeometry(0.0028, 5, 4), BLUSH, 1.3, 0.8, 0.3), s * 0.0098, 0.0275, z - 0.0003));
  }
  parts.push(mv(vc(new THREE.SphereGeometry(0.0032, 6, 4), '#e8243a', 1, 1, 0.55), 0, 0.006, z));
  parts.push(mv(vc(new THREE.SphereGeometry(0.0032, 6, 4), '#2fae4e', 1, 1, 0.55), 0, -0.0065, z));
  return mergeGeometries(parts);
}

// ---- 共用資源（只建一次） ----
export function createItemKit() {
  const geos = { star0: starGeo(false), star1: starGeo(true), candy0: candyGeo(0), candy1: candyGeo(1), candy2: candyGeo(2), cane0: caneGeo(false), cane1: caneGeo(true),
    tree: treeGeo(), light: lightGeo(), ball0: ballGeo(0), ball1: ballGeo(1), ball2: ballGeo(2), gingerman: gingerGeo() };
  geos.star = geos.star0; geos.cane = geos.cane0; geos.ball = geos.ball0; // 舊名相容
  for (const g of Object.values(geos)) g.computeBoundingBox();
  const std = (o) => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0, emissive: '#ffdcae', emissiveIntensity: 0.1, ...o });
  const candyMat = std({ roughness: 0.36 });
  // 燈：只有燈泡（頂點色 r≈1）發暖光，金屬頭幾乎不發光
  const lightMat = std({ roughness: 0.35, emissive: '#ffc874', emissiveIntensity: 0.9 });
  lightMat.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('vec3 totalEmissiveRadiance = emissive;', 'vec3 totalEmissiveRadiance = emissive * ( 0.08 + 0.92 * smoothstep( 0.8, 0.95, vColor.r ) );'); };
  const mats = { star: std({ roughness: 0.4, emissive: '#ffbe55', emissiveIntensity: 0.15 }), candy: candyMat, cane: candyMat, ball: std({ roughness: 0.35, emissiveIntensity: 0.12 }),
    tree: std({ roughness: 0.5, emissiveIntensity: 0.08 }), gingerman: std({ roughness: 0.5 }), light: lightMat };
  const outlineMat = new THREE.MeshBasicMaterial({ color: 0xfff0a0, side: THREE.BackSide, transparent: true, opacity: 0.85 });
  const ghostMat = new THREE.MeshBasicMaterial({ color: 0x9fe8ff, transparent: true, opacity: 0.5, depthWrite: false });
  const glowMat = new THREE.SpriteMaterial({ map: softDotTexture(), color: 0xffb860, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  const META = { star: { depth: 0.009, up: false, r: 0.05 }, candy: { depth: 0.0095, up: false, r: 0.05 }, cane: { depth: 0.0095, up: false, r: 0.05 },
    tree: { depth: 0.03, up: true, r: 0.05 }, light: { depth: 0.023, up: true, r: 0.04 }, ball: { depth: BALL_R, up: false, r: 0.045 }, gingerman: { depth: 0.009, up: false, r: 0.055 } };
  for (const m of [...Object.values(mats), outlineMat, ghostMat, glowMat]) m.userData.keepAlive = true;
  const kit = {
    geos, mats, ghostMat, META,
    geoFor(type, variant = 0) { const n = ITEM_VARIANTS[type] || 1; return n > 1 ? geos[type + (Math.abs(variant | 0) % n)] : geos[type]; },
    // 建一個飾品（Group）：body ＋ hover 外框 ＋（燈）柔光 sprite。共用 geometry/material，dispose 時不要釋放它們
    make(type, variant = 0) {
      const geo = kit.geoFor(type, variant), it = new THREE.Group(), meta = META[type];
      const body = new THREE.Mesh(geo, mats[type]); it.add(body);
      const c = geo.boundingBox.getCenter(new THREE.Vector3());
      const ol = new THREE.Mesh(geo, outlineMat); ol.scale.setScalar(1.22); ol.position.copy(c).multiplyScalar(1 - 1.22); ol.visible = false; it.add(ol);
      if (type === 'light') { const sp = new THREE.Sprite(glowMat); sp.position.set(0, 0.04, 0); sp.scale.setScalar(0.15); it.add(sp); }
      it.name = 'decor-' + type;
      it.userData = { isDecor: true, type, variant, depth: meta.depth, up: meta.up, radius: meta.r, center: c, outline: ol, hover: false, state: 'tray', home: -1, slot: -1, pop: 0, vel: new THREE.Vector3(), bs: 1 };
      return it;
    },
    update(t) { glowMat.opacity = 0.5 + 0.15 * Math.sin(t * 1.6); }, // 週期約 3.9 秒，慢慢呼吸不閃
  };
  return kit;
}

// ---- 擺飾桌：木頭桌＋7 個托盤 ----
export function createTable() {
  const g = new THREE.Group(); g.name = 'table';
  const wood = [];
  const box = (w, h, d, x, y, z) => wood.push(new THREE.BoxGeometry(w, h, d).translate(x, y, z));
  box(TABLE.hw * 2, 0.04, TABLE.hd * 2, 0, TABLE.topY - 0.02, 0);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(0.05, TABLE.topY - 0.04, 0.05, sx * (TABLE.hw - 0.05), (TABLE.topY - 0.04) / 2, sz * (TABLE.hd - 0.05));
  g.add(new THREE.Mesh(mergeGeometries(wood), new THREE.MeshLambertMaterial({ map: woodTexture(), emissive: '#1a0e06' })));
  const trayColors = ['#ffd43a', '#ff8fb8', '#e8f6ff', '#9be08a', '#ffb860', '#ff6b6b', '#c98a4a'], trays = [];
  TABLE.trayX.forEach((x, i) => {
    trays.push(vc(mv(new THREE.CylinderGeometry(TABLE.trayR, TABLE.trayR - 0.008, 0.012, 24), x, TABLE.topY + 0.006, TABLE.trayZ), '#f6ecd8'));
    trays.push(vc(mv(new THREE.TorusGeometry(TABLE.trayR, 0.007, 6, 28), x, TABLE.topY + 0.012, TABLE.trayZ, Math.PI / 2), trayColors[i % trayColors.length]));
  });
  g.add(new THREE.Mesh(mergeGeometries(trays), new THREE.MeshLambertMaterial({ vertexColors: true, emissive: '#1a1a1a' })));
  // 托盤第 slot 格的桌面座標（slot 0~2 排成三角形，3 是額外的中間位置）
  g.userData.slotLocal = (tray, slot, up, out) => {
    const a = Math.PI / 2 + slot * Math.PI * 2 / 3, rr = slot === 3 ? 0 : 0.04;
    return out.set(TABLE.trayX[tray] + Math.cos(a) * rr, TABLE.topY + 0.012 + (slot === 3 ? 0.03 : 0) + (up ? 0 : 0.012), TABLE.trayZ - Math.sin(a) * rr * 0.9);
  };
  return g;
}
