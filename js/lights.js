// 發光聖誕燈串：下垂弧線上的小燈泡（一個 InstancedMesh）＋電線（一個 LineSegments）＋加法混合光暈（一個 Points）。
// 呼吸效果全部在 shader 裡用 uTime 算（每顆相位不同、週期 3.6 秒、亮度 0.6~1.0），CPU 不逐顆更新；不用任何 PointLight。
// 光暈大小會跟著父物件縮放（薑餅屋放大時一起變大），霧裡會淡成黑色（加法混合不會被霧染成一團亮霧）。
import * as THREE from 'three';
import { createGlowSprites, LIT_GLSL } from './glow.js';

const COLORS = [0xff3b3b, 0x4ee060, 0xffd040, 0x4a9cff, 0xffa040]; // 紅綠黃藍橘
const OMEGA = (Math.PI * 2 / 3.6).toFixed(4);                     // 呼吸角速度：週期 3.6 秒（≥2.5 秒，絕不快速閃爍）
const BREATHE = `vColor.rgb *= 0.8 + 0.2 * sin( uTime * ${OMEGA} + aPhase );`; // 0.6 ~ 1.0
const HEAD = 'uniform float uTime;\nattribute float aPhase;\n';
// 可依序點亮版（switchable）：沒亮＝原色 × 0.10（暗暗的玻璃球），亮起＝原本的呼吸亮度，剛亮那一下多亮到 1.6 倍（公式在 glow.js LIT_GLSL）
const HEAD_SW = HEAD + 'uniform float uOn;\nattribute float aOrder;\n' + LIT_GLSL;
const BREATHE_SW = `{ float lit = litOf( aOrder, uOn ); vColor.rgb *= mix( 0.10, 0.8 + 0.2 * sin( uTime * ${OMEGA} + aPhase ), lit ) * litBoost( lit ); }`;
const _o = new THREE.Object3D(), _c = new THREE.Color();
const noRay = () => {};

// 在 three 內建材質的 vertex shader 插入呼吸（需要 vertex/instance color 讓 vColor 存在）
// uOn 有給＝switchable（另一個 program，cache key 不同）；沒給時 shader 與以前完全相同
function breathe(mat, uTime, extra, uOn) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = uTime;
    if (uOn) sh.uniforms.uOn = uOn;
    sh.vertexShader = (uOn ? HEAD_SW : HEAD) + sh.vertexShader.replace('#include <color_vertex>', '#include <color_vertex>\n' + (uOn ? BREATHE_SW : BREATHE));
    if (extra) extra(sh);
  };
  mat.customProgramCacheKey = () => 'stringlights' + (extra ? '-glow' : '-bulb') + (uOn ? '-sw' : '');
  return mat;
}

/**
 * @param {{R?: () => number, bulbR?: number, glowSize?: number, wireColor?: number, switchable?: boolean, center?: THREE.Vector3}} opts
 *   R: 亂數函式（0~1）；bulbR: 燈泡半徑（公尺，父物件區域座標）；glowSize: 光暈直徑（公尺）
 *   switchable: 可用 setOn(p) 由 center 往外依序點亮（預設 false；p 預設 1＝全亮）；center: 父物件區域座標（預設原點）
 */
export function createStringLights({ R = Math.random, bulbR = 0.07, glowSize = 0.35, wireColor = 0x15151a, switchable = false, center = null } = {}) {
  const group = new THREE.Group(); group.name = 'string-lights';
  const bulbs = [], wire = [];
  const uTime = { value: 0 };
  const uOn = switchable ? { value: 1 } : null; // 燈泡與光暈共用同一個 uniform 物件

  function addBulb(p, c) {
    bulbs.push({ p: p.clone(), c: c ?? COLORS[(bulbs.length + (R() * 2 | 0)) % COLORS.length], ph: R() * Math.PI * 2 });
  }
  // a→b 的下垂弧線（中間最低 sag），大約每 step 公尺一顆燈泡（兩端不放）
  function addGarland(a, b, sag, step) {
    const cnt = Math.max(3, Math.round(a.distanceTo(b) / step));
    let prev = null;
    for (let i = 0; i <= cnt; i++) {
      const t = i / cnt, p = new THREE.Vector3().lerpVectors(a, b, t); p.y -= sag * 4 * t * (1 - t);
      if (prev) wire.push(prev.x, prev.y, prev.z, p.x, p.y, p.z);
      if (i > 0 && i < cnt) addBulb(p);
      prev = p;
    }
  }

  function build(parent) {
    const n = bulbs.length;
    if (n) {
      // 燈泡：亮色 MeshBasicMaterial，instance color × 呼吸
      const geo = new THREE.SphereGeometry(bulbR, 6, 4);
      const phase = new Float32Array(n), pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
      const bulbM = new THREE.InstancedMesh(geo, breathe(new THREE.MeshBasicMaterial(), uTime, null, uOn), n);
      bulbs.forEach((b, i) => {
        _o.position.copy(b.p); _o.updateMatrix(); bulbM.setMatrixAt(i, _o.matrix);
        _c.setHex(b.c); bulbM.setColorAt(i, _c);
        phase[i] = b.ph; pos.set([b.p.x, b.p.y, b.p.z], i * 3); col.set([_c.r, _c.g, _c.b], i * 3);
      });
      geo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phase, 1));
      // 點亮順序：到 center 的水平距離 ÷ 最大水平距離（近的先亮）＋ ±0.03 抖動，夾在 0～1
      let orders = null;
      if (switchable) {
        const cx = center ? center.x : 0, cz = center ? center.z : 0;
        const d = bulbs.map((b) => Math.hypot(b.p.x - cx, b.p.z - cz)), dMax = Math.max(1e-6, ...d);
        orders = d.map((v) => Math.min(1, Math.max(0, v / dMax + (R() - 0.5) * 0.06)));
        geo.setAttribute('aOrder', new THREE.InstancedBufferAttribute(Float32Array.from(orders), 1));
      }
      bulbM.instanceMatrix.needsUpdate = true; bulbM.instanceColor.needsUpdate = true;
      bulbM.name = 'string-bulbs'; group.add(bulbM);

      // 光暈：instanced billboard 四邊形（js/glow.js；v0.2 起不用 Points，Quest 上 Points 會被切斷），呼吸用同一個 uTime
      const glow = createGlowSprites({ positions: bulbs.map((b) => b.p), colors: bulbs.map((b) => b.c), phases: bulbs.map((b) => b.ph), size: glowSize * 0.8, opacity: 0.75, breathe: true, name: 'string-glow', orders, uOn });
      glow.material.uniforms.uTime = uTime;
      group.add(glow);
    }
    if (wire.length) {
      const wg = new THREE.BufferGeometry(); wg.setAttribute('position', new THREE.Float32BufferAttribute(wire, 3));
      const line = new THREE.LineSegments(wg, new THREE.LineBasicMaterial({ color: wireColor }));
      line.name = 'string-wire'; group.add(line);
    }
    // 燈串不參與任何射線／吸附（不會擋到薑餅屋的裝飾表面）
    for (const ch of group.children) { ch.raycast = noRay; ch.userData.noRaycast = true; }
    group.userData.noRaycast = true;
    if (parent) parent.add(group);
    return group;
  }

  function update(t) { uTime.value = t; }

  // 依序點亮：p 0～1（只有 switchable 有作用；直接設 uniform，不配置物件）
  function setOn(p) { if (uOn) uOn.value = Math.min(1, Math.max(0, +p || 0)); }

  return { addGarland, addBulb, build, update, setOn, group, get on() { return uOn ? uOn.value : 1; }, get count() { return bulbs.length; } };
}
