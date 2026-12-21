// 瑞典聖誕小鎮夜景：木屋（InstancedMesh）、街燈、聖誕燈串、聖誕樹、天空與烘焙陰影的雪地。
// 全部不使用即時陰影；真實燈光由 main.js 管（最多 2 盞 + 半球光）。
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createAurora } from './aurora.js';
import { rng, skyTexture, snowGroundTexture, plankTexture } from './textures.js';
import { createStringLights } from './lights.js';
import { createGlowSprites } from './glow.js';
import { createProps, createRoadside } from './props.js';
import { createHouseExtras } from './townprops.js';

const GROUND = 100;               // 地面邊長（公尺）
const HOUSE_X = 0, HOUSE_Z = -1.1; // 中央薑餅屋在小鎮座標的位置（main.js house.root 位置；點燈儀式由這裡往外亮）
const _o = new THREE.Object3D(), _hm = new THREE.Matrix4(), _lm = new THREE.Matrix4(), _c = new THREE.Color();

// 人字屋頂稜柱（單位大小：x,z ∈ [-.5,.5]，屋脊高 1），用 instance scale 調成各種大小
function prismGeo() {
  const A = [-.5, 0, -.5], B = [-.5, 0, .5], C = [.5, 0, .5], D = [.5, 0, -.5], E = [0, 1, -.5], F = [0, 1, .5];
  const tris = [A, B, F, A, F, E, D, E, F, D, F, C, A, E, D, B, C, F];
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(tris.flat(), 3)); g.computeVertexNormals(); return g;
}

// 屋頂積雪（與 prismGeo 同單位空間、同 instance scale）：圓潤厚雪枕（屋脊圓、四邊圓角收邊、略大於屋頂）＋屋簷一排下垂雪球
function snowCapGeo() {
  const NA = 32, NZ = 20, AM = 1.03, ZM = 0.515, T = 0.13, RR = 0.1, EA = 0.12, EZ = 0.07;
  const round = (d, e) => (d >= e ? 1 : Math.sqrt(Math.max(0, 1 - ((e - d) / e) ** 2)));
  const spread = (u, m) => m * (0.5 * u + 0.5 * Math.sin(u * Math.PI / 2)); // 邊緣較密
  const pos = [], idx = [], row = NZ + 1;
  for (const top of [1, 0]) for (let i = 0; i <= NA; i++) for (let j = 0; j <= NZ; j++) {
    const a = spread(i / NA * 2 - 1, AM), z = spread(j / NZ * 2 - 1, ZM), t = Math.abs(a);
    const fg = round(AM - t, EA) * round(ZM - Math.abs(z), EZ), dip = t < RR ? (RR - t) ** 2 / (2 * RR) : 0;
    pos.push(0.5 * a, 1 - t + (top ? (T - dip) * fg : 0.004 * fg), z);
  }
  const off = (NA + 1) * row;
  for (let i = 0; i < NA; i++) for (let j = 0; j < NZ; j++) {
    const p = i * row + j, q = p + row;
    idx.push(p, p + 1, q, q, p + 1, q + 1);                                  // 上表面（朝上）
    idx.push(off + p, off + q, off + p + 1, off + q, off + q + 1, off + p + 1); // 底面（朝下）
  }
  const pillow = new THREE.BufferGeometry(); pillow.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); pillow.setIndex(idx); pillow.computeVertexNormals();
  const parts = [pillow], r = rng(77), strip = (g) => { g.deleteAttribute('uv'); return g; };
  for (const sx of [-1, 1]) {
    parts.push(strip(new THREE.CylinderGeometry(1, 1, 1, 10).rotateX(Math.PI / 2).scale(0.016, 0.03, 1.0).translate(sx * 0.497, -0.004, 0)));
    for (let k = 0; k < 8; k++) {
      const z = -0.44 + 0.88 * k / 7 + (r() - 0.5) * 0.03;
      parts.push(strip(new THREE.SphereGeometry(1, 10, 7).scale(0.017, 0.045 + r() * 0.03, 0.062 + r() * 0.014).translate(sx * 0.495, -0.02 - r() * 0.015, z)));
    }
  }
  return mergeGeometries(parts);
}

// 給幾何上單一頂點色（門用：白框＋深色門板＋銅把手，一個材質）
function paint(geo, hex) {
  geo.deleteAttribute('uv'); _c.set(hex);
  const n = geo.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([_c.r, _c.g, _c.b], i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(a, 3)); return geo;
}
const box = (w, h, d, x, y, z, hex) => paint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), hex);

// 窗框（單位 1×1 窗，+z 朝外，深度以公尺計）：外框＋十字＋窗台＋上楣，比牆凸出約 6 cm
function windowFrameGeo() {
  const B = 0.09, X = 0.055, D = 0.06, s = (g) => { g.deleteAttribute('uv'); return g; }, bx = (w, h, d, x, y, z) => s(new THREE.BoxGeometry(w, h, d).translate(x, y, z));
  return mergeGeometries([
    bx(1, B, D, 0, 0.5 - B / 2, D / 2), bx(1, B, D, 0, -0.5 + B / 2, D / 2), bx(B, 1, D, 0.5 - B / 2, 0, D / 2), bx(B, 1, D, -0.5 + B / 2, 0, D / 2),
    bx(X, 1, D * 0.7, 0, 0, D * 0.35), bx(1, X, D * 0.7, 0, 0, D * 0.35),
    bx(1.16, 0.06, 0.13, 0, -0.53, 0.065), bx(1.12, 0.08, 0.08, 0, 0.54, 0.04),
  ]);
}

// 玻璃：上淺下深的暖黃（頂點色，MeshBasic 自發光）
function glassGeo() {
  const g = new THREE.PlaneGeometry(1, 1).translate(0, 0, 0.012); g.deleteAttribute('uv');
  const top = new THREE.Color('#ffe2a0'), bot = new THREE.Color('#ffaa45'), p = g.attributes.position, a = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) { const c = p.getY(i) > 0 ? top : bot; a.set([c.r, c.g, c.b], i * 3); }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g;
}

// 門（原點在門底中央，+z 朝外）：白框、深綠門板、兩片凸起門板、銅把手、石階
function doorGeo() {
  const W = 0.85, H = 1.85, F = 0.08, wh = '#f1ece2', dk = '#2c4a3e', lt = '#36594b';
  return mergeGeometries([
    box(F, H + F, 0.07, W / 2 + F / 2, (H + F) / 2, 0.035, wh), box(F, H + F, 0.07, -W / 2 - F / 2, (H + F) / 2, 0.035, wh), box(W + 2 * F, F, 0.07, 0, H + F / 2, 0.035, wh),
    box(W, H, 0.03, 0, H / 2, 0.015, dk), box(0.6, 0.62, 0.02, 0, 0.5, 0.04, lt), box(0.6, 0.72, 0.02, 0, 1.33, 0.04, lt),
    paint(new THREE.SphereGeometry(0.04, 8, 6).translate(0.31, 0.95, 0.07), '#d9b25a'),
    box(1.15, 0.12, 0.4, 0, 0.06, 0.2, '#7d7f88'),
  ]);
}

export function createTown(scene) {
  const group = new THREE.Group(); group.name = 'town';
  const R = rng(42);
  const between = (a, b) => a + R() * (b - a);
  scene.fog = new THREE.Fog(0x6a6aa8, 12, 65); // 藍紫色霧：近處清楚、40~65 m 慢慢淡掉

  // ---- 天空 ----
  const sky = new THREE.Mesh(new THREE.SphereGeometry(180, 32, 16), new THREE.MeshBasicMaterial({ map: skyTexture(), side: THREE.BackSide, fog: false, depthWrite: false }));
  sky.renderOrder = -10; group.add(sky);
  const aurora = createAurora(); group.add(aurora.group); // 極光（js/aurora.js，北方 -Z 半邊天）

  // ---- 房子配置（圍著中央空地，半徑 9~25 m，不重疊） ----
  const houses = [], target = 20;
  for (let tries = 0; tries < 800 && houses.length < target; tries++) {
    const r = between(9.5, 25), a = R() * Math.PI * 2, w = between(3.6, 5.6), d = between(3.2, 4.8), h = between(2.3, 3.3);
    const x = Math.cos(a) * r, z = Math.sin(a) * r, rad = Math.max(w, d) * 0.8;
    if (houses.some((o) => Math.hypot(o.x - x, o.z - z) < o.rad + rad + 1.2)) continue;
    houses.push({ x, z, w, d, h, rad, ry: Math.atan2(-x, -z) + between(-0.2, 0.2), red: R() < 0.62, chim: R() < 0.6, rh: w * between(0.33, 0.42) });
  }
  // ---- 四種樣式（13A）：a 紅牆尖屋頂＋煙囪、b 原木 A 字型＋大三角窗、c 兩層＋陽台門廊、d 藍灰牆＋寬屋簷＋老虎窗 ----
  // 用獨立亂數（不動原本的配置序列）；c 的陽台往前凸 1.1 m，太靠近街燈圈的改成 a
  const SR = rng(1313), sb = (a, b) => a + SR() * (b - a);
  houses.forEach((o, i) => {
    let s = 'abcd'[i % 4];
    if (s === 'c' && Math.hypot(o.x, o.z) - o.d / 2 < 9.3) s = 'a';
    o.style = s; o.ridgeX = false; o.wallHex = o.red ? '#9e2a22' : '#e0b040';
    if (s === 'a') { o.red = true; o.chim = true; o.wallHex = '#9e2a22'; o.rh = o.w * sb(0.46, 0.56); }
    else if (s === 'b') { o.red = false; o.wallHex = '#b9834c'; o.h = sb(2.0, 2.3); o.rh = Math.min(3.9, o.w * sb(0.74, 0.86)); o.chim = SR() < 0.3; }
    else if (s === 'c') { o.h = sb(4.7, 5.2); o.rh = o.w * sb(0.3, 0.36); o.chim = SR() < 0.6; o.by = 2.6; }
    else {
      o.red = false; o.wallHex = '#5d7286'; o.ridgeX = true; o.rh = o.d * 1.3 * sb(0.36, 0.44); o.chim = SR() < 0.6; // 屋脊改成左右向，屋簷朝前
      const zf = o.d * 0.45, slope = o.rh / (o.d * 0.65), ds = Math.min(1, Math.max(0.55, o.rh / 2.5));
      o.dormers = (o.w > 4.4 ? [-0.24, 0.24] : [0]).map((k) => ({ x: k * o.w, y0: o.h + o.rh * (1 - 0.45 / 0.65) + 0.22, zf, s: ds, slope }));
    }
    // 屋簷線（房子區域座標，y = o.h）：冰柱與燈串共用
    const ex = o.ridgeX ? o.w * 0.58 : o.w * 0.57 + 0.03, ez = o.ridgeX ? o.d * 0.65 + 0.03 : o.d * 0.55;
    o.eaves = o.ridgeX ? [[-ex, ez, ex, ez], [-ex, -ez, ex, -ez]] : [[-ex, ez, -ex, -ez], [ex, ez, ex, -ez]];
  });
  const lamps = [];
  for (let i = 0; i < 8; i++) { const a = (i + 0.5) / 8 * Math.PI * 2; lamps.push({ x: Math.cos(a) * 7.5, z: Math.sin(a) * 7.5 }); }
  const tree = { x: -4.6, z: -6.4 };

  // ---- 雪地（烘焙陰影＋街燈光暈） ----
  const shadows = houses.map((o) => ({ x: o.x, z: o.z, w: o.w + 1.5, d: o.d + 1.5, rot: -o.ry }));
  shadows.push(...lamps.map((l) => ({ x: l.x, z: l.z, w: 0.9, d: 0.9, rot: 0 })), { x: tree.x, z: tree.z, w: 3.4, d: 3.4, rot: 0 }, { x: 0, z: -1.1, w: 1.5, d: 1.3, rot: 0 });
  const glows = lamps.map((l) => ({ x: l.x, z: l.z, r: 4.2, a: 0.55 })); glows.push({ x: 0, z: -1.1, r: 3.2, a: 0.4 }, { x: tree.x, z: tree.z, r: 3.5, a: 0.25 });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(GROUND, GROUND), new THREE.MeshLambertMaterial({ map: snowGroundTexture(GROUND, shadows, glows), emissive: '#1a2238' }));
  ground.rotation.x = -Math.PI / 2; group.add(ground);

  // ---- 房子：牆、屋頂、積雪、窗框、玻璃、門、轉角白框、煙囪、煙囪雪各一個 InstancedMesh ----
  const n = houses.length;
  // 牆：直向木板貼圖；UV 依 instance 的世界尺寸算（不隨房子大小拉伸），每片板約 0.18 m
  const wallMat = new THREE.MeshLambertMaterial({ map: plankTexture(), emissive: '#1a1010' });
  wallMat.map.repeat.set(2, 1); // 每面 16 片板（headless 測到 onBeforeCompile 算 UV 的版本 shader 無效、牆消失，改用簡單 repeat）
  const wallM = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), wallMat, n);
  const roofM = new THREE.InstancedMesh(prismGeo(), new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), n);
  const snowM = new THREE.InstancedMesh(snowCapGeo(), new THREE.MeshLambertMaterial({ color: '#f4f7ff', emissive: '#2b3350' }), n);
  const frameM = new THREE.InstancedMesh(windowFrameGeo(), new THREE.MeshLambertMaterial({ color: '#f4efe6', emissive: '#2a2622' }), n * 9);
  const winM = new THREE.InstancedMesh(glassGeo(), new THREE.MeshBasicMaterial({ vertexColors: true }), n * 9);
  const doorM = new THREE.InstancedMesh(doorGeo(), new THREE.MeshLambertMaterial({ vertexColors: true, emissive: '#120d0b' }), n);
  const trimM = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), new THREE.MeshLambertMaterial({ color: '#f1ece2', emissive: '#222222' }), n * 4);
  const chimN = houses.filter((o) => o.chim).length;
  const chimM = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), new THREE.MeshLambertMaterial({ color: '#6b3a2e' }), chimN);
  const chimSnowM = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 12, 8).scale(0.34, 0.13, 0.34), snowM.material, chimN);
  let wi = 0, ti = 0, ci = 0;
  const setL = (mesh, idx, x, y, z, ry, sx, sy, sz) => { // 區域 → 世界：_hm * 區域矩陣
    _o.position.set(x, y, z); _o.rotation.set(0, ry, 0); _o.scale.set(sx, sy, sz); _o.updateMatrix(); _lm.multiplyMatrices(_hm, _o.matrix); mesh.setMatrixAt(idx, _lm);
  };
  houses.forEach((o, i) => {
    _o.position.set(o.x, 0, o.z); _o.rotation.set(0, o.ry, 0); _o.scale.set(1, 1, 1); _o.updateMatrix(); _hm.copy(_o.matrix);
    setL(wallM, i, 0, 0, 0, 0, o.w, o.h, o.d);
    wallM.setColorAt(i, _c.set(o.wallHex).offsetHSL(between(-0.012, 0.012), between(-0.05, 0.05), between(-0.04, 0.04)));
    const rry = o.ridgeX ? Math.PI / 2 : 0, rsx = o.ridgeX ? o.d * 1.3 : o.w * 1.14, rsz = o.ridgeX ? o.w * 1.2 : o.d * 1.14;
    setL(roofM, i, 0, o.h, 0, rry, rsx, o.rh, rsz); roofM.setColorAt(i, _c.set(R() < 0.5 ? '#25232a' : '#2e2422'));
    setL(snowM, i, 0, o.h, 0, rry, rsx, o.rh, rsz);
    const win = (x, y, z, ry, sw, sh = sw) => { setL(frameM, wi, x, y, z, ry, sw, sh, 1); setL(winM, wi, x, y, z, ry, sw, sh, 1); winM.setColorAt(wi++, _c.setRGB(1, between(0.85, 1), between(0.75, 1)).multiplyScalar(between(0.8, 1))); };
    const row = (y, ws) => { for (const sx of [-1, 1]) win(sx * o.w * 0.3, y, o.d / 2, 0, ws); win(o.w / 2, y, 0, Math.PI / 2, ws); win(-o.w / 2, y, 0, -Math.PI / 2, ws); };
    if (o.style === 'c') { row(1.35, 0.85); row(o.by + 1.25, 0.8); win(0, o.by + 0.95, o.d / 2, 0, 0.8, 1.6); } // 兩層窗＋陽台落地窗
    else row(o.h * 0.5, Math.min(0.9, o.h * 0.3));
    if (o.style === 'a') win(0, o.h + o.rh * 0.3, o.d * 0.57, 0, 0.6);                                          // 山牆閣樓小窗
    if (o.style === 'd') for (const dm of o.dormers) win(dm.x, dm.y0 + 0.42 * dm.s, dm.zf, 0, 0.56 * dm.s);       // 老虎窗
    setL(doorM, i, 0, 0, o.d / 2, 0, 1, Math.min(1, o.h * 0.72 / 1.93), 1);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) { if (o.style === 'b') trimM.setColorAt(ti, _c.set('#8a5c38')); setL(trimM, ti++, sx * o.w / 2, 0, sz * o.d / 2, 0, 0.16, o.h, 0.16); }
    if (o.chim) {
      const isB = o.style === 'b', cx = o.w * (isB ? 0.1 : 0.25), cz = -o.d * 0.15, cy = o.h + o.rh * 0.25, ch = isB ? o.rh * 0.75 + 0.45 : o.rh * 0.9 + 0.6;
      setL(chimSnowM, ci, cx, cy + ch + 0.03, cz, 0, 1, 1, 1);
      setL(chimM, ci++, cx, cy, cz, 0, 0.55, ch, 0.55);
      o.chimTop = [cx, cy + ch + 0.12, cz];
    }
  });
  const counts = new Map([[frameM, wi], [winM, wi], [trimM, ti], [chimM, ci], [chimSnowM, ci]]);
  for (const m of [wallM, roofM, snowM, frameM, winM, doorM, trimM, chimM, chimSnowM]) { m.count = counts.get(m) ?? n; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; group.add(m); }

  // ---- 街燈（黑色鑄鐵）：底座＋細燈柱＋小橫臂＋燈罩框（一個 InstancedMesh）、燈箱玻璃（Basic）＋柔光 Points ----
  const iron = (g) => { if (g.index) g = g.toNonIndexed(); g.deleteAttribute('uv'); return g; };
  const ironGeo = mergeGeometries([
    new THREE.CylinderGeometry(0.15, 0.2, 0.3, 8).translate(0, 0.15, 0), new THREE.CylinderGeometry(0.09, 0.13, 0.22, 8).translate(0, 0.41, 0), // 底座
    new THREE.CylinderGeometry(0.032, 0.042, 2.62, 8).translate(0, 1.82, 0), new THREE.CylinderGeometry(0.06, 0.06, 0.06, 8).translate(0, 2.75, 0), // 燈柱＋環
    new THREE.BoxGeometry(0.62, 0.035, 0.035).translate(0, 2.82, 0), new THREE.SphereGeometry(0.035, 6, 4).translate(0.31, 2.82, 0), new THREE.SphereGeometry(0.035, 6, 4).translate(-0.31, 2.82, 0), // 小橫臂
    new THREE.CylinderGeometry(0.06, 0.04, 0.07, 8).translate(0, 3.12, 0), new THREE.BoxGeometry(0.28, 0.03, 0.28).translate(0, 3.15, 0), // 燈箱底
    ...[[-1, -1], [-1, 1], [1, -1], [1, 1]].map(([sx, sz]) => new THREE.BoxGeometry(0.025, 0.3, 0.025).translate(sx * 0.12, 3.3, sz * 0.12)), // 四角框
    new THREE.ConeGeometry(0.22, 0.18, 4).rotateY(Math.PI / 4).translate(0, 3.54, 0), new THREE.SphereGeometry(0.035, 6, 4).translate(0, 3.65, 0), // 燈罩頂＋尖球
  ].map(iron));
  const poleM = new THREE.InstancedMesh(ironGeo, new THREE.MeshLambertMaterial({ color: '#141418', emissive: '#060608' }), lamps.length);
  const headM = new THREE.InstancedMesh(new THREE.BoxGeometry(0.22, 0.28, 0.22).translate(0, 3.3, 0), new THREE.MeshBasicMaterial({ color: '#ffe2a0' }), lamps.length);
  lamps.forEach((l, i) => { _o.position.set(l.x, 0, l.z); _o.rotation.set(0, 0, 0); _o.scale.set(1, 1, 1); _o.updateMatrix(); poleM.setMatrixAt(i, _o.matrix); headM.setMatrixAt(i, _o.matrix); });
  group.add(poleM, headM);
  const glowPts = lamps.map((l) => [l.x, 3.3, l.z]); glowPts.push([tree.x, 4.3, tree.z]);
  // 街燈光暈：billboard 四邊形（js/glow.js），不用 Points（Quest 上會被垂直線切斷）。直徑 1.6 m，不會整片糊在臉上
  const glow = createGlowSprites({ positions: glowPts, colors: 0xffb860, size: 1.7, opacity: 0.55, name: 'lamp-glow' });
  group.add(glow);

  // ---- 聖誕樹（錐體堆疊，頂端有星與燈） ----
  const cones = [], tg = new THREE.Group(); tg.position.set(tree.x, 0, tree.z);
  [[1.7, 1.6, 0.7], [1.4, 1.5, 1.6], [1.1, 1.4, 2.5], [0.8, 1.3, 3.3]].forEach(([r, h, y]) => cones.push(new THREE.ConeGeometry(r, h, 14).translate(0, y + h / 2 - 0.2, 0)));
  const treeMesh = new THREE.Mesh(mergeGeometries(cones.map((c) => c.toNonIndexed())), new THREE.MeshLambertMaterial({ color: '#1c6b3c', emissive: '#06180c' }));
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.25, 0.8, 8).translate(0, 0.4, 0), new THREE.MeshLambertMaterial({ color: '#5b3a22' }));
  const star = new THREE.Mesh(new THREE.OctahedronGeometry(0.28), new THREE.MeshBasicMaterial({ color: '#ffd84a' })); star.position.y = 4.55;
  tg.add(treeMesh, trunk, star); group.add(tg);

  // ---- 聖誕燈串（js/lights.js）：街燈之間、每棟木屋正面＋兩側屋簷、聖誕樹螺旋；呼吸在 shader 裡算 ----
  // switchable：點燈儀式由薑餅屋（main.js 放在 (0, -, -1.1)）往外依序亮起；預設全亮
  const lights = createStringLights({ R, bulbR: 0.07, glowSize: 0.35, switchable: true, center: new THREE.Vector3(HOUSE_X, 0, HOUSE_Z) });
  const L = (x, y, z) => new THREE.Vector3(x, y, z).applyMatrix4(_o.matrix); // 房子區域 → 世界
  for (let i = 0; i < lamps.length; i++) { const a = lamps[i], b = lamps[(i + 1) % lamps.length]; lights.addGarland(new THREE.Vector3(a.x, 3.15, a.z), new THREE.Vector3(b.x, 3.15, b.z), 0.8, 0.45); }
  houses.forEach((o) => {
    _o.position.set(o.x, 0, o.z); _o.rotation.set(0, o.ry, 0); _o.scale.set(1, 1, 1); _o.updateMatrix();
    lights.addGarland(L(-o.w / 2, o.h - 0.1, o.d / 2 + 0.15), L(o.w / 2, o.h - 0.1, o.d / 2 + 0.15), 0.3, 0.42);          // 正面
    for (const [x1, z1, x2, z2] of o.eaves) lights.addGarland(L(x1, o.h - 0.04, z1), L(x2, o.h - 0.04, z2), 0.22, 0.42);   // 屋簷
    if (o.style === 'c') lights.addGarland(L(-o.w * 0.46, o.by + 0.9, o.d / 2 + 1.14), L(o.w * 0.46, o.by + 0.9, o.d / 2 + 1.14), 0.22, 0.42); // 陽台欄杆
  });
  for (let i = 0; i < 36; i++) { const t = i / 36, rr = 1.45 * (1 - t) + 0.15, a = t * 22; lights.addBulb(new THREE.Vector3(tree.x + Math.cos(a) * rr, 0.9 + t * 3.4, tree.z + Math.sin(a) * rr)); }
  lights.build(group);

  // ---- 屋外道具（js/props.js）：雪松、雪堆、白柵欄；中央空地與進門/finale 路線留空 ----
  const keepOut = (x, z, r = 0) => Math.hypot(x, z) < 6.5 + r || (Math.abs(x) < 3 + r && z > -6 - r && z < 11 + r);
  group.add(createProps({ R: rng(4242), houses, lamps, tree, keepOut }).group);

  // ---- 13A：木屋細部／冰柱／煙囪煙（js/townprops.js，4 draw calls）＋路邊物件（js/props.js createRoadside，4 draw calls） ----
  const extras = createHouseExtras({ houses, R: rng(555) }); group.add(extras.group);
  const roadside = createRoadside({ R: rng(1717), houses, lamps, tree }); group.add(roadside.group);

  // 飄雪改由 js/snowfall.js（GPU shader）負責
  function update(dt, t, center) { lights.update(t); extras.update(t); roadside.update(t); aurora.update(t); }
  // 點燈儀式：setLights(p) 0～1（0＝小鎮燈串全暗、1＝全亮，預設 1）
  const setLights = (p) => lights.setOn(p);
  group.userData.setLights = setLights; // 測試用：scene.getObjectByName('town').userData.setLights(p)
  return { group, update, houses, lamps, tree, setLights, get lightsOn() { return lights.on; } };
}
