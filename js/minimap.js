// 小地圖（俯瞰）：canvas 2D 畫薑餅屋（棕色方塊＋紅門方向）、擺飾桌、玩家位置與面向（藍色扇形）、已貼飾品數。
// 桌機：畫面左上角（跳過導引按鈕下方）180×180 的 canvas（DOM，位置在 css #minimap）；VR：同一張 canvas 當貼圖，貼在左手腕上方的小面板。
// 每 0.25 秒重畫一次；貼圖只有在 VR 裡才上傳（不是每幀）。
import * as THREE from 'three';
import { HOUSE } from './house.js';
import { TABLE } from './items.js';

const PX = 256, CX = 0; let SPAN = 5.6, CZ = -0.4, K = PX / SPAN, BIG = 1; // 地圖中心 (CX, CZ)、涵蓋 5.6 m；上方 = -Z（屋子在玩家前方）
const HOUSE_POS = { x: 0, z: -1.1 };
const FONT = "'Noto Sans TC','PingFang TC','Microsoft JhengHei',sans-serif";
const _p = new THREE.Vector3(), _d = new THREE.Vector3();

export function createMinimap({ camera }) {
  const canvas = document.createElement('canvas'); canvas.id = 'minimap'; canvas.width = canvas.height = PX;
  const g = canvas.getContext('2d');
  const host = document.getElementById('hud'); if (host) host.appendChild(canvas);
  const tex = new THREE.CanvasTexture(canvas); tex.colorSpace = THREE.SRGBColorSpace;
  // VR 用的小面板：xr.js 會把它掛到左手控制器上（手腕上方，朝上朝向玩家）
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.13, 0.13), new THREE.MeshBasicMaterial({ map: tex, transparent: true, fog: false, depthTest: false, depthWrite: false }));
  mesh.renderOrder = 21; // v0.2：永遠畫在最上層
  mesh.name = 'minimap'; mesh.position.set(0, 0.075, 0.1); mesh.rotation.x = -Math.PI / 3;
  const X = (x) => (x - CX) * K + PX / 2, Y = (z) => (z - CZ) * K + PX / 2;
  let acc = 1, popT = 0;

  function draw(placed) {
    g.clearRect(0, 0, PX, PX);
    // 底：圓角深色雪地
    g.fillStyle = 'rgba(18,24,52,0.78)'; g.beginPath(); g.roundRect ? g.roundRect(2, 2, PX - 4, PX - 4, 26) : g.rect(2, 2, PX - 4, PX - 4); g.fill();
    g.lineWidth = 4; g.strokeStyle = '#ffe9a8'; g.stroke();
    if (BIG === 1) {
    // 台座（淡色圓）
    g.fillStyle = 'rgba(246,236,216,0.35)'; g.beginPath(); g.arc(X(HOUSE_POS.x), Y(HOUSE_POS.z), HOUSE.PEDESTAL_R * K, 0, Math.PI * 2); g.fill();
    // 擺飾桌（木色、轉向玩家）
    g.save(); g.translate(X(TABLE.x), Y(TABLE.z)); g.rotate(-Math.atan2(-TABLE.x, -TABLE.z));
    g.fillStyle = '#c99a5e'; g.fillRect(-TABLE.hw * K, -TABLE.hd * K, TABLE.hw * 2 * K, TABLE.hd * 2 * K);
    g.fillStyle = '#fff3c4'; for (const tx of TABLE.trayX) { g.beginPath(); g.arc(tx * K, TABLE.trayZ * K, 3.2, 0, Math.PI * 2); g.fill(); }
    g.restore();
    }
    // 薑餅屋：棕色方塊＋白邊；紅門在 +Z 那一面（地圖下方）
    const hw = HOUSE.W / 2 * K * BIG, hd = HOUSE.D / 2 * K * BIG, hx = X(HOUSE_POS.x), hy = Y(HOUSE_POS.z);
    g.fillStyle = '#a8612c'; g.fillRect(hx - hw, hy - hd, hw * 2, hd * 2);
    g.lineWidth = 3; g.strokeStyle = '#fbf8f2'; g.strokeRect(hx - hw, hy - hd, hw * 2, hd * 2);
    g.fillStyle = '#e02b2b'; g.fillRect(hx - 6, hy + hd - 3, 12, 8);
    // 玩家：藍色扇形（面向）＋圓點
    camera.getWorldPosition(_p); camera.getWorldDirection(_d);
    const px = Math.max(10, Math.min(PX - 10, X(_p.x))), py = Math.max(10, Math.min(PX - 10, Y(_p.z))), a = Math.atan2(_d.z, _d.x);
    g.fillStyle = 'rgba(90,170,255,0.45)'; g.beginPath(); g.moveTo(px, py); g.arc(px, py, 46, a - 0.6, a + 0.6); g.closePath(); g.fill();
    g.fillStyle = '#4fb6ff'; g.beginPath(); g.arc(px, py, 7, 0, Math.PI * 2); g.fill(); g.lineWidth = 2.5; g.strokeStyle = '#fff'; g.stroke();
    // 已貼飾品數
    g.fillStyle = '#fff'; const pk = popT > 0 ? 1 + 0.7 * Math.sin(Math.PI * (1 - popT / 0.5)) : 1; // v0.3：貼成功時數字放大彈一下
    g.save(); g.translate(14, 12 + 13); g.scale(pk, pk); g.fillStyle = popT > 0 ? '#ffe36a' : '#fff'; g.font = `800 26px ${FONT}`; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText('⭐ ' + placed, 0, 0); g.restore();
  }

  return {
    canvas, mesh, pop() { popT = 0.5; },
    // 屋子放大後（scale = 6）：地圖範圍拉大、不畫台座和桌子
    setBig(scale) { BIG = scale > 1 ? scale : 1; SPAN = BIG > 1 ? 20 : 5.6; CZ = BIG > 1 ? 1.5 : -0.4; K = PX / SPAN; acc = 1; },
    // 每幀呼叫；內部每 0.25 秒才重畫。inXR 時才上傳貼圖
    update(dt, placed, inXR) {
      if (popT > 0) { popT -= dt; acc = 1; } // 彈跳期間每幀重畫
      acc += dt; if (acc < 0.25) return; acc = 0;
      draw(placed); if (inXR) tex.needsUpdate = true;
    },
  };
}
