// 屋內的家具（全部程式產生、低面數）：壁爐＋火焰、聖誕樹＋燈泡＋禮物、格紋地毯、熱可可小桌。
// 單位是公尺（屋子放大 6 倍之後的尺度），原點在屋內地板中央、+Z 是前牆（有門那面）。
// 大部分東西合併成同一個頂點色 mesh，draw call 很少。
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { rng } from './textures.js';
import { createStringLights } from './lights.js';
import { createBigTree } from './tree.js';
import { createStairs } from './stairs.js';
import { createCozy, snowRugTexture } from './furniture2.js';

// 頂點色幾何（只留 position/normal/color，非索引）
export function vc(g, hex) {
  if (g.index) g = g.toNonIndexed();
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal'].includes(k)) g.deleteAttribute(k);
  const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g;
}
const box = (w, h, d, x, y, z, hex) => vc(new THREE.BoxGeometry(w, h, d).translate(x, y, z), hex);
const cyl = (rt, rb, h, x, y, z, hex, seg = 14) => vc(new THREE.CylinderGeometry(rt, rb, h, seg).translate(x, y, z), hex);
function canvasTex(w, h, draw, repeat = false) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}
// 把一組幾何搬到 (x, z)、繞 Y 轉 ry
const moved = (list, x, z, ry = 0) => list.map((g) => g.rotateY(ry).translate(x, 0, z));

// ---- 壁爐（正面朝 +Z、背面貼牆，原點在地板）：紅磚＋木頭壁爐架＋兩側木柱；煙囪上掛松枝花圈 ----
const FP = { w: 1.05, d: 0.42, h: 1.15 };
const WOOD = ['#7a4a26', '#5e3719', '#8f5c30'];
function fireplaceParts() {
  const brick = [], parts = [], embers = [];
  const bb = (w, h, d, x, y, z) => brick.push(new THREE.BoxGeometry(w, h, d).translate(x, y, z).toNonIndexed());
  bb(0.25, 0.85, FP.d, -0.4, 0.425, FP.d / 2); bb(0.25, 0.85, FP.d, 0.4, 0.425, FP.d / 2); bb(FP.w, 0.3, FP.d, 0, 1.0, FP.d / 2); // 兩根柱子＋橫樑
  bb(0.8, 1.55, 0.2, 0, FP.h + 0.775 + 0.08, 0.1);                                                                              // 壁爐上方的煙囪
  parts.push(box(0.56, 0.86, 0.04, 0, 0.43, 0.03, '#2a1a16'));                                    // 爐膛（深色）
  parts.push(box(1.3, 0.06, 0.62, 0, 0.03, 0.31, '#f3ede2'));                                     // 爐台
  // 木頭壁爐架：厚木板（頂面 = mantelY）＋下緣線板＋兩側木柱（柱腳、柱頭）
  parts.push(box(1.42, 0.1, 0.58, 0, FP.h + 0.03, 0.29, WOOD[0]), box(1.34, 0.04, 0.52, 0, FP.h - 0.04, 0.26, WOOD[1]));
  for (const s of [-1, 1]) {
    parts.push(box(0.1, FP.h - 0.12, 0.5, s * 0.575, 0.06 + (FP.h - 0.12) / 2, 0.25, WOOD[2]));
    parts.push(box(0.14, 0.1, 0.54, s * 0.575, 0.11, 0.27, WOOD[1]), box(0.14, 0.08, 0.54, s * 0.575, FP.h - 0.1, 0.27, WOOD[1]));
    parts.push(box(0.035, FP.h - 0.4, 0.012, s * 0.575, 0.6, 0.505, WOOD[1]));                    // 柱面飾條
  }
  // 柴（焦黑的木頭）＋發紅的炭（另一個 unlit mesh）
  for (const [x, y, z, r, len] of [[-0.08, 0.115, 0.2, 0.3, 0.42], [0.09, 0.115, 0.31, -0.25, 0.4], [0.0, 0.2, 0.25, 0.95, 0.32], [-0.02, 0.1, 0.39, -0.06, 0.36]])
    parts.push(vc(new THREE.CylinderGeometry(0.052, 0.058, len, 8).rotateZ(Math.PI / 2).rotateY(r).translate(x, y, z), y > 0.15 ? '#3a2416' : '#553420'));
  const E = rng(21), EC = ['#ff5a14', '#ff8a2a', '#e03408', '#ffb24a'];
  embers.push(vc(new THREE.SphereGeometry(0.2, 10, 6).scale(1.1, 0.12, 0.75).translate(0, 0.066, 0.25), '#8a1c06'));   // 炭床
  for (let i = 0; i < 16; i++) embers.push(vc(new THREE.IcosahedronGeometry(0.018 + E() * 0.02, 0).translate((E() - 0.5) * 0.4, 0.078 + E() * 0.02, 0.12 + E() * 0.26), EC[(E() * 4) | 0]));
  // 三隻聖誕襪改由 furniture2.js（createCozy）產生
  // 煙囪上的松枝花圈＋紅蝴蝶結：整個在 mantelY+1.0 以上（mantelY+0.2~0.9 留給第二關提示框）
  const W = rng(55), c = new THREE.Vector3(0, FP.h + 0.08 + 1.27, 0.25), wr = 0.16;
  parts.push(vc(new THREE.TorusGeometry(wr, 0.045, 8, 26).translate(c.x, c.y, c.z), '#1d5a2c'));
  for (let i = 0; i < 36; i++) { const a = (i / 36) * Math.PI * 2; needles(new THREE.Vector3(c.x + Math.cos(a) * wr, c.y + Math.sin(a) * wr, c.z + 0.02), W, 0.06, parts); }
  for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2 + 0.5; berries(new THREE.Vector3(c.x + Math.cos(a) * wr, c.y + Math.sin(a) * wr + 0.02, c.z + 0.05), W, parts); }
  for (const s of [-1, 1]) {
    parts.push(vc(new THREE.SphereGeometry(0.045, 8, 6).scale(1.5, 0.8, 0.5).rotateZ(s * 0.45).translate(c.x + s * 0.055, c.y - wr, c.z + 0.065), '#c81420'));
    parts.push(vc(new THREE.BoxGeometry(0.032, 0.09, 0.012).rotateZ(s * 0.35).translate(c.x + s * 0.03, c.y - wr - 0.05, c.z + 0.06), '#c81420'));
  }
  parts.push(vc(new THREE.SphereGeometry(0.023, 8, 6).translate(c.x, c.y - wr, c.z + 0.075), '#a80f1a'));
  return { brick: mergeGeometries(brick), parts, embers: mergeGeometries(embers) };
}
// 火焰：外層橘紅 3 片＋內層黃白 3 片，合併成一個加法混合 mesh（aPh 相位、aIn 內外層）；所有角頻率 < 5 rad/s（< 0.8 Hz）
function flameGeometry() {
  const list = [[0, 0.2, 0.56, 0.66, 0, 0], [-0.13, 0.27, 0.4, 0.48, 2.1, 0], [0.14, 0.31, 0.42, 0.52, 4.0, 0],
    [0.01, 0.24, 0.34, 0.44, 1.2, 1], [-0.08, 0.33, 0.24, 0.3, 3.3, 1], [0.1, 0.35, 0.22, 0.28, 5.2, 1]].map(([x, z, w, h, ph, inner]) => {
    const g = new THREE.PlaneGeometry(w, h, 1, 8).translate(x, h / 2 + 0.1, z), n = g.attributes.position.count;
    g.setAttribute('aPh', new THREE.BufferAttribute(new Float32Array(n).fill(ph), 1));
    g.setAttribute('aIn', new THREE.BufferAttribute(new Float32Array(n).fill(inner), 1));
    return g;
  });
  return mergeGeometries(list);
}
const FLAME_VS = `attribute float aPh; attribute float aIn; varying vec2 vUv; varying float vPh; varying float vIn; uniform float uT;
void main() { vUv = uv; vPh = aPh; vIn = aIn; vec3 p = position;
  float k = mix(1.0, 0.6, aIn);
  p.x += (sin(uT * 2.1 + aPh + uv.y * 3.0) * 0.045 + sin(uT * 3.3 + aPh * 1.7 + uv.y * 5.0) * 0.022) * uv.y * k;   // 越上面搖得越多
  p.y = 0.1 + (p.y - 0.1) * (1.0 + 0.07 * sin(uT * 1.6 + aPh * 2.3));
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0); }`;
const FLAME_FS = `varying vec2 vUv; varying float vPh; varying float vIn; uniform float uI; uniform float uT;
void main() { float y = vUv.y;
  float x = vUv.x - 0.5 + 0.04 * sin(y * 6.0 - uT * 2.6 + vPh) * y;                 // 火舌邊緣慢慢往上蠕動
  float d = abs(x) / (0.44 * (1.0 - pow(y, 1.5)) + 0.001);
  float a = pow(smoothstep(1.0, 0.0, d), 1.5) * smoothstep(0.0, 0.14, y) * (1.0 - 0.35 * y);
  float k = clamp(y + d * 0.5, 0.0, 1.0);
  vec3 outer = mix(vec3(1.0, 0.42, 0.08), vec3(0.85, 0.12, 0.03), smoothstep(0.1, 0.9, k));
  vec3 inner = mix(vec3(1.0, 0.95, 0.72), vec3(1.0, 0.66, 0.16), smoothstep(0.2, 1.0, k));
  gl_FragColor = vec4(mix(outer, inner, vIn) * a * uI * mix(0.6, 0.7, vIn), 1.0);
  #include <colorspace_fragment>
}`;
// 光暈：爐口一片柔光（kind 0）＋爐前地板半橢圓光斑（kind 1），同一個加法混合 mesh。uv 直接是「離中心的距離座標」。
function glowGeometry(x0, z0, zr) {
  const hx = x0 + 0.56, fx = x0 + 0.63, fy = 0.022, hw = 0.78;
  const pos = [hx, 0.07, z0 + hw, hx, 0.07, z0 - hw, hx, 1.03, z0 - hw, hx, 1.03, z0 + hw,
    fx, fy, z0 + zr, fx + 1.7, fy, z0 + zr, fx + 1.7, fy, z0 - zr, fx, fy, z0 - zr];
  const uv = [-1, -1, 1, -1, 1, 1, -1, 1, 0, 1, 1, 1, 1, -1, 0, -1];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aKind', new THREE.Float32BufferAttribute([0, 0, 0, 0, 1, 1, 1, 1], 1));
  g.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]); return g;
}
const GLOW_VS = `attribute float aKind; varying vec2 vUv; varying float vK;
void main() { vUv = uv; vK = aKind; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const GLOW_FS = `varying vec2 vUv; varying float vK; uniform float uH; uniform float uF;
void main() { float a = smoothstep(1.0, 0.0, length(vUv)); a *= a;
  vec3 col = mix(vec3(1.0, 0.5, 0.17) * 0.4 * uH, vec3(1.0, 0.56, 0.22) * 0.34 * uF, vK);
  gl_FragColor = vec4(col * a, 1.0);
  #include <colorspace_fragment>
}`;

// ---- 木樑高度的松枝花環（下垂弧形管＋松針團＋小紅果）＋後牆兩個小花圈；燈串沿同一條弧線 ----
const GREENS = ['#174d26', '#2a6e36', '#1d5a2c'];
function needles(p, R, spread, out) {
  out.push(vc(new THREE.IcosahedronGeometry(0.028 + R() * 0.016, 0).translate(p.x + (R() - 0.5) * spread, p.y + (R() - 0.5) * spread, p.z + (R() - 0.5) * spread), GREENS[(R() * 3) | 0]));
}
function berries(p, R, out) {
  for (let k = 0; k < 3; k++) out.push(vc(new THREE.SphereGeometry(0.017, 6, 4).translate(p.x + (R() - 0.5) * 0.05, p.y - 0.02 + (R() - 0.5) * 0.04, p.z + (R() - 0.5) * 0.05), '#c81420'));
}
function garlandParts(halfW, halfD, fpz, R, lights, wreaths) {
  const parts = [], Y = 2.86, IN = 0.09;
  const arc = (a, b, sag, inward) => {
    const pts = [];
    for (let i = 0; i <= 12; i++) { const t = i / 12, p = new THREE.Vector3().lerpVectors(a, b, t); p.y -= sag * 4 * t * (1 - t); pts.push(p); }
    const curve = new THREE.CatmullRomCurve3(pts), len = a.distanceTo(b);
    parts.push(vc(new THREE.TubeGeometry(curve, 28, 0.04, 6), '#1d5a2c'));
    const n = Math.round(len / 0.06);
    for (let j = 0; j <= n; j++) { const p = curve.getPointAt(j / n); needles(p, R, 0.075, parts); if (j % 5 === 2) berries(p, R, parts); }
    const off = inward.clone().multiplyScalar(0.05).setY(-0.03);
    lights.addGarland(a.clone().add(off), b.clone().add(off), sag + 0.02, 0.24);
  };
  // 一面牆從 p0 到 p1 切成 k 段弧
  const wall = (p0, p1, k, sag, inward) => {
    for (let i = 0; i < k; i++) arc(new THREE.Vector3().lerpVectors(p0, p1, i / k), new THREE.Vector3().lerpVectors(p0, p1, (i + 1) / k), sag, inward);
  };
  const V = (x, z) => new THREE.Vector3(x, Y, z);
  wall(V(-halfW + 0.15, -halfD + IN), V(halfW - 0.15, -halfD + IN), 4, 0.14, new THREE.Vector3(0, 0, 1));   // 後牆
  wall(V(-halfW + 0.15, halfD - IN), V(halfW - 0.15, halfD - IN), 4, 0.07, new THREE.Vector3(0, 0, -1));   // 前牆（弧度小，不擋門窗）
  wall(V(halfW - IN, -halfD + 0.15), V(halfW - IN, halfD - 0.15), 3, 0.14, new THREE.Vector3(-1, 0, 0));   // 右牆
  wall(V(-halfW + IN, -halfD + 0.15), V(-halfW + IN, fpz - 0.62), 2, 0.12, new THREE.Vector3(1, 0, 0));   // 左牆（停在煙囪前）
  // 兩個小花圈（原本在後牆，現在掛在陽台前欄杆上；位置由 stairs.js 給）
  for (const w of wreaths) {
    const c = new THREE.Vector3(w.x, w.y, w.z);
    parts.push(vc(new THREE.TorusGeometry(0.19, 0.05, 8, 28).translate(c.x, c.y, c.z), '#1d5a2c'));
    for (let i = 0; i < 40; i++) { const a = (i / 40) * Math.PI * 2; needles(new THREE.Vector3(c.x + Math.cos(a) * 0.19, c.y + Math.sin(a) * 0.19, c.z + 0.02), R, 0.07, parts); }
    for (let i = 0; i < 7; i++) { const a = (i / 7) * Math.PI * 2 + 0.3; berries(new THREE.Vector3(c.x + Math.cos(a) * 0.2, c.y + Math.sin(a) * 0.2 + 0.02, c.z + 0.05), R, parts); }
    for (const s of [-1, 1]) {
      parts.push(vc(new THREE.SphereGeometry(0.05, 8, 6).scale(1.5, 0.8, 0.5).rotateZ(s * 0.45).translate(c.x + s * 0.06, c.y - 0.19, c.z + 0.07), '#c81420'));
      parts.push(vc(new THREE.BoxGeometry(0.035, 0.14, 0.012).rotateZ(s * 0.3).translate(c.x + s * 0.035, c.y - 0.27, c.z + 0.065), '#c81420'));
    }
    parts.push(vc(new THREE.SphereGeometry(0.025, 8, 6).translate(c.x, c.y - 0.19, c.z + 0.08), '#a80f1a'));
  }
  return parts;
}
// ---- 熱可可小桌 ----
function cocoaParts() {
  const p = [cyl(0.32, 0.32, 0.04, 0, 0.5, 0, '#a8703c', 20), cyl(0.045, 0.06, 0.48, 0, 0.24, 0, '#8a5a30', 10), cyl(0.2, 0.22, 0.03, 0, 0.015, 0, '#8a5a30', 16)];
  for (const [x, z] of [[-0.09, 0.03], [0.12, -0.06]]) {
    p.push(cyl(0.055, 0.048, 0.1, x, 0.57, z, '#fbf8f2', 14), cyl(0.047, 0.047, 0.006, x, 0.622, z, '#5a3018', 14));
    p.push(vc(new THREE.TorusGeometry(0.032, 0.01, 6, 12).translate(x + 0.058, 0.57, z), '#fbf8f2'));
    p.push(box(0.022, 0.016, 0.022, x - 0.012, 0.63, z + 0.008, '#ffffff'), box(0.02, 0.016, 0.02, x + 0.016, 0.63, z - 0.01, '#ffe3ee')); // 棉花糖
  }
  return p;
}
const brickTexture = () => canvasTex(256, 256, (g, S) => {
  const R = rng(33); g.fillStyle = '#f1e6d6'; g.fillRect(0, 0, S, S);
  for (let r = 0; r < 8; r++) for (let c = -1; c < 4; c++) {
    g.fillStyle = `hsl(${6 + R() * 8},${58 + R() * 12}%,${36 + R() * 9}%)`; g.fillRect(c * 64 + (r % 2) * 32 + 3, r * 32 + 3, 58, 26);
  }
}, true);

const FIRE_I = 6; // v0.5：壁爐火光強度（原本 13，太亮、整間屋子過曝）

// 建好整個房間的家具。回傳 { group, fireLight, update(dt, t) }
export function createFurniture({ halfW, halfD }) {
  const group = new THREE.Group(); group.name = 'furniture';
  const R = rng(77), solid = [];
  // 壁爐：貼左牆、靠前（左牆中央有窗，所以往前牆那邊放）
  const fpPos = { x: -halfW, z: 1.125 }, fp = fireplaceParts();
  solid.push(...moved(fp.parts, fpPos.x, fpPos.z, Math.PI / 2));
  const brickTex = brickTexture(); brickTex.repeat.set(2.2, 2.2);
  const brick = new THREE.Mesh(fp.brick.rotateY(Math.PI / 2).translate(fpPos.x, 0, fpPos.z), new THREE.MeshLambertMaterial({ map: brickTex, emissive: '#1a0b08' })); group.add(brick);
  // 火焰（1 個 mesh）＋炭（1 個 unlit mesh）＋光暈/地板光斑（1 個 mesh）：取代原本 3 片火焰，屋內 draw call 不增加
  const addOpts = { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide };
  const flame = new THREE.Mesh(flameGeometry(), new THREE.ShaderMaterial({ uniforms: { uT: { value: 0 }, uI: { value: 0.85 } }, vertexShader: FLAME_VS, fragmentShader: FLAME_FS, ...addOpts }));
  flame.rotation.y = Math.PI / 2; flame.position.set(fpPos.x, 0, fpPos.z); flame.name = 'flame'; flame.raycast = () => {}; group.add(flame);
  const embers = new THREE.Mesh(fp.embers.rotateY(Math.PI / 2).translate(fpPos.x, 0, fpPos.z), new THREE.MeshBasicMaterial({ vertexColors: true }));
  embers.name = 'embers'; embers.raycast = () => {}; group.add(embers);
  const glow = new THREE.Mesh(glowGeometry(fpPos.x, fpPos.z, Math.max(0.4, Math.min(1.25, halfD - fpPos.z - 0.05))),
    new THREE.ShaderMaterial({ uniforms: { uH: { value: 0 }, uF: { value: 0 } }, vertexShader: GLOW_VS, fragmentShader: GLOW_FS, ...addOpts }));
  glow.name = 'fireGlow'; glow.renderOrder = 2; glow.raycast = () => {}; glow.userData.noRaycast = true; group.add(glow);
  // v0.5：火光改弱、衰減改快（decay 2）：只照亮壁爐附近，屋子其他地方留暗，比較有氣氛、不過曝
  const fireLight = new THREE.PointLight(0xff8a3c, 0, 8, 2); fireLight.position.set(fpPos.x + 0.75, 0.6, fpPos.z); fireLight.name = 'fireLight'; group.add(fireLight);
  // 聖誕樹（後面右邊的角落）＋禮物
  const treePos = { x: halfW - 0.75, z: -halfD + 0.72 };
  const bigTree = createBigTree({ R }); bigTree.group.position.set(treePos.x, 0, treePos.z); group.add(bigTree.group);
  // 沿左牆的木樓梯＋後牆左半段的二樓小陽台（1 個 mesh）
  const stairs = createStairs({ halfW, halfD }); group.add(stairs.group);
  // 木樑高度的花環＋燈串（一個燈串實例）＋陽台欄杆上的小花圈
  const garLights = createStringLights({ R, bulbR: 0.026, glowSize: 0.13, wireColor: 0x1d3a1f }); // v0.5：光暈 0.18→0.13，燈泡比較清楚、不糊成一團
  // 13B 溫馨佈置（沙發、窗簾、書架、燭台、提燈、襪子、壁爐架松枝、牆上燈串）：燈泡加進同一個燈串、幾何併進 garland / solid
  const cozy = createCozy({ halfW, halfD, fp: fpPos, mantelY: FP.h + 0.08, lights: garLights, cocoa: { x: -1.15, y: 0.52, z: -halfD + 0.4 } });
  group.add(...cozy.meshes);
  const garland = new THREE.Mesh(mergeGeometries([...garlandParts(halfW, halfD, fpPos.z, R, garLights, stairs.wreaths), ...cozy.garland]), new THREE.MeshLambertMaterial({ vertexColors: true, emissive: '#10180c' }));
  garland.name = 'garland'; garland.raycast = () => {}; garland.userData.noRaycast = true; group.add(garland);
  garLights.build(group);
  // 熱可可小桌（陽台下方、後牆前；左牆讓給樓梯）
  solid.push(...moved(cocoaParts(), -1.15, -halfD + 0.4), ...cozy.solid);
  const solidM = new THREE.Mesh(mergeGeometries(solid), new THREE.MeshLambertMaterial({ vertexColors: true, emissive: '#241a14' })); solidM.name = 'furniture-solid'; group.add(solidM);
  // 橢圓紅白雪花地毯（程式貼圖，uv 對整個圓）
  const rugTex = snowRugTexture();
  const rug = new THREE.Mesh(new THREE.CircleGeometry(1, 64).scale(1.55, 1.15, 1), new THREE.MeshLambertMaterial({ map: rugTex, emissive: '#1c0a0a' }));
  rug.rotation.x = -Math.PI / 2; rug.position.set(0, 0.012, -0.1); rug.name = 'rug'; group.add(rug);

  let lit = 0;
  return {
    group, fireLight, fireplace: fpPos, stairsLanding: stairs.landing, tree: { ...treePos, r: bigTree.r }, mantelY: FP.h + 0.08,
    // on = 屋內模式（火光亮起來）
    setLit(v) { lit = v ? 1 : 0; },
    update(dt, t) {
      flame.material.uniforms.uT.value = t;
      // 火光：幾個慢正弦疊加，幅度 ±12% 以內、最高頻約 0.7 Hz，看起來在跳動但不刺眼
      const f = 0.06 * Math.sin(t * 1.7) + 0.04 * Math.sin(t * 2.9 + 1) + 0.02 * Math.sin(t * 4.3 + 2);
      fireLight.intensity = lit * FIRE_I * (1 + f);
      glow.material.uniforms.uF.value = lit * (1 + 2.2 * f);                                   // 地板光斑跟 fireLight 同步起伏
      glow.material.uniforms.uH.value = lit * (0.9 + 0.1 * Math.sin(t * 0.9) + f);              // 爐口光暈慢呼吸
      embers.material.color.setScalar(0.84 + 0.12 * Math.sin(t * 1.1 + 0.7) + f);
      bigTree.update(t); garLights.update(t); cozy.update(dt, t, lit);
    },
  };
}
