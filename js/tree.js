// 屋內大聖誕樹（原點在樹根、單位公尺）：多層起伏圓錐＋紅金亮面球（InstancedMesh）＋螺旋彩色燈串（createStringLights）
// ＋發光金星（Basic＋光暈 Points）＋樹下禮物盒與鼓鼓的麻布袋（跟樹身合併成同一個頂點色 mesh）。
// draw calls：樹身 1、球 1、燈泡 1、燈光暈 1、星 1、星光暈 1 = 6。不用任何真實光源。
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createGlowSprites } from './glow.js';
import { createStringLights } from './lights.js';

const _c = new THREE.Color(), _c2 = new THREE.Color();
// 非索引＋只留 position/normal，顏色由 fn(x, y, z, out) 逐頂點決定
function paint(g, fn) {
  if (g.index) g = g.toNonIndexed();
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal'].includes(k)) g.deleteAttribute(k);
  const p = g.attributes.position, n = p.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { fn(p.getX(i), p.getY(i), p.getZ(i), _c); a[i * 3] = _c.r; a[i * 3 + 1] = _c.g; a[i * 3 + 2] = _c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g;
}
const flat = (g, hex) => paint(g, (x, y, z, o) => o.set(hex));
const box = (w, h, d, hex) => flat(new THREE.BoxGeometry(w, h, d), hex);

// 樹的層：[底半徑, 高, 底部 y]
const TIERS = [[0.8, 0.7, 0.28], [0.7, 0.66, 0.6], [0.58, 0.62, 0.92], [0.46, 0.56, 1.24], [0.34, 0.5, 1.54], [0.22, 0.46, 1.84]];
const TOP = 1.84 + 0.46;
const DARK = new THREE.Color('#0f3a1e'), LIGHT = new THREE.Color('#2c7a3c');
// 某高度的樹外輪廓半徑（取各層最大）
function envelope(y) {
  let r = 0;
  for (const [tr, h, y0] of TIERS) if (y >= y0 && y <= y0 + h) r = Math.max(r, tr * (1 - (y - y0) / h));
  return r;
}

function foliage(R) {
  const parts = [];
  TIERS.forEach(([r, h, y0], ti) => {
    const g = new THREE.ConeGeometry(r, h, 22, 4), p = g.attributes.position, seed = ti * 1.7;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), rr = Math.hypot(x, z);
      if (rr < 1e-5) continue;
      const a = Math.atan2(z, x), v = (y + h / 2) / h, bump = Math.sin(a * 11 + seed) * 0.6 + Math.sin(a * 5 - seed) * 0.4;
      const k = 1 + 0.08 * bump * (1 - v);                  // 層邊起伏（越往下越明顯）
      p.setXYZ(i, x * k, v < 0.01 ? y - 0.05 * (0.6 + 0.4 * bump) : y, z * k); // 底緣枝尖往下垂
    }
    g.computeVertexNormals(); g.translate(0, y0 + h / 2, 0);
    parts.push(paint(g, (x, y, z, o) => {
      const v = (y - y0) / h, rr = Math.hypot(x, z) / (r * (1 - v) + 0.01);
      o.copy(DARK).lerp(LIGHT, Math.min(1, 0.2 + 0.45 * (1 - v) * rr + R() * 0.25));
    }));
  });
  parts.push(flat(new THREE.CylinderGeometry(0.075, 0.1, 0.4, 10).translate(0, 0.2, 0), '#5a3820'));                  // 樹幹
  parts.push(flat(new THREE.CylinderGeometry(0.22, 0.26, 0.16, 14).translate(0, 0.08, 0), '#9a2a22'));                 // 樹盆
  parts.push(flat(new THREE.CylinderGeometry(0.78, 0.82, 0.02, 32).translate(0, 0.01, 0), '#a51c22'));                 // 樹裙
  parts.push(flat(new THREE.TorusGeometry(0.8, 0.025, 6, 40).rotateX(Math.PI / 2).translate(0, 0.02, 0), '#f6f0e4'));  // 樹裙白邊
  return parts;
}

// 禮物盒：[x, z, 寬, 高, 深, 盒色, 緞帶色]
const GIFTS = [[-0.78, 0.4, 0.34, 0.28, 0.3, '#c8202a', '#f2c94c'], [-0.5, 0.78, 0.26, 0.22, 0.26, '#2f6fc8', '#ffffff'],
  [0.15, 0.88, 0.32, 0.36, 0.28, '#e8b830', '#b0151e'], [-0.92, -0.38, 0.24, 0.2, 0.24, '#2a9a4a', '#ff9cc0'],
  [-0.15, 1.0, 0.2, 0.16, 0.2, '#f4f0e6', '#c8202a'], [-0.74, 1.02, 0.22, 0.3, 0.22, '#7a3fb0', '#f2c94c'],
  [0.5, 0.66, 0.24, 0.18, 0.3, '#d84a7a', '#ffffff']];
function gift([x, z, w, h, d, col, rib], R) {
  const t = 0.045, g = [box(w, h, d, col).translate(0, h / 2, 0),
    box(w + 0.006, h + 0.006, t, rib).translate(0, h / 2, 0), box(t, h + 0.006, d + 0.006, rib).translate(0, h / 2, 0)];
  for (const s of [-1, 1]) g.push(flat(new THREE.SphereGeometry(0.045, 8, 6).scale(1.4, 0.7, 0.6).rotateZ(s * 0.5).translate(s * 0.05, h + 0.025, 0), rib));
  g.push(flat(new THREE.SphereGeometry(0.022, 6, 5).translate(0, h + 0.02, 0), rib));
  const ry = R() * Math.PI;
  return g.map((q) => q.rotateY(ry).translate(x, 0, z));
}

// 鼓起的麻布袋：球體壓扁、底部平、頂部收口，表面加皺褶；s = 半徑
function sack(x, z, s, R) {
  const g = new THREE.SphereGeometry(1, 22, 16), p = g.attributes.position, ph = R() * 6;
  for (let i = 0; i < p.count; i++) {
    let px = p.getX(i), py = p.getY(i), pz = p.getZ(i);
    const a = Math.atan2(pz, px);
    let k = 1 + (0.06 * Math.sin(a * 7 + py * 6 + ph) + 0.03 * Math.sin(a * 13 - py * 9)) * (py > -0.5 ? 1 : 0.3);
    if (py > 0.5) { const n = Math.min(1, (py - 0.5) / 0.5); k *= 1 - 0.82 * n * n * (3 - 2 * n); py += (py - 0.5) * 0.35; } // 收口
    if (py < -0.55) py = -0.55 + (py + 0.55) * 0.15;                                                                            // 底部壓平
    p.setXYZ(i, px * k * s, py * s * 0.86, pz * k * s * 0.92);
  }
  g.computeVertexNormals(); g.computeBoundingBox();
  const lift = -g.boundingBox.min.y, top = g.boundingBox.max.y + lift; g.translate(0, lift, 0);
  const parts = [paint(g, (x, y, z, o) => o.set('#b08a58').multiplyScalar(0.82 + 0.3 * R()))];
  parts.push(flat(new THREE.TorusGeometry(s * 0.17, s * 0.045, 6, 14).rotateX(Math.PI / 2).translate(0, top - s * 0.12, 0), '#8a2a1a')); // 綁繩
  const tuft = new THREE.CylinderGeometry(s * 0.26, s * 0.1, s * 0.22, 12, 1, true), tp = tuft.attributes.position;
  for (let i = 0; i < tp.count; i++) if (tp.getY(i) > 0) tp.setY(i, tp.getY(i) + Math.sin(i * 2.3) * s * 0.04);           // 袋口布邊不齊
  tuft.computeVertexNormals();
  parts.push(paint(tuft.translate(0, top - s * 0.04, 0), (x, y, z, o) => o.set('#a07a4a')));
  const ry = R() * Math.PI;
  return parts.map((q) => q.rotateY(ry).translate(x, 0, z));
}

function starGeometry() {
  const sh = new THREE.Shape();
  for (let i = 0; i <= 10; i++) {
    const a = Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? 0.065 : 0.155;
    i ? sh.lineTo(Math.cos(a) * r, Math.sin(a) * r) : sh.moveTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  return new THREE.ExtrudeGeometry(sh, { depth: 0.04, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.01, bevelSegments: 1 }).translate(0, 0, -0.02);
}

export function createBigTree({ R = Math.random } = {}) {
  const group = new THREE.Group(); group.name = 'big-tree';
  const solid = foliage(R);
  for (const gd of GIFTS) solid.push(...gift(gd, R));
  solid.push(...sack(-1.2, 0.2, 0.28, R), ...sack(-1.2, 0.86, 0.21, R));

  // 紅金球（InstancedMesh、亮面）＋金色小蓋子（合併到樹身）
  const NBALL = 42, BALL_COLS = ['#c8141e', '#e8b02a', '#a30f18', '#f5cf55'];
  const balls = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 14, 10),
    new THREE.MeshStandardMaterial({ roughness: 0.22, metalness: 0.35, emissive: '#2a1206', emissiveIntensity: 0.6 }), NBALL);
  const o = new THREE.Object3D();
  for (let i = 0; i < NBALL; i++) {
    const y = 0.42 + (i / NBALL) * 1.72 + (R() - 0.5) * 0.08, a = i * 2.39996 + R() * 0.4;
    const env = envelope(y), br = (0.04 + R() * 0.025) * (0.7 + 0.4 * Math.min(1, env / 0.6)), rad = env * 0.94 + br * 0.3;
    o.position.set(Math.cos(a) * rad, y - br * 0.6, Math.sin(a) * rad); o.scale.setScalar(br); o.updateMatrix();
    balls.setMatrixAt(i, o.matrix); balls.setColorAt(i, _c2.set(BALL_COLS[i % BALL_COLS.length]));
    solid.push(flat(new THREE.CylinderGeometry(br * 0.28, br * 0.28, br * 0.35, 6).translate(o.position.x, o.position.y + br * 1.05, o.position.z), '#d8c27a'));
  }
  balls.instanceMatrix.needsUpdate = true; balls.instanceColor.needsUpdate = true; balls.name = 'tree-balls';

  const body = new THREE.Mesh(mergeGeometries(solid), new THREE.MeshLambertMaterial({ vertexColors: true, emissive: '#16110a' }));
  body.name = 'tree-body'; group.add(body, balls);

  // 螺旋彩色小燈（含暖白）
  const lights = createStringLights({ R, bulbR: 0.028, glowSize: 0.13 }); // v0.5：光暈 0.2→0.13（原本整棵樹糊成一團亮點）
  const LCOLS = [0xff3b3b, 0xfff0c8, 0x4ee060, 0xffd040, 0x4a9cff, 0xfff0c8, 0xff7ad0];
  const NL = 72, v = new THREE.Vector3();
  for (let i = 0; i < NL; i++) {
    const t = i / NL, y = 0.36 + t * 1.86, a = t * Math.PI * 2 * 6.5;
    const rad = envelope(y) + 0.03; v.set(Math.cos(a) * rad, y, Math.sin(a) * rad);
    lights.addBulb(v, LCOLS[i % LCOLS.length]);
  }
  lights.build(group);

  // 樹頂金星＋光暈
  const star = new THREE.Mesh(starGeometry(), new THREE.MeshBasicMaterial({ color: '#ffd84a' }));
  star.position.set(0, TOP + 0.12, 0); star.name = 'tree-star'; group.add(star);
  const halo = createGlowSprites({ positions: [[0, TOP + 0.12, 0]], colors: '#ffcf5a', size: 0.42, opacity: 0.6, name: 'tree-star-halo' }); // v0.5：0.6→0.42 group.add(halo); // billboard（不用 Points）
  for (const m of [star, halo]) m.raycast = () => {};

  return {
    group, r: 0.85,
    update(t) {
      lights.update(t);
      star.rotation.y = t * 0.35;
      halo.setOpacity(0.52 + 0.08 * Math.sin(t * 1.3));   // 慢呼吸（約 4.8 秒一週）
    },
  };
}
