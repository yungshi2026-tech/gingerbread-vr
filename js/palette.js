// 快捷欄：第 1 排＝大圖示工具列（✋拿 🖌畫 🎯射 🧽擦＋↩ 復原＋✅ 完成＝把空中畫的筆畫組成物件；🎯 只有第二關能用），第 2 排＝糖霜顏色，第 3 排＝目前關卡的飾品。
// 桌機：畫面左下角的 DOM 面板（角落小數字＝快捷鍵：工具 1/2/3/4、飾品 5~9）。
// VR：同一份格子畫在 canvas 貼圖上，xr.js 把 mesh 掛在左手腕；另一隻手射線＋扳機（或食指尖直接點）選擇（cellAt(uv)）。工具格在面板上約 5.2 cm 見方。
// 格子索引（select(i) / __gb.paletteSelect(i)）維持舊的順序：0 拿取、1 糖霜筆、2.. 顏色、之後是飾品，最後才是新增的 射、擦、復原、我畫好了、⚙️
// （用 indexOf('shoot'|'eraser'|'undo'|'finish'|'gear'|'color0'|飾品種類) 查索引）。真正的動作由 onSelect(cell, i) 決定（main.js）。
// v0.3 第 14 項：✅「我畫好了」（只有第一關／第二關能按，其他時候變灰 setFinish）；最底下一條窄帶的左下角放小齒輪 ⚙️（大人選單），離主要按鈕遠一點。
import * as THREE from 'three';
import { ITEM_NAMES2 } from './items2.js';

const FONT = "'Noto Sans TC','PingFang TC','Microsoft JhengHei',sans-serif";
const NAMES = { star: '星星', candy: '糖果', cane: '拐杖糖', tree: '聖誕樹', light: '小燈泡', ball: '吊球', gingerman: '薑餅人', ...ITEM_NAMES2 };
const EMOJI = { stocking: '🧦', gift: '🎁', ball: '🔴', gingerman: '🍪', star: '⭐', candy: '🍬', tree: '🎄', light: '💡', bow: '🎀', bell: '🔔', garland: '🌿' };
const ITEM_KEYS = ['5', '6', '7', '8', '9', '0', ',']; // 第一關 7 種飾品
const TOOL = { grab: ['✋', '拿', '1', '拿取'], pen: ['🖌', '畫', '2', '糖霜筆'], shoot: ['🎯', '射', '3', '射飾品'], eraser: ['🧽', '擦', '4', '橡皮擦'] };
const mkTool = (tool) => ({ kind: 'tool', tool, icon: TOOL[tool][0], label: TOOL[tool][1], key: TOOL[tool][2], x: 0, y: 0, s: 0 });

// 飾品小圖（64 px canvas，快取）：有合適 emoji 就用 emoji，花圈和拐杖糖自己畫
const iconCache = new Map();
function itemIcon(type) {
  if (iconCache.has(type)) return iconCache.get(type);
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
  if (type === 'wreath') {
    g.lineWidth = 13; g.strokeStyle = '#2f8a3e'; g.beginPath(); g.arc(32, 34, 20, 0, Math.PI * 2); g.stroke();
    g.fillStyle = '#e53935'; for (let k = 0; k < 6; k++) { const a = k * Math.PI / 3 + 0.3; g.beginPath(); g.arc(32 + Math.cos(a) * 20, 34 + Math.sin(a) * 20, 3.5, 0, Math.PI * 2); g.fill(); }
    g.fillStyle = '#d81b2a'; g.beginPath(); g.moveTo(32, 14); g.lineTo(20, 6); g.lineTo(20, 22); g.closePath(); g.moveTo(32, 14); g.lineTo(44, 6); g.lineTo(44, 22); g.closePath(); g.fill();
  } else if (type === 'cane') {
    const path = () => { g.beginPath(); g.moveTo(26, 58); g.lineTo(26, 22); g.arc(36, 22, 10, Math.PI, 0); g.lineTo(46, 30); };
    g.lineCap = 'round'; g.lineWidth = 11; g.strokeStyle = '#fbf8f2'; path(); g.stroke();
    g.setLineDash([6, 6]); g.lineCap = 'butt'; g.strokeStyle = '#e02b2b'; path(); g.stroke(); g.setLineDash([]);
  } else {
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `48px ${FONT}`;
    g.fillStyle = '#fff'; g.fillText(EMOJI[type] || (NAMES[type] || type).slice(0, 1), 32, 36);
  }
  const url = c.toDataURL(); const ic = { c, url }; iconCache.set(type, ic); return ic;
}
function rrect(g, x, y, w, h, r) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}

export function createPalette({ colors, colorNames = [], onSelect = () => {} }) {
  const NC = colors.length, N1 = 2 + NC;
  // 版面（canvas 像素）：大格 BIG、小格 CELL；每一排置中
  const CELL = 96, BIG = 176, GAP = 12, PAD = 16, GEAR = Math.round(BIG * 0.4), GEAR_GAP = 28; // ⚙️ 約大格的 0.4 倍，放在飾品排下方的窄帶
  const rowW = (n, s) => n * s + (n - 1) * GAP, CW = PAD * 2 + Math.max(rowW(6, BIG), rowW(NC, CELL), rowW(ITEM_KEYS.length, CELL)), CH = PAD * 2 + BIG + 2 * (CELL + GAP) + GEAR_GAP + GEAR;
  let items = [], tool = 'grab', color = 0, held = null, hover = -1, dirty = true, shootOn = false, finishOn = true, list = [];
  const tGrab = mkTool('grab'), tPen = mkTool('pen'), tShoot = mkTool('shoot'), tEraser = mkTool('eraser'), cUndo = { kind: 'undo', x: 0, y: 0, s: 0 },
    cDone = { kind: 'action', action: 'finish', icon: '✅', label: '我畫好了', x: 0, y: 0, s: 0 }, // ✅：main.js → menu.askFinish()（確認框）
    cGear = { kind: 'gear', icon: '⚙️', x: 0, y: 0, s: 0 }; // 大人選單
  const cColors = colors.map((_, i) => ({ kind: 'color', i, x: 0, y: 0, s: 0 }));
  const placeRow = (row, y, s) => { let x = (CW - rowW(row.length, s)) / 2; for (const c of row) { c.x = x; c.y = y; c.s = s; x += s + GAP; } };
  // 格子清單（索引順序見檔頭）＋每格在 canvas 上的位置；只在換關卡時重建，之後每幀不配置新物件
  function rebuild() {
    const its = items.map((type) => ({ kind: 'item', type, x: 0, y: 0, s: 0 }));
    list = [tGrab, tPen, ...cColors, ...its, tShoot, tEraser, cUndo, cDone, cGear];
    placeRow([tGrab, tPen, tShoot, tEraser, cUndo, cDone], PAD, BIG); placeRow(cColors, PAD + BIG + GAP, CELL); placeRow(its, PAD + BIG + GAP + CELL + GAP, CELL);
    cGear.x = PAD; cGear.y = CH - PAD - GEAR; cGear.s = GEAR; // 最左下角
  }
  const isOn = (c) => (c.kind === 'tool' ? c.tool === tool : c.kind === 'color' ? c.i === color : c.kind === 'item' ? c.type === held : false);
  const disabled = (c) => (c === tShoot && !shootOn) || (c === cDone && !finishOn);

  // ---- DOM ----
  const el = document.createElement('div'); el.id = 'palette';
  const row0 = document.createElement('div'), row1 = document.createElement('div'), row2 = document.createElement('div'), row3 = document.createElement('div');
  row0.className = row1.className = row2.className = 'prow'; row3.className = 'prow pgear'; el.append(row0, row1, row2, row3);
  const host = document.getElementById('hud'); if (host) host.appendChild(el);
  let btns = [];
  function mkBtn(i, cell) {
    const b = document.createElement('button'); b.className = 'pcell'; let key = '';
    if (cell.kind === 'tool' || cell.kind === 'undo' || cell.kind === 'action') { // 大圖示：比顏色格大
      const t = cell.kind === 'undo' ? ['↩', '復原', 'Z', '復原'] : cell.kind === 'action' ? [cell.icon, cell.label, '', '我畫好了：提早結束這一關（會先問一次）'] : TOOL[cell.tool]; key = t[2];
      b.classList.add('ptool'); b.style.cssText = 'width:66px;height:66px;font-size:28px;line-height:1;white-space:nowrap;';
      b.textContent = t[0]; const lb = document.createElement('span'); lb.className = 'plabel' + (t[1].length > 2 ? ' long' : ''); lb.textContent = t[1]; b.appendChild(lb);
      b.title = t[2] ? `${t[3]} (${t[2]})` : t[3];
    } else if (cell.kind === 'color') { b.classList.add('pcolor'); const d = document.createElement('i'); d.style.background = colors[cell.i]; b.appendChild(d); b.title = (colorNames[cell.i] || '顏色 ' + (cell.i + 1)) + ' (C 換色)'; }
    else if (cell.kind === 'gear') { b.classList.add('pgearbtn'); b.textContent = cell.icon; b.title = '大人選單'; }
    else { const im = document.createElement('img'); im.src = itemIcon(cell.type).url; im.alt = ''; b.appendChild(im); key = ITEM_KEYS[i - N1]; b.title = (NAMES[cell.type] || cell.type) + ' (' + key + ')'; }
    if (key) { const k = document.createElement('span'); k.className = 'pkey'; k.textContent = key; b.appendChild(k); }
    b.addEventListener('pointerdown', (e) => e.stopPropagation());
    b.addEventListener('click', (e) => { e.stopPropagation(); b.blur(); pal.select(i); });
    return b;
  }
  function buildDom() {
    row0.textContent = ''; row1.textContent = ''; row2.textContent = ''; row3.textContent = '';
    btns = list.map((cell, i) => mkBtn(i, cell));
    row3.appendChild(btns[list.indexOf(cGear)]); // 左下角小齒輪
    for (const c of [tGrab, tPen, tShoot, tEraser, cUndo, cDone]) row0.appendChild(btns[list.indexOf(c)]);
    list.forEach((c, i) => { if (c.kind === 'color') row1.appendChild(btns[i]); else if (c.kind === 'item') row2.appendChild(btns[i]); });
    syncDom();
  }
  function syncDom() {
    btns.forEach((b, i) => { b.classList.toggle('on', isOn(list[i])); if (list[i] === tShoot) b.style.display = shootOn ? '' : 'none'; if (list[i] === cDone) { b.disabled = !finishOn; b.classList.toggle('dis', !finishOn); } });
  }

  // ---- VR 面板（canvas 貼圖） ----
  const canvas = document.createElement('canvas'); canvas.width = CW; canvas.height = CH;
  const g = canvas.getContext('2d');
  const tex = new THREE.CanvasTexture(canvas); tex.colorSpace = THREE.SRGBColorSpace;
  const W = CW * 0.052 / BIG, H = W * CH / CW; // 公尺：大格 5.2 cm 見方
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(W, H), new THREE.MeshBasicMaterial({ map: tex, transparent: true, fog: false, toneMapped: false, depthTest: false, depthWrite: false }));
  mesh.renderOrder = 21; // v0.2：永遠畫在最上層（不會被屋子擋住）
  mesh.name = 'palette'; mesh.visible = false;
  function drawVR() {
    g.clearRect(0, 0, CW, CH);
    g.fillStyle = 'rgba(20,18,40,0.82)'; rrect(g, 2, 2, CW - 4, CH - 4, 28); g.fill();
    list.forEach((cell, i) => {
      const { x, y, s } = cell, on = isOn(cell), off = disabled(cell), big = s === BIG;
      g.globalAlpha = off ? 0.28 : 1; // 🎯 不是第二關、✅ 不在關卡中：變灰、不能點
      g.fillStyle = i === hover && !off ? '#6b5bb5' : on ? '#5a4a9a' : '#3b3566'; rrect(g, x, y, s, s, big ? 30 : 18); g.fill();
      g.lineWidth = on ? (big ? 12 : 8) : 3; g.strokeStyle = on ? '#ffd98a' : 'rgba(255,255,255,0.25)'; g.stroke();
      const cx = x + s / 2, cy = y + s / 2;
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#fff';
      if (cell.kind === 'color') { g.fillStyle = colors[cell.i]; g.beginPath(); g.arc(cx, cy, 30, 0, Math.PI * 2); g.fill(); g.lineWidth = 4; g.strokeStyle = '#fff'; g.stroke(); }
      else if (cell.kind === 'item') g.drawImage(itemIcon(cell.type).c, cx - 36, cy - 36, 72, 72);
      else if (cell.kind === 'gear') { g.font = `${Math.round(s * 0.62)}px ${FONT}`; g.fillText(cell.icon, cx, cy + 3); }
      else { // 大工具圖示＋下面的字（字太長就縮小，左右至少留 12 px）
        g.font = `98px ${FONT}`; g.fillText(cell.kind === 'undo' ? '↩' : cell.icon, cx, cy - 16); // tool 與 action（✅）都有 icon／label
        const lb = cell.kind === 'undo' ? '復原' : cell.label; g.font = `800 34px ${FONT}`; const lw = g.measureText(lb).width, mw = s - 24;
        if (lw > mw) g.font = `800 ${Math.floor(34 * mw / lw)}px ${FONT}`;
        g.fillStyle = '#fff3c4'; g.fillText(lb, cx, y + s - 26);
      }
      const key = cell.kind === 'tool' ? cell.key : cell.kind === 'item' ? ITEM_KEYS[i - N1] : '';
      if (key) { g.font = `800 24px ${FONT}`; g.textAlign = 'right'; g.textBaseline = 'top'; g.fillStyle = '#fff3c4'; g.fillText(key, x + s - 8, y + 6); }
    });
    g.globalAlpha = 1; tex.needsUpdate = true;
  }

  // 鍵盤 5~9：飾品（1/2/3/4 換工具由 desktop.js 處理）
  window.addEventListener('keydown', (e) => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = ITEM_KEYS.indexOf(e.key); if (k >= 0 && k < items.length) pal.select(N1 + k);
  });

  const pal = {
    el, mesh, canvas,
    get count() { return list.length; },
    cell: (i) => list[i] || null,
    // 用名字查索引：'grab' | 'pen' | 'shoot' | 'eraser' | 'undo' | 'finish' | 'gear' | 'color0'.. | 飾品種類；找不到 = -1
    indexOf(name) {
      for (let i = 0; i < list.length; i++) { const c = list[i]; if (c.kind === 'tool' ? c.tool === name : c.kind === 'undo' ? name === 'undo' : c.kind === 'action' ? name === c.action : c.kind === 'gear' ? name === 'gear' : c.kind === 'color' ? name === 'color' + c.i : c.type === name) return i; }
      return -1;
    },
    // 換關卡：飾品格換成這一關的種類
    setItems(types) { items = (types || []).slice(0, ITEM_KEYS.length); if (held && !items.includes(held)) held = null; hover = -1; rebuild(); buildDom(); dirty = true; },
    setTool(t) { if (t !== tool) { tool = t; syncDom(); dirty = true; } },
    setColor(i) { if (i !== color) { color = i; syncDom(); dirty = true; } },
    setHeld(type) { type = type || null; if (type !== held) { held = type; syncDom(); dirty = true; } },
    setHover(i) { if (i !== hover) { hover = i; dirty = true; } },
    setActive(on) { el.classList.toggle('off', !on); },
    // 🎯 只在第二關顯示（桌機隱藏、VR 變灰不能點）
    setShoot(on) { on = !!on; if (on !== shootOn) { shootOn = on; syncDom(); dirty = true; } },
    // ✅「我畫好了」只有第一關／第二關能按（其他狀態變灰、不能點）
    setFinish(on) { on = !!on; if (on !== finishOn) { finishOn = on; syncDom(); dirty = true; } },
    select(i) { const c = list[i]; if (!c || disabled(c)) return false; return onSelect(c, i) !== false; },
    // VR：射線打到面板（或手指點到）的 uv → 格子索引（沒打到格子、或格子不能點 = -1）
    cellAt(uv) {
      const x = uv.x * CW, y = (1 - uv.y) * CH;
      for (let i = 0; i < list.length; i++) { const c = list[i]; if (x >= c.x && x <= c.x + c.s && y >= c.y && y <= c.y + c.s) return disabled(c) ? -1 : i; }
      return -1;
    },
    // 每幀：只有 XR（或測試模擬手把）時顯示 3D 面板；內容變了才重畫貼圖
    update(inXR) { mesh.visible = inXR; if (inXR && dirty) { dirty = false; drawVR(); } },
  };
  rebuild(); buildDom();
  return pal;
}
