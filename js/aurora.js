// 極光：3~4 條綠→紫漸層光帶，像布簾一樣在北方（-Z）天空緩慢飄動。
// 全部光帶合併成一個 mesh、一個 ShaderMaterial（1 draw call、4,096 三角形）；
// 頂點位置在 vertex shader 依時間計算，CPU 只更新 uTime。
import * as THREE from 'three';

const SEG_U = 64, SEG_V = 8;            // 每條光帶：沿長度 64 段 × 高度 8 段
const DEG = Math.PI / 180;

// 光帶參數：方位角中心 az（0 = 正前方 -Z，正值往 +X）、半寬 half、底緣仰角 el、高度 h（度）、半徑 r、亮度 k、彎曲 bend
const BANDS = [
  { az: 0.05, half: 1.15, el: 27, h: 17, r: 145, k: 1.0, bend: 0.07, seed: 0.0 },
  { az: -0.65, half: 0.7, el: 36, h: 14, r: 132, k: 0.8, bend: 0.05, seed: 1.7 },
  { az: 0.75, half: 0.8, el: 32, h: 15, r: 138, k: 0.85, bend: 0.06, seed: 3.4 },
  { az: 0.1, half: 0.6, el: 44, h: 10, r: 122, k: 0.6, bend: 0.04, seed: 5.1 },
];

const vertexShader = /* glsl */ `
  attribute vec4 aArc;   // x 方位角、y 仰角、z 半徑、w 光帶種子
  attribute vec3 aUv;    // x 沿長度 0~1、y 高度 0~1、z 光帶亮度
  uniform float uTime;
  varying vec3 vUv;
  varying float vSeed;
  void main() {
    float az = aArc.x, el = aArc.y, r = aArc.z, s = aArc.w, v = aUv.y, t = uTime;
    // 簾子左右擺動（沿方位角），上緣擺幅較大；週期 24~50 秒
    float sway = sin(az * 3.0 + t * 0.26 + s * 1.7) * 0.030
               + sin(az * 7.0 - t * 0.13 + s * 3.1) * 0.012;
    az += sway * (0.55 + 0.45 * v);
    // 整條光帶緩慢上下起伏（底緣變化較大）
    el += sin(az * 2.0 + t * 0.21 + s) * 0.028 * (1.0 - 0.4 * v);
    // 前後皺褶（立體感，VR 雙眼下略有深度）
    r += sin(az * 9.0 + t * 0.19 + s * 2.3) * 5.0 + sin(az * 4.0 - t * 0.11 + s) * 3.0;
    vec3 p = vec3(cos(el) * sin(az) * r, sin(el) * r, -cos(el) * cos(az) * r);
    vUv = aUv;
    vSeed = s;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uBright;
  varying vec3 vUv;
  varying float vSeed;
  float hash(float n) { return fract(sin(n) * 43758.5453); }
  float vnoise(float x) {          // 一維 value noise
    float i = floor(x), f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(hash(i), hash(i + 1.0), f);
  }
  void main() {
    float u = vUv.x, v = vUv.y, t = uTime, s = vSeed;
    // 直條光柱：兩層 noise 沿長度方向，緩慢漂移（每格經過時間 ≥ 8 秒，不閃爍）
    float n1 = vnoise(u * 38.0 + s * 11.0 + t * 0.12);
    float n2 = vnoise(u * 85.0 + s * 7.0 - t * 0.09);
    float rays = 0.35 + 0.65 * pow(0.6 * n1 + 0.4 * n2, 1.4);
    // 光柱高度各不同：上緣淡出位置隨 noise 改變
    float top = 0.55 + 0.45 * vnoise(u * 22.0 + s * 5.0 + t * 0.06);
    float vert = smoothstep(0.0, 0.12, v) * (1.0 - smoothstep(0.12, top, v));
    // 底緣一道較亮的綠邊
    vert += 0.35 * smoothstep(0.0, 0.05, v) * (1.0 - smoothstep(0.05, 0.22, v));
    // 兩端柔和淡出
    float ends = smoothstep(0.0, 0.14, u) * (1.0 - smoothstep(0.86, 1.0, u));
    // 整體緩慢呼吸（週期約 18 秒）
    float breath = 0.82 + 0.18 * sin(t * 0.35 + s * 2.0);
    // 顏色：底綠 → 中青 → 上紫/洋紅
    vec3 green = vec3(0.25, 1.0, 0.55), purple = vec3(0.75, 0.3, 1.0);
    vec3 col = mix(green, purple, smoothstep(0.18, 0.8, v));
    float I = clamp(rays * vert, 0.0, 1.0) * ends * breath * vUv.z;
    // 先以「顯示亮度」計算（最大約 uBright），再轉成線性，交給 colorspace_fragment 轉回 sRGB
    vec3 disp = col * I * uBright;
    gl_FragColor = vec4(pow(disp, vec3(2.2)), 1.0);
    #include <colorspace_fragment>
  }
`;

export function createAurora() {
  const group = new THREE.Group();
  group.name = 'aurora';

  const nU = SEG_U + 1, nV = SEG_V + 1, perBand = nU * nV;
  const total = perBand * BANDS.length;
  const pos = new Float32Array(total * 3), arc = new Float32Array(total * 4), uvs = new Float32Array(total * 3);
  const idx = [];

  BANDS.forEach((b, bi) => {
    const base = bi * perBand;
    for (let j = 0; j < nV; j++) {
      const v = j / SEG_V;
      for (let i = 0; i < nU; i++) {
        const u = i / SEG_U, k = base + j * nU + i;
        const az = b.az + (u * 2 - 1) * b.half;
        // 底緣沿長度方向彎成 S 形大弧線
        const el = (b.el + v * b.h) * DEG + b.bend * Math.sin(u * 5.0 + b.seed);
        pos[k * 3] = Math.cos(el) * Math.sin(az) * b.r;
        pos[k * 3 + 1] = Math.sin(el) * b.r;
        pos[k * 3 + 2] = -Math.cos(el) * Math.cos(az) * b.r;
        arc.set([az, el, b.r, b.seed], k * 4);
        uvs.set([u, v, b.k], k * 3);
      }
    }
    for (let j = 0; j < SEG_V; j++) {
      for (let i = 0; i < SEG_U; i++) {
        const a = base + j * nU + i, c = a + nU;
        idx.push(a, a + 1, c, a + 1, c + 1, c);
      }
    }
  });

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aArc', new THREE.BufferAttribute(arc, 4));
  geo.setAttribute('aUv', new THREE.BufferAttribute(uvs, 3));
  geo.setIndex(idx);
  geo.computeBoundingSphere();

  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uBright: { value: 0.35 } },
    vertexShader, fragmentShader,
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending, fog: false,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'aurora-bands';
  mesh.renderOrder = -9;              // 畫在天空球（-10）之後
  mesh.frustumCulled = false;         // 頂點在 shader 內位移，不用 CPU 包圍球裁切
  mesh.raycast = () => {};            // 不參與射線（瞬移/抓取）
  group.add(mesh);

  // t：秒。只更新 uniform
  function update(t) { mat.uniforms.uTime.value = t; }

  return { group, update };
}
