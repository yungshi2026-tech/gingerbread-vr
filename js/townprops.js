// 第 13 項 A：小鎮木屋四種樣式的細部。全部烘成世界座標 → 4 draw calls：
//   ① 細部（原木轉角、三角窗框、陽台欄杆門廊、老虎窗）頂點色合併 Mesh  ② 三角大窗玻璃（自發光）
//   ③ 屋簷冰柱（一個幾何）  ④ 煙囪淡煙（glow.js billboard，慢慢上升淡出，不閃爍）
// createHouseExtras({ houses, R }) → { group, update(t), tris }
//   houses: town.js 的房子，需有 style('a'|'b'|'c'|'d')、eaves、wallHex、by（c）、dormers（d）、chimTop
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createGlowSprites } from './glow.js';

const _c = new THREE.Color(), _o = new THREE.Object3D();

// 裝飾物不參與 raycast（瞬移／抓取射線不會被擋）
export const noRay = (m) => { m.raycast = () => {}; m.userData.noRaycast = true; return m; };

// 單一頂點色、非索引、無 uv（方便合併）
export function paint(geo, hex) {
  if (geo.index) geo = geo.toNonIndexed();
  geo.deleteAttribute('uv'); _c.set(hex);
  const n = geo.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([_c.r, _c.g, _c.b], i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(a, 3)); return geo;
}
const box = (w, h, d, x, y, z, hex) => paint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), hex);

// 人字小屋頂：屋脊沿 z，底在 y=0
function prism(w, h, len) {
  const x = w / 2, z = len / 2, A = [-x, 0, -z], B = [-x, 0, z], C = [x, 0, z], D = [x, 0, -z], E = [0, h, -z], F = [0, h, z];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([A, B, F, A, F, E, D, E, F, D, F, C, A, E, D, B, C, F].flat(), 3));
  g.computeVertexNormals(); return g;
}

export function createHouseExtras({ houses, R }) {
  const group = new THREE.Group(); group.name = 'house-extras';
  const parts = [], ice = [], gPos = [], gCol = [], smokeSrc = [];
  const WH = '#f4efe6', SNOW = '#f4f7ff', cTop = new THREE.Color('#ffe2a0'), cBot = new THREE.Color('#ffaa45');
  let M = null;                                             // 目前房子的區域 → 世界矩陣
  const add = (g) => parts.push(g.applyMatrix4(M));
  const world = (x, y, z) => new THREE.Vector3(x, y, z).applyMatrix4(M);

  // 一排冰柱：沿 (x1,z1)-(x2,z2)、掛在高度 y；每根 4 面錐（4 個三角形），長短粗細不一
  const icicles = (x1, z1, x2, z2, y) => {
    const n = Math.max(2, Math.floor(Math.hypot(x2 - x1, z2 - z1) / 0.26));
    for (let k = 0; k < n; k++) {
      const t = (k + 0.2 + R() * 0.6) / n, len = 0.1 + R() * R() * 0.42, r = 0.02 + len * 0.045, a0 = R() * 1.5;
      const px = x1 + (x2 - x1) * t, pz = z1 + (z2 - z1) * t, tip = world(px, y - len, pz);
      const b = [0, 1, 2, 3].map((i) => world(px + Math.cos(a0 + i * Math.PI / 2) * r, y, pz + Math.sin(a0 + i * Math.PI / 2) * r));
      for (let i = 0; i < 4; i++) for (const p of [b[i], b[(i + 1) % 4], tip]) ice.push(p.x, p.y, p.z);
    }
  };
  const glassTri = (pts) => pts.forEach(([x, y, z, c]) => { const p = world(x, y, z); gPos.push(p.x, p.y, p.z); gCol.push(c.r, c.g, c.b); });

  for (const o of houses) {
    _o.position.set(o.x, 0, o.z); _o.rotation.set(0, o.ry, 0); _o.scale.set(1, 1, 1); _o.updateMatrix(); M = _o.matrix.clone();

    // 屋簷冰柱（比屋簷邊緣往內縮一點，掛在下垂的雪底下）
    for (const [x1, z1, x2, z2] of o.eaves || []) {
      const k = 0.07;
      if (x1 === x2) icicles(x1 - Math.sign(x1) * k, z1, x2 - Math.sign(x1) * k, z2, o.h - 0.02);
      else icicles(x1, z1 - Math.sign(z1) * k, x2, z2 - Math.sign(z1) * k, o.h - 0.02);
    }
    if (o.chimTop) { const p = world(...o.chimTop); smokeSrc.push([p.x, p.y, p.z]); }

    if (o.style === 'b') {
      // 原木交錯的轉角（正面兩角）
      for (const sx of [-1, 1]) for (let k = 0, y = 0.2; y < o.h - 0.1; k++, y += 0.19) {
        add(k % 2 ? box(0.36, 0.15, 0.17, sx * o.w / 2, y, o.d / 2, '#7d5433') : box(0.17, 0.15, 0.36, sx * o.w / 2, y, o.d / 2, '#8f6540'));
      }
      // 山牆大三角窗：玻璃（下深上淺暖黃）＋白窗框、直橫窗櫺
      const W = o.w * 1.14, y0 = o.h + o.rh * 0.1, y1 = o.h + o.rh * 0.76, bw = W * 0.33, zg = o.d * 0.57 + 0.014;
      const hh = y1 - y0, sl = Math.hypot(bw, hh), an = Math.atan2(hh, bw);
      glassTri([[-bw, y0, zg, cBot], [bw, y0, zg, cBot], [0, y1, zg, cTop]]);
      add(box(2 * bw + 0.12, 0.1, 0.07, 0, y0, zg + 0.03, WH));
      for (const sx of [-1, 1]) {
        add(paint(new THREE.BoxGeometry(sl + 0.06, 0.1, 0.07).rotateZ(-sx * an).translate(sx * bw / 2, y0 + hh / 2, zg + 0.03), WH));
        add(box(0.05, hh * 0.5, 0.05, sx * bw * 0.5, y0 + hh * 0.25, zg + 0.02, WH));
      }
      add(box(0.06, hh, 0.05, 0, y0 + hh / 2, zg + 0.02, WH));
      add(box(2 * bw * 0.58, 0.06, 0.05, 0, y0 + hh * 0.42, zg + 0.02, WH));
    }

    if (o.style === 'c') {
      // 二樓陽台（＝一樓門廊的頂）：樓板、門廊地板、4 根白柱、上下橫欄、欄杆柱、扶手積雪、樓板前緣冰柱
      const bw = o.w * 0.92, bd = 1.1, by = o.by, z0 = o.d / 2, zf = z0 + bd, zc = z0 + bd / 2, xs = bw / 2 - 0.05;
      add(box(bw, 0.1, bd, 0, by, zc, '#6b4a32')); add(box(bw, 0.1, bd, 0, 0.05, zc, '#7a563a'));
      for (const x of [-bw / 2 + 0.07, -0.8, 0.8, bw / 2 - 0.07]) add(box(0.12, by, 0.12, x, by / 2, zf - 0.07, WH));
      for (const y of [by + 0.2, by + 0.95]) {
        add(box(bw, 0.07, 0.07, 0, y, zf - 0.05, WH));
        for (const sx of [-1, 1]) add(box(0.07, 0.07, bd, sx * xs, y, zc, WH));
      }
      const nb = Math.round(bw / 0.26);
      for (let i = 0; i <= nb; i++) add(box(0.045, 0.75, 0.045, -xs + 2 * xs * i / nb, by + 0.575, zf - 0.05, WH));
      for (const sx of [-1, 1]) {
        for (const k of [1, 2, 3]) add(box(0.045, 0.75, 0.045, sx * xs, by + 0.575, z0 + bd * k / 4, WH));
        add(paint(new THREE.CylinderGeometry(0.075, 0.075, bd, 7).rotateX(Math.PI / 2).scale(1.25, 0.75, 1).translate(sx * xs, by + 1.0, zc), SNOW));
      }
      add(paint(new THREE.CylinderGeometry(0.075, 0.075, bw + 0.1, 7).rotateZ(Math.PI / 2).scale(1, 0.75, 1.25).translate(0, by + 1.0, zf - 0.05), SNOW));
      icicles(-bw / 2, zf - 0.03, bw / 2, zf - 0.03, by - 0.05);
    }

    if (o.style === 'd') {
      // 老虎窗：小牆盒（後半埋進屋頂）＋人字小屋頂＋兩片圓潤積雪；窗框與玻璃在 town.js 的 InstancedMesh
      for (const dm of o.dormers || []) {
        const s = dm.s, bwid = 0.95 * s, bh = 0.8 * s, dz = (bh + 0.22) / dm.slope + 0.1, yt = dm.y0 + bh;
        const len = (1.22 * s + 0.22) / dm.slope + 0.3, zr = dm.zf + 0.2 - len / 2, sa = Math.atan2(0.42, 0.64);
        add(box(bwid, bh + 0.5, dz, dm.x, dm.y0 + bh / 2 - 0.25, dm.zf - dz / 2, o.wallHex));
        add(paint(prism(1.28 * s, 0.42 * s, len).translate(dm.x, yt, zr), '#25232a'));
        for (const sx of [-1, 1]) {
          add(paint(new THREE.CylinderGeometry(1, 1, len + 0.06, 8).rotateX(Math.PI / 2).scale(0.4 * s, 0.085, 1).rotateZ(-sx * sa)
            .translate(dm.x + sx * 0.31 * s, yt + 0.21 * s + 0.07, zr), SNOW));
        }
      }
    }
  }

  let tris = 0;
  const count = (g) => { tris += (g.index ? g.index.count : g.attributes.position.count) / 3; return g; };

  // ① 細部
  if (parts.length) {
    const m = noRay(new THREE.Mesh(count(mergeGeometries(parts)), new THREE.MeshLambertMaterial({ vertexColors: true, emissive: '#1e2030' })));
    m.name = 'house-details'; group.add(m);
  }
  // ② 三角窗玻璃
  if (gPos.length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(gPos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(gCol, 3));
    const m = noRay(new THREE.Mesh(count(g), new THREE.MeshBasicMaterial({ vertexColors: true })));
    m.name = 'gable-glass'; group.add(m);
  }
  // ③ 冰柱
  if (ice.length) {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(ice, 3)); g.computeVertexNormals();
    const m = noRay(new THREE.Mesh(count(g), new THREE.MeshLambertMaterial({ color: '#e2efff', emissive: '#50618a' })));
    m.name = 'icicles'; group.add(m);
  }
  // ④ 煙囪煙：每根煙囪 3 團，11 秒一輪往上飄 2 m、略往 +x 偏、變大並淡出（頭尾亮度都是 0，不會跳一下）
  const PUFF = 3, n = smokeSrc.length * PUFF;
  let smoke = null, aPos, aCol, aSc;
  if (n) {
    smoke = createGlowSprites({ positions: Array.from({ length: n }, (_, i) => smokeSrc[(i / PUFF) | 0]), colors: 0x8f96b0, size: 0.9, opacity: 0.2, name: 'chimney-smoke' });
    ({ aPos, aColor: aCol, aScale: aSc } = smoke.geometry.attributes);
    for (const a of [aPos, aCol, aSc]) a.setUsage(THREE.DynamicDrawUsage);
    group.add(smoke); tris += n * 2;
  }
  const base = new THREE.Color(0x8f96b0);
  function update(t) {
    if (!smoke) return;
    for (let i = 0; i < n; i++) {
      const h = (i / PUFF) | 0, s = smokeSrc[h], u = (t / 11 + (i % PUFF) / PUFF + h * 0.37) % 1;
      const f = Math.min(1, u / 0.15) * Math.pow(1 - u, 1.3);
      aPos.setXYZ(i, s[0] + u * u * 0.55 + Math.sin(u * 4 + i) * 0.08, s[1] + u * 1.9, s[2] + Math.sin(u * 3 + i * 1.7) * 0.08);
      aCol.setXYZ(i, base.r * f, base.g * f, base.b * f); aSc.setX(i, 0.45 + u);
    }
    aPos.needsUpdate = aCol.needsUpdate = aSc.needsUpdate = true;
  }
  update(0);
  return { group, update, tris: Math.round(tris), drawCalls: group.children.length };
}
