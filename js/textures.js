// 所有貼圖都用 canvas 程式產生（完全離線，沒有任何圖片檔）。
import * as THREE from 'three';

// 可重現的亂數（小鎮每次長一樣）
export function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const mkCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
function toTex(c, { repeat = false } = {}) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// 薑餅牆：暖棕色＋細小斑點＋邊緣稍深（烘焙感）
export function gingerbreadTexture() {
  const S = 512, c = mkCanvas(S, S), g = c.getContext('2d'), r = rng(7);
  const bg = g.createLinearGradient(0, 0, S, S); bg.addColorStop(0, '#b9753a'); bg.addColorStop(1, '#a5622e');
  g.fillStyle = bg; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 900; i++) { // 細小斑點（深淺都有）
    g.fillStyle = r() < 0.55 ? 'rgba(90,45,15,' + (0.15 + r() * 0.25) + ')' : 'rgba(235,170,100,' + (0.12 + r() * 0.2) + ')';
    g.beginPath(); g.arc(r() * S, r() * S, 0.8 + r() * 2.4, 0, 7); g.fill();
  }
  const e = g.createRadialGradient(S / 2, S / 2, S * 0.36, S / 2, S / 2, S * 0.78); // 邊緣烤深一點
  e.addColorStop(0, 'rgba(80,35,10,0)'); e.addColorStop(1, 'rgba(80,35,10,0.35)');
  g.fillStyle = e; g.fillRect(0, 0, S, S);
  return toTex(c, { repeat: true });
}

// 薄荷糖圓片：紅白漩渦
export function mintTexture() {
  const S = 256, c = mkCanvas(S, S), g = c.getContext('2d'), img = g.createImageData(S, S), d = img.data;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const dx = (x + 0.5) / S - 0.5, dy = (y + 0.5) / S - 0.5, rr = Math.hypot(dx, dy) * 2, a = Math.atan2(dy, dx);
    const k = (((a / (Math.PI * 2)) * 8 + rr * 2.2) % 1 + 1) % 1, red = k < 0.5;
    const R = red ? 214 : 255, G = red ? 40 : 250, B = red ? 48 : 245;
    const i = (y * S + x) * 4, hl = Math.max(0, 1 - Math.hypot(dx + 0.18, dy + 0.2) * 5) * 55; // 一點亮面
    d[i] = Math.min(255, R + hl); d[i + 1] = Math.min(255, G + hl); d[i + 2] = Math.min(255, B + hl); d[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return toTex(c);
}

// 拐杖糖斜紋（可重複貼）。u/v 重複次數由呼叫者決定
export function candyTexture(repU = 1, repV = 1) {
  const S = 128, c = mkCanvas(S, S), g = c.getContext('2d'), img = g.createImageData(S, S), d = img.data;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const k = (((x + y) / S) * 2) % 2; // 0..2，週期可無縫重複
    const m = k < 1 ? k : 2 - k;       // 三角波
    const t = Math.min(1, Math.max(0, (m - 0.42) / 0.16)); // 邊緣柔化
    const i = (y * S + x) * 4;
    d[i] = 214 + 41 * t; d[i + 1] = 40 + 210 * t; d[i + 2] = 48 + 197 * t; d[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = toTex(c, { repeat: true }); t.repeat.set(repU, repV); return t;
}

export function woodTexture() {
  const W = 512, H = 256, c = mkCanvas(W, H), g = c.getContext('2d'), r = rng(21);
  g.fillStyle = '#9a6a3c'; g.fillRect(0, 0, W, H);
  for (let p = 0; p < 4; p++) { // 四片木板
    const y0 = p * H / 4; g.fillStyle = `hsl(28,${40 + r() * 15}%,${36 + r() * 10}%)`; g.fillRect(0, y0, W, H / 4);
    for (let i = 0; i < 26; i++) {
      g.strokeStyle = `rgba(60,30,10,${0.08 + r() * 0.14})`; g.lineWidth = 0.8 + r() * 1.6; g.beginPath();
      const yy = y0 + r() * H / 4, a = r() * 5, f = 0.01 + r() * 0.02;
      for (let x = 0; x <= W; x += 16) g.lineTo(x, yy + Math.sin(x * f + a) * 3);
      g.stroke();
    }
    g.fillStyle = 'rgba(40,20,5,0.55)'; g.fillRect(0, y0, W, 2);
  }
  return toTex(c, { repeat: true });
}

// 屋內暖木牆：橫向木板＋下緣深色直向護牆板（含頂飾條與踢腳板）。
// 一張貼圖 V 方向涵蓋「地板 → 屋脊」整個高度（不重複），U 方向可無縫重複。
// opts.wainscot：護牆板佔高度比例（canvas 底部）；opts.planks：上方橫板片數；opts.boards：護牆板每格直板數。
export function wallPlankTexture({ wainscot = 0.163, planks = 27, boards = 6, seed = 41 } = {}) {
  const W = 512, H = 1024, c = mkCanvas(W, H), g = c.getContext('2d'), r = rng(seed);
  const lerp = (a, b, t) => Math.round(a + (b - a) * t);
  const plankCol = (t) => `rgb(${lerp(168, 201, t)},${lerp(104, 138, t)},${lerp(58, 78, t)})`; // #a8683a ~ #c98a4e
  const grain = (x0, y0, w, h, n, alpha, vertical) => { // 木紋：週期整除貼圖寬度，可無縫重複
    for (let i = 0; i < n; i++) {
      g.strokeStyle = `rgba(80,38,12,${alpha * (0.5 + r())})`; g.lineWidth = 0.6 + r() * 1.2; g.beginPath();
      const k = (1 + Math.floor(r() * 3)) * Math.PI * 2 / (vertical ? H : W), ph = r() * 6.28, amp = 0.4 + r() * 1.4;
      if (vertical) { const xx = x0 + 3 + r() * (w - 6); for (let y = y0; y <= y0 + h; y += 8) g.lineTo(xx + Math.sin(y * k + ph) * amp, y); }
      else { const yy = y0 + 2 + r() * (h - 4); for (let x = 0; x <= W; x += 8) g.lineTo(x, yy + Math.sin(x * k + ph) * amp); }
      g.stroke();
    }
  };
  const wsH = Math.round(H * wainscot), topH = H - wsH, ph = topH / Math.max(1, planks);
  // 上方：橫向木板
  for (let p = 0; p < planks; p++) {
    const y0 = p * ph; g.fillStyle = plankCol(r()); g.fillRect(0, y0, W, ph + 1);
    grain(0, y0, W, ph, 5, 0.09, false);
    if (r() < 0.3) { g.fillStyle = `rgba(90,45,15,${0.15 + r() * 0.12})`; g.beginPath(); g.ellipse(r() * W, y0 + ph / 2, 3 + r() * 3, 1.5 + r(), 0, 0, 7); g.fill(); } // 節疤
    for (let j = 0, n = r() < 0.6 ? 1 : 2; j < n; j++) { const x = Math.floor(r() * W); g.fillStyle = 'rgba(55,25,8,0.6)'; g.fillRect(x, y0, 2, ph); } // 板端接縫
    g.fillStyle = 'rgba(0,0,0,0.08)'; g.fillRect(0, y0 + ph - 4, W, 4);   // 板下緣柔和陰影
    g.fillStyle = 'rgba(55,25,8,0.75)'; g.fillRect(0, y0, W, 2);            // 板縫
    g.fillStyle = 'rgba(255,215,160,0.35)'; g.fillRect(0, y0 + 2, W, 1);    // 縫旁亮邊
  }
  if (wsH > 0) { // 下方：深色直向護牆板
    const bw = W / boards;
    for (let b = 0; b < boards; b++) {
      const x0 = b * bw, t = r(); g.fillStyle = `rgb(${lerp(112, 132, t)},${lerp(62, 78, t)},${lerp(32, 42, t)})`; g.fillRect(x0, topH, bw + 1, wsH);
      grain(x0, topH, bw, wsH, 4, 0.12, true);
      g.fillStyle = 'rgba(40,18,5,0.8)'; g.fillRect(x0, topH, 2, wsH);
      g.fillStyle = 'rgba(255,200,140,0.22)'; g.fillRect(x0 + 2, topH, 1, wsH);
    }
    const cap = Math.max(6, Math.round(wsH * 0.07)), base = Math.max(8, Math.round(wsH * 0.11));
    g.fillStyle = '#5c3218'; g.fillRect(0, topH, W, cap);                                  // 頂飾條
    g.fillStyle = 'rgba(255,205,150,0.35)'; g.fillRect(0, topH + 1, W, 2);
    g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(0, topH + cap, W, 3);
    g.fillStyle = '#4e2a14'; g.fillRect(0, H - base, W, base);                            // 踢腳板
    g.fillStyle = 'rgba(255,205,150,0.25)'; g.fillRect(0, H - base, W, 2);
  }
  const t = toTex(c, { repeat: true }); t.anisotropy = 8; return t;
}

// 屋內地板：較深暖棕長條木地板（橫向長板、錯縫接頭），水平垂直皆可無縫重複。一格 1.6 m、8 片板（每片約 0.2 m）。
export const FLOOR_TILE = 1.6;
export function floorPlankTexture() {
  const S = 512, N = 8, P = S / N, c = mkCanvas(S, S), g = c.getContext('2d'), r = rng(57);
  for (let p = 0; p < N; p++) {
    const y0 = p * P, h = 24 + r() * 6, s = 44 + r() * 14, l = 25 + r() * 8;
    g.fillStyle = `hsl(${h},${s}%,${l}%)`; g.fillRect(0, y0, S, P);
    for (let i = 0; i < 9; i++) {
      g.strokeStyle = `rgba(35,15,4,${0.08 + r() * 0.14})`; g.lineWidth = 0.7 + r() * 1.5; g.beginPath();
      const yy = y0 + 3 + r() * (P - 6), k = (1 + Math.floor(r() * 3)) * Math.PI * 2 / S, ph = r() * 6.28, amp = 0.5 + r() * 1.6;
      for (let x = 0; x <= S; x += 8) g.lineTo(x, yy + Math.sin(x * k + ph) * amp); g.stroke();
    }
    const j = Math.floor(((p * 0.37) % 1) * S + r() * 40) % S; // 錯縫接頭
    g.fillStyle = 'rgba(20,8,2,0.75)'; g.fillRect(j, y0, 2, P);
    g.fillStyle = 'rgba(255,190,120,0.12)'; g.fillRect(j + 2, y0, 1, P);
    if (r() < 0.4) { g.fillStyle = `rgba(30,12,3,${0.2 + r() * 0.15})`; g.beginPath(); g.ellipse(r() * S, y0 + P / 2, 4 + r() * 4, 2 + r() * 1.5, 0, 0, 7); g.fill(); }
    g.fillStyle = 'rgba(0,0,0,0.12)'; g.fillRect(0, y0 + P - 5, S, 5);
    g.fillStyle = 'rgba(18,7,2,0.85)'; g.fillRect(0, y0, S, 2);
    g.fillStyle = 'rgba(255,190,120,0.18)'; g.fillRect(0, y0 + 2, S, 1);
  }
  const t = toTex(c, { repeat: true }); t.anisotropy = 8; return t;
}

// 直向木板（瑞典木屋外牆）：白底灰階，顏色交給 instanceColor（法倫紅/黃）。
// 256px 內 8 片板、一格代表 1.44 m（每片約 0.18 m）；水平、垂直都可無縫重複。
export const PLANK_TILE = 1.44;
export function plankTexture() {
  const S = 256, N = 8, P = S / N, c = mkCanvas(S, S), g = c.getContext('2d'), r = rng(31);
  for (let p = 0; p < N; p++) {
    const x0 = p * P, v = Math.round(226 + r() * 29);
    g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(x0, 0, P, S);
    for (let i = 0; i < 7; i++) { // 淡木紋：沿板子方向的細波浪線（週期整除 S，垂直可重複）
      g.strokeStyle = `rgba(80,80,80,${0.05 + r() * 0.08})`; g.lineWidth = 0.6 + r();
      const xx = x0 + 5 + r() * (P - 10), amp = 0.5 + r() * 1.3, k = (1 + Math.floor(r() * 3)) * Math.PI * 2 / S, ph = r() * 6.28;
      g.beginPath(); for (let y = 0; y <= S; y += 8) g.lineTo(xx + Math.sin(y * k + ph) * amp, y); g.stroke();
    }
    if (r() < 0.35) { // 小節疤
      g.fillStyle = `rgba(70,70,70,${0.12 + r() * 0.1})`; g.beginPath();
      g.ellipse(x0 + P / 2 + (r() - 0.5) * 10, 20 + r() * (S - 40), 1.6 + r() * 1.4, 3 + r() * 3, 0, 0, 7); g.fill();
    }
    g.fillStyle = 'rgba(0,0,0,0.07)'; g.fillRect(x0 + P - 5, 0, 5, S);         // 板邊柔和陰影
    g.fillStyle = 'rgba(60,60,60,0.8)'; g.fillRect(x0, 0, 2, S);                // 板縫
    g.fillStyle = 'rgba(255,255,255,0.55)'; g.fillRect(x0 + 2, 0, 1, S);        // 縫旁亮邊
  }
  return toTex(c, { repeat: true });
}

// 窗戶暖光：白色窗框＋十字窗格（搭配 MeshBasicMaterial 當發光窗）
export function windowTexture() {
  const S = 128, c = mkCanvas(S, S), g = c.getContext('2d');
  const bg = g.createRadialGradient(S / 2, S / 2, 4, S / 2, S / 2, S * 0.7); bg.addColorStop(0, '#fff0b8'); bg.addColorStop(1, '#ffb43c');
  g.fillStyle = bg; g.fillRect(0, 0, S, S);
  g.fillStyle = '#f6f1e6'; g.fillRect(0, 0, S, 11); g.fillRect(0, S - 11, S, 11); g.fillRect(0, 0, 11, S); g.fillRect(S - 11, 0, 11, S);
  g.fillRect(S / 2 - 4, 0, 8, S); g.fillRect(0, S / 2 - 4, S, 8);
  return toTex(c);
}

// 柔邊圓點：雪花與光暈共用
export function softDotTexture() {
  const S = 64, c = mkCanvas(S, S), g = c.getContext('2d');
  const gr = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,0.7)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, S, S);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

// 夜空：漸層＋星星（v0.2 拿掉月亮）（等距圓柱貼圖，用在天空球內側）
export function skyTexture() {
  const W = 1024, H = 512, c = mkCanvas(W, H), g = c.getContext('2d'), r = rng(99);
  const gr = g.createLinearGradient(0, 0, 0, H);
  gr.addColorStop(0, '#1c2050'); gr.addColorStop(0.22, '#2a2f6b'); gr.addColorStop(0.38, '#4a4590'); gr.addColorStop(0.46, '#6b5aa8'); gr.addColorStop(0.5, '#d9a3c8'); gr.addColorStop(0.53, '#f0c6a8'); gr.addColorStop(0.6, '#8a7ab0'); gr.addColorStop(1, '#5a5a98'); // 藍紫黃昏
  g.fillStyle = gr; g.fillRect(0, 0, W, H);
  for (let i = 0; i < 140; i++) {
    const y = H * (0.1 + r() * 0.24), a = (0.3 + r() * 0.6) * (1 - y / (H * 0.4)); // 頂端 10% 不放星星：天頂收束點會把星星拉成放射狀亮線
    g.fillStyle = `rgba(255,248,225,${a})`; g.beginPath(); g.arc(r() * W, y, 0.6 + r() * 1.3, 0, 7); g.fill();
  }
  // v0.2：拿掉月亮。等距圓柱貼圖在天空球高緯度會被橫向拉長，月亮（y=0.17H，仰角約 59°）在 VR 抬頭時變成一團突兀的亮白長條
  return toTex(c);
}

// 雪地：夜晚藍白色雪＋「烘焙」陰影（房子、街燈下較暗）＋街燈暖色光暈。
// shadows: [{x,z,w,d,rot}]，glows: [{x,z,r,a}]，單位是公尺；size 是地面邊長
export function snowGroundTexture(size, shadows, glows) {
  const R = 1024, c = mkCanvas(R, R), g = c.getContext('2d'), r = rng(5);
  g.fillStyle = '#b9c8e6'; g.fillRect(0, 0, R, R);
  const px = (v) => (v / size + 0.5) * R, pm = R / size;
  for (let i = 0; i < 3500; i++) { // 雪面細碎的深淺
    g.fillStyle = r() < 0.5 ? 'rgba(255,255,255,0.10)' : 'rgba(120,140,190,0.10)';
    g.beginPath(); g.arc(r() * R, r() * R, 1 + r() * 3, 0, 7); g.fill();
  }
  for (const s of shadows) { // 柔和陰影：旋轉的橢圓徑向漸層
    g.save(); g.translate(px(s.x), px(s.z)); g.rotate(s.rot || 0);
    const rx = s.w * 0.5 * pm * 1.5, ry = s.d * 0.5 * pm * 1.5;
    g.scale(rx, ry); const gr = g.createRadialGradient(0, 0, 0.25, 0, 0, 1);
    gr.addColorStop(0, 'rgba(25,35,75,0.62)'); gr.addColorStop(0.55, 'rgba(25,35,75,0.35)'); gr.addColorStop(1, 'rgba(25,35,75,0)');
    g.fillStyle = gr; g.beginPath(); g.arc(0, 0, 1, 0, 7); g.fill(); g.restore();
  }
  g.globalCompositeOperation = 'screen';
  for (const l of glows) { // 暖色光暈
    const gr = g.createRadialGradient(px(l.x), px(l.z), 0, px(l.x), px(l.z), l.r * pm);
    gr.addColorStop(0, `rgba(255,190,100,${l.a ?? 0.6})`); gr.addColorStop(0.5, `rgba(255,160,70,${(l.a ?? 0.6) * 0.35})`); gr.addColorStop(1, 'rgba(255,150,60,0)');
    g.fillStyle = gr; g.beginPath(); g.arc(px(l.x), px(l.z), l.r * pm, 0, 7); g.fill();
  }
  const t = toTex(c); t.anisotropy = 8; return t;
}
