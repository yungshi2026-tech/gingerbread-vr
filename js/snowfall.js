// GPU 飄雪：3 個 Points（小/中/大），位置全部在 vertex shader 算，CPU 每幀只更新 uniforms。
// 雪花在「以玩家頭部為中心」的盒子（24 x 10 x 24 m）裡循環（mod wrap），所以走到哪都有雪。
// setRoom(box)：世界座標 Box3 內的雪花不畫（屋內不下雪，從門窗仍看得到外面的雪）。
import * as THREE from 'three';

const BOX = new THREE.Vector3(24, 10, 24);   // wrap 盒子：半徑 12 m、高 10 m
const HEAD_BELOW = 3;                         // 盒子底部在頭部下方幾公尺（其餘 7 m 在頭上）
// 每層：雪花直徑（公尺）、正常數量、不透明度。level 2 時數量 x1.6（緩衝區一開始就配置到最大）
const LAYERS = [
  { size: 0.02, count: 2200, opacity: 0.8 },
  { size: 0.045, count: 1300, opacity: 0.85 },
  { size: 0.08, count: 500, opacity: 0.9 },
];
const MORE = 1.6;

const VERT = /* glsl */`
uniform float uTime;
uniform vec3 uCenter;      // 玩家頭部世界座標
uniform vec3 uBox;
uniform float uBelow;
uniform vec2 uWind;        // 微風（m/s，xz）
uniform float uSize;       // 雪花直徑（公尺）
uniform float uSizeK;      // 大小倍數（屋內從窗戶看出去時放大，v0.2）
uniform float uViewH;      // 目前 viewport 高度（像素）
uniform float uRoomOn;
uniform vec3 uRoomMin;
uniform vec3 uRoomMax;
attribute float aSeed;
attribute float aSpeed;
attribute float aPhase;
varying float vAlpha;
#include <fog_pars_vertex>

void main() {
  // position = 盒子內的隨機起點（0..1）
  vec3 p = position * uBox;
  p.y -= uTime * aSpeed;
  p.x += sin(uTime * (0.35 + aSeed * 0.5) + aPhase) * (0.15 + aSeed * 0.2) + uWind.x * uTime;
  p.z += cos(uTime * (0.28 + aSeed * 0.4) + aPhase * 1.7) * (0.12 + aSeed * 0.15) + uWind.y * uTime;
  // 以頭部為中心 wrap
  vec3 org = uCenter - vec3(uBox.x * 0.5, uBelow, uBox.z * 0.5);
  vec3 world = org + mod(p - org, uBox);

  vec4 mvPosition = viewMatrix * vec4(world, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  float dist = max(-mvPosition.z, 0.001);

  // sizeAttenuation：依距離縮放；太近的夾住上限，太小的固定 1px 並用透明度補償
  float px = uSize * uSizeK * (1.0 + aSeed * 0.4) * uViewH * 0.5 * projectionMatrix[1][1] / dist;
  float maxPx = max(4.0, uViewH * 0.012);
  gl_PointSize = clamp(px, 1.0, maxPx);

  vec2 d = world.xz - uCenter.xz;
  float edge = 1.0 - smoothstep(uBox.x * 0.36, uBox.x * 0.5, length(d));           // 盒子邊緣淡出（看不到 wrap 跳動）
  float top = 1.0 - smoothstep(uBox.y - uBelow - 1.5, uBox.y - uBelow, world.y - uCenter.y);
  float near = smoothstep(0.3, 1.0, length(mvPosition.xyz));                        // 貼臉的雪花淡掉，不擋視線
  vAlpha = edge * top * near * clamp(px, 0.35, 1.0);

  // 屋內（或地面以下）不畫
  vec3 s = step(uRoomMin, world) * step(world, uRoomMax);
  float inRoom = uRoomOn * s.x * s.y * s.z;
  if (inRoom > 0.5 || vAlpha < 0.01 || world.y < 0.0) {
    gl_PointSize = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }
  #include <fog_vertex>
}`;

const FRAG = /* glsl */`
uniform vec3 uColor;
uniform float uOpacity;
varying float vAlpha;
#include <fog_pars_fragment>

void main() {
  // 柔和圓點（不用貼圖）
  float r = length(gl_PointCoord - 0.5) * 2.0;
  float a = (1.0 - smoothstep(0.35, 1.0, r)) * vAlpha * uOpacity;
  if (a < 0.01) discard;
  gl_FragColor = vec4(uColor, a);
  #include <fog_fragment>
  gl_FragColor.rgb = pow(max(gl_FragColor.rgb, 0.0), vec3(1.0 / 2.2)); // 線性 → sRGB（ShaderMaterial 不會自動轉）
}`;

function rand(seed) { // 小型決定性亂數（mulberry32）
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export function createSnowfall(scene, { roomBox = null } = {}) {
  const _vp = new THREE.Vector4();
  // 三層共用的 uniforms（同一個 { value } 物件）
  const shared = {
    uTime: { value: 0 }, uCenter: { value: new THREE.Vector3(0, 1.6, 0) },
    uBox: { value: BOX.clone() }, uBelow: { value: HEAD_BELOW }, uWind: { value: new THREE.Vector2(0.12, 0.05) },
    uViewH: { value: 1000 }, uColor: { value: new THREE.Color(0xf4f7ff) },
    uSizeK: { value: 1 }, uRoomOn: { value: 0 }, uRoomMin: { value: new THREE.Vector3() }, uRoomMax: { value: new THREE.Vector3() },
  };
  // 每幀繪製前讀目前 viewport 高度（桌機、XR 每隻眼睛都正確）
  const onBeforeRender = (renderer) => { renderer.getCurrentViewport(_vp); shared.uViewH.value = _vp.w; };

  const R = rand(20241224), points = [];
  for (const L of LAYERS) {
    const max = Math.ceil(L.count * MORE);
    const pos = new Float32Array(max * 3), seed = new Float32Array(max), speed = new Float32Array(max), phase = new Float32Array(max);
    for (let i = 0; i < max; i++) {
      pos[i * 3] = R(); pos[i * 3 + 1] = R(); pos[i * 3 + 2] = R();
      seed[i] = R(); speed[i] = 0.3 + R() * 0.5; phase[i] = R() * Math.PI * 2; // 落速 0.3~0.8 m/s
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    geo.setAttribute('aSpeed', new THREE.BufferAttribute(speed, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
    const mat = new THREE.ShaderMaterial({
      uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...shared, uSize: { value: L.size }, uOpacity: { value: L.opacity } },
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, fog: true,
    });
    const p = new THREE.Points(geo, mat);
    p.name = 'snowfall'; p.frustumCulled = false; p.renderOrder = 5; p.onBeforeRender = onBeforeRender;
    p.userData.normal = L.count; p.userData.max = max;
    scene.add(p); points.push(p);
  }

  let level = -1;
  function setLevel(n) { // 0 無、1 正常、2 多
    n = Math.max(0, Math.min(2, Math.round(Number(n) || 0)));
    if (n === level) return;
    level = n;
    for (const p of points) { p.visible = n > 0; p.geometry.setDrawRange(0, n === 2 ? p.userData.max : p.userData.normal); }
  }
  function setRoom(box) { // 世界座標 THREE.Box3，或 null
    if (box && !box.isEmpty()) { shared.uRoomOn.value = 1; shared.uRoomMin.value.copy(box.min); shared.uRoomMax.value.copy(box.max); }
    else shared.uRoomOn.value = 0;
  }
  // v0.2：屋內模式——wrap 盒子縮成 12×7×12 m（雪花都集中在屋子附近，窗外密度約 4 倍）、雪花放大 1.7 倍，從圓窗看得到在下雪
  let indoor = false;
  function setIndoor(v) {
    v = !!v; if (v === indoor) return; indoor = v;
    shared.uBox.value.set(v ? 12 : BOX.x, v ? 7 : BOX.y, v ? 12 : BOX.z); shared.uSizeK.value = v ? 1.7 : 1;
  }
  function update(t, headPos) { shared.uTime.value = t; if (headPos) shared.uCenter.value.copy(headPos); }

  setLevel(1); setRoom(roomBox);
  return { update, setLevel, setRoom, setIndoor, points, get level() { return level; } };
}
