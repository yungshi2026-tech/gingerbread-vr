// 第 13 項 B：屋內溫馨木屋佈置（由 furniture.js 呼叫）。單位公尺、原點屋內地板中央、+Z 前牆。
//  紅格紋沙發（右牆）、白雪花抱枕、新聖誕襪＋壁爐架松枝＋燈、燭台（可可桌上）、提燈 ×2、矮書架 ×2（窗下）、
//  窗簾（前/後/右窗）、牆上小燈串、紅白雪花地毯貼圖。
// draw calls：格紋布 1＋抱枕/窗簾布 1＋火光 1；其餘併進 furniture.js 的 solid / garland mesh、燈泡併進同一個燈串實例。
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { WIN, FLOOR_Y } from './house.js';
import { vc } from './furniture.js';
import { rng } from './textures.js';

const SC = 6, WY = (WIN.y - FLOOR_Y) * SC, WR = (WIN.r + 0.012) * SC, WX = WIN.x * SC;
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const box = (w, h, d, x, y, z, hex) => vc(new THREE.BoxGeometry(w, h, d).translate(x, y, z), hex);
const cyl = (rt, rb, h, x, y, z, hex, seg = 12) => vc(new THREE.CylinderGeometry(rt, rb, h, seg).translate(x, y, z), hex);
const ball = (r, x, y, z, hex, ws = 8, hs = 6) => vc(new THREE.SphereGeometry(r, ws, hs).translate(x, y, z), hex);
const place = (list, x, z, ry = 0, y = 0) => list.map((g) => g.rotateY(ry).translate(x, y, z));
function canvasTex(w, h, draw, repeat = false) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}
const strip = (g, keep) => { if (g.index) g = g.toNonIndexed(); for (const k of Object.keys(g.attributes)) if (!keep.includes(k)) g.deleteAttribute(k); return g; };

// 圓角方塊（box 細分後把頂點推到圓角上，法線直接用推出方向）
function rbox(w, h, d, r, s = 6) {
  const g = strip(new THREE.BoxGeometry(w, h, d, s, s, s), ['position', 'normal']), p = g.attributes.position, n = g.attributes.normal;
  const hx = w / 2 - r, hy = h / 2 - r, hz = d / 2 - r, v = new THREE.Vector3(), c = new THREE.Vector3(), cl = (a, m) => Math.max(-m, Math.min(m, a));
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i); c.set(cl(v.x, hx), cl(v.y, hy), cl(v.z, hz)); v.sub(c);
    if (v.lengthSq() > 1e-12) { v.normalize(); n.setXYZ(i, v.x, v.y, v.z); c.addScaledVector(v, r); p.setXYZ(i, c.x, c.y, c.z); }
  }
  return g;
}
// 方塊投影 UV（每個三角形依面法線選平面，tile 公尺一格）→ 格紋大小在整張沙發上一致
function boxUV(g, tile) {
  const p = g.attributes.position, uv = new Float32Array(p.count * 2), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2);
    const nn = b.clone().sub(a).cross(c.clone().sub(a)), ax = Math.abs(nn.x), ay = Math.abs(nn.y), az = Math.abs(nn.z);
    for (let k = 0; k < 3; k++) {
      const q = [a, b, c][k], [u, v] = ax >= ay && ax >= az ? [q.z, q.y] : ay >= az ? [q.x, q.z] : [q.x, q.y];
      uv[(i + k) * 2] = u / tile; uv[(i + k) * 2 + 1] = v / tile;
    }
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); return g;
}
// 布料圖集：區 0 = 雪花抱枕、區 1 = 紅布簾
function region(g, k) {
  g = strip(g, ['position', 'normal', 'uv']); const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (k + 0.01 + uv.getX(i) * 0.98) / 2, 0.01 + uv.getY(i) * 0.98);
  return g;
}

// ---- 紅格紋沙發（正面 +Z、原點地板中央）----
function sofa(L, D) {
  const plaid = [], wood = [], cloth = [], add = (g, x, y, z) => plaid.push(g.translate(x, y, z));
  add(rbox(L - 0.06, 0.24, D - 0.04, 0.04, 5), 0, 0.22, 0);                                   // 底座
  add(rbox(L - 0.1, 0.6, 0.2, 0.07).rotateX(-0.06), 0, 0.58, -D / 2 + 0.11);                    // 椅背
  for (const s of [-1, 1]) {
    add(rbox(0.18, 0.46, D, 0.06), s * (L / 2 - 0.09), 0.33, 0);                                // 扶手
    add(strip(new THREE.CylinderGeometry(0.115, 0.115, D + 0.01, 16), ['position', 'normal']).rotateX(Math.PI / 2), s * (L / 2 - 0.1), 0.58, 0); // 圓潤捲邊
    add(rbox(0.6 * L / 1.4 + 0.02, 0.15, 0.62, 0.06), s * (L / 4 - 0.02), 0.415, 0.07);        // 坐墊
    add(rbox(0.6 * L / 1.4, 0.42, 0.17, 0.07).rotateX(-0.2), s * (L / 4 - 0.02), 0.7, -0.17);  // 靠墊
    for (const sz of [-1, 1]) wood.push(cyl(0.035, 0.024, 0.1, s * (L / 2 - 0.08), 0.05, sz * (D / 2 - 0.08), '#4a2a14', 8));
    cloth.push(region(pillow(0.38, 0.38, 0.14).rotateX(-0.28).rotateZ(-s * 0.2).translate(s * (L / 2 - 0.36), 0.68, -0.03), 0));
  }
  return { plaid: plaid.map((g) => boxUV(g, 0.42)), wood, cloth };
}
function pillow(w, h, d) {
  const g = new THREE.BoxGeometry(w, h, d, 8, 8, 1), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const nx = (2 * p.getX(i)) / w, ny = (2 * p.getY(i)) / h, f = (1 - nx ** 4) * (1 - ny ** 4);
    p.setZ(i, p.getZ(i) * (0.18 + 0.82 * f)); p.setX(i, p.getX(i) * (1 - 0.06 * ny * ny)); p.setY(i, p.getY(i) * (1 - 0.06 * nx * nx));
  }
  g.computeVertexNormals(); return g;
}

// ---- 窗簾（窗的牆面座標：x 沿牆、+Z 朝屋內、原點 = 窗中心正下方地板）----
function grid(NI, NJ, fn, flip) { // fn(s,t) → [x,y,z]；回傳法線朝 +Z 的面
  const pos = [], uv = [], idx = [];
  for (let j = 0; j <= NJ; j++) for (let i = 0; i <= NI; i++) { pos.push(...fn(i / NI, j / NJ)); uv.push(i / NI, j / NJ); }
  for (let j = 0; j < NJ; j++) for (let i = 0; i < NI; i++) {
    const a = j * (NI + 1) + i, b = a + 1, c = a + NI + 2, d = a + NI + 1;
    if (flip) idx.push(a, c, b, a, d, c); else idx.push(a, b, c, a, c, d);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals(); return g;
}
function curtains(bL, bR, botL, botR, cloth, wood) {
  const a = WR + 0.03, rodY = WY + WR + 0.12, top = rodY - 0.015, TB = 0.38;
  for (const [s, b] of [[-1, bL], [1, bR]]) {
    if (b < a + 0.1) continue;
    const bot = s < 0 ? botL : botR;
    const pf = (u, t) => {
      const w = 1 - 0.55 * Math.exp(-(((t - TB) / 0.2) ** 2)) * (t < TB ? 0.7 : 1), x = s * (b - (b - a) * (1 - u) * w);
      const amp = 0.016 + 0.03 * (1 - w) + 0.006 * t;
      return [x, bot + (top - bot) * t, 0.075 + amp * (1 + Math.sin(u * Math.PI * 7 + 0.4))];
    };
    cloth.push(region(grid(16, 12, pf, s < 0), 1));
    const cx = s * (b - (b - a) * 0.25), ty = bot + (top - bot) * TB;                            // 金色綁帶
    wood.push(vc(new THREE.TorusGeometry(1, 0.012, 5, 14).scale((b - a) * 0.3 + 0.02, 0.06, 1).rotateX(Math.PI / 2).translate(cx, ty, 0.09), '#e3b754'));
  }
  const B = Math.max(bL, bR, a + 0.1) + 0.04, xl = -Math.max(bL, a + 0.06) - 0.04, xr = Math.max(bR, a + 0.06) + 0.04;
  cloth.push(region(grid(40, 2, (u, t) => {                                                       // 波浪垂邊的上簾
    const x = xl + (xr - xl) * u, yb = rodY - 0.15 + 0.04 * (1 - Math.abs(Math.sin(u * Math.PI * 5)));
    return [x, yb + (rodY + 0.05 - yb) * t, 0.1 + 0.012 * (1 + Math.sin(u * Math.PI * 14))];
  }), 1));
  wood.push(vc(new THREE.CylinderGeometry(0.014, 0.014, xr - xl + 0.08, 8).rotateZ(Math.PI / 2).translate((xl + xr) / 2, rodY, 0.085), '#5e3719'));
  for (const x of [xl - 0.05, xr + 0.05]) wood.push(ball(0.03, x, rodY, 0.085, '#c9a04a'));
  return B;
}

// ---- 矮書架（正面 +Z、背板貼牆 z=0）＋彩色書＋小擺飾 ----
const BOOK = ['#8e1b22', '#1f4f3a', '#2c3e6b', '#c99a3a', '#6b2d4a', '#efe4cc', '#3d6b8a', '#a8432a', '#4e6b2a'];
function shelf(Wd, H, R, top = []) {
  const P = [], D = 0.3, wd = '#7a4a26', dk = '#5e3719';
  P.push(box(0.03, H, D, -Wd / 2 + 0.015, H / 2, D / 2, wd), box(0.03, H, D, Wd / 2 - 0.015, H / 2, D / 2, wd));
  P.push(box(Wd + 0.04, 0.03, D + 0.02, 0, H - 0.015, D / 2 + 0.01, wd), box(Wd, 0.07, D - 0.02, 0, 0.035, D / 2, dk), box(Wd, H, 0.012, 0, H / 2, 0.006, dk));
  const ys = [0.07, 0.07 + (H - 0.1) / 3, 0.07 + (2 * (H - 0.1)) / 3];
  for (const y of ys.slice(1)) P.push(box(Wd - 0.06, 0.02, D - 0.02, 0, y - 0.01, D / 2, wd));
  for (const y0 of ys) {
    const hmax = (H - 0.1) / 3 - 0.035;
    for (let x = -Wd / 2 + 0.035; x < Wd / 2 - 0.06;) {
      if (R() < 0.13 && x < Wd / 2 - 0.16) { trinket(P, x + 0.055, y0, 0.15, R); x += 0.12; continue; }
      const w = 0.022 + R() * 0.028, h = hmax * (0.68 + R() * 0.3), d = 0.17 + R() * 0.06, col = BOOK[(R() * BOOK.length) | 0];
      const lean = x > Wd / 2 - 0.12 && R() < 0.6 ? -0.18 : 0;
      const g = [vc(new THREE.BoxGeometry(w, h, d).translate(0, h / 2, 0), col)];
      if (R() < 0.5) g.push(vc(new THREE.BoxGeometry(w + 0.002, 0.008, d + 0.002).translate(0, h * 0.82, 0), '#e0b65a'));
      for (const b of g) P.push(b.rotateZ(lean).translate(x + w / 2 + (lean ? 0.02 : 0), y0, 0.03 + d / 2));
      x += w + 0.002 + (lean ? 0.04 : 0);
    }
  }
  for (const [kind, x] of top) trinket(P, x, H, 0.15, R, kind);
  return P;
}
function trinket(P, x, y, z, R, kind = (R() * 4) | 0) {
  if (kind === 0) { const c = R() < 0.5 ? '#c81420' : '#d9a92e'; P.push(ball(0.045, x, y + 0.045, z, c, 12, 8), cyl(0.012, 0.012, 0.016, x, y + 0.095, z, '#d9b45a', 8)); }
  else if (kind === 1) { const c = R() < 0.5 ? '#2a7a44' : '#c8202a'; P.push(box(0.08, 0.07, 0.08, x, y + 0.035, z, c), box(0.084, 0.074, 0.016, x, y + 0.035, z, '#f3e2b0'), box(0.016, 0.074, 0.084, x, y + 0.035, z, '#f3e2b0'), ball(0.016, x, y + 0.075, z, '#f3e2b0', 6, 4)); }
  else if (kind === 2) { P.push(vc(new THREE.ConeGeometry(0.045, 0.12, 8).translate(x, y + 0.075, z), '#1f6a35'), cyl(0.012, 0.012, 0.02, x, y + 0.01, z, '#6b4022', 6), ball(0.012, x, y + 0.14, z, '#ffd75a', 6, 4)); }
  else { P.push(cyl(0.035, 0.04, 0.025, x, y + 0.0125, z, '#7a4a26', 10), ball(0.042, x, y + 0.065, z, '#e8f2f8', 10, 8), ball(0.016, x, y + 0.055, z, '#ffffff', 6, 4), vc(new THREE.ConeGeometry(0.014, 0.03, 6).translate(x, y + 0.08, z), '#2a7a44')); }
}

// ---- 燭台（3 根蠟燭）、提燈：回傳火焰尖端位置 ----
function candelabra(P, R) {
  const br = '#c9a04a';
  P.push(cyl(0.06, 0.075, 0.02, 0, 0.01, 0, br, 16), cyl(0.013, 0.018, 0.2, 0, 0.12, 0, br, 10), ball(0.022, 0, 0.08, 0, br));
  P.push(vc(new THREE.TorusGeometry(0.075, 0.008, 6, 14, Math.PI).rotateZ(Math.PI).translate(0, 0.175, 0), br));
  const tips = [];
  for (const [x, cy, h, col] of [[-0.075, 0.18, 0.13, '#c8202a'], [0, 0.215, 0.16, '#f6ecd6'], [0.075, 0.18, 0.13, '#c8202a']]) {
    P.push(cyl(0.024, 0.014, 0.022, x, cy, 0, br, 10), cyl(0.034, 0.034, 0.005, x, cy + 0.012, 0, br, 12));
    P.push(cyl(0.015, 0.016, h, x, cy + 0.012 + h / 2, 0, col, 10), cyl(0.0025, 0.0025, 0.012, x, cy + 0.018 + h, 0, '#2a1a10', 4));
    P.push(ball(0.006, x + 0.013, cy + h - 0.01, 0.004, col, 5, 4));                            // 蠟滴
    tips.push(V(x, cy + 0.022 + h, 0));
  }
  for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2; P.push(vc(new THREE.IcosahedronGeometry(0.018, 0).scale(1.4, 0.5, 0.8).rotateY(a).translate(Math.cos(a) * 0.07, 0.028, Math.sin(a) * 0.07), '#1d5a2c')); }
  for (let i = 0; i < 3; i++) P.push(ball(0.011, Math.cos(i * 2.1) * 0.06, 0.034, Math.sin(i * 2.1) * 0.06 + 0.01, '#c81420', 6, 4));
  return tips;
}
function lantern(P, k) {
  const ir = '#2b2622', s = (v) => v * k, h = s(0.24);
  P.push(box(s(0.17), s(0.025), s(0.17), 0, s(0.0125), 0, ir), box(s(0.18), s(0.02), s(0.18), 0, s(0.025) + h + s(0.01), 0, ir));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) P.push(box(s(0.014), h, s(0.014), sx * s(0.075), s(0.025) + h / 2, sz * s(0.075), ir));
  for (const [x, z] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) P.push(box(z ? s(0.15) : s(0.006), s(0.006), z ? s(0.006) : s(0.15), x * s(0.075), s(0.135), z * s(0.075), ir));
  P.push(vc(new THREE.ConeGeometry(s(0.12), s(0.09), 4).rotateY(Math.PI / 4).translate(0, s(0.335), 0), ir), ball(s(0.016), 0, s(0.385), 0, ir, 6, 4));
  P.push(vc(new THREE.TorusGeometry(s(0.035), s(0.006), 5, 12).translate(0, s(0.42), 0), ir));
  P.push(cyl(s(0.026), s(0.028), s(0.1), 0, s(0.075), 0, '#f6ecd6', 10), ball(s(0.03), s(0.05), s(0.33), s(0.06), '#c81420', 6, 4), ball(s(0.03), s(-0.05), s(0.33), s(0.06), '#c81420', 6, 4));
  return V(0, s(0.15), 0);
}

// ---- 聖誕襪（壁爐座標：正面 +Z、壁爐架前緣 z≈0.58）＋壁爐架松枝 ----
function stocking(P, x, [main, alt, trim], R) {
  const z = 0.625;
  P.push(vc(new THREE.TorusGeometry(0.016, 0.004, 4, 10).translate(x, 1.165, 0.588), '#d9b45a'));
  P.push(vc(rbox(0.15, 0.075, 0.075, 0.026, 3).translate(x, 1.085, z), '#fbf8f2'));
  for (let i = 0; i < 5; i++) P.push(box(0.12, 0.044, 0.056, x, 1.026 - i * 0.044, z, i % 2 ? alt : main));
  P.push(vc(new THREE.SphereGeometry(0.07, 10, 8).scale(1.35, 0.75, 0.42).translate(x + 0.04, 0.82, z), main));          // 腳掌
  P.push(vc(new THREE.SphereGeometry(0.045, 8, 6).scale(1, 0.95, 0.5).translate(x - 0.035, 0.825, z), trim), vc(new THREE.SphereGeometry(0.045, 8, 6).scale(1.1, 0.95, 0.5).translate(x + 0.12, 0.815, z), trim));
  for (const s of [-1, 1]) P.push(vc(new THREE.IcosahedronGeometry(0.022, 0).scale(1.5, 0.6, 0.4).rotateZ(s * 0.5).translate(x - 0.035 + s * 0.02, 1.09, z + 0.04), '#1d5a2c'));
  P.push(ball(0.011, x - 0.035, 1.085, z + 0.05, '#c81420', 6, 4), ball(0.011, x - 0.02, 1.075, z + 0.05, '#c81420', 6, 4));
}
const GREENS = ['#174d26', '#2a6e36', '#1d5a2c'];
function mantelGarland(G, mantelY, R) {
  const z = 0.56, y = mantelY + 0.02;
  for (let i = 0; i <= 36; i++) {
    const x = -0.7 + (1.4 * i) / 36;
    G.push(vc(new THREE.IcosahedronGeometry(0.03 + R() * 0.012, 0).translate(x + (R() - 0.5) * 0.03, y + R() * 0.03, z + (R() - 0.5) * 0.06), GREENS[(R() * 3) | 0]));
    if (i % 6 === 3) G.push(vc(new THREE.ConeGeometry(0.022, 0.05, 6).rotateZ(Math.PI / 2 + (R() - 0.5)).translate(x, y + 0.025, z + 0.03), '#6b4022'));
    if (i % 6 === 0) for (let k = 0; k < 2; k++) G.push(ball(0.013, x + (R() - 0.5) * 0.04, y + 0.03, z + 0.035, '#c81420', 6, 4));
  }
}

// ---- 程式貼圖 ----
function flake(g, x, y, r, lw, col) {
  g.save(); g.translate(x, y); g.strokeStyle = col; g.lineWidth = lw; g.lineCap = 'round';
  for (let k = 0; k < 6; k++) {
    g.rotate(Math.PI / 3); g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -r);
    for (const [f, b] of [[0.42, 0.3], [0.7, 0.2]]) { g.moveTo(0, -r * f); g.lineTo(-r * b, -r * f - r * b); g.moveTo(0, -r * f); g.lineTo(r * b, -r * f - r * b); }
    g.stroke();
  }
  g.beginPath(); g.arc(0, 0, r * 0.13, 0, Math.PI * 2); g.stroke(); g.restore();
}
function knit(g, x0, y0, w, h, n, R) { // 細布紋
  for (let i = 0; i < n; i++) { g.fillStyle = R() < 0.5 ? 'rgba(0,0,0,0.06)' : 'rgba(255,255,255,0.05)'; g.fillRect(x0 + R() * w, y0 + R() * h, 1 + R() * 3, 1); }
}
const plaidTexture = () => canvasTex(256, 256, (g, S) => { // 紅格紋（深紅寬帶＋黑細線＋米白細線＋斜紋）
  g.fillStyle = '#b31c25'; g.fillRect(0, 0, S, S);
  const band = (p, w, col) => { g.fillStyle = col; g.fillRect(p, 0, w, S); g.fillRect(0, p, S, w); };
  band(0, 76, 'rgba(62,4,10,0.42)'); band(152, 30, 'rgba(40,0,6,0.3)');
  band(98, 5, 'rgba(18,0,0,0.6)'); band(110, 5, 'rgba(18,0,0,0.6)'); band(206, 4, 'rgba(255,238,214,0.8)'); band(36, 3, 'rgba(255,212,120,0.5)');
  g.strokeStyle = 'rgba(0,0,0,0.07)'; g.lineWidth = 1;
  for (let i = -S; i < S; i += 4) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + S, S); g.stroke(); }
}, true);
const clothTexture = () => canvasTex(1024, 512, (g) => {
  const R = rng(404);
  g.fillStyle = '#f6f0e4'; g.fillRect(0, 0, 512, 512); knit(g, 0, 0, 512, 512, 5000, R);          // 抱枕：米白＋紅框＋大雪花
  g.strokeStyle = '#b81c26'; g.lineWidth = 14; g.strokeRect(34, 34, 444, 444); g.lineWidth = 4; g.strokeRect(62, 62, 388, 388);
  flake(g, 256, 256, 150, 16, '#b81c26');
  for (const [x, y] of [[100, 100], [412, 100], [100, 412], [412, 412]]) flake(g, x, y, 22, 5, '#b81c26');
  const gr = g.createLinearGradient(512, 0, 1024, 0);                                               // 布簾：深紅＋細直紋＋金線＋米白下擺
  gr.addColorStop(0, '#9e141c'); gr.addColorStop(0.5, '#b01a22'); gr.addColorStop(1, '#9e141c'); g.fillStyle = gr; g.fillRect(512, 0, 512, 512);
  for (let x = 512; x < 1024; x += 6) { g.fillStyle = `rgba(0,0,0,${R() * 0.07})`; g.fillRect(x, 0, 3, 512); }
  knit(g, 512, 0, 512, 512, 6000, R);
  g.fillStyle = '#f4ece0'; g.fillRect(512, 474, 512, 38); g.fillStyle = '#d9b45a'; g.fillRect(512, 464, 512, 5); g.fillRect(512, 16, 512, 4);
  for (let x = 530; x < 1024; x += 36) flake(g, x, 493, 11, 3, '#b81c26');
});
export const snowRugTexture = () => canvasTex(1024, 1024, (g, S) => { // 圓形紅白雪花地毯（CircleGeometry uv 正好對到圓）
  const R = rng(909), C = S / 2, ring = (r0, r1, col) => { g.fillStyle = col; g.beginPath(); g.arc(C, C, r1, 0, Math.PI * 2); g.arc(C, C, r0, 0, Math.PI * 2, true); g.fill(); };
  const circ = (r, lw, col, dash = []) => { g.setLineDash(dash); g.strokeStyle = col; g.lineWidth = lw; g.beginPath(); g.arc(C, C, r, 0, Math.PI * 2); g.stroke(); g.setLineDash([]); };
  g.fillStyle = '#b01a22'; g.fillRect(0, 0, S, S);
  ring(462, 512, '#f4ece0');
  for (let i = 0; i < 64; i++) { const a = (i / 64) * Math.PI * 2; g.fillStyle = '#b01a22'; g.beginPath(); g.arc(C + Math.cos(a) * 462, C + Math.sin(a) * 462, 13, 0, Math.PI * 2); g.fill(); }
  for (let i = 0; i < 64; i++) { const a = ((i + 0.5) / 64) * Math.PI * 2; g.fillStyle = '#b01a22'; g.beginPath(); g.arc(C + Math.cos(a) * 492, C + Math.sin(a) * 492, 5, 0, Math.PI * 2); g.fill(); }
  circ(436, 5, '#f4ece0'); circ(420, 3, '#f4ece0', [10, 8]); circ(318, 3, '#f4ece0', [10, 8]); circ(300, 5, '#f4ece0');
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2; flake(g, C + Math.cos(a) * 368, C + Math.sin(a) * 368, 40, 7, '#fbf6ee');
    const b = a + Math.PI / 12; g.fillStyle = '#fbf6ee'; g.beginPath(); g.arc(C + Math.cos(b) * 368, C + Math.sin(b) * 368, 7, 0, Math.PI * 2); g.fill();
  }
  ring(268, 284, '#f4ece0');
  for (let i = 0; i < 24; i++) { const a = (i / 24) * Math.PI * 2; g.fillStyle = '#f4ece0'; g.save(); g.translate(C + Math.cos(a) * 250, C + Math.sin(a) * 250); g.rotate(a + Math.PI / 4); g.fillRect(-8, -8, 16, 16); g.restore(); }
  for (let x = -6; x <= 6; x++) for (let y = -6; y <= 6; y++) {                                       // 中央小白點＋大雪花
    const px = C + x * 34 + (y % 2 ? 17 : 0), py = C + y * 34, d = Math.hypot(px - C, py - C);
    if (d < 225 && d > 175) { g.fillStyle = 'rgba(251,246,238,0.85)'; g.beginPath(); g.arc(px, py, 4, 0, Math.PI * 2); g.fill(); }
  }
  flake(g, C, C, 160, 18, '#fbf6ee'); flake(g, C, C, 70, 8, '#f4ece0');
  knit(g, 0, 0, S, S, 30000, R);
});

// ---- 火光：燭火（慢慢搖曳）＋柔光暈（慢呼吸），全部一個加法 mesh；面向相機 ----
const FL_VS = `attribute vec3 aC; attribute float aK; attribute float aPh; varying vec2 vUv; varying float vK; varying float vPh; uniform float uT;
void main() { vUv = uv; vK = aK; vPh = aPh; vec4 mv = modelViewMatrix * vec4(aC, 1.0); float s = length(modelViewMatrix[0].xyz); vec2 o = position.xy;
  if (aK < 0.5) { float k = uv.y * uv.y; o.x += (sin(uT * 1.3 + aPh) * 0.004 + sin(uT * 0.7 + aPh * 2.0) * 0.003) * k; o.y *= 1.0 + 0.05 * sin(uT * 1.1 + aPh); }
  mv.xy += o * s; gl_Position = projectionMatrix * mv; }`;
const FL_FS = `varying vec2 vUv; varying float vK; varying float vPh; uniform float uI; uniform float uT;
void main() { vec3 col;
  if (vK < 0.5) { float y = vUv.y, x = abs(vUv.x - 0.5) * 2.0, wp = 2.3 * sqrt(max(y, 0.0)) * (1.0 - y) + 0.001, d = x / wp;
    float a = smoothstep(1.0, 0.45, d) * smoothstep(0.0, 0.1, y), core = smoothstep(0.75, 0.0, d) * (1.0 - y);
    col = mix(vec3(1.0, 0.5, 0.12), vec3(1.0, 0.96, 0.78), core) * a; }
  else { float r = length(vUv - 0.5) * 2.0, a = pow(max(1.0 - r, 0.0), 2.2) * (0.5 + 0.03 * sin(uT * 0.8 + vPh)); col = vec3(1.0, 0.6, 0.24) * a; }
  gl_FragColor = vec4(col * uI, 1.0);
  #include <colorspace_fragment>
}`;
function flameMesh(list) {
  const pos = [], uv = [], c = [], k = [], ph = [], idx = []; let n = 0;
  const quad = (p, x0, x1, y0, y1, kind, phase) => {
    for (const [x, y, u, v] of [[x0, y0, 0, 0], [x1, y0, 1, 0], [x1, y1, 1, 1], [x0, y1, 0, 1]]) { pos.push(x, y, 0); uv.push(u, v); c.push(p.x, p.y, p.z); k.push(kind); ph.push(phase); }
    idx.push(n, n + 1, n + 2, n, n + 2, n + 3); n += 4;
  };
  list.forEach((f, i) => { quad(f.p, -f.w / 2, f.w / 2, -f.w * 0.4, f.w * 2.2, 0, i * 1.7); quad(f.p, -f.r, f.r, -f.r + f.w, f.r + f.w, 1, i * 2.3); });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aC', new THREE.Float32BufferAttribute(c, 3)); g.setAttribute('aK', new THREE.Float32BufferAttribute(k, 1)); g.setAttribute('aPh', new THREE.Float32BufferAttribute(ph, 1));
  g.setIndex(idx);
  const m = new THREE.Mesh(g, new THREE.ShaderMaterial({ uniforms: { uT: { value: 0 }, uI: { value: 0 } }, vertexShader: FL_VS, fragmentShader: FL_FS,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  m.frustumCulled = false; m.renderOrder = 3; return m;
}

// 建好整組佈置。fp = 壁爐位置（貼左牆）、cocoa = 熱可可桌 {x, y(桌面), z}、lights = 樑上燈串實例（build 之前呼叫）
// 回傳 solid / garland（頂點色幾何，由 furniture.js 合併）、meshes（3 個）、update(dt, t, lit)
export function createCozy({ halfW, halfD, fp, mantelY, lights, cocoa }) {
  const R = rng(1313), solid = [], garland = [], cloth = [], plaid = [], flames = [];
  // 沙發：右牆、窗下偏前（樹在右後角）
  const L = 1.38, D = 0.84, sz = Math.min(0.58, halfD - 0.48 - L / 2), sx = halfW - D / 2 - 0.02, so = sofa(L, D);
  plaid.push(...place(so.plaid, sx, sz, -Math.PI / 2)); solid.push(...place(so.wood, sx, sz, -Math.PI / 2)); cloth.push(...place(so.cloth, sx, sz, -Math.PI / 2));
  // 窗簾：後窗、右窗、前牆兩窗（左窗在樓梯後面不加）；前左窗靠壁爐那片下擺提高到壁爐架上方
  const lo = WY - WR - 0.1;
  for (const [x, z, ry, bL, bR] of [[0, -halfD, 0, lo, lo], [halfW, 0, -Math.PI / 2, 0.95, 0.95], [WX, halfD, Math.PI, lo, lo], [-WX, halfD, Math.PI, lo, mantelY + 0.08]]) {
    const al = V(1, 0, 0).applyAxisAngle(V(0, 1, 0), ry), c = al.x * x + al.z * z, half = Math.abs(al.x) > 0.5 ? halfW : halfD;
    const lim = (s) => Math.min(WR + 0.38, half - 0.04 - s * c), cl = [], wd = [];
    curtains(lim(-1), lim(1), bL, bR, cl, wd); cloth.push(...place(cl, x, z, ry)); solid.push(...place(wd, x, z, ry));
  }
  // 矮書架：後窗下、前右窗下（頂面 0.8 m，低於窗台；上面只放矮小擺飾）
  solid.push(...place(shelf(1.3, 0.8, R, [[1, 0.4], [1, 0.51], [3, -0.45]]), 0.2, -halfD, 0));
  solid.push(...place(shelf(0.96, 0.8, R, [[0, -0.3], [3, 0.32]]), WX, halfD, Math.PI));
  // 燭台：可可桌上（陽台下）
  const cp = [], tips = candelabra(cp, R); solid.push(...place(cp, cocoa.x, cocoa.z + 0.2, 0, cocoa.y));
  for (const t of tips) flames.push({ p: t.add(V(cocoa.x, cocoa.y, cocoa.z + 0.2)), w: 0.022, r: 0.2 });
  // 提燈 ×2：沙發前端地上、壁爐旁前牆角
  for (const [x, z, k] of [[halfW - 0.2, halfD - 0.41, 1.0], [fp.x + 0.78, halfD - 0.25, 1.15]]) {
    const lp = [], f = lantern(lp, k); solid.push(...place(lp, x, z, 0.3)); flames.push({ p: f.add(V(x, 0, z)), w: 0.03 * k, r: 0.36 * k });
  }
  // 聖誕襪 ×3＋壁爐架松枝（壁爐座標：+Z 朝屋內 → 房間 = 繞 Y 轉 90° 後搬到 fp）
  const st = [], F = (lx, ly, lz) => V(fp.x + lz, ly, fp.z - lx);
  [[-0.36, ['#c8202a', '#fbf8f2', '#fbf8f2']], [0, ['#2a7a44', '#fbf8f2', '#c8202a']], [0.36, ['#c8202a', '#2a7a44', '#fbf8f2']]].forEach(([x, c]) => stocking(st, x, c, R));
  solid.push(...place(st, fp.x, fp.z, Math.PI / 2));
  const mg = []; mantelGarland(mg, mantelY, R); garland.push(...place(mg, fp.x, fp.z, Math.PI / 2));
  lights.addGarland(F(-0.7, mantelY + 0.05, 0.6), F(0.7, mantelY + 0.05, 0.6), 0.02, 0.12);
  // 煙囪花圈外一圈小燈（花圈中心 mantelY+1.27）
  const wc = mantelY + 1.27;
  for (let i = 0; i < 8; i++) { const a0 = (i / 8) * Math.PI * 2, a1 = ((i + 1) / 8) * Math.PI * 2; lights.addGarland(F(Math.cos(a0) * 0.27, wc + Math.sin(a0) * 0.27, 0.25), F(Math.cos(a1) * 0.27, wc + Math.sin(a1) * 0.27, 0.25), 0, 0.2); }
  // 牆上小燈串：右牆窗簾上方、後窗上方（樑上花環下面一層）
  const wy = WY + WR + 0.3;
  for (const [a, b] of [[-0.85, -0.05], [-0.05, 0.75], [0.75, 1.55]]) lights.addGarland(V(halfW - 0.05, wy, a), V(halfW - 0.05, wy, b), 0.1, 0.2);
  for (const [a, b] of [[-0.42, 0.21], [0.21, 0.84]]) lights.addGarland(V(a, wy, -halfD + 0.05), V(b, wy, -halfD + 0.05), 0.1, 0.2);

  const plaidTex = plaidTexture(), noRay = (m, name) => { m.name = name; m.raycast = () => {}; m.userData.noRaycast = true; return m; };
  const meshes = [
    noRay(new THREE.Mesh(mergeGeometries(plaid), new THREE.MeshLambertMaterial({ map: plaidTex, emissive: '#1c0808' })), 'sofa-plaid'),
    noRay(new THREE.Mesh(mergeGeometries(cloth), new THREE.MeshLambertMaterial({ map: clothTexture(), emissive: '#160808' })), 'cozy-cloth'),
    noRay(flameMesh(flames), 'candle-flames'),
  ];
  const fl = meshes[2].material.uniforms; let on = 0;
  return {
    solid, garland, meshes,
    update(dt, t, lit) { on += (lit - on) * Math.min(1, dt * 1.5); fl.uT.value = t; fl.uI.value = on; },
  };
}
