// 第二關（屋內）：窗框、門、壁爐上方的「發光提示框」。
// 每個框是一張金色虛線圓角框＋小圖示（提示要放什麼）的貼圖，緩慢呼吸；拿著飾品靠近（60 cm 內）就吸附到框的中心並對齊牆面。
// 什麼飾品都可以放進任何框（圖示只是建議）。框放在 house.root 底下（屋子區域座標），所以跟著屋子一起放大。
import * as THREE from 'three';
import { HOUSE, WIN, FLOOR_Y } from './house.js';

const { D, T } = HOUSE, TAU = Math.PI * 2;
const NEAR = 0.6, RAY_NEAR = 0.45;   // 吸附距離（公尺）：手上的飾品離框中心／桌機準心射線離框中心
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _x = new THREE.Vector3(), _y = new THREE.Vector3(), _m = new THREE.Matrix4(), _up = new THREE.Vector3(0, 1, 0);

// 小圖示：用 canvas 畫簡單的形狀（不靠 emoji 字型）
const ICONS = {
  wreath(g) { g.lineWidth = 20; g.strokeStyle = '#3fbf62'; g.beginPath(); g.arc(0, 0, 40, 0, TAU); g.stroke(); ICONS.bow(g, 0, 40, 0.5); },
  bow(g, x = 0, y = 0, s = 1) {
    g.save(); g.translate(x, y); g.scale(s, s); g.fillStyle = '#ff5a5a';
    for (const d of [-1, 1]) { g.beginPath(); g.moveTo(0, 0); g.lineTo(d * 58, -34); g.lineTo(d * 58, 34); g.closePath(); g.fill(); g.beginPath(); g.moveTo(0, 0); g.lineTo(d * 30, 56); g.lineTo(d * 8, 56); g.closePath(); g.fill(); }
    g.fillStyle = '#ffd23a'; g.beginPath(); g.arc(0, 0, 14, 0, TAU); g.fill(); g.restore();
  },
  garland(g) {
    g.lineWidth = 18; g.strokeStyle = '#3fbf62'; g.lineCap = 'round'; g.beginPath(); g.moveTo(-70, -22); g.quadraticCurveTo(0, 50, 70, -22); g.stroke();
    ['#ff5a5a', '#ffd23a', '#6ab8ff', '#ffd23a', '#ff5a5a'].forEach((c, i) => { const u = (i + 0.5) / 5, x = -70 + 140 * u, y = -22 + 72 * 2 * u * (1 - u); g.fillStyle = c; g.beginPath(); g.arc(x, y + 6, 9, 0, TAU); g.fill(); });
  },
  bell(g) {
    g.fillStyle = '#ffd23a'; g.beginPath(); g.moveTo(-48, 34); g.quadraticCurveTo(-30, 20, -30, -14); g.arc(0, -14, 30, Math.PI, 0); g.quadraticCurveTo(30, 20, 48, 34); g.closePath(); g.fill();
    g.beginPath(); g.arc(0, 44, 11, 0, TAU); g.fill(); ICONS.bow(g, 0, -48, 0.35);
  },
  cane(g) {
    g.lineWidth = 22; g.lineCap = 'round'; g.strokeStyle = '#ffffff'; g.beginPath(); g.moveTo(-14, 56); g.lineTo(-14, -24); g.arc(12, -24, 26, Math.PI, 0); g.stroke();
    g.strokeStyle = '#ff5a5a'; g.setLineDash([14, 16]); g.beginPath(); g.moveTo(-14, 56); g.lineTo(-14, -24); g.arc(12, -24, 26, Math.PI, 0); g.stroke(); g.setLineDash([]);
  },
};
function frameTexture(type, w, h) {
  const c = document.createElement('canvas'); c.width = 256; c.height = Math.round(256 * h / w); const g = c.getContext('2d'), W = c.width, H = c.height, r = 34;
  g.fillStyle = 'rgba(255,210,90,0.13)'; g.strokeStyle = '#ffd86a'; g.lineWidth = 9; g.setLineDash([26, 18]); g.lineCap = 'round';
  g.beginPath(); g.moveTo(10 + r, 10); g.arcTo(W - 10, 10, W - 10, H - 10, r); g.arcTo(W - 10, H - 10, 10, H - 10, r); g.arcTo(10, H - 10, 10, 10, r); g.arcTo(10, 10, W - 10, 10, r); g.closePath(); g.fill(); g.stroke();
  g.setLineDash([]); g.translate(W / 2, H / 2); const s = Math.min(1, (H - 50) / 150); g.scale(s, s); g.globalAlpha = 0.85; ICONS[type](g);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export function createLevel2({ house, interior, scale, onFill }) {
  const group = new THREE.Group(); group.name = 'level2-slots'; group.visible = false; house.root.add(group);
  const zi = D / 2 - T, fp = interior.furniture.fireplace, m = 1 / scale;
  // [名稱, 建議的飾品, 屋子區域座標 x, y, z, 法線 nx, nz, 框的寬、高（公尺）]
  const DEFS = [
    ['doorTop', 'garland', 0, 0.385, zi, 0, -1, 1.05, 0.46],
    ['door', 'wreath', 0, 0.19, D / 2 - 0.0005, 0, -1, 0.62, 0.62],
    ['winLTop', 'bow', -WIN.x, 0.392, zi, 0, -1, 0.56, 0.42],
    ['winL', 'bell', -WIN.x, WIN.y, zi - 0.006, 0, -1, 0.56, 0.56],
    ['winRTop', 'bow', WIN.x, 0.392, zi, 0, -1, 0.56, 0.42],
    ['winR', 'wreath', WIN.x, WIN.y, zi - 0.006, 0, -1, 0.56, 0.56],
    ['mantel', 'cane', (fp.x + 0.205) * m, FLOOR_Y + (interior.furniture.mantelY + 0.6) * m, fp.z * m, 1, 0, 0.6, 0.72], // 壁爐架上方（煙囪正面）
  ];
  const texCache = {};
  const slots = DEFS.map(([name, type, x, y, z, nx, nz, w, h], index) => {
    const key = type + w + 'x' + h, tex = texCache[key] || (texCache[key] = frameTexture(type, w, h));
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide, fog: false });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w * m, h * m), mat);
    mesh.position.set(x + nx * 0.004, y, z + nz * 0.004); mesh.rotation.y = Math.atan2(nx, nz); mesh.renderOrder = 3; mesh.name = 'slot-' + name; group.add(mesh);
    return { index, name, type, mesh, mat, local: new THREE.Vector3(x, y, z), nLocal: new THREE.Vector3(nx, 0, nz), filled: false, fade: 0, ph: index * 0.9,
      center: new THREE.Vector3(), normal: new THREE.Vector3(), pos: new THREE.Vector3(), quat: new THREE.Quaternion() };
  });
  let active = false, count = 0;

  // 框的世界座標（屋子放大、搬動之後要重算）
  function refresh() {
    house.root.updateWorldMatrix(true, false);
    for (const s of slots) {
      s.center.copy(s.local).applyMatrix4(house.root.matrixWorld); s.normal.copy(s.nLocal).transformDirection(house.root.matrixWorld);
      _x.crossVectors(_up, s.normal).normalize(); _y.crossVectors(s.normal, _x); s.quat.setFromRotationMatrix(_m.makeBasis(_x, _y, s.normal));
    }
  }

  return {
    slots, group, get total() { return slots.length; }, get filled() { return count; }, get active() { return active; },
    refresh,
    setActive(v) { active = !!v; group.visible = active || slots.some((s) => s.fade > 0); if (active) refresh(); },
    reset() { count = 0; for (const s of slots) { s.filled = false; s.fade = 0; s.mesh.visible = true; s.mesh.scale.setScalar(1); } },
    // decor.js 的 slotSnap：回傳最近的空框（含吸附後的位置 pos、朝向 quat），沒有就 null
    slotSnap(it, hand) {
      if (!active) return null;
      let best = null, bd = Infinity;
      for (const s of slots) {
        if (s.filled) continue; let d;
        if (hand.snapMode === 'ray') { // 桌機：準心射線離框中心的距離
          _a.subVectors(s.center, hand.pos); const t = _a.dot(hand.dir); if (t < 0.2) continue;
          d = _b.copy(hand.dir).multiplyScalar(t).sub(_a).length(); if (d > RAY_NEAR) continue;
        } else { d = it.position.distanceTo(s.center); if (d > NEAR) continue; }
        if (d < bd) { bd = d; best = s; }
      }
      if (best) best.pos.copy(best.center).addScaledVector(best.normal, it.userData.depth);
      return best;
    },
    // decor.js 的 onPlace：貼在框上 → 這個框完成
    onPlace(it, slot) {
      if (!slot || slot.filled) return;
      slot.filled = true; slot.fade = 0.7; count++; it.userData.hintSlot = slot.index;
      if (onFill) onFill(slot, count, slots.length);
    },
    update(dt, t) {
      if (!group.visible) return;
      let any = active;
      for (const s of slots) {
        if (s.filled) { // 完成：框放大一點、淡出
          if (s.fade > 0) { s.fade = Math.max(0, s.fade - dt); const k = s.fade / 0.7; s.mat.opacity = 0.8 * k; s.mesh.scale.setScalar(1 + 0.25 * (1 - k)); any = true; if (s.fade <= 0) s.mesh.visible = false; }
          continue;
        }
        const br = 0.5 + 0.5 * Math.sin(t * TAU / 2.6 + s.ph); // 呼吸週期 2.6 秒
        s.mat.opacity = active ? 0.5 + 0.4 * br : 0; s.mesh.scale.setScalar(1 + 0.04 * br);
      }
      if (!any) group.visible = false;
    },
  };
}
