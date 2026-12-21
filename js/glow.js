// 光暈 billboard：用 InstancedBufferGeometry 的四邊形（兩個三角形）取代 THREE.Points。
// 為什麼：GL_POINTS 在 Quest（Adreno）上 ① 中心點一出 eye viewport／clip 範圍整顆就被丟掉，② gl_PointSize 有上限會被截斷，
// 大顆柔光在畫面上會出現「被一條看不見的垂直線切斷」的情形（v0.1 實機照片 1）。四邊形是真正的三角形，會被正確裁切。
// 光暈一律：加法混合、不寫深度、會做深度測試（被房子擋住）、霧裡淡成黑色（加法不會變成一團霧色）。
import * as THREE from 'three';
import { softDotTexture } from './textures.js';

// 依序點亮（v0.3 點燈儀式）：uOn 0→1 時，aOrder 小的（離中心近的）先亮。lights.js 的燈泡也用同一段公式。
// x = uOn × 1.12：uOn=0 → x=0 ≤ aOrder，全部 lit=0；uOn=1 → x=1.12 > aOrder+0.1（aOrder ≤ 1），全部 lit=1。
// 單顆亮起只佔 uOn 的約 0.09（儀式用 4 秒以上掃完 → 每顆至少 0.3 秒，不會閃）。
// litBoost：剛亮起（lit 約 0.3～0.9）多亮到 1.6 倍，再柔和回到 1（隨 uOn 單調前進，不是閃爍）。
export const LIT_GLSL = /* glsl */`
float litOf(float order, float on) { return smoothstep(order, order + 0.1, on * 1.12); }
float litBoost(float lit) { return 1.0 + 0.6 * smoothstep(0.2, 0.6, lit) * (1.0 - smoothstep(0.7, 1.0, lit)); }
`;

const VS = /* glsl */`
uniform float uTime;
uniform float uSize;
uniform float uBreathe;
attribute vec3 aPos;
attribute vec3 aColor;
attribute float aPhase;
attribute float aScale;
#ifdef SWITCHABLE
uniform float uOn;
attribute float aOrder;
${LIT_GLSL}
#endif
varying vec2 vUv;
varying vec3 vColor;
#include <fog_pars_vertex>
void main() {
  vUv = position.xy + 0.5;
  float b = mix(1.0, 0.8 + 0.2 * sin(uTime * 1.7453 + aPhase), uBreathe); // 週期 3.6 秒的慢呼吸（不閃爍）
  vColor = aColor * b;
  vec4 mvPosition = modelViewMatrix * vec4(aPos, 1.0);
  float s = uSize * aScale * length(modelMatrix[0].xyz);                  // 跟著父物件縮放（屋子放大時一起變大）
#ifdef SWITCHABLE
  float lit = litOf(aOrder, uOn);
  vColor *= lit * litBoost(lit);                                          // 沒亮＝完全看不到，亮起時漸入
  s *= step(0.0001, lit);                                                  // 沒亮的縮成 0（不浪費填充率）
#endif
  mvPosition.xy += position.xy * s;
  gl_Position = projectionMatrix * mvPosition;
#ifdef USE_FOG
  vFogDepth = -mvPosition.z;
#endif
}`;
const FS = /* glsl */`
uniform sampler2D uMap;
uniform float uOpacity;
varying vec2 vUv;
varying vec3 vColor;
#include <fog_pars_fragment>
void main() {
  vec4 t = texture2D(uMap, vUv);
  gl_FragColor = vec4(vColor * t.rgb * t.a * uOpacity, 1.0);
#ifdef USE_FOG
  #ifdef FOG_EXP2
    float glowFog = 1.0 - exp(- fogDensity * fogDensity * vFogDepth * vFogDepth);
  #else
    float glowFog = smoothstep(fogNear, fogFar, vFogDepth);
  #endif
  gl_FragColor.rgb *= 1.0 - glowFog;
#endif
  #include <colorspace_fragment>
}`;

let _quad = null;
/**
 * @param {{positions:number[][]|THREE.Vector3[], colors?:(number|THREE.Color)[]|number, size:number, opacity?:number,
 *          phases?:number[], scales?:number[], breathe?:boolean, fog?:boolean, name?:string, orders?:number[], uOn?:{value:number}}} o
 * size = 光暈直徑（公尺）。回傳 Mesh；mesh.userData.uTime 給外面更新呼吸。
 * orders（每顆 0～1）＋uOn（共用 uniform 物件）：可依序點亮；沒給 orders 時 shader、uniform、attribute 都跟以前一樣。
 */
export function createGlowSprites({ positions, colors = 0xffffff, size, opacity = 0.75, phases, scales, breathe = false, fog = true, name = 'glow', orders, uOn }) {
  const n = positions.length;
  if (!_quad) _quad = new THREE.PlaneGeometry(1, 1);
  const g = new THREE.InstancedBufferGeometry();
  g.index = _quad.index; g.setAttribute('position', _quad.attributes.position);
  const P = new Float32Array(n * 3), C = new Float32Array(n * 3), PH = new Float32Array(n), SC = new Float32Array(n), c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const p = positions[i]; P.set(Array.isArray(p) ? p : [p.x, p.y, p.z], i * 3);
    const cc = Array.isArray(colors) ? colors[i] : colors; c.set(cc); C.set([c.r, c.g, c.b], i * 3);
    PH[i] = phases ? phases[i] : 0; SC[i] = scales ? scales[i] : 1;
  }
  g.setAttribute('aPos', new THREE.InstancedBufferAttribute(P, 3));
  g.setAttribute('aColor', new THREE.InstancedBufferAttribute(C, 3));
  g.setAttribute('aPhase', new THREE.InstancedBufferAttribute(PH, 1));
  g.setAttribute('aScale', new THREE.InstancedBufferAttribute(SC, 1));
  if (orders) g.setAttribute('aOrder', new THREE.InstancedBufferAttribute(Float32Array.from(orders), 1));
  g.instanceCount = n;
  const uTime = { value: 0 };
  const mat = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uSize: { value: size }, uOpacity: { value: opacity }, uBreathe: { value: breathe ? 1 : 0 }, uMap: { value: null } }]),
    vertexShader: VS, fragmentShader: FS, transparent: true, depthWrite: false, depthTest: true, blending: THREE.AdditiveBlending, fog,
  });
  mat.uniforms.uTime = uTime; mat.uniforms.uMap.value = softDotTexture();
  if (orders) { mat.defines = { SWITCHABLE: '' }; mat.uniforms.uOn = uOn || { value: 1 }; mat.customProgramCacheKey = () => 'glow-switchable'; }
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = name; mesh.frustumCulled = false; mesh.renderOrder = 3;
  mesh.raycast = () => {}; mesh.userData.noRaycast = true; mesh.userData.uTime = uTime;
  mesh.setOpacity = (v) => { mat.uniforms.uOpacity.value = v; };
  return mesh;
}
