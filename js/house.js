// 空白薑餅屋：卡通厚糖霜。座標：root 原點在屋子底面中央（放在台座上），+Z 是正面。
// 外觀幾何（牆、糖霜、門窗）依材質合併成少數 mesh；另外做「不可見」的低面數平面當裝飾/射線表面，
// 讓 raycast 與最近點查詢拿到乾淨的法線。
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { gingerbreadTexture, mintTexture, candyTexture, rng } from './textures.js';
import { createStringLights } from './lights.js';

export const HOUSE = { W: 0.85, D: 0.65, WALL_H: 0.5, PEAK: 0.92, RIDGE: 0.95, T: 0.03, PEDESTAL_TOP: 0.55, PEDESTAL_R: 0.62 };
const { W, D, WALL_H, PEAK, RIDGE, T } = HOUSE;
const EAVE_X = 0.5, EAVE_Y = 0.46;
// 開口（屋子區域座標）：門洞寬高、圓窗半徑／中心高度／正面兩扇窗的 x、糖玻璃半徑、底板（屋內地板）高度、門開的角度
export const DOOR = { w: 0.165, h: 0.3, open: 80 * Math.PI / 180 };
export const WIN = { r: 0.07, glass: 0.052, y: 0.27, x: 0.28 };
export const FLOOR_Y = 0.03;
export const EAVE = { x: EAVE_X, y: EAVE_Y, thick: 0.045 }; // 屋簷位置與屋頂糖霜板厚度（interior.js 做屋頂內側用）
const _o = new THREE.Object3D(), _m4 = new THREE.Matrix4(), _inv = new THREE.Matrix4(), _l = new THREE.Vector3(), _c = new THREE.Vector3();

// 只留 position/normal/uv、轉成非索引，方便合併
function prep(g) {
  if (g.index) g = g.toNonIndexed();
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
  return g;
}
function put(geo, x, y, z, ry = 0, rx = 0, rz = 0) {
  const g = prep(geo.clone()); _o.position.set(x, y, z); _o.rotation.set(rx, ry, rz); _o.scale.set(1, 1, 1); _o.updateMatrix(); g.applyMatrix4(_o.matrix); return g;
}
function archShape(w, h) {
  const s = new THREE.Shape(); s.moveTo(-w / 2, 0); s.lineTo(w / 2, 0); s.lineTo(w / 2, h - w / 2); s.absarc(0, h - w / 2, w / 2, 0, Math.PI, false); s.lineTo(-w / 2, 0); return s;
}
// 人字牆輪廓；door=true 時底邊留一個拱形門洞（門洞算在外輪廓裡，不用 hole，三角化比較穩）
function gableShape(door = false) {
  const s = new THREE.Shape(); s.moveTo(-W / 2, 0);
  if (door) { const w = DOOR.w, h = DOOR.h; s.lineTo(-w / 2, 0); s.lineTo(-w / 2, h - w / 2); s.absarc(0, h - w / 2, w / 2, Math.PI, 0, true); s.lineTo(w / 2, 0); }
  s.lineTo(W / 2, 0); s.lineTo(W / 2, WALL_H); s.lineTo(0, PEAK); s.lineTo(-W / 2, WALL_H); s.lineTo(-W / 2, 0); return s;
}
const hole = (s, x, y, r = WIN.r) => { s.holes.push(new THREE.Path().absarc(x, y, r, 0, Math.PI * 2, true)); return s; };
// 有門窗開口的牆輪廓（XY 平面）：'front' 門＋兩扇圓窗、'back' 一扇圓窗、'side' 側牆一扇圓窗。interior.js 的內牆面也用同一組
export function wallShape(kind) {
  if (kind === 'front') return hole(hole(gableShape(true), -WIN.x, WIN.y), WIN.x, WIN.y);
  if (kind === 'back') return hole(gableShape(false), 0, WIN.y);
  const s = new THREE.Shape(); s.moveTo(-D / 2, 0); s.lineTo(D / 2, 0); s.lineTo(D / 2, WALL_H); s.lineTo(-D / 2, WALL_H); s.lineTo(-D / 2, 0); return hole(s, 0, WIN.y);
}
// 門框：∩ 形的白糖霜（外拱 wo×ho、內拱 wi×hi）
function frameShape(wo, ho, wi, hi) {
  const s = new THREE.Shape(); s.moveTo(-wo / 2, 0); s.lineTo(-wi / 2, 0); s.lineTo(-wi / 2, hi - wi / 2); s.absarc(0, hi - wi / 2, wi / 2, Math.PI, 0, true); s.lineTo(wi / 2, 0);
  s.lineTo(wo / 2, 0); s.lineTo(wo / 2, ho - wo / 2); s.absarc(0, ho - wo / 2, wo / 2, 0, Math.PI, false); s.lineTo(-wo / 2, 0); return s;
}
const scaleUV = (g, k) => { const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * k, uv.getY(i) * k); return g; };

// 平面表面（不可見）：local 原點在表面中心、+Z 是法線。clamp 把點夾進表面範圍
function surface(kind, geo, pos, ry, clamp, extra = {}) {
  const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide }));
  m.position.copy(pos); m.rotation.y = ry; m.name = 'surface-' + kind; m.userData = { kind, clamp, ...extra }; return m;
}
const rectClamp = (hw, hh) => (v) => { v.x = Math.max(-hw, Math.min(hw, v.x)); v.y = Math.max(-hh, Math.min(hh, v.y)); };
const circClamp = (r) => (v) => { const d = Math.hypot(v.x, v.y); if (d > r) { v.x *= r / d; v.y *= r / d; } };

export function createHouse() {
  const root = new THREE.Group(); root.name = 'house';
  const decorLayer = new THREE.Group(); decorLayer.name = 'decorLayer'; root.add(decorLayer);
  const rnd = rng(1234);

  // ---- 牆：薑餅（兩片側牆＋前後人字牆） ----
  const walls = [];
  // 牆都是有厚度的擠出形狀，門和窗是真的開口（第 3 段：放大後可以走進去、從屋內看得到外面）
  const ext = (kind) => new THREE.ExtrudeGeometry(wallShape(kind), { depth: T, bevelEnabled: false, curveSegments: 20 });
  const sideG = ext('side').translate(0, 0, -T / 2);
  for (const sx of [-1, 1]) walls.push(scaleUV(put(sideG, sx * (W / 2 - T / 2), 0, 0, Math.PI / 2), 1.6));
  walls.push(scaleUV(put(ext('front'), 0, 0, D / 2 - T), 1.6), scaleUV(put(ext('back'), 0, 0, -D / 2), 1.6));
  walls.push(put(new THREE.BoxGeometry(W + 0.04, FLOOR_Y, D + 0.04), 0, FLOOR_Y / 2, 0)); // 底板
  const wallMat = new THREE.MeshLambertMaterial({ map: gingerbreadTexture() });
  root.add(new THREE.Mesh(mergeGeometries(walls), wallMat));

  // ---- 白色糖霜：屋頂厚板、屋簷圓邊、屋脊、滴落糖霜、門框、窗框、拐杖糖頂端圓球 ----
  const white = [];
  const roofPlanes = [];
  for (const s of [1, -1]) { // s=+1 右坡、-1 左坡
    const dir = new THREE.Vector3(-s * EAVE_X, RIDGE - EAVE_Y, 0).normalize();      // 沿坡向上
    const yAx = new THREE.Vector3(0, 0, s);                                          // 沿屋脊方向
    const nrm = new THREE.Vector3().crossVectors(dir, yAx);                          // 朝外法線
    const cen = new THREE.Vector3(s * EAVE_X / 2, (EAVE_Y + RIDGE) / 2, 0);
    _m4.makeBasis(dir, yAx, nrm);
    roofPlanes.push({ s, basis: _m4.clone(), cen: cen.clone(), nrm: nrm.clone() });
    const thick = 0.045, slab = new THREE.BoxGeometry(0.72, 0.75, thick); // 厚白糖霜屋頂板（頂面就是 surface）
    const top = cen.clone().addScaledVector(nrm, -thick / 2);
    const g = prep(slab); _m4.setPosition(top); g.applyMatrix4(_m4); white.push(g);
    white.push(put(new THREE.CylinderGeometry(0.034, 0.034, 0.79, 12), s * (EAVE_X + 0.006), EAVE_Y - 0.014, 0, 0, Math.PI / 2)); // 屋簷胖邊
    for (const z of [-1, 1]) { // 前後坡邊的糖霜條
      const rim = prep(new THREE.CylinderGeometry(0.022, 0.022, 0.75, 8));
      _o.position.copy(cen).addScaledVector(nrm, -0.012); _o.position.z = z * (D / 2 + 0.05); _o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir); _o.scale.set(1, 1, 1); _o.updateMatrix();
      rim.applyMatrix4(_o.matrix); white.push(rim);
    }
  }
  white.push(put(new THREE.CylinderGeometry(0.042, 0.042, 0.79, 12), 0, RIDGE + 0.004, 0, 0, Math.PI / 2)); // 屋脊
  // 滴落糖霜：胖胖的圓潤水滴（Lathe），長短不一；四邊屋簷都有（左右屋簷＋前後斜屋簷）
  const drip = (x, y, z) => {
    const L = 0.06 + rnd() * 0.06, R = 0.015 + rnd() * 0.006;
    const p = [[0.0001, -L], [R * 0.5, -L + R * 0.12], [R * 0.87, -L + R * 0.5], [R, -L + R], [R * 0.9, -L + R * 1.5], [R * 0.7, -L + R * 2],
      [R * 0.62, -0.014], [R * 0.95, 0.002], [0.0001, 0.012]];
    white.push(put(new THREE.LatheGeometry(p.map((a) => new THREE.Vector2(a[0], a[1])), 8), x, y, z));
  };
  for (const s of [1, -1]) for (let zs = -0.34; zs < 0.35; zs += 0.05 + rnd() * 0.04) drip(s * (EAVE_X + 0.004), EAVE_Y - 0.022, zs);
  for (const rp of roofPlanes) for (const z of [-1, 1]) { // 前後的斜屋簷：沿著坡邊往下滴
    const dir = new THREE.Vector3(-rp.s * EAVE_X, RIDGE - EAVE_Y, 0).normalize();
    for (let u = -0.31; u < 0.33; u += 0.055 + rnd() * 0.04) drip(rp.cen.x + dir.x * u, rp.cen.y + dir.y * u - 0.03, z * (D / 2 + 0.05));
  }
  const zf = D / 2; // 前面的門框與窗框
  white.push(put(new THREE.ExtrudeGeometry(frameShape(0.2, 0.33, DOOR.w, DOOR.h), { depth: 0.012, bevelEnabled: false }), 0, 0, zf));
  const faces = [{ x: -WIN.x, y: WIN.y, z: zf, ry: 0 }, { x: WIN.x, y: WIN.y, z: zf, ry: 0 }, { x: W / 2, y: WIN.y, z: 0, ry: Math.PI / 2 },
    { x: -W / 2, y: WIN.y, z: 0, ry: -Math.PI / 2 }, { x: 0, y: WIN.y, z: -D / 2, ry: Math.PI }];
  // 圓窗：外面是薄荷糖圓框（環形），中間是半透明的糖玻璃
  const mint = [], glass = [], torus = new THREE.TorusGeometry(0.0775, 0.012, 8, 32), disc = new THREE.RingGeometry(WIN.glass, WIN.r, 32), pane = new THREE.CircleGeometry(WIN.glass, 32);
  const fr = (f, dx, dz) => { const c = Math.cos(f.ry), s = Math.sin(f.ry); return [f.x + dx * c + dz * s, f.z - dx * s + dz * c]; };
  for (const f of faces) {
    const [x, z] = fr(f, 0, 0.004), [x2, z2] = fr(f, 0, 0.003);
    white.push(put(torus, x, f.y, z, f.ry)); mint.push(put(disc, x2, f.y, z2, f.ry)); glass.push(put(pane, x2, f.y, z2, f.ry));
  }
  // 四根拐杖糖柱（紅白螺旋），頂端白糖球
  const posts = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    posts.push(put(new THREE.CylinderGeometry(0.024, 0.024, WALL_H + 0.04, 12), sx * W / 2, (WALL_H + 0.04) / 2, sz * D / 2));
    white.push(put(new THREE.SphereGeometry(0.03, 12, 8), sx * W / 2, WALL_H + 0.045, sz * D / 2));
  }
  root.add(new THREE.Mesh(mergeGeometries(white), new THREE.MeshLambertMaterial({ color: '#fbf8f2', emissive: '#2a2a33' })));
  root.add(new THREE.Mesh(mergeGeometries(mint), new THREE.MeshLambertMaterial({ map: mintTexture(), emissive: '#ffffff', emissiveIntensity: 0.25, side: THREE.DoubleSide })));
  const glassM = new THREE.Mesh(mergeGeometries(glass), new THREE.MeshBasicMaterial({ color: '#ffd27a', transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false }));
  glassM.name = 'sugar-glass'; glassM.renderOrder = 2; root.add(glassM);
  root.add(new THREE.Mesh(mergeGeometries(posts), new THREE.MeshLambertMaterial({ map: candyTexture(1, 6), emissive: '#442222' })));
  // 紅門＋金色門把
  // 門片掛在鉸鏈（左邊緣）上：setDoor(k) 讓它往外轉 k × 80°
  const hinge = new THREE.Group(); hinge.name = 'door-hinge'; hinge.position.set(-DOOR.w / 2, 0, zf); root.add(hinge);
  const door = new THREE.Mesh(new THREE.ExtrudeGeometry(archShape(DOOR.w, DOOR.h), { depth: 0.022, bevelEnabled: false }), new THREE.MeshLambertMaterial({ color: '#c8281f', emissive: '#300808' }));
  door.position.set(DOOR.w / 2, 0, 0); hinge.add(door);
  const knobMat = new THREE.MeshLambertMaterial({ color: '#ffd23a', emissive: '#553300' }), knobGeo = new THREE.SphereGeometry(0.011, 10, 8);
  for (const z of [0.03, -0.008]) { const knob = new THREE.Mesh(knobGeo, knobMat); knob.position.set(DOOR.w / 2 + 0.05, 0.14, z); hinge.add(knob); } // 門外、門內各一個門把
  let doorK = 0;
  function setDoor(k) { doorK = Math.max(0, Math.min(1, k)); hinge.rotation.y = -doorK * DOOR.open; }

  // ---- 不可見的裝飾/射線表面 ----
  const surfaces = [];
  const P = (x, y, z) => new THREE.Vector3(x, y, z);
  const gShape = new THREE.ShapeGeometry(gableShape());
  const gClamp = (v) => { v.y = Math.max(0, Math.min(PEAK, v.y)); const mx = v.y <= WALL_H ? W / 2 : (W / 2) * (PEAK - v.y) / (PEAK - WALL_H); v.x = Math.max(-mx, Math.min(mx, v.x)); };
  surfaces.push(surface('wall', gShape, P(0, 0, D / 2 + 0.001), 0, gClamp, { name: 'front' }));
  surfaces.push(surface('wall', gShape, P(0, 0, -D / 2 - 0.001), Math.PI, (v) => { gClamp(v); }, { name: 'back' }));
  const side = new THREE.PlaneGeometry(D, WALL_H);
  surfaces.push(surface('wall', side, P(W / 2 + 0.001, WALL_H / 2, 0), Math.PI / 2, rectClamp(D / 2, WALL_H / 2), { name: 'right' }));
  surfaces.push(surface('wall', side, P(-W / 2 - 0.001, WALL_H / 2, 0), -Math.PI / 2, rectClamp(D / 2, WALL_H / 2), { name: 'left' }));
  const roofGeo = new THREE.PlaneGeometry(0.72, 0.75);
  for (const rp of roofPlanes) {
    const m = surface('roof', roofGeo, rp.cen, 0, rectClamp(0.36, 0.375), { name: rp.s > 0 ? 'roofR' : 'roofL' });
    m.matrixAutoUpdate = true; m.quaternion.setFromRotationMatrix(rp.basis); m.position.copy(rp.cen).addScaledVector(rp.nrm, 0.001); surfaces.push(m);
  }
  const doorS = surface('door', new THREE.PlaneGeometry(0.165, 0.28), P(0, 0.14, zf + 0.0225), 0, rectClamp(0.0825, 0.14), { name: 'door' });
  surfaces.push(doorS);
  const winGeo = new THREE.PlaneGeometry(0.14, 0.14);
  for (const f of faces) { const [x, z] = fr(f, 0, 0.005); surfaces.push(surface('window', winGeo, P(x, f.y, z), f.ry, circClamp(0.07), { name: 'window' })); }
  for (const s of surfaces) root.add(s);
  // 屋內的表面（第二關用）：四面牆的內側＋門板內側。setInside(true) 時改用這一組（surfaces 陣列物件不變，只換內容）
  const outer = surfaces.slice(), inner = [], zi = D / 2 - T - 0.001, xi = W / 2 - T - 0.001;
  const doorOut = (v) => { // 內牆面的門洞：把點推到門洞邊緣外（門洞裡要貼就貼在門板上）
    if (Math.abs(v.x) < DOOR.w / 2 && v.y < DOOR.h) { if (DOOR.w / 2 - Math.abs(v.x) < DOOR.h - v.y) v.x = (v.x < 0 ? -1 : 1) * DOOR.w / 2; else v.y = DOOR.h; }
  };
  inner.push(surface('wall', new THREE.ShapeGeometry(gableShape(true)), P(0, 0, zi), Math.PI, (v) => { gClamp(v); doorOut(v); }, { name: 'frontIn' }));
  inner.push(surface('wall', gShape, P(0, 0, -zi), 0, gClamp, { name: 'backIn' }));
  const sideIn = new THREE.PlaneGeometry(D - 2 * T, WALL_H);
  inner.push(surface('wall', sideIn, P(xi, WALL_H / 2, 0), -Math.PI / 2, rectClamp(D / 2 - T, WALL_H / 2), { name: 'rightIn' }));
  inner.push(surface('wall', sideIn, P(-xi, WALL_H / 2, 0), Math.PI / 2, rectClamp(D / 2 - T, WALL_H / 2), { name: 'leftIn' }));
  inner.push(surface('door', new THREE.PlaneGeometry(DOOR.w, DOOR.h - 0.04), P(0, (DOOR.h - 0.04) / 2 + 0.02, zf - 0.0005), Math.PI, rectClamp(DOOR.w / 2, DOOR.h / 2 - 0.02), { name: 'doorIn' }));
  for (const s of inner) root.add(s);
  let inside = false;
  function setInside(v) { inside = !!v; glassM.material.opacity = inside ? 0.12 : 0.55; surfaces.length = 0; surfaces.push(...(inside ? inner : outer)); }

  // 最近的表面點：world → 夾進各表面範圍 → 取距離最小者（< maxDist）。
  // 回傳 surface mesh（沒有則 null），outP/outN 為世界座標的點與單位法線。
  function nearestSurface(world, maxDist, outP, outN) {
    root.updateWorldMatrix(true, false);
    let best = null, bd = maxDist * maxDist;
    for (const s of surfaces) {
      s.updateWorldMatrix(false, false);
      _inv.copy(s.matrixWorld).invert(); _l.copy(world).applyMatrix4(_inv);
      const sc = s.matrixWorld.getMaxScaleOnAxis(), zz = _l.z * sc;
      if (zz < -0.06 || zz > maxDist) continue;
      _c.copy(_l); s.userData.clamp(_c);
      const dx = (_l.x - _c.x) * sc, dy = (_l.y - _c.y) * sc, d2 = dx * dx + dy * dy + zz * zz;
      if (d2 < bd) { bd = d2; best = s; outP.set(_c.x, _c.y, 0); }
    }
    if (!best) return null;
    outP.applyMatrix4(best.matrixWorld); outN.set(0, 0, 1).transformDirection(best.matrixWorld); return best;
  }

  // ---- 前後屋簷的聖誕燈串（∧ 形，沿斜屋簷外側）：掛在 root 底下，放大時一起放大；不加進 surfaces、raycast 已關閉 ----
  const lights = createStringLights({ R: rnd, bulbR: 0.012, glowSize: 0.06, wireColor: 0x3a2a20 });
  const ly = -0.035;
  for (const z of [1, -1]) {
    const zz = z * (D / 2 + 0.085), peak = P(0, RIDGE + ly + 0.01, zz);
    lights.addGarland(P(-EAVE_X + 0.015, EAVE_Y + ly, zz), peak, 0.015, 0.045);
    lights.addGarland(peak, P(EAVE_X - 0.015, EAVE_Y + ly, zz), 0.015, 0.045);
  }
  lights.build(root);
  let lightT = 0;

  return { root, decorLayer, surfaces, nearestSurface, hinge, setDoor, get doorK() { return doorK; }, setInside, get inside() { return inside; },
    update(dt = 0) { lightT += dt; lights.update(lightT); } };
}

// 圓形蛋糕盤台座（頂面離地 0.55 m）。house.root 放在 y = PEDESTAL_TOP
// v0.4 第 3 項：頂面蛋糕盤（圓盤＋粉紅邊＋一圈糖果點）放在子群組 spin（= pedestal.userData.spin），轉盤轉動時只轉它；
//   圓柱底座與地面那片不轉。糖果點 = 一個 mesh（頂點色，紅／綠／白交替），只多 1 個 draw call。
export function createPedestal() {
  const g = new THREE.Group(); g.name = 'pedestal';
  const spin = new THREE.Group(); spin.name = 'pedestal-spin'; g.add(spin); g.userData.spin = spin;
  const mk = (geo, color, y, em = '#000000', parent = g) => { const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color, emissive: em })); m.position.y = y; parent.add(m); return m; };
  mk(new THREE.CylinderGeometry(0.62, 0.6, 0.05, 48), '#f6ecd8', 0.525, '#1c1710', spin);
  const rim = mk(new THREE.TorusGeometry(0.61, 0.02, 8, 64), '#f28fb0', 0.55, '#3a1220', spin); rim.rotation.x = Math.PI / 2;
  mk(new THREE.CylinderGeometry(0.17, 0.22, 0.5, 24), '#b4784a', 0.25, '#1c0f06');
  mk(new THREE.CylinderGeometry(0.34, 0.36, 0.03, 32), '#f6ecd8', 0.015, '#1c1710');
  // 糖果點：16 顆扁圓球，排在屋子外圍（半徑 0.565）與粉紅邊之間
  const COLS = ['#e8424f', '#3fae5a', '#ffffff', '#ffb02e'].map((c) => new THREE.Color(c)), N = 16, parts = [];
  for (let i = 0; i < N; i++) {
    const a = i / N * Math.PI * 2, d = prep(new THREE.SphereGeometry(0.021, 10, 6));
    _o.position.set(Math.cos(a) * 0.565, 0.552, Math.sin(a) * 0.565); _o.rotation.set(0, 0, 0); _o.scale.set(1, 0.55, 1); _o.updateMatrix(); d.applyMatrix4(_o.matrix);
    const c = COLS[i % COLS.length], n = d.attributes.position.count, col = new Float32Array(n * 3);
    for (let k = 0; k < n; k++) { col[k * 3] = c.r; col[k * 3 + 1] = c.g; col[k * 3 + 2] = c.b; }
    d.setAttribute('color', new THREE.BufferAttribute(col, 3)); parts.push(d);
  }
  const dots = new THREE.Mesh(mergeGeometries(parts), new THREE.MeshLambertMaterial({ vertexColors: true, emissive: '#2a1a1a' }));
  dots.name = 'pedestal-dots'; spin.add(dots);
  return g;
}
