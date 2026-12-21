// v0.4 結尾「放煙火」的大按鈕：小圓桌＋桌上一顆紅色圓頂大按鈕（流程在 stage3.js 的 finale 狀態）。
//  外觀：奶油色桌面＋粉紅邊、白色荷葉邊桌巾、木色單腳；按鈕＝亮紅圓頂（直徑 0.34 m、高 0.12 m，頂上白色雪花＋高光，CanvasTexture）、
//   金色粗環（外徑 0.42 m）＋8 顆金色小圓點、桌面前緣金色小蝴蝶結。
//   draw calls：桌子（合併、頂點色）1＋圓頂（可壓下）1＋柔和呼吸光暈 1（glow.js）。三角形約 1,300。
//  三種按法（只用扳機／捏合／手指／滑鼠；握把、A/B/X/Y 不讀）：
//   (a) 射線指著按鈕＋扳機／捏合／桌機點一下 → G.button() 回傳 firebutton.button
//   (b) 追蹤手食指尖從圓頂上方 ≤ 3 cm 往下穿過圓頂（向下速度 > 0.15 m/s）；手把靠近圓頂 < 6 cm 按扳機
//   (c) 作用中 timeout 秒（預設 40）沒人按 → 自動按下；remind 秒（預設 20）再說一次提示
//  每幀不配置新物件。
import * as THREE from 'three';
import { createGlowSprites } from './glow.js';
import { sayId } from './audio.js';

const TOP_Y = 0.75, R = 0.17, DOME_H = 0.12, DOME_Y = TOP_Y + 0.006, PRESS_D = 0.05, DOWN_SEC = 0.12, UP_SEC = 0.28;
const POKE_ABOVE = 0.03, POKE_V = 0.15, POKE_REARM = 0.06, PAD_R = 0.06;
const _v = new THREE.Vector3(), _c = new THREE.Color();

// 好幾個幾何（各自一個顏色函式）合併成一個非索引、帶頂點色的 BufferGeometry（v0.3 拉桿的做法）
function merge(parts) {
  const P = [], N = [], C = [];
  for (const { geo, colorOf, matrix } of parts) {
    if (matrix) geo.applyMatrix4(matrix);
    const g = geo.index ? geo.toNonIndexed() : geo, p = g.attributes.position.array, n = g.attributes.normal.array;
    for (let i = 0; i < p.length; i += 9) {
      _c.set(colorOf((p[i] + p[i + 3] + p[i + 6]) / 3, (p[i + 1] + p[i + 4] + p[i + 7]) / 3, (p[i + 2] + p[i + 5] + p[i + 8]) / 3));
      for (let k = 0; k < 9; k++) { P.push(p[i + k]); N.push(n[i + k]); }
      for (let k = 0; k < 3; k++) C.push(_c.r, _c.g, _c.b);
    }
    if (g !== geo) g.dispose(); geo.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); out.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); out.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  out.computeBoundingSphere(); return out;
}
const M = (x, y, z) => new THREE.Matrix4().makeTranslation(x, y, z);

// 圓頂貼圖：亮紅底＋遠側左上的柔和高光＋正中央白色雪花（從上往下投影，所以雪花在圓頂頂面）
function domeTexture() {
  const S = 256, c = document.createElement('canvas'); c.width = c.height = S; const g = c.getContext('2d');
  g.fillStyle = '#e0262b'; g.fillRect(0, 0, S, S);
  const hl = g.createRadialGradient(S * 0.36, S * 0.3, 2, S * 0.36, S * 0.3, S * 0.2);
  hl.addColorStop(0, 'rgba(255,235,235,0.85)'); hl.addColorStop(1, 'rgba(255,200,200,0)'); g.fillStyle = hl; g.fillRect(0, 0, S, S);
  g.strokeStyle = '#ffffff'; g.lineCap = 'round'; g.translate(S / 2, S / 2);
  for (let i = 0; i < 6; i++) { // 六支主枝＋每支兩對小枝
    g.save(); g.rotate(i * Math.PI / 3); g.lineWidth = 9;
    g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -62); g.stroke(); g.lineWidth = 7;
    for (const [y, l] of [[-28, 17], [-46, 13]]) { g.beginPath(); g.moveTo(0, y); g.lineTo(-l, y - l); g.moveTo(0, y); g.lineTo(l, y - l); g.stroke(); }
    g.restore();
  }
  g.fillStyle = '#ffffff'; g.beginPath(); g.arc(0, 0, 9, 0, Math.PI * 2); g.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}

/** createFireButton({ scene, camera, input, sfx, timeout, remind }) → { group, button, setActive, placeFor, update, debugPress, pressed, active }
 *  整張桌子在 scene 裡（不是 rig）；本地 +Z 朝向玩家。 */
export function createFireButton({ scene, camera, input, sfx, timeout = 40, remind = 20 }) {
  const group = new THREE.Group(); group.name = 'firebutton'; group.visible = false;
  const CREAM = 0xfff1d6, PINK = 0xff8fb8, WHITE = 0xffffff, WOOD = 0x9a6438, GOLD = 0xf3c04a;
  const table = new THREE.Mesh(merge([
    { geo: new THREE.CylinderGeometry(0.35, 0.35, 0.04, 24, 1), matrix: M(0, TOP_Y - 0.02, 0), colorOf: () => CREAM },             // 桌面
    { geo: new THREE.TorusGeometry(0.35, 0.016, 4, 24), matrix: new THREE.Matrix4().makeRotationX(Math.PI / 2).setPosition(0, TOP_Y - 0.004, 0), colorOf: () => PINK }, // 粉紅邊
    { geo: new THREE.CylinderGeometry(0.352, 0.37, 0.1, 24, 1, true), matrix: M(0, TOP_Y - 0.09, 0), colorOf: () => CREAM },       // 桌巾
    { geo: new THREE.TorusGeometry(0.37, 0.022, 3, 24), matrix: new THREE.Matrix4().makeRotationX(Math.PI / 2).setPosition(0, TOP_Y - 0.14, 0), colorOf: () => WHITE }, // 荷葉邊
    { geo: new THREE.CylinderGeometry(0.035, 0.045, TOP_Y - 0.06, 8, 1, true), matrix: M(0, (TOP_Y - 0.06) / 2, 0), colorOf: () => WOOD }, // 單腳
    { geo: new THREE.CylinderGeometry(0.16, 0.2, 0.035, 12, 1), matrix: M(0, 0.0175, 0), colorOf: () => WOOD },                    // 底座
    { geo: new THREE.TorusGeometry(0.19, 0.022, 5, 20), matrix: new THREE.Matrix4().makeRotationX(Math.PI / 2).setPosition(0, TOP_Y + 0.012, 0), colorOf: () => GOLD }, // 金色粗環
    ...Array.from({ length: 8 }, (_, i) => ({ geo: new THREE.SphereGeometry(0.011, 6, 3), matrix: M(Math.cos(i * Math.PI / 4) * 0.19, TOP_Y + 0.034, Math.sin(i * Math.PI / 4) * 0.19), colorOf: () => 0xfff0b0 })),
    // 前緣蝴蝶結：兩個扁圓的耳朵＋中間結＋兩條短尾巴
    { geo: new THREE.SphereGeometry(1, 6, 4), matrix: new THREE.Matrix4().compose(_v.set(-0.042, TOP_Y - 0.035, 0.375), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, 0.35)), new THREE.Vector3(0.045, 0.028, 0.014)), colorOf: () => GOLD },
    { geo: new THREE.SphereGeometry(1, 6, 4), matrix: new THREE.Matrix4().compose(_v.set(0.042, TOP_Y - 0.035, 0.375), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, -0.35)), new THREE.Vector3(0.045, 0.028, 0.014)), colorOf: () => GOLD },
    { geo: new THREE.SphereGeometry(0.017, 6, 4), matrix: M(0, TOP_Y - 0.035, 0.38), colorOf: () => 0xffd870 },
    { geo: new THREE.BoxGeometry(0.018, 0.07, 0.006), matrix: new THREE.Matrix4().makeRotationZ(0.3).setPosition(-0.015, TOP_Y - 0.075, 0.38), colorOf: () => GOLD },
    { geo: new THREE.BoxGeometry(0.018, 0.07, 0.006), matrix: new THREE.Matrix4().makeRotationZ(-0.3).setPosition(0.015, TOP_Y - 0.075, 0.38), colorOf: () => GOLD },
  ]), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0, emissive: 0x1a1008 }));
  table.name = 'firebutton-table'; table.raycast = () => {}; group.add(table);
  // 圓頂：上半球壓扁成高 0.12 m；UV 從上往下投影（貼圖的雪花落在頂面）
  const dg = new THREE.SphereGeometry(R, 24, 7, 0, Math.PI * 2, 0, Math.PI / 2); dg.scale(1, DOME_H / R, 1);
  { const p = dg.attributes.position, uv = dg.attributes.uv; for (let i = 0; i < p.count; i++) uv.setXY(i, 0.5 + p.getX(i) / (2 * R), 0.5 - p.getZ(i) / (2 * R)); uv.needsUpdate = true; }
  const tex = domeTexture();
  const domeMat = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.22, roughness: 0.32, metalness: 0 });
  const dome = new THREE.Mesh(dg, domeMat); dome.name = 'firebutton-dome'; dome.position.y = DOME_Y; dome.raycast = () => {}; group.add(dome);
  // 柔和呼吸的紅金光暈（glow.js 週期 3.6 秒，不閃）
  const glow = createGlowSprites({ positions: [[0, TOP_Y + 0.1, 0]], colors: 0xff7a50, size: 0.7, opacity: 0.5, breathe: true, name: 'firebutton-glow' });
  group.add(glow);
  // 射線碰撞：比按鈕大一圈的不可見圓柱
  const hit = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.26, 12, 1), new THREE.MeshBasicMaterial({ visible: false }));
  hit.position.y = TOP_Y + 0.07; hit.name = 'firebutton-hit'; group.add(hit);
  scene.add(group);

  let active = false, pressed = false, pressT = -1, idle = 0, said = false, reminded = false, hoverRay = false, hover = 0, glowK = 1, armed = true, prevY = NaN;
  const domeTopLocal = () => dome.position.y + DOME_H; // 圓頂最高點（本地 y，含壓下位移）
  function press() {
    if (!active || pressed) return false;
    pressed = true; pressT = 0; armed = false;
    try { sfx.click(); if (sfx.bigButton) sfx.bigButton(); } catch (_) { /* 沒聲音也沒關係 */ }
    return true;
  }
  const button = { mesh: hit, desktop: true, click() { press(); }, setHover(v) { hoverRay = !!v; } };
  // (b) 手指戳／手把戳：在本地座標判斷（桌子只有 yaw 旋轉、沒有縮放）
  function probe(dt) {
    if (!input || pressed) return false;
    const top = domeTopLocal(); let near = false, poke = false, minD = 9;
    for (const s of input.sources) {
      if (!s.active || (s.kind !== 'hand' && s.kind !== 'pad')) continue;
      if (s.kind === 'hand') {
        group.worldToLocal(_v.copy(s.tip)); const rh = Math.hypot(_v.x, _v.z), d = Math.hypot(rh, Math.max(0, _v.y - top));
        minD = Math.min(minD, d); if (d < 0.12) near = true;
        if (armed && rh <= R + 0.02 && Number.isFinite(prevY) && dt > 0) {
          const vy = (prevY - _v.y) / dt; // 向下為正
          if (prevY <= top + POKE_ABOVE && prevY >= top - 0.01 && _v.y < top && vy > POKE_V) poke = true;
        }
        prevY = rh <= R + 0.05 ? _v.y : NaN;
      } else {
        group.worldToLocal(_v.copy(s.hand.pos)); const d = Math.hypot(_v.x, _v.y - top, _v.z);
        minD = Math.min(minD, d); if (d < 0.12) near = true; if (d < PAD_R && s.primary && armed) poke = true;
      }
    }
    if (!armed && minD > POKE_REARM) armed = true; // 同一次碰觸：要先離開 6 cm 以上才能再觸發
    if (poke) press();
    return near;
  }

  return {
    group, button,
    get active() { return active; }, get pressed() { return pressed; },
    setActive(v) {
      active = !!v; group.visible = active; pressed = false; pressT = -1; idle = 0; said = false; reminded = false; hoverRay = false; hover = 0; glowK = 1; armed = true; prevY = NaN;
      dome.position.y = DOME_Y; domeMat.emissiveIntensity = 0.22; glow.setOpacity(0.5);
    },
    place(pos, yaw) { group.position.copy(pos); group.rotation.set(0, yaw, 0); group.updateMatrixWorld(true); },
    // 用頭的位置與水平朝向（yaw：0 = 朝 -Z）擺：前方 1.0 m、偏右 0.55 m、放在地面（groundY），桌面朝向玩家
    placeFor(head, headYaw, groundY = 0) {
      const fx = -Math.sin(headYaw), fz = -Math.cos(headYaw), rx = Math.cos(headYaw), rz = -Math.sin(headYaw);
      const x = head.x + fx * 1.0 + rx * 0.55, z = head.z + fz * 1.0 + rz * 0.55;
      this.place(_v.set(x, groundY, z), Math.atan2(head.x - x, head.z - z));
    },
    debugPress() { return press(); },
    update(dt, t) {
      if (!active) return;
      glow.userData.uTime.value = t;
      if (!pressed) {
        idle += dt;
        if (!said && idle >= 0.6) { said = true; sayId('press_button', { hint: false }).catch(() => {}); } // manifest 沒有這個 id 就安靜略過
        if (!reminded && idle >= remind) { reminded = true; sayId('press_button', { hint: false }).catch(() => {}); }
        if (idle >= timeout) press();
      }
      const near = probe(dt);
      if (pressT >= 0) { // 按下動畫：0.12 秒壓下 0.05 m → 彈回
        pressT += dt; const k = pressT < DOWN_SEC ? pressT / DOWN_SEC : Math.max(0, 1 - (pressT - DOWN_SEC) / UP_SEC);
        dome.position.y = DOME_Y - PRESS_D * Math.sin(k * Math.PI / 2); if (pressT >= DOWN_SEC + UP_SEC) { pressT = -1; dome.position.y = DOME_Y; }
      }
      // hover（射線指著或手靠近）：圓頂變亮、光暈變強；按下之後光暈慢慢淡掉
      const h = !pressed && (hoverRay || near) ? 1 : 0;
      hover += (h - hover) * Math.min(1, dt * 10); glowK += ((pressed ? 0 : 1) - glowK) * Math.min(1, dt * 2);
      domeMat.emissiveIntensity = 0.22 + 0.45 * hover; glow.setOpacity((0.5 + 0.35 * hover) * glowK);
    },
  };
}
