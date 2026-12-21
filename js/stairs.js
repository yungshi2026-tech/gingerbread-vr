// 屋內裝飾用木樓梯＋二樓小陽台（room 公尺座標：原點屋內地板中央、+Z 是前牆）。
// 陽台：沿後牆左半段（x -halfW ~ -0.5，深 0.55，地板高 2.2），前緣與右側有木欄杆，上面放禮物和玩具鼓。
// 樓梯：沿左牆從壁爐後方（z≈0.38）往後上升到陽台前緣，10 塊踏板（不做踢板，左牆圓窗還透得過來）＋兩根斜樑＋內側扶手。
// 全部合併成 1 個頂點色 mesh。後牆兩個小花圈改掛在陽台欄杆上（位置由 wreaths 回傳，給 furniture.js 的花環 mesh 用）。
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const C = { tread: '#9c6434', stringer: '#6b3f1f', post: '#7a4a26', rail: '#8f5c30', floor: '#8a5530', fascia: '#5e3719' };

function vc(g, hex) {
  if (g.index) g = g.toNonIndexed();
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal'].includes(k)) g.deleteAttribute(k);
  const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g;
}
const box = (w, h, d, x, y, z, hex) => vc(new THREE.BoxGeometry(w, h, d).translate(x, y, z), hex);
// YZ 平面上的斜木條：x 固定，從 (az, ay) 到 (bz, by)，截面 w(沿 X)×h
function slant(x, az, ay, bz, by, w, h, hex) {
  const dz = bz - az, dy = by - ay, L = Math.hypot(dz, dy);
  return vc(new THREE.BoxGeometry(w, h, L).rotateX(Math.atan2(-dy, dz)).translate(x, (ay + by) / 2, (az + bz) / 2), hex);
}

// 禮物盒（十字緞帶＋蝴蝶結），原點在盒底中央，再轉 ry、搬到 (x, y0, z)
function gift(x, y0, z, s, h, col, rib, ry) {
  const p = [box(s, h, s, 0, h / 2, 0, col), box(s + 0.008, h + 0.008, 0.045, 0, h / 2, 0, rib), box(0.045, h + 0.008, s + 0.008, 0, h / 2, 0, rib)];
  for (const sg of [-1, 1]) p.push(vc(new THREE.SphereGeometry(0.045, 8, 5).scale(1.4, 0.7, 0.6).rotateZ(sg * 0.5).translate(sg * 0.05, h + 0.03, 0), rib));
  p.push(vc(new THREE.SphereGeometry(0.022, 6, 4).translate(0, h + 0.025, 0), rib));
  return p.map((g) => g.rotateY(ry).translate(x, y0, z));
}
// 玩具鼓：紅鼓身＋白鼓面＋金色鋸齒線＋兩根鼓棒
function drum(x, y0, z) {
  const p = [vc(new THREE.CylinderGeometry(0.15, 0.15, 0.2, 14).translate(0, 0.1, 0), '#c81e24')];
  for (const y of [0.012, 0.188]) p.push(vc(new THREE.CylinderGeometry(0.158, 0.158, 0.026, 14).translate(0, y, 0), '#f6efe2'));
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    p.push(vc(new THREE.BoxGeometry(0.012, 0.15, 0.01).rotateZ(i % 2 ? 0.55 : -0.55).rotateY(-a).translate(Math.sin(a) * 0.152, 0.1, Math.cos(a) * 0.152), '#e8b830'));
  }
  for (const s of [-1, 1]) p.push(vc(new THREE.CylinderGeometry(0.008, 0.008, 0.26, 5).rotateZ(Math.PI / 2 - 0.25 * s).rotateY(0.5 * s).translate(s * 0.03, 0.215, 0.02), '#d9b98a'));
  return p.map((g) => g.translate(x, y0, z));
}

// 建樓梯＋陽台。回傳 { group, landing: { x, y, z, w, d }, wreaths: [{x, y, z}] }
export function createStairs({ halfW = 2.4, halfD = 1.8 } = {}) {
  const group = new THREE.Group(); group.name = 'stairs';
  const parts = [];
  // ---- 尺寸 ----
  const H = 1.75, D = 0.45, x0 = -halfW, x1 = -0.5, zBack = -halfD, zf = zBack + D, mx = (x0 + x1) / 2, mz = (zBack + zf) / 2; // v0.2：陽台 2.2→1.75 m、深 0.55→0.45 m，坡度約 51°→43°
  const SW = 0.62, sx1 = x0 + SW, N = 10, zb = 0.38, r = H / (N + 1), run = (zb - zf) / N, RH = 0.7;
  const line = (z) => r + ((zb - z) / run) * r;    // 踏板前緣（nosing）連線的高度
  const innerX = sx1 - 0.025;

  // ---- 陽台：地板、前/側封邊板、後牆托樑、斜撐、角柱 ----
  parts.push(box(x1 - x0, 0.07, D, mx, H - 0.035, mz, C.floor));
  parts.push(box(x1 - x0 + 0.03, 0.16, 0.05, mx + 0.015, H - 0.08, zf, C.fascia));
  parts.push(box(0.05, 0.16, D, x1 + 0.005, H - 0.08, mz, C.fascia));
  parts.push(box(x1 - x0, 0.12, 0.05, mx, H - 0.13, zBack + 0.025, C.stringer));
  for (const bx of [-1.25, -0.85]) parts.push(slant(bx, zBack + 0.03, H - 0.6, zf - 0.08, H - 0.12, 0.06, 0.07, C.post));
  // 兩根落地角柱（樓梯頂內側角、陽台右前角），往上延伸當欄杆端柱
  for (const [px, pz] of [[innerX, zf - 0.02], [x1 - 0.03, zf - 0.02]]) {
    parts.push(box(0.08, H + RH + 0.04, 0.08, px, (H + RH + 0.04) / 2, pz, C.post));
    parts.push(box(0.1, 0.05, 0.1, px, H + RH + 0.065, pz, C.fascia));
  }
  // 側欄杆靠牆的端柱
  parts.push(box(0.07, RH + 0.04, 0.07, x1 - 0.03, H + (RH + 0.04) / 2, zBack + 0.05, C.post));

  // ---- 陽台欄杆：前緣（樓梯口到右端）＋右側（前緣到後牆） ----
  const zr = zf - 0.02, fx0 = innerX, fx1 = x1 - 0.03, flen = fx1 - fx0;
  parts.push(box(flen, 0.06, 0.08, (fx0 + fx1) / 2, H + RH, zr, C.rail), box(flen, 0.04, 0.05, (fx0 + fx1) / 2, H + 0.09, zr, C.rail));
  const nf = Math.round(flen / 0.15);
  for (let i = 1; i < nf; i++) parts.push(box(0.035, RH - 0.06, 0.035, fx0 + (flen * i) / nf, H + (RH - 0.06) / 2 + 0.03, zr, C.post));
  const slen = zr - (zBack + 0.05);
  parts.push(box(0.08, 0.06, slen, fx1, H + RH, (zr + zBack + 0.05) / 2, C.rail), box(0.05, 0.04, slen, fx1, H + 0.09, (zr + zBack + 0.05) / 2, C.rail));
  const ns = Math.round(slen / 0.15);
  for (let i = 1; i < ns; i++) parts.push(box(0.035, RH - 0.06, 0.035, fx1, H + (RH - 0.06) / 2 + 0.03, zr - (slen * i) / ns, C.post));

  // ---- 樓梯：踏板、兩根斜樑、內側扶手＋欄杆柱、底部端柱 ----
  for (let i = 1; i <= N; i++) {
    const zc = zb - (i - 0.5) * run;
    parts.push(box(SW - 0.07, 0.045, run + 0.03, x0 + SW / 2, i * r - 0.0225, zc + 0.015, C.tread));
    parts.push(box(0.03, (i + 0.5) * r + RH - i * r, 0.03, innerX, i * r + ((0.5 * r + RH) / 2), zc, C.post));
  }
  for (const sx of [x0 + 0.025, innerX]) parts.push(slant(sx, zb + 0.02, line(zb + 0.02) - 0.13, zf, line(zf) - 0.13, 0.045, 0.24, C.stringer));
  parts.push(slant(innerX, zb, line(zb) + RH, zf, line(zf) + RH, 0.07, 0.055, C.rail));
  parts.push(box(0.09, 1.0, 0.09, innerX, 0.5, zb + 0.02, C.post));
  parts.push(vc(new THREE.SphereGeometry(0.06, 8, 6).translate(innerX, 1.04, zb + 0.02), C.fascia));
  // 牆邊的扶手（靠左牆，用小托架固定）
  const wx = x0 + 0.04;
  parts.push(slant(wx, zb - run, line(zb - run) + 0.78, zf + run * 0.5, line(zf + run * 0.5) + 0.78, 0.045, 0.045, C.rail));
  for (const t of [0.15, 0.5, 0.85]) {
    const z = zb - run + (zf + run * 0.5 - (zb - run)) * t;
    parts.push(box(0.05, 0.03, 0.03, x0 + 0.02, line(z) + 0.74, z, C.stringer));
  }

  // ---- 陽台上的禮物＋玩具鼓（樓梯口 x<sx1 讓出來走路） ----
  parts.push(...gift(-1.22, H, -1.56, 0.34, 0.3, '#c81e24', '#f2c64a', 0.25));
  parts.push(...gift(-1.2, H + 0.3, -1.55, 0.2, 0.15, '#f6efe2', '#2f8a46', -0.4));
  parts.push(...gift(-0.9, H, -1.5, 0.26, 0.24, '#2f8a46', '#d8262c', -0.3));
  parts.push(...drum(-2.12, H, -1.56));

  const mesh = new THREE.Mesh(mergeGeometries(parts), new THREE.MeshLambertMaterial({ vertexColors: true, emissive: '#241a14' }));
  mesh.name = 'stairs-balcony'; group.add(mesh);

  return {
    group,
    landing: { x: mx, y: H, z: mz, w: x1 - x0, d: D },                       // 陽台地板範圍（給之後瞬移用）
    wreaths: [{ x: -1.6, y: H + 0.38, z: zr + 0.07 }, { x: -0.74, y: H + 0.38, z: zr + 0.07 }], // 掛在前欄杆外側
  };
}
