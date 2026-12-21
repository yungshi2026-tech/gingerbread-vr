// 屋外道具：雪松、雪堆、白色木柵欄。全部 InstancedMesh（同材質合併）→ 新增 3 draw calls。
// createProps({ R, houses, lamps, tree, keepOut }) → { group }
//   R: rng() 產生的亂數函式；houses: town.js 的房子 {x,z,w,d,rad,ry}；lamps: [{x,z}]；tree: {x,z}
//   keepOut(x, z, r): true 表示該處（含半徑 r）禁止放東西
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createGlowSprites } from './glow.js';

const _o = new THREE.Object3D(), _c = new THREE.Color();

// 預設禁區：中央空地半徑 6.5 m，以及進門／finale 站位長方形 x∈[-3,3]、z∈[-6,11]
export function defaultKeepOut(x, z, r = 0) {
  return Math.hypot(x, z) < 6.5 + r || (Math.abs(x) < 3 + r && z > -6 - r && z < 11 + r);
}

// 給整個幾何上單一頂點色（並去掉 uv 以便合併）
function paint(geo, hex) {
  if (geo.index) geo = geo.toNonIndexed();
  geo.deleteAttribute('uv'); _c.set(hex);
  const n = geo.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([_c.r, _c.g, _c.b], i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(a, 3)); return geo;
}

// 雪松（單位高約 3.2 m）：樹幹＋4 層圓錐，每層露出部分頂上一圈下垂的雪，樹尖戴雪帽
function pineGeo() {
  const SEG = 10, parts = [];
  parts.push(paint(new THREE.CylinderGeometry(0.11, 0.16, 0.6, 7, 1, true).translate(0, 0.3, 0), '#5a3a24'));
  const layers = [[1.15, 1.3, 0.42], [0.95, 1.15, 1.08], [0.72, 1.0, 1.68], [0.5, 0.85, 2.25]]; // [半徑, 高, 底 y]
  const greens = ['#1d4f34', '#215a3a', '#246240', '#286a45'];
  layers.forEach(([r, h, y], i) => {
    parts.push(paint(new THREE.ConeGeometry(r, h, SEG, 1).translate(0, y + h / 2, 0), greens[i]));
    const rAt = (fy) => r * (1 - fy); // 該層高度比例 fy 處的半徑
    if (i < layers.length - 1) {
      // 雪帶：從 0.26h 到下一層裙擺底下（被上一層蓋住的部分看不到）
      const a = 0.26, b = Math.min(0.62, (layers[i + 1][2] - y) / h + 0.06);
      const band = new THREE.CylinderGeometry(rAt(b) * 1.05 + 0.02, rAt(a) * 1.05 + 0.03, (b - a) * h, SEG, 1, true);
      const p = band.attributes.position;
      for (let k = 0; k < p.count; k++) if (p.getY(k) < 0 && (k % (SEG + 1)) % 2 === 1) p.setY(k, p.getY(k) - 0.07); // 下緣一高一低像垂雪
      band.translate(0, y + ((a + b) / 2) * h + 0.02, 0);
      parts.push(paint(band, '#eef3ff'));
    } else {
      parts.push(paint(new THREE.ConeGeometry(rAt(0.55) * 1.08, h * 0.47, SEG, 1, true).translate(0, y + h * (0.55 + 0.47 / 2) + 0.025, 0), '#f2f6ff'));
    }
  });
  return mergeGeometries(parts);
}

// 雪堆：圓潤扁半球＋旁邊一顆小鼓包（單位半徑 1）
function pileGeo() {
  const hemi = (r, x, z) => new THREE.SphereGeometry(r, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2).translate(x, -0.04, z);
  const parts = [hemi(1, 0, 0), hemi(0.62, 0.7, 0.35)];
  parts.forEach((g) => g.deleteAttribute('uv'));
  return mergeGeometries(parts);
}

// 白色短柵欄一段：長 1.5 m 沿 +x（從 x=0 起），5 根尖頭柱＋兩根橫條
const FENCE_LEN = 1.5;
function fenceGeo() {
  const parts = [], s = (g) => { g.deleteAttribute('uv'); return g; };
  for (let i = 0; i < 5; i++) {
    const x = i * FENCE_LEN / 4;
    parts.push(s(new THREE.BoxGeometry(0.07, 0.56, 0.045).translate(x, 0.28, 0)));
    parts.push(s(new THREE.ConeGeometry(0.05, 0.09, 4).rotateY(Math.PI / 4).translate(x, 0.605, 0)));
  }
  for (const y of [0.18, 0.42]) parts.push(s(new THREE.BoxGeometry(FENCE_LEN, 0.06, 0.03).translate(FENCE_LEN / 2, y, -0.035)));
  return mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)));
}

export function createProps({ R, houses, lamps, tree, keepOut = defaultKeepOut }) {
  const group = new THREE.Group(); group.name = 'props';
  const between = (a, b) => a + R() * (b - a);
  // 房子區域座標 → 世界（front = 區域 +z，朝向中央）
  const toWorld = (o, lx, lz) => {
    const c = Math.cos(o.ry), s = Math.sin(o.ry);
    return { x: o.x + lx * c + lz * s, z: o.z - lx * s + lz * c };
  };
  const nearHouse = (x, z, pad, skip) => houses.some((o) => o !== skip && Math.hypot(o.x - x, o.z - z) < o.rad + pad);
  const nearLamp = (x, z, pad) => lamps.some((l) => Math.hypot(l.x - x, l.z - z) < pad);

  // ---- 柵欄：挑一部分房子，前院左右各一段（有時加兩側） ----
  const fences = [], fenced = new Set(); // { x, z, rot, len }
  for (const o of houses) {
    if (fenced.size >= 8 || R() > 0.55) continue;
    const zf = o.d / 2 + 1.5, xe = o.w / 2 + 0.2, sides = R() < 0.5;
    const segs = [
      { a: [-xe, zf], len: xe - 0.6, rot: 0 },          // 前左（門前留 1.2 m 走道）
      { a: [0.6, zf], len: xe - 0.6, rot: 0 },          // 前右
    ];
    if (sides) for (const sx of [-1, 1]) segs.push({ a: [sx * xe, zf], len: zf - (o.d / 2 - 0.4), rot: Math.PI / 2 }); // 往屋側延伸
    // 檢查每段兩端與中點：不進禁區、不撞別的房子
    const ok = segs.every((g) => [0, 0.5, 1].every((t) => {
      const lx = g.a[0] + (g.rot ? 0 : g.len * t), lz = g.a[1] - (g.rot ? g.len * t : 0), w = toWorld(o, lx, lz);
      return !keepOut(w.x, w.z, 0.3) && !nearHouse(w.x, w.z, 0.3, o) && !nearLamp(w.x, w.z, 0.6);
    }));
    if (!ok) continue;
    fenced.add(o);
    for (const g of segs) {
      const n = Math.max(1, Math.round(g.len / FENCE_LEN)), step = g.len / n, sc = step / FENCE_LEN;
      for (let k = 0; k < n; k++) {
        const lx = g.a[0] + (g.rot ? 0 : step * k), lz = g.a[1] - (g.rot ? step * k : 0), w = toWorld(o, lx, lz);
        fences.push({ x: w.x, z: w.z, rot: o.ry + g.rot, sc });
      }
    }
  }

  // ---- 雪松：外圍 14~45 m 為主，另一些塞在房子間的空隙 ----
  const pines = [], target = 70;
  const treeFree = (x, z, s) => {
    if (keepOut(x, z, 1.2 * s)) return false;
    const r = Math.hypot(x, z);
    if (r < 9.6) return false;                                               // 不碰街燈圈與燈串
    if (Math.hypot(x - tree.x, z - tree.z) < 2.6 + s) return false;
    for (const o of houses) {
      const pad = (fenced.has(o) ? 2.4 : 1.2) + 0.9 * s;
      if (Math.hypot(o.x - x, o.z - z) < o.rad + pad) return false;
      const f = toWorld(o, 0, o.d / 2 + 2.2);                                // 門前走道留空
      if (Math.hypot(f.x - x, f.z - z) < 1.6 + s) return false;
    }
    return !pines.some((p) => Math.hypot(p.x - x, p.z - z) < (p.s + s) * 1.05 + 0.3);
  };
  for (let tries = 0; tries < 3000 && pines.length < target; tries++) {
    const outer = R() < 0.72, r = outer ? 14 + Math.sqrt(R()) * 31 : between(10, 25), a = R() * Math.PI * 2;
    const s = outer ? between(1.1, 2.3) : between(0.75, 1.3), x = Math.cos(a) * r, z = Math.sin(a) * r;
    if (treeFree(x, z, s)) pines.push({ x, z, s, ry: R() * Math.PI * 2, sy: s * between(0.9, 1.15) });
  }

  // ---- 雪堆：房子側邊／後方牆腳、路邊 ----
  const piles = [], pileTarget = 42;
  const pileFree = (x, z, s) => !keepOut(x, z, s) && !nearLamp(x, z, 0.5 + s) && Math.hypot(x - tree.x, z - tree.z) > 2.2 + s
    && !pines.some((p) => Math.hypot(p.x - x, p.z - z) < p.s * 0.9 + s * 0.6) && !piles.some((p) => Math.hypot(p.x - x, p.z - z) < (p.s + s) * 0.8);
  for (let tries = 0; tries < 600 && piles.length < pileTarget; tries++) {
    let x, z, s = between(0.45, 1.05);
    if (R() < 0.6) {                                                         // 房子牆腳（兩側與後面，不擋門）
      const o = houses[Math.floor(R() * houses.length)], side = Math.floor(R() * 3);
      const lx = side === 2 ? between(-o.w / 2, o.w / 2) : (side ? 1 : -1) * (o.w / 2 + 0.25 + s * 0.4);
      const lz = side === 2 ? -o.d / 2 - 0.25 - s * 0.4 : between(-o.d / 2, o.d / 2 - 0.7);
      ({ x, z } = toWorld(o, lx, lz));
      if (nearHouse(x, z, 0.2, o)) continue;
    } else {                                                                 // 路邊：街燈圈外側
      const a = R() * Math.PI * 2, r = between(8.7, 9.4); x = Math.cos(a) * r; z = Math.sin(a) * r; s *= 0.8;
      if (nearHouse(x, z, 0.3)) continue;
    }
    if (pileFree(x, z, s)) piles.push({ x, z, s, sy: s * between(0.28, 0.45), ry: R() * Math.PI * 2 });
  }

  // ---- 建 InstancedMesh ----
  const snowMat = new THREE.MeshLambertMaterial({ color: '#f4f7ff', emissive: '#2b3350' });
  const pineM = new THREE.InstancedMesh(pineGeo(), new THREE.MeshLambertMaterial({ vertexColors: true, emissive: '#0d1420' }), pines.length);
  pines.forEach((p, i) => { _o.position.set(p.x, 0, p.z); _o.rotation.set(0, p.ry, 0); _o.scale.set(p.s, p.sy, p.s); _o.updateMatrix(); pineM.setMatrixAt(i, _o.matrix); });
  const pileM = new THREE.InstancedMesh(pileGeo(), snowMat, piles.length);
  piles.forEach((p, i) => { _o.position.set(p.x, 0, p.z); _o.rotation.set(0, p.ry, 0); _o.scale.set(p.s, p.sy, p.s * between(0.7, 1)); _o.updateMatrix(); pileM.setMatrixAt(i, _o.matrix); });
  const fenceM = new THREE.InstancedMesh(fenceGeo(), new THREE.MeshLambertMaterial({ color: '#f3efe8', emissive: '#2a2830' }), fences.length);
  fences.forEach((f, i) => { _o.position.set(f.x, 0, f.z); _o.rotation.set(0, f.rot, 0); _o.scale.set(f.sc, 1, 1); _o.updateMatrix(); fenceM.setMatrixAt(i, _o.matrix); });

  for (const m of [pineM, pileM, fenceM]) { m.instanceMatrix.needsUpdate = true; m.computeBoundingSphere(); if (m.count) group.add(m); }
  return { group, counts: { pines: pines.length, piles: piles.length, fences: fences.length } };
}

// ================= 第 13 項 A：路邊物件（雪人、柴堆、木桶、路牌、燈飾麋鹿、街燈旁禮物堆） =================
// createRoadside({ R, houses, lamps, tree }) → { group, update(t), counts, tris }；全部烘成世界座標 → 4 draw calls：
//   ① 頂點色合併 Mesh（雪人/柴堆/木桶/路牌/禮物） ② 路牌文字（共用一張 canvas 貼圖） ③ 麋鹿金色細管 ④ 麋鹿光點（glow.js）
const SNOW = '#f6f8ff';
const noRay = (m) => { m.raycast = () => {}; m.userData.noRaycast = true; return m; };
const hemi = (ws, hs) => new THREE.SphereGeometry(1, ws, hs, 0, Math.PI * 2, 0, Math.PI / 2);

// 雪人（腳底在原點、臉朝 +z、高約 1.7 m）：三顆雪球、紅圍巾、紅毛帽（白邊白球）、炭眼與鈕扣、紅蘿蔔鼻、樹枝手
function snowmanGeo() {
  const RED = '#c8242c', COAL = '#17171b', sp = (r, x, y, z, hex, ws = 12, hs = 8) => paint(new THREE.SphereGeometry(r, ws, hs).translate(x, y, z), hex);
  return mergeGeometries([
    paint(new THREE.SphereGeometry(0.42, 12, 8).scale(1, 0.88, 1).translate(0, 0.34, 0), SNOW), sp(0.3, 0, 0.9, 0, SNOW), sp(0.21, 0, 1.31, 0, SNOW),
    paint(new THREE.TorusGeometry(0.19, 0.055, 5, 12).rotateX(Math.PI / 2).translate(0, 1.14, 0), RED),
    paint(new THREE.BoxGeometry(0.1, 0.32, 0.05).rotateZ(0.25).translate(0.13, 0.99, 0.24), RED),
    paint(hemi(10, 5).scale(0.2, 0.25, 0.2).translate(0, 1.41, 0), RED),
    paint(new THREE.TorusGeometry(0.195, 0.042, 4, 10).rotateX(Math.PI / 2).translate(0, 1.42, 0), '#f4f4f4'), sp(0.06, 0, 1.68, 0, '#f4f4f4', 6, 4),
    ...[-1, 1].map((s) => sp(0.027, s * 0.075, 1.345, 0.187, COAL, 5, 3)), ...[0.82, 0.98].map((y) => sp(0.027, 0, y, 0.29, COAL, 5, 3)),
    paint(new THREE.ConeGeometry(0.035, 0.2, 6).rotateX(Math.PI / 2).translate(0, 1.3, 0.29), '#f08020'),
    ...[-1, 1].map((s) => paint(new THREE.CylinderGeometry(0.014, 0.018, 0.5, 4).rotateZ(-s * 1.0).translate(s * 0.46, 1.02, 0), '#4a3020')),
  ]);
}

// 柴堆：圓木沿 z（長 1 m）疊 5/4/3 根、淺色切面、兩根擋樁、厚雪頂
function woodpileGeo() {
  const parts = [];
  [[5, 0.115], [4, 0.315], [3, 0.515]].forEach(([n, y], ri) => {
    for (let i = 0; i < n; i++) {
      const x = (i - (n - 1) / 2) * 0.235, zo = ((i * 7 + ri * 3) % 5 - 2) * 0.02;
      parts.push(paint(new THREE.CylinderGeometry(0.115, 0.115, 1, 8, 1, true).rotateX(Math.PI / 2).translate(x, y, zo), (i + ri) % 2 ? '#6a4630' : '#5a3a26'));
      for (const s of [1, -1]) parts.push(paint(new THREE.CircleGeometry(0.115, 8).rotateY(s > 0 ? 0 : Math.PI).translate(x, y, zo + s * 0.5), '#d6ad7a'));
    }
  });
  parts.push(paint(hemi(10, 5).scale(0.5, 0.17, 0.57).translate(0, 0.6, 0), SNOW));
  for (const s of [-1, 1]) parts.push(paint(new THREE.BoxGeometry(0.06, 0.62, 0.06).translate(s * 0.63, 0.31, 0), '#4a3020'));
  return mergeGeometries(parts);
}

// 木桶：中段鼓起、兩道鐵箍、雪頂
function barrelGeo() {
  const b = new THREE.CylinderGeometry(0.3, 0.3, 0.8, 12, 4), p = b.attributes.position;
  for (let i = 0; i < p.count; i++) { const k = 1 + 0.16 * (1 - (p.getY(i) / 0.4) ** 2); p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k); }
  return mergeGeometries([
    paint(b.translate(0, 0.4, 0), '#8a5a34'),
    ...[0.2, 0.6].map((y) => paint(new THREE.CylinderGeometry(0.343, 0.343, 0.05, 12, 1, true).translate(0, y, 0), '#2b2b31')),
    paint(hemi(12, 5).scale(0.31, 0.13, 0.31).translate(0, 0.79, 0), SNOW),
  ]);
}

// 路牌：木柱＋箭頭木牌（尖端朝 +x）＋雪頂；文字另外用貼圖平面
function signGeo() {
  const W = '#b88a56';
  return mergeGeometries([
    paint(new THREE.BoxGeometry(0.09, 1.3, 0.09).translate(0, 0.65, 0), '#6a4630'),
    paint(new THREE.BoxGeometry(1.05, 0.36, 0.06).translate(-0.05, 1.48, 0), W),
    paint(new THREE.CylinderGeometry(0.25, 0.25, 0.06, 3).rotateX(Math.PI / 2).rotateZ(Math.PI / 2).translate(0.6, 1.48, 0), W),
    paint(new THREE.CylinderGeometry(1, 1, 1.12, 8).rotateZ(Math.PI / 2).scale(1, 0.06, 0.07).translate(-0.05, 1.68, 0), SNOW),
  ]);
}
// 文字平面（正面＋背面）：貼圖上半「薑餅屋 →」、下半「← 薑餅屋」，兩面箭頭都指向木牌尖端
function signTextGeo() {
  const mk = (back) => {
    const g = new THREE.PlaneGeometry(0.96, 0.24), uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i) * 0.5 + (back ? 0 : 0.5));
    if (back) g.rotateY(Math.PI);
    return g.translate(-0.05, 1.48, back ? -0.032 : 0.032);
  };
  return mergeGeometries([mk(false), mk(true)]);
}
function signTexture() { // v0.4 第 5 項：路牌中文改用預先畫好的 PNG（assets/text/sign.png），不依賴裝置的中文字型（Quest 上可能變方框）
  const t = new THREE.TextureLoader().load('assets/text/sign.png'); t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 8; return t;
}

// 禮物堆：4 個綁緞帶的盒子（一個疊在上面）
function giftGeo(R) {
  const cols = [['#c62a2a', '#f3d36b'], ['#2f7d4a', '#e9e2d0'], ['#e9e2d0', '#c62a2a'], ['#2c5d9a', '#f3d36b'], ['#d9a53a', '#c62a2a']], parts = [];
  [[0, 0, 0.34, 0.26, 0], [0.33, 0.1, 0.26, 0.2, 0], [-0.12, 0.3, 0.22, 0.16, 0], [0.03, 0.02, 0.2, 0.14, 0.26]].forEach(([x, z, s, h, y]) => {
    const [a, b] = cols[(R() * cols.length) | 0], ry = R() * 1.5;
    [new THREE.BoxGeometry(s, h, s), new THREE.BoxGeometry(s + 0.012, h + 0.012, s * 0.2), new THREE.BoxGeometry(s * 0.2, h + 0.012, s + 0.012)]
      .forEach((q, k) => parts.push(paint(q.rotateY(ry).translate(x, y + h / 2, z), k ? b : a)));
  });
  return mergeGeometries(parts);
}

// 燈飾麋鹿（頭朝 +x、肩高約 1 m）：左右兩片側面輪廓細管＋鹿角＋橫向連桿；pts = 光點位置
function deerGeo() {
  const body = [[0.42, 0], [0.44, 0.55], [0.52, 0.85], [0.66, 1.25], [0.86, 1.2], [0.9, 1.31], [0.72, 1.45], [0.62, 1.5], [0.56, 1.64], [0.5, 1.46], [0.36, 1.05],
    [-0.1, 0.98], [-0.5, 1.0], [-0.63, 1.09], [-0.6, 0.85], [-0.57, 0.5], [-0.66, 0], [-0.55, 0], [-0.45, 0.5], [-0.36, 0.58], [0.2, 0.55], [0.3, 0]];
  const antlers = [[[0.63, 1.5], [0.57, 1.76], [0.67, 1.97]], [[0.57, 1.76], [0.44, 1.92]], [[0.6, 1.64], [0.75, 1.74]]];
  const parts = [], pts = [];
  for (const z of [-0.13, 0.13]) {
    const c = new THREE.CatmullRomCurve3(body.map(([x, y]) => new THREE.Vector3(x, y + 0.02, z)), true, 'catmullrom', 0.25);
    parts.push(new THREE.TubeGeometry(c, 110, 0.014, 4, true)); pts.push(...c.getSpacedPoints(22).slice(1));
    for (const a of antlers) {
      const ac = new THREE.CatmullRomCurve3(a.map(([x, y]) => new THREE.Vector3(x, y, z * 1.3)), false, 'catmullrom', 0.4);
      parts.push(new THREE.TubeGeometry(ac, a.length * 4, 0.012, 4, false)); pts.push(ac.getPoint(1));
    }
  }
  for (const [x, y] of [[0.88, 1.26], [0.6, 1.5], [0.36, 1.05], [-0.5, 1.0], [-0.36, 0.58], [0.2, 0.55], [0.44, 0.55], [-0.57, 0.5]]) {
    parts.push(new THREE.CylinderGeometry(0.012, 0.012, 0.26, 4, 1, true).rotateX(Math.PI / 2).translate(x, y + 0.02, 0));
  }
  return { geo: mergeGeometries(parts), pts };
}

export function createRoadside({ R, houses, lamps, tree }) {
  const group = new THREE.Group(); group.name = 'roadside';
  const placed = [], solid = [], deerParts = [], textParts = [], glowPts = [], counts = { snowmen: 0, woodpiles: 0, barrels: 0, signs: 0, deer: 0, gifts: 0 };
  const mat = (x, z, ry, s = 1) => { _o.position.set(x, 0, z); _o.rotation.set(0, ry, 0); _o.scale.setScalar(s); _o.updateMatrix(); return _o.matrix; };
  const toWorld = (o, lx, lz) => { const c = Math.cos(o.ry), s = Math.sin(o.ry); return { x: o.x + lx * c + lz * s, z: o.z - lx * s + lz * c }; };
  // 房子佔地（含 c 樣式的陽台門廊）
  const inHouse = (x, z, pad, skip) => houses.some((o) => {
    if (o === skip) return false;
    const dx = x - o.x, dz = z - o.z, c = Math.cos(o.ry), s = Math.sin(o.ry), lx = dx * c - dz * s, lz = dx * s + dz * c;
    return Math.abs(lx) < o.w / 2 + pad && lz > -o.d / 2 - pad && lz < o.d / 2 + pad + (o.style === 'c' ? 1.3 : 0.5);
  });
  // 可放：離中央薑餅屋 > 4.3 m、不在進門／finale 路線長方形、不撞房子／街燈／聖誕樹／已放的東西
  const free = (x, z, rad, skip) => Math.hypot(x, z + 1.1) > 4.3 + rad && !(Math.abs(x) < 3 + rad && z > -6 - rad && z < 11 + rad)
    && !inHouse(x, z, rad + 0.25, skip) && !lamps.some((l) => Math.hypot(l.x - x, l.z - z) < 0.5 + rad)
    && Math.hypot(x - tree.x, z - tree.z) > 2.4 + rad && !placed.some((p) => Math.hypot(p.x - x, p.z - z) < p.rad + rad + 0.2);
  const take = (x, z, rad, skip) => (free(x, z, rad, skip) ? (placed.push({ x, z, rad }), { x, z }) : null);
  const spot = (deg, r, rad) => { // 在（角度, 半徑）附近找空位，找不到就越找越遠
    for (let k = 0; k < 80; k++) {
      const j = 1 + k / 12, a = deg * Math.PI / 180 + (R() - 0.5) * 0.3 * j, rr = r + (R() - 0.5) * 0.8 * j, p = take(Math.cos(a) * rr, Math.sin(a) * rr, rad);
      if (p) return p;
    }
    return null;
  };
  const facing = (p) => Math.atan2(-p.x, 2 - p.z);       // 區域 +z 朝向屋前站位 (0, 2)

  // 路牌 ×2：箭頭（區域 +x）指向薑餅屋門口
  const sign = signGeo(), signText = signTextGeo();
  for (const [x, z, deg, r] of [[-3.9, 9.3, 113, 10], [4.6, 7.3, 58, 8.6]]) {
    const p = take(x, z, 0.35) || spot(deg, r, 0.35); if (!p) continue;
    const d = Math.hypot(p.x, 1.5 - p.z), m = mat(p.x, p.z, Math.atan2(-(1.5 - p.z) / d, -p.x / d));
    solid.push(sign.clone().applyMatrix4(m)); textParts.push(signText.clone().applyMatrix4(m)); counts.signs++;
  }
  // 街燈旁的小禮物堆（放在街燈外側；落在進門路線上的街燈不放）
  lamps.forEach((l) => {
    const r = Math.hypot(l.x, l.z), a = Math.atan2(l.z, l.x), side = (l.x * Math.sin(a) < 0 ? 1 : -1) * 0.085; // side：先試遠離中線的那一側
    for (const [rr, aa] of [[r + 0.6, a + 0.04], [r + 0.1, a + side], [r + 0.1, a - side], [r - 0.6, a]]) {
      const x = Math.cos(aa) * rr, z = Math.sin(aa) * rr;
      if ((Math.abs(x) < 3.3 && z > -6.3 && z < 11.3) || inHouse(x, z, 0.35) || placed.some((p) => Math.hypot(p.x - x, p.z - z) < p.rad + 0.6)) continue;
      placed.push({ x, z, rad: 0.5 }); solid.push(giftGeo(R).applyMatrix4(mat(x, z, R() * 6.28))); counts.gifts++; break;
    }
  });
  // 柴堆（靠側牆）＋木桶（正面牆角）：最靠近中央的 4 棟（跳過有陽台門廊的 c）
  const wood = woodpileGeo(), barrel = barrelGeo();
  houses.filter((o) => o.style !== 'c').sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z)).slice(0, 4).forEach((o, i) => {
    const sx = i % 2 ? -1 : 1;
    for (const s of [sx, -sx]) {
      const w = toWorld(o, s * (o.w / 2 + 0.5), -o.d * 0.1);
      if (take(w.x, w.z, 0.5, o)) { solid.push(wood.clone().applyMatrix4(mat(w.x, w.z, o.ry))); counts.woodpiles++; break; }
    }
    for (const s of [-sx, sx]) {
      const w = toWorld(o, s * (o.w / 2 - 0.38), o.d / 2 + 0.42);
      if (take(w.x, w.z, 0.32, o)) { solid.push(barrel.clone().applyMatrix4(mat(w.x, w.z, R() * 6.28, 0.9 + R() * 0.2))); counts.barrels++; break; }
    }
  });
  // 雪人 ×4：屋前兩側路邊＋街燈圈外
  const snowman = snowmanGeo();
  for (const [deg, r] of [[52, 6.3], [128, 6.4], [18, 8.7], [163, 8.9]]) {
    const p = spot(deg, r, 0.55); if (!p) continue;
    solid.push(snowman.clone().applyMatrix4(mat(p.x, p.z, facing(p) + (R() - 0.5) * 0.5, 0.88 + R() * 0.24))); counts.snowmen++;
  }
  // 燈飾麋鹿 ×3：街燈圈外的中景，側面朝屋前
  const deer = deerGeo(), _v = new THREE.Vector3();
  [[38, 9.6], [146, 9.4], [78, 12.5]].forEach(([deg, r], i) => {
    const p = spot(deg, r, 0.95); if (!p) return;
    const m = mat(p.x, p.z, facing(p) + (i % 2 ? Math.PI : 0) + (R() - 0.5) * 0.4, 0.95 + R() * 0.15);
    deerParts.push(deer.geo.clone().applyMatrix4(m)); counts.deer++;
    for (const q of deer.pts) { _v.copy(q).applyMatrix4(m); glowPts.push([_v.x, _v.y, _v.z]); }
  });

  let tris = 0, deerGlow = null;
  const mesh = (list, material, name) => {
    if (!list.length) return;
    const g = mergeGeometries(list), m = noRay(new THREE.Mesh(g, material));
    tris += (g.index ? g.index.count : g.attributes.position.count) / 3; m.name = name; group.add(m);
  };
  mesh(solid, new THREE.MeshLambertMaterial({ vertexColors: true, emissive: '#1c1e2a' }), 'roadside-solid');
  mesh(textParts, new THREE.MeshBasicMaterial({ map: textParts.length ? signTexture() : null, alphaTest: 0.5 }), 'sign-text');
  mesh(deerParts, new THREE.MeshBasicMaterial({ color: '#ffd58a' }), 'light-deer');
  if (glowPts.length) {
    deerGlow = createGlowSprites({ positions: glowPts, colors: 0xffc060, size: 0.22, opacity: 0.55, breathe: true, phases: glowPts.map(() => R() * 6.28), name: 'deer-glow' });
    group.add(deerGlow); tris += glowPts.length * 2;
  }
  const update = (t) => { if (deerGlow) deerGlow.userData.uTime.value = t; };
  return { group, update, counts, tris: Math.round(tris), drawCalls: group.children.length };
}
