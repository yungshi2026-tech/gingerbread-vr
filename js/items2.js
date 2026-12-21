// 第二關（屋內）的飾品 7 種（圓潤 Q 版、緞帶亮面、微暖光）＋木頭玩具工作桌：全部程式產生，尺寸是屋子放大後的公尺尺度。
// 介面和 items.js 的 createItemKit / createTable 一樣（decor.js 兩關共用同一套抓取／吸附／補充邏輯）。
// 座標約定：+Z 是正面、-Z 貼牆；原點在飾品中心，depth = 原點到牆面的距離。同種（同 variant）共用 geometry、同種共用 material。
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { woodTexture } from './textures.js';
import { vc, mv, paint, puffy, smooth } from './items.js';

export const ITEM_TYPES2 = ['wreath', 'bow', 'garland', 'bell', 'cane', 'stocking', 'gift'];
export const ITEM_VARIANTS2 = { wreath: 3, bow: 3, garland: 1, bell: 1, cane: 2, stocking: 3, gift: 3 };
export const ITEM_NAMES2 = { wreath: '花圈', bow: '蝴蝶結', garland: '松枝花環', bell: '鈴鐺', cane: '拐杖糖', stocking: '聖誕襪', gift: '禮物盒' };
// depth：貼牆時原點離牆面；r：挑選半徑；rest：躺在桌上時原點離桌面的高度
const META = { wreath: { depth: 0.05, r: 0.2, rest: 0.13 }, bow: { depth: 0.03, r: 0.17, rest: 0.08 }, garland: { depth: 0.036, r: 0.3, rest: 0.08 },
  bell: { depth: 0.06, r: 0.11, rest: 0.1 }, cane: { depth: 0.043, r: 0.2, rest: 0.11 }, stocking: { depth: 0.032, r: 0.17, rest: 0.11 }, gift: { depth: 0.078, r: 0.14, rest: 0.08 } };
// 長方形工作桌：hw/hd = 半長/半寬；xs/frontZ = 每種飾品（slot 0）的位置（依種類數自動排開：花環太長放中間、往後錯開，其餘前後交錯）；backZ = 多餘飾品（slot 1）那排
const COLS = ['wreath', 'bow', 'bell', 'garland', 'cane', 'stocking', 'gift'].filter((t) => ITEM_TYPES2.includes(t)); // 由左到右
for (const t of ITEM_TYPES2) if (!COLS.includes(t)) COLS.push(t);
const HW = 0.68, STEP = (HW * 2 - 0.24) / Math.max(1, COLS.length - 1);
export const TABLE2 = { topY: 0.7, hw: HW, hd: 0.34, backZ: 0.2,
  xs: ITEM_TYPES2.map((t) => +(-(HW - 0.12) + COLS.indexOf(t) * STEP).toFixed(3)),
  frontZ: ITEM_TYPES2.map((t) => (t === 'garland' ? 0.07 : COLS.indexOf(t) % 2 ? -0.05 : -0.17)) };
const BULBS = ['#ff4040', '#ffc040', '#4aa0ff', '#fff2c8', '#ff7ad0'];

const C = (h) => new THREE.Color(h);
const RED = C('#d8262c'), GREEN = C('#1f8a44'), GOLD = C('#f2b630'), GOLD_HI = C('#fff0a8'), WHITE_HI = C('#fff6ea'), SNOW = C('#f6fbff');
const rnd = (i) => { const s = Math.sin(i * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
const strip = (g) => { if (g.index) g = g.toNonIndexed(); for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k); return g; };
const sph = (r, x, y, z, hex, sx = 1, sy = 1, sz = 1, w = 8, h = 6) => mv(vc(new THREE.SphereGeometry(r, w, h), hex, sx, sy, sz), x, y, z);
const ico = (r, x, y, z, hex) => mv(vc(new THREE.IcosahedronGeometry(r, 0), hex), x, y, z);
const sheen = (c, n, k = 0.22) => c.lerp(WHITE_HI, k * smooth(0.2, 1, n.y * 0.6 + n.z * 0.5)); // 朝上／朝前稍亮＝緞帶亮面
// 把沿 +Y 的幾何轉向 dir 並放到 (x,y,z)
const _q = new THREE.Quaternion(), _m = new THREE.Matrix4(), _Y = new THREE.Vector3(0, 1, 0), _one = new THREE.Vector3(1, 1, 1);
const aim = (g, dir, x, y, z) => g.applyMatrix4(_m.compose(new THREE.Vector3(x, y, z), _q.setFromUnitVectors(_Y, dir.clone().normalize()), _one));
// 在既有頂點色上再調色（雪、亮面）
const _p = new THREE.Vector3(), _n = new THREE.Vector3(), _c = new THREE.Color();
function tint(g, fn) {
  const P = g.attributes.position, N = g.attributes.normal, A = g.attributes.color;
  for (let i = 0; i < P.count; i++) { _p.fromBufferAttribute(P, i); _n.fromBufferAttribute(N, i); _c.fromBufferAttribute(A, i); fn(_p, _n, _c); A.setXYZ(i, _c.r, _c.g, _c.b); }
  return g;
}
const snowTop = (p, n, c, y0) => c.lerp(SNOW, 0.9 * smooth(0.4, 0.8, n.y) * smooth(y0, y0 + 0.05, p.y));
const lathe = (prof, seg) => new THREE.LatheGeometry(prof.map(([x, y]) => new THREE.Vector2(x, y)), seg);
const goldPaint = (g) => paint(g, (p, n, uv, c) => c.lerpColors(GOLD, GOLD_HI, Math.min(1, smooth(0.1, 1, n.y * 0.5 + n.z * 0.7) * 0.75)));

// 大蝴蝶結（結在原點、面向 +Z、寬約 2s）：兩個壓扁變形的 Torus 緞帶耳（靠結那側收窄）＋圓結＋兩條 V 口垂尾
// col：色碼或 (p, c) => 設色；lvl 0/1/2 = 面數
const BOW_Q = [[4, 6, 5, 3, 1], [5, 10, 7, 5, 1], [8, 16, 10, 8, 3]];
function bigBow(s, col, lvl = 1, tails = true) {
  const Q = BOW_Q[lvl], p = [];
  for (const sx of [-1, 1]) {
    const t = new THREE.TorusGeometry(0.4 * s, 0.15 * s, Q[0], Q[1]), P = t.attributes.position;
    for (let i = 0; i < P.count; i++) {
      const f = 0.35 + 0.65 * smooth(-0.5 * s, 0.3 * s, P.getX(i) * sx);
      P.setXYZ(i, P.getX(i), P.getY(i) * f * 0.8, P.getZ(i) * (0.45 + 0.35 * f));
    }
    t.computeVertexNormals();
    p.push(mv(strip(t), sx * 0.46 * s, 0.06 * s, -0.02 * s, 0, 0, sx * 0.2));
    if (tails) {
      const tp = [[-0.09, 0.05], [0.09, 0.05], [0.12, -0.72], [0, -0.6], [-0.1, -0.76]].map(([x, y]) => new THREE.Vector2(x * s, y * s));
      p.push(mv(strip(puffy(tp, 0.02 * s, 0.035 * s, 0.03 * s, Q[4])), sx * 0.08 * s, -0.08 * s, -0.04 * s, 0, 0, sx * 0.35));
    }
  }
  p.push(mv(strip(new THREE.SphereGeometry(0.2 * s, Q[2], Q[3]).scale(1, 1.1, 0.85)), 0, 0, 0.05 * s));
  return paint(mergeGeometries(p), (q, n, uv, c) => { if (typeof col === 'function') col(q, c); else c.set(col); sheen(c, n); });
}
const plaid = (p, c) => { // 紅綠格紋＋細金線
  const k = 55, b = Math.max(smooth(0.55, 0.85, Math.sin(p.x * k)), smooth(0.55, 0.85, Math.sin(p.y * k)));
  const l = Math.max(smooth(0.93, 0.99, Math.sin(p.x * k + 2.2)), smooth(0.93, 0.99, Math.sin(p.y * k + 2.2)));
  c.copy(RED).lerp(GREEN, b * 0.85).lerp(GOLD, l * 0.7);
};
function smallBell(s) { // 小金鈴（頂在 +y）
  return goldPaint(lathe([[0.0001, 0.022], [0.01, 0.02], [0.014, 0.008], [0.017, -0.01], [0.022, -0.02], [0.0001, -0.016]].map(([x, y]) => [x * s, y * s]), 8));
}
function starGeo(R, ri) {
  const pts = []; for (let i = 0; i < 10; i++) { const a = Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? ri : R; pts.push(new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r)); }
  return goldPaint(puffy(pts, 0.004, 0.006, 0.004, 1));
}

function wreathGeo(v) { // 蓬鬆松枝環（底環＋很多小圓錐針葉、深淺綠）＋紅果簇＋大紅蝴蝶結＋薄雪；v1 金鈴、v2 小星星
  const R = 0.15, greens = ['#17602f', '#2a8a45', '#4cb860'], g = [vc(new THREE.TorusGeometry(R, 0.046, 6, 20), '#1d6e3a')];
  for (let i = 0; i < 34; i++) {
    const a = (i / 34) * Math.PI * 2 + rnd(i) * 0.2, ring = i % 3, rr = R + (ring - 1) * 0.036;
    const ox = Math.cos(a), oy = Math.sin(a), dir = new THREE.Vector3(-oy * 0.8 + ox * (ring - 1) * 0.9, ox * 0.8 + oy * (ring - 1) * 0.9, 0.45 + 0.4 * rnd(i + 7));
    g.push(aim(vc(new THREE.ConeGeometry(0.022, 0.075, 4, 1, true), greens[(i * 7 + ring) % 3]), dir, ox * rr, oy * rr, 0.022 + 0.008 * (ring === 1)));
  }
  const pine = tint(mergeGeometries(g), (p, n, c) => snowTop(p, n, c, 0.06));
  const p = [pine];
  for (const a of [0.35, 1.2, 1.95, 2.8]) for (let k = 0; k < 2; k++) {
    const b = a + (k - 0.5) * 0.12, r = R + 0.012 - k * 0.02; p.push(ico(0.017, Math.cos(b) * r, Math.sin(b) * r, 0.055 + k * 0.006, k ? '#c81e2a' : '#ee3434'));
  }
  p.push(mv(bigBow(0.1, '#d8262c', 1), 0, -0.15, 0.07));
  if (v === 1) for (const s of [-1, 1]) p.push(mv(smallBell(1.4), s * 0.04, -0.2, 0.08, 0, 0, s * 0.3));
  if (v === 2) p.push(mv(starGeo(0.036, 0.016), 0, 0.17, 0.06));
  return mergeGeometries(p);
}
function bowGeo(v) { return mv(bigBow(0.17, [RED.getStyle(), GOLD.getStyle(), plaid][v], 2), 0, 0.03, 0); }
function garlandGeo() { // 往下彎的蓬鬆松枝＋圓胖燈泡（燈頭）＋兩端小蝴蝶結
  const pts = [[-0.36, 0.07], [-0.2, -0.02], [0, -0.06], [0.2, -0.02], [0.36, 0.07]].map(([x, y]) => new THREE.Vector3(x, y, 0)), curve = new THREE.CatmullRomCurve3(pts);
  const g = [vc(new THREE.TubeGeometry(curve, 18, 0.034, 6), '#1d6e3a')], greens = ['#17602f', '#2a8a45', '#4cb860'];
  for (let i = 0; i < 30; i++) {
    const t = (i + 0.5) / 30, q = curve.getPoint(t), T = curve.getTangent(t), a = i * 2.4;
    const dir = T.clone().multiplyScalar(i % 2 ? 0.8 : -0.8).add(new THREE.Vector3(0, Math.cos(a) * 0.7, 0.35 + Math.abs(Math.sin(a)) * 0.6));
    g.push(aim(vc(new THREE.ConeGeometry(0.02, 0.065, 4, 1, true), greens[i % 3]), dir, q.x, q.y + Math.cos(a) * 0.014, 0.016));
  }
  const p = [tint(mergeGeometries(g), (q, n, c) => snowTop(q, n, c, 0.0))];
  for (let i = 0; i < 7; i++) {
    const q = curve.getPoint(0.1 + i * 0.8 / 6);
    p.push(vc(new THREE.CylinderGeometry(0.011, 0.012, 0.016, 6, 1, true).translate(q.x, q.y - 0.026, 0.04), '#c9a24a'), sph(0.025, q.x, q.y - 0.054, 0.04, BULBS[i % BULBS.length], 1, 1.2, 1, 7, 5));
  }
  p.push(mv(bigBow(0.06, '#d8262c', 0, false), -0.36, 0.07, 0.04), mv(bigBow(0.06, '#d8262c', 0, false), 0.36, 0.07, 0.04));
  return mergeGeometries(p);
}
function bellGeo() { // Lathe 鐘形（金色亮面、有內壁）＋鈴舌＋吊環＋頂上紅蝴蝶結＋松枝與冬青葉
  const prof = [[0.0001, 0.092], [0.022, 0.09], [0.038, 0.078], [0.047, 0.05], [0.052, 0.01], [0.06, -0.035], [0.078, -0.062], [0.094, -0.08], [0.096, -0.09],
    [0.086, -0.094], [0.072, -0.085], [0.05, -0.06], [0.0001, -0.05]];
  const p = [goldPaint(lathe(prof, 18)), sph(0.022, 0, -0.092, 0, '#d89a1c'), mv(vc(new THREE.TorusGeometry(0.016, 0.005, 4, 10), '#e0a828'), 0, 0.104, 0)];
  for (let i = 0; i < 6; i++) { const a = 0.5 + i * 0.42; p.push(aim(vc(new THREE.ConeGeometry(0.012, 0.06, 4, 1, true), i % 2 ? '#2a8a45' : '#17602f'), new THREE.Vector3(Math.cos(a), Math.sin(a) * 0.6 + 0.2, 0.3), Math.cos(a) * 0.03, 0.095 + Math.sin(a) * 0.01, 0.01)); }
  for (const s of [-1, 1]) p.push(sph(0.034, s * 0.045, 0.085, 0.012, '#1f8a44', 1, 0.36, 0.15, 6, 4).rotateZ(0)); // 冬青葉
  p[p.length - 1].translate(0, 0, 0); p.push(mv(bigBow(0.07, '#d8262c', 1), 0, 0.105, 0.03));
  return mergeGeometries(p);
}
function caneGeo(withBow) { // 和第一關一樣的 J 形圓胖拐杖糖（紅白斜紋頂點色＋圓端蓋），放大 4.5 倍
  const pts = [], r = 0.0225, cy = 0.065, TR = 0.0095, K = 4.5, red = C('#e01f35'), white = C('#fff8f2');
  for (let i = 0; i <= 5; i++) pts.push(new THREE.Vector3(0, (cy * i) / 5, 0));
  for (let i = 1; i <= 14; i++) { const a = Math.PI - (i / 14) * (Math.PI * 1.18); pts.push(new THREE.Vector3(r + Math.cos(a) * r, cy + Math.sin(a) * r, 0)); }
  const curve = new THREE.CatmullRomCurve3(pts);
  const tube = paint(new THREE.TubeGeometry(curve, 40, TR, 9), (p, n, uv, c) => sheen(c.lerpColors(white, red, smooth(-0.25, 0.25, Math.sin((uv.x * 9 + uv.y) * Math.PI * 2))), n, 0.15));
  const a = curve.getPoint(0), b = curve.getPoint(1);
  const parts = [tube, sph(TR, a.x, a.y, a.z, '#fff8f2', 1, 1, 1, 9, 6), sph(TR, b.x, b.y, b.z, '#e01f35', 1, 1, 1, 9, 6)];
  if (withBow) parts.push(mv(bigBow(0.012, '#1f9a4a', 0, true), 0, 0.044, TR * 0.85));
  return mergeGeometries(parts).translate(-0.0225, -0.04, 0).scale(K, K, K);
}
const STOCK = [['#d8262c', '#ffffff', '#2a8a45'], ['#1f8a44', '#ffffff', '#d8262c'], ['#f6eee2', '#d8262c', '#d8262c']]; // 襪身、圖樣、吊環
function flake(s, hex) { const p = []; for (let k = 0; k < 3; k++) p.push(vc(new THREE.BoxGeometry(s, s * 0.13, 0.003).rotateZ(k * Math.PI / 3), hex)); return mergeGeometries(p); }
function stockingGeo(v) { // 圓潤襪型（大 bevel Extrude）＋白色毛絨襪口（小球合併）＋雪花圖樣＋吊環；v2 白底紅腳跟腳尖
  const [body, pat, loop] = STOCK[v], sh = new THREE.Shape();
  sh.moveTo(-0.05, 0.13); sh.lineTo(-0.055, -0.04); sh.quadraticCurveTo(-0.058, -0.125, 0.01, -0.125); sh.lineTo(0.08, -0.125);
  sh.quadraticCurveTo(0.128, -0.122, 0.125, -0.08); sh.quadraticCurveTo(0.122, -0.04, 0.08, -0.035); sh.quadraticCurveTo(0.05, -0.03, 0.05, 0.0); sh.lineTo(0.05, 0.13);
  const pts = sh.getPoints(3); if (pts[0].distanceTo(pts[pts.length - 1]) < 1e-6) pts.pop();
  const zf = 0.015 + 0.016, base = C(body);
  const p = [paint(puffy(pts, 0.03, 0.016, 0.012, 3), (q, n, uv, c) => sheen(c.copy(base).multiplyScalar(0.86 + 0.14 * Math.max(0, n.z)), n, 0.15))];
  for (let row = 0; row < 2; row++) for (let i = 0; i < 6; i++) {
    const x = -0.058 + i * 0.023 + row * 0.011, y = 0.118 + row * 0.03 + rnd(i + row * 9) * 0.006;
    p.push(sph(0.024 + rnd(i * 3 + row) * 0.004, x, y, 0, '#ffffff', 1, 1, 1.35, 6, 4));
  }
  p.push(mv(vc(new THREE.TorusGeometry(0.018, 0.005, 4, 10), loop), -0.05, 0.172, -0.005));
  for (const [x, y, s] of [[0, 0.06, 0.034], [-0.022, -0.02, 0.026], [0.07, -0.08, 0.024]]) p.push(mv(flake(s, pat), x, y, zf + 0.001));
  if (v === 2) p.push(sph(0.038, 0.098, -0.085, 0, '#d8262c', 1, 1, 0.9, 8, 5), sph(0.04, -0.03, -0.1, 0, '#d8262c', 1, 0.8, 0.9, 8, 5));
  const g = mergeGeometries(p); g.computeBoundingBox(); const cc = g.boundingBox.getCenter(new THREE.Vector3());
  return g.translate(-cc.x, -cc.y, 0);
}
function rrPts(hx, hy, r, n = 3) { // 圓角矩形輪廓（逆時針）
  const pts = [];
  for (const [cx, cy, a0] of [[hx - r, hy - r, 0], [-hx + r, hy - r, Math.PI / 2], [-hx + r, -hy + r, Math.PI], [hx - r, -hy + r, Math.PI * 1.5]])
    for (let k = 0; k <= n; k++) { const a = a0 + (k / n) * Math.PI / 2; pts.push(new THREE.Vector2(cx + Math.cos(a) * r, cy + Math.sin(a) * r)); }
  return pts;
}
const GIFT = [['#d8262c', '#f2c14e'], ['#2a9a4e', '#d8262c'], ['#fbf6ee', '#d8262c']]; // 盒、緞帶
function giftGeo(v) { // 圓角盒（bevel Extrude）＋圓角盒蓋＋十字緞帶＋頂部蝴蝶結；v2 白底紅點
  const W = 0.16, H = 0.13, D = 0.14, bt = 0.012, e = 0.005, lidH = 0.035, [boxC, ribC] = GIFT[v], bc = C(boxC);
  const shade = (g, k) => paint(g, (q, n, uv, c) => sheen(c.copy(bc).multiplyScalar(k * (0.88 + 0.12 * Math.max(0, n.y))), n, 0.12));
  const box = shade(puffy(rrPts(W / 2 - bt, D / 2 - bt, 0.016), H - bt * 2, bt, bt, 2).rotateX(Math.PI / 2), 0.94);
  const lid = mv(shade(puffy(rrPts(W / 2 + e - 0.008, D / 2 + e - 0.008, 0.018), lidH - 0.016, 0.008, 0.008, 2).rotateX(Math.PI / 2), 1.04), 0, H / 2 + e - lidH / 2, 0);
  const rib = (hx, hy) => vc(puffy(rrPts(hx, hy, 0.02), 0.026, 0.002, 0.002, 1), ribC);
  const p = [box, lid, rib(W / 2 + e + 0.004, H / 2 + e + 0.004), rib(D / 2 + e + 0.004, H / 2 + e + 0.004).rotateY(Math.PI / 2)];
  p.push(mv(bigBow(0.055, ribC, 1, true), 0, H / 2 + e + 0.035, 0.012));
  if (v === 2) {
    for (const [x, y] of [[-0.045, 0.02], [0.045, -0.025], [-0.05, -0.04], [0.042, 0.03]]) p.push(mv(vc(new THREE.IcosahedronGeometry(0.012, 0).scale(1, 1, 0.35), '#d8262c'), x, y - 0.012, D / 2));
    for (const s of [-1, 1]) for (const [z, y] of [[0.04, 0.0], [-0.042, -0.035]]) p.push(mv(vc(new THREE.IcosahedronGeometry(0.012, 0).scale(0.35, 1, 1), '#d8262c'), s * W / 2, y - 0.01, z * s));
  }
  return mergeGeometries(p);
}

const BUILD = { wreath: wreathGeo, bow: bowGeo, garland: garlandGeo, bell: bellGeo, cane: (v) => caneGeo(v === 1), stocking: stockingGeo, gift: giftGeo };
export function createItemKit2() {
  const geos = {};
  for (const t of ITEM_TYPES2) {
    const n = ITEM_VARIANTS2[t] || 1;
    for (let v = 0; v < n; v++) { const g = BUILD[t](v); g.computeBoundingBox(); g.computeBoundingSphere(); geos[n > 1 ? t + v : t] = g; }
    if (n > 1) geos[t] = geos[t + 0]; // 舊名相容：geos[type] = variant 0
  }
  const std = (o) => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0, emissive: '#ffdcae', emissiveIntensity: 0.1, ...o });
  // 花環：只有燈泡（頂點色某通道 ≈1）發彩色暖光，松枝只微亮
  const garMat = std({ roughness: 0.5, emissive: '#ffe0b8', emissiveIntensity: 1 });
  garMat.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('vec3 totalEmissiveRadiance = emissive;', 'vec3 totalEmissiveRadiance = emissive * mix( vec3( 0.08 ), vColor * 1.3, smoothstep( 0.9, 0.99, max( vColor.r, max( vColor.g, vColor.b ) ) ) );'); };
  const mats = { wreath: std({ roughness: 0.55, emissiveIntensity: 0.08 }), bow: std({ roughness: 0.38, emissiveIntensity: 0.12 }), garland: garMat,
    bell: std({ roughness: 0.35, emissive: '#ffc874', emissiveIntensity: 0.14 }), cane: std({ roughness: 0.36 }), stocking: std({ roughness: 0.55 }), gift: std({ roughness: 0.42 }) };
  const outlineMat = new THREE.MeshBasicMaterial({ color: 0xfff0a0, side: THREE.BackSide, transparent: true, opacity: 0.85 });
  const ghostMat = new THREE.MeshBasicMaterial({ color: 0x9fe8ff, transparent: true, opacity: 0.5, depthWrite: false });
  for (const m of [...Object.values(mats), outlineMat, ghostMat]) m.userData.keepAlive = true;
  const kit = {
    geos, mats, ghostMat, META,
    geoFor(type, variant = 0) { const n = ITEM_VARIANTS2[type] || 1; return n > 1 ? geos[type + (Math.abs(variant | 0) % n)] : geos[type]; },
    make(type, variant = 0) {
      const geo = kit.geoFor(type, variant), it = new THREE.Group(), meta = META[type];
      const body = new THREE.Mesh(geo, mats[type]); it.add(body);
      const c = geo.boundingBox.getCenter(new THREE.Vector3());
      const ol = new THREE.Mesh(geo, outlineMat); ol.scale.setScalar(1.12); ol.position.copy(c).multiplyScalar(1 - 1.12); ol.visible = false; it.add(ol);
      it.name = 'decor2-' + type;
      it.userData = { isDecor: true, type, variant, depth: meta.depth, up: false, radius: meta.r, restH: meta.rest, center: c, outline: ol, hover: false, state: 'tray', home: -1, slot: -1, pop: 0, vel: new THREE.Vector3(), bs: 1 };
      return it;
    },
    update() {},
  };
  return kit;
}

// ---------- 桌上的低面數小玩具（只是裝飾，放在後排兩角，不佔飾品位置）----------
const box = (w, h, d, x, y, z, hex, ry = 0) => vc(new THREE.BoxGeometry(w, h, d).rotateY(ry).translate(x, y, z), hex);
const cyl = (r, h, x, y, z, hex, seg = 8) => vc(new THREE.CylinderGeometry(r, r, h, seg).translate(x, y, z), hex);
const wheel = (r, x, y, z, hex) => vc(new THREE.CylinderGeometry(r, r, 0.012, 8).rotateX(Math.PI / 2).translate(x, y, z), hex);
function horseGeo() { // 小木馬：沿 X 方向，底部在 y=0
  const p = [], body = '#c8834a', mane = '#7a3d1c', rock = '#a8402c';
  for (const z of [-0.026, 0.026]) p.push(vc(new THREE.TorusGeometry(0.2, 0.008, 4, 10, 0.95).rotateZ(-Math.PI / 2 - 0.475).translate(0, 0.205, z), rock));
  p.push(box(0.15, 0.012, 0.012, 0, 0.028, 0, rock));
  for (const x of [-0.045, 0.045]) for (const z of [-0.024, 0.024]) p.push(box(0.016, 0.06, 0.016, x, 0.05, z, body));
  p.push(box(0.13, 0.055, 0.05, 0, 0.1, 0, body), box(0.04, 0.07, 0.035, 0.065, 0.145, 0, body), box(0.06, 0.03, 0.032, 0.09, 0.175, 0, body),
    box(0.02, 0.075, 0.042, 0.048, 0.155, 0, mane), box(0.03, 0.012, 0.045, -0.072, 0.11, 0, mane), box(0.05, 0.012, 0.052, -0.01, 0.13, 0, '#e8463a'));
  return p;
}
function blocksGeo() { // 積木堆：三層、顏色不同、稍微轉一點
  return [box(0.07, 0.07, 0.07, 0, 0.035, 0, '#e8463a', 0.1), box(0.07, 0.07, 0.07, 0.075, 0.035, 0.01, '#3a8ae0', -0.15), box(0.07, 0.07, 0.07, 0.04, 0.105, 0.005, '#ffc93a', 0.35),
    vc(new THREE.ConeGeometry(0.045, 0.06, 4).rotateY(Math.PI / 4 + 0.2).translate(0.04, 0.17, 0.005), '#3aaa5a'), box(0.05, 0.05, 0.05, -0.06, 0.025, 0.06, '#ff8fb8', 0.5)];
}
function trainGeo() { // 小火車：火車頭＋一節車廂，沿 X 方向
  const p = [], red = '#d8262c', blue = '#2f6fd0', blk = '#2a2a2a', gold = '#ffc93a';
  p.push(box(0.1, 0.045, 0.055, 0.05, 0.04, 0, red), vc(new THREE.CylinderGeometry(0.024, 0.024, 0.07, 8).rotateZ(Math.PI / 2).translate(0.07, 0.058, 0), red), box(0.045, 0.06, 0.06, 0.005, 0.085, 0, blue),
    box(0.055, 0.01, 0.07, 0.005, 0.12, 0, red), cyl(0.011, 0.04, 0.085, 0.1, 0, blk), box(0.07, 0.04, 0.05, -0.065, 0.04, 0, '#3aaa5a'), box(0.02, 0.008, 0.008, -0.022, 0.03, 0, blk));
  for (const x of [0.02, 0.075, -0.09, -0.04]) for (const z of [-0.031, 0.031]) p.push(wheel(0.017, x, 0.017, z, x > 0 ? gold : blk));
  return p;
}
const place = (parts, x, y, z, ry) => parts.map((q) => q.rotateY(ry).translate(x, y, z));

// 木頭玩具工作桌（高 0.7 m、長邊沿 X 朝玩家）：玩家站在 -Z 那側，飾品沿靠玩家的長邊前後交錯排開，多餘飾品放後排
export function createTable2() {
  const g = new THREE.Group(); g.name = 'table2';
  const { topY, hw, hd, frontZ, backZ, xs } = TABLE2, wood = [], th = 0.06, leg = 0.085, lx = hw - 0.08, lz = hd - 0.07;
  wood.push(new THREE.BoxGeometry(hw * 2, th, hd * 2).translate(0, topY - th / 2, 0), // 厚桌面
    new THREE.BoxGeometry(hw * 2 - 0.12, 0.07, 0.03).translate(0, topY - th - 0.035, -lz), new THREE.BoxGeometry(hw * 2 - 0.12, 0.07, 0.03).translate(0, topY - th - 0.035, lz), // 桌裙
    new THREE.BoxGeometry(lx * 2, 0.045, 0.045).translate(0, 0.16, 0), // 下層中央長橫撐
    new THREE.BoxGeometry(0.045, 0.045, lz * 2).translate(-lx, 0.16, 0), new THREE.BoxGeometry(0.045, 0.045, lz * 2).translate(lx, 0.16, 0)); // 兩端短橫撐
  for (const x of [-lx, lx]) for (const z of [-lz, lz]) wood.push(new THREE.BoxGeometry(leg, topY - th, leg).translate(x, (topY - th) / 2, z)); // 四根粗桌腳
  g.add(new THREE.Mesh(mergeGeometries(wood.map((w) => w.toNonIndexed())), new THREE.MeshLambertMaterial({ map: woodTexture(), color: '#ffd2a0', emissive: '#2a1406' })));
  // 飾品位置的小墊子（米色＋彩色邊）＋三個玩具，合成一個頂點色 mesh
  const deco = [], cols = ['#9be08a', '#ff8fb8', '#e8f6ff', '#ffd43a', '#ffb860', '#ff9a8a', '#b8a8ff'], padR = Math.min(0.11, STEP * 0.46);
  ITEM_TYPES2.forEach((_, i) => {
    const x = xs[i], z = frontZ[i];
    deco.push(vc(new THREE.CylinderGeometry(padR, padR, 0.008, 20).translate(x, topY + 0.004, z), '#f6ecd8'), vc(new THREE.TorusGeometry(padR, 0.01, 5, 24).rotateX(Math.PI / 2).translate(x, topY + 0.008, z), cols[i % cols.length]));
  });
  deco.push(...place(horseGeo(), -hw + 0.12, topY, backZ + 0.03, -0.35), ...place(blocksGeo(), hw - 0.12, topY, backZ - 0.07, 0.2), ...place(trainGeo(), hw - 0.2, topY, hd - 0.07, 0.1));
  g.add(new THREE.Mesh(mergeGeometries(deco), new THREE.MeshLambertMaterial({ vertexColors: true, emissive: '#1a1a1a' })));
  const REST = ITEM_TYPES2.map((t) => META[t].rest);
  // slot 0 在靠玩家那排的墊子上（花環太長，放中間、稍微往後錯開）；slot 1（飛回來的多餘飾品）在後排中段、高一點
  g.userData.slotLocal = (tray, slot, up, out) => (slot === 0
    ? out.set(xs[tray], topY + REST[tray] + 0.004, frontZ[tray])
    : out.set(xs[tray] * 0.55, topY + REST[tray] + 0.09, backZ));
  g.userData.yawFor = () => Math.PI + (Math.random() - 0.5) * 0.5; // 上方朝 +Z（背對玩家那邊），看起來是正的
  g.userData.cfg = { topY, hit: (v) => Math.abs(v.x) < hw && Math.abs(v.z) < hd };
  return g;
}
