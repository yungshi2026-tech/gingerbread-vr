// 聖誕薑餅屋 Quest 3 WebXR — 第 1 段：小鎮夜景＋空白薑餅屋＋第一關（限時裝飾）。
// 第 2 段：開場介紹＋新手導引（tutorial.js）、配樂、靜音、小地圖（minimap.js）、旁觀資訊列。
// 狀態機：setState(name)，每個狀態有 enter/update/exit，之後段落（grow、level2、finale）直接往 STATES 加項目即可。
// 流程：title → intro → tutorial → level1 → level1-done →（第 3 段，js/stage3.js）grow → enter → level2 → level2-done → finale
import * as THREE from 'three';
import { VRButton } from 'three/addons/webxr/VRButton.js';
import { unlockAudio, setMusic, setTempo, setMusicLevel, toggleMute, audioState, say, sfx, stopVoice } from './audio.js';
import { createMenu } from './menu.js';
import { createTown } from './town.js';
import { createPet } from './pet.js';
import { createSnowfall } from './snowfall.js';
import { ROOM, SCALE } from './interior.js';
import { createHouse, createPedestal, HOUSE } from './house.js';
import { createIcing, ICING_COLORS, ICING_NAMES } from './icing.js';
import { placedEvents, createDecor, makeHand, collectDropColliders } from './decor.js';
import { ITEM_TYPES } from './items.js';
import { createHUD } from './hud.js';
import { createPalette } from './palette.js';
import { createInput } from './input.js';
import { createDesktop } from './desktop.js';
import { createXR } from './xr.js';
import { createTutorial } from './tutorial.js';
import { createMinimap } from './minimap.js';
import { createStage3 } from './stage3.js';
import { createPlaySpace } from './playspace.js';
import { createDrawn } from './drawn.js';
import { createTurntable } from './turntable.js';

const P = new URLSearchParams(location.search);
const FAST = P.get('fast') === '1', AUTOSTART = P.get('autostart') === '1', TUTORIAL = P.get('tutorial') === '1', DEBUG = P.get('debug') === '1', VRHUD = P.get('vrhud') === '1'; // vrhud=1：桌機也顯示 VR 的 3D 面板（截圖檢查用）
// v0.6：整趟縮短到 7 分鐘內（小小孩不能玩太久、排隊的人不用等太久）：第一關 2 分 30 秒、第二關 1 分 45 秒
const LEVEL_SEC = FAST ? 30 : 150, LEVEL2_SEC = FAST ? 30 : 105, WARN_AT = FAST ? 10 : 30;
const $ = (id) => document.getElementById(id);

// ---------- renderer / scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2)); renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = false; renderer.xr.enabled = true; renderer.xr.setFoveation(1); renderer.setClearColor(0x2a2f6b);
// v0.3：Neutral 色調映射（亮部柔和壓縮，白色屋頂不會爆掉）＋曝光 0.85；HUD 面板用 toneMapped:false 不受影響
renderer.toneMapping = THREE.NeutralToneMapping; renderer.toneMappingExposure = 0.85;
renderer.domElement.id = 'c'; $('app').appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.05, 400);
const rig = new THREE.Group(); rig.name = 'rig'; rig.add(camera); scene.add(rig);

// 燈光：半球（冷藍天、暖地）＋月光＋玩家附近一盞暖色點光照薑餅屋；不開陰影
const hemi = new THREE.HemisphereLight(0x8a86d8, 0x8a6a52, 1.0); scene.add(hemi);
const moon = new THREE.DirectionalLight(0xc4d2ff, 0.7); moon.position.set(-10, 18, 8); scene.add(moon);
const warm = new THREE.PointLight(0xffb070, 2.2, 7, 2); warm.position.set(0.5, 1.9, -0.3); scene.add(warm);

const town = createTown(scene); scene.add(town.group);
const snowfall = createSnowfall(scene, { roomBox: null }); // GPU 飄雪（js/snowfall.js）

// playArea：屋子、台座、桌子、HUD 面板都在這裡，一起上下調高度
const playArea = new THREE.Group(); playArea.name = 'playArea'; scene.add(playArea);
const pedestal = createPedestal(); pedestal.position.set(0, 0, -1.1); playArea.add(pedestal);
const house = createHouse(); house.root.position.set(0, HOUSE.PEDESTAL_TOP, -1.1); playArea.add(house.root);

const hud = createHUD({ colors: ICING_COLORS, fast: FAST }); playArea.add(hud.group);
const icing = createIcing(house);
// 畫好的物件（js/drawn.js）：空中的筆畫組成可以拿的東西、橡皮擦、統一的復原堆疊。落下的地面：桌子階段 = 0；屋子放大後 = 屋內地板
const drawn = createDrawn({ scene, house, icing, hud, sfx, groundY: () => (stage3.phase === 'table' ? 0 : roomWorldBox().min.y), phase: () => stage3.phase });
const decor = createDecor({ scene, house, playArea, pedestal, onHint: (i, t) => hud.showHint(i, t) });
let activeDecor = decor;
const minimap = createMinimap({ camera });
// 左下角快捷欄（桌機 DOM＋VR 左手腕 3D 面板）：點格子 → G.paletteSelect
const palette = createPalette({ colors: ICING_COLORS, colorNames: ICING_NAMES, onSelect: (c, i) => G.paletteSelect(i) });
hud.attachPalette(palette); palette.setItems(decor.types);

// 聲音只能在使用者手勢之後啟動（否則瀏覽器會在 console 警告）；沒有手勢時就安靜地略過
const activated = () => !navigator.userActivation || navigator.userActivation.hasBeenActive;
function tryUnlock() { if (activated()) { try { unlockAudio(); } catch (_) { /* 沒聲音也能玩 */ } } }
const speak = (text) => { if (activated()) say(text); else sfx.hint(); };
// v0.3 第 7 項：每貼成功一個飾品 → 星星數字跳動（小地圖＋資訊列）＋偶爾語音稱讚（至少間隔 3.5 秒；導引中不插話，因為導引自己會念下一步）
let lastPraise = -99; const PRAISE_GAP = 6, PRAISE_P = 1 / 3, praiseStats = { placed: 0, said: 0 };
placedEvents.add(() => {
  minimap.pop(); hud.popInfo();
  const now = performance.now() / 1000;
  // v0.4 第 1 項：稱讚語音約 1/3 機率才說，兩次之間至少隔 6 秒（叮聲和亮光每次都有）
  praiseStats.placed++;
  if (stateName !== 'tutorial' && activated() && now - lastPraise > PRAISE_GAP && Math.random() < PRAISE_P) { lastPraise = now; praiseStats.said++; say('貼好了', { id: 'praise', hint: false }); }
});
function music(on, tempo, level) { try { if (level !== undefined) setMusicLevel(level); setMusic(on, tempo ? { tempo } : {}); if (tempo) setTempo(tempo); } catch (_) { /* 音樂失敗不影響遊戲 */ } }

// ---------- 遊戲狀態與共用動作 ----------
let doneT = 0, stateName = 'none', timeLeft = LEVEL_SEC, warned = false, lastTick = -1, levelT = 0, hintIdx = 0;
let tool = 'grab', colorIndex = 0, heightCm = 0;
const HINTS = [[0.5, 'grab'], [7, 'pen'], [14, 'place']]; // 文字由 input.hint(key) 依模式決定（手把：只按扳機／追蹤手：捏手指／桌機：滑鼠）
const hintTool = (key, m) => { const h = input.hint(key, m); return [h[0], key === 'place' ? h[1] : `選 ${h[0]}，${h[1]}`]; };

const G = {
  renderer, scene, camera, rig, playArea, house, icing, hud,
  minimap, palette, drawn,
  // 目前使用中的飾品系統：第一關 = decor（桌上的小飾品），第二關 = stage3.decor2（屋內圓桌上的大飾品）
  get decor() { return activeDecor; },
  setActiveDecor(d) { if (d === activeDecor) return; activeDecor.releaseAll(); activeDecor = d; palette.setItems(d.types); },
  // 快捷欄第 i 格：工具／顏色／復原直接作用；飾品 = 🎯 工具時只換「要射的種類」，其他工具時切到 ✋ 並從桌上托盤拿一個到 hand
  //（hand 預設桌機準心那隻手；VR 由 input.js 傳指著快捷欄的那隻手，放開扳機就放下）
  paletteSelect(i, hand = desktop.hand) {
    const c = palette.cell(i); if (!c) return false;
    if (c.kind === 'tool') return G.setTool(c.tool) || c.tool === tool;
    if (c.kind === 'undo') { G.undo(); return true; }
    // v0.3 第 14 項：✅「我畫好了」→ 確認框（空中筆畫本來就會自動組合，見 drawn.js）；⚙️ → 大人選單
    if (c.kind === 'action') { if (c.action === 'finish') { if (!finishAllowed()) return false; sfx.click(); menu.askFinish(); } return true; }
    if (c.kind === 'gear') { sfx.click(); menu.openAdult(); return true; }
    if (c.kind === 'color') { G.setColor(c.i); return true; }
    if (!G.playing()) return false;
    const lvl2 = stateName === 'level2' && !!G.shooter; if (lvl2) G.shooter.setType(c.type); // 第二關：選的種類也是之後射出去的種類
    if (lvl2 && tool === 'shoot') { sfx.click(); return true; }
    if (tool !== 'grab') G.setTool('grab');
    if (hand === desktop.hand) desktop.syncHand();
    if (hand.held) { if (hand.held.userData.type === c.type) return true; hand.snapValid = false; activeDecor.release(hand); }
    const ok = activeDecor.grabType(hand, c.type);
    if (!ok) hud.showHint('📦', '桌上暫時沒有了', { silent: true, duration: 1.4 });
    return ok;
  },
  resetHeight() { G.setHeightCm(0); },
  // v0.3 第 8 項：第一關預設把屋子和桌子降低 15 cm（小朋友比較好構到）；setHeightCm(n) 直接設定（cm）
  KID_H: -15,
  setHeightCm(n) { if (n === heightCm) { hud.setHeight(n); return; } decor.shift((n - heightCm) / 100); heightCm = n; playArea.position.y = n / 100; hud.setHeight(n); },
  // playing = 可以抓飾品／畫糖霜：第一關，或導引的三個步驟進行中
  state: () => stateName, playing: () => !(G.menu && G.menu.open) && (stateName === 'level1' || stateName === 'level2' || (stateName === 'tutorial' && tutorial.interactive())), tool: () => tool, // 選單開著時不能畫／抓
  // VR 裡目前可以用扳機點的 3D 按鈕（沒有就 null）
  button: () => (stateName === 'level1-done' || (stateName === 'finale' && stage3.replayReady) ? (stage3.replayBtn || BTN_NEXT) : stateName === 'tutorial' && tutorial.interactive() ? BTN_SKIP : stage3.button(stateName)),
  skipIntro: () => tutorial.skipIntro(), skipTutorial: () => stateName === 'tutorial' && tutorial.skip(),
  toggleMute() { toggleMute(); hud.showHint(audioState.muted ? '🔇' : '🔊', audioState.muted ? '靜音' : '有聲音', { silent: true, duration: 1.4 }); return audioState.muted; },
  // 換工具（唯一入口；所有檔案都走這裡）。🎯 只有第二關有。quiet = 不顯示提示。回傳是否真的換了
  setTool(t, quiet = false) {
    if (!G.tools[t] || t === tool || (t === 'shoot' && stateName !== 'level2')) return false;
    input.toolChanging(); drawn.releaseAll(); tool = t; hud.setTool(t); sfx.click();
    if (!quiet) { const h = input.hint(t); hud.showHint(h[0], h[1], { silent: true, duration: 1.8 }); }
    return true;
  },
  cycleColor() { G.setColor((colorIndex + 1) % ICING_COLORS.length); },
  setColor(i) { colorIndex = i; hud.setColor(i); xr.setPenColor(i); sfx.click(); hud.showHint('🎨', ICING_NAMES[i], { silent: true, duration: 1.2 }); },
  // 復原：drawn.js 的動作堆疊（筆畫／組合／移動縮放／擦除），回傳做了什麼（沒有東西可以復原 = null）
  undo() { const r = drawn.undo(); if (r) hud.showHint('↩', '復原', { silent: true, duration: 1.2 }); return r; },
  // ✅ 完成：把畫在空中的待組合筆畫合成一個物件（正在畫就先停筆）；回傳物件 id 或 null
  finishDrawing() { if (icing.drawing) input.stopAll(); const o = drawn.finish(true); return o ? o.id : null; },
  adjustHeight(dir) {
    if (stage3.phase !== 'table') { stage3.adjustHeight(dir); return; } // 屋子放大後：只調屋內圓桌的高度
    const n = Math.max(-30, Math.min(40, heightCm + dir * 5)); if (n === heightCm) return;
    decor.shift((n - heightCm) / 100); heightCm = n; playArea.position.y = n / 100; hud.setHeight(n); sfx.click();
  },
  penBegin() { if (G.playing() && !icing.drawing) icing.begin(colorIndex); },
  penEnd() { icing.end(); },
  onNext() { if (stateName === 'level1-done') { sfx.click(); setState('grow'); } else if (stateName === 'finale') stage3.replay(); },
};
// 依 Quest 遊玩邊界縮放（js/playspace.js）：xr.placeAt / onSessionStart 會讀 G.playspace 的 rigScale 與 center
const playspace = createPlaySpace({ renderer, rig, camera, hud }); G.playspace = playspace;
// 輸入抽象層（js/input.js）：手把／追蹤手／桌機準心共用同一套「只用主要動作」的工具系統；要在 desktop / xr 之前建立
const input = createInput(G); G.input = input;
const desktop = createDesktop(G), xr = createXR(G);
G.desktop = desktop; G.xr = xr;
// v0.4 第 3 項：第一關可以轉的薑餅屋（台座左前方的箭頭牌座＋左搖桿＋←/→）。只在屋子還在台座上的導引／第一關可見
const turntable = createTurntable({ house, pedestal, playArea, rig }); G.turntable = turntable;
const TT_STATES = new Set(['tutorial', 'level1', 'level1-done']);
decor.hands.add(desktop.hand);
const BTN_NEXT = { mesh: hud.nextMesh, click: () => G.onNext() }, BTN_SKIP = { mesh: hud.skipMesh, click: () => G.skipTutorial() };
const stopInput = () => { input.stopAll(); icing.end(); drawn.releaseAll(); };
G.stopInput = stopInput;
// ---------- v0.3 第 14 項：「我畫好了」確認框＋大人選單（js/menu.js 只畫畫面，動作在這裡） ----------
const finishAllowed = () => stateName === 'level1' || stateName === 'level2'; // 導引、屋外、結尾：「我畫好了」變灰
function finishNow() { // 「好了，下一關！」
  if (stateName === 'level1') { stopInput(); music(false); sfx.click(); setState('grow'); } // 等同時間到再按「下一步」，但不等 level1-done 畫面
  else if (stateName === 'level2') stage3.finishLevel2Now(); // 直接到結尾（點燈儀式）
}
function resetLevel1Vars() { timeLeft = LEVEL_SEC; warned = false; lastTick = -1; try { setTempo(100); } catch (_) { /* 沒聲音 */ } }
function restartLevel() { // 「這關重來」
  const n = stateName;
  if (n === 'intro' || n === 'tutorial') { stage3.toTable(false); hud.setSticky(null); hud.hideCard(); resetLevel1Vars(); setState('intro'); }
  else if (n === 'level1' || n === 'level1-done') { stage3.toTable(false); resetLevel1Vars(); hud.setSticky(null); setState('level1'); } // toTable(false)：icing.clear()（drawn 跟著清）＋飾品全部收回
  else if (n === 'level2' || n === 'level2-done') stage3.restartLevel2();
  else if (n === 'grow' || n === 'enter') { hud.setSticky(null); setState('grow'); }
  else if (n === 'finale') { hud.hideCard(); setState('finale'); } // finale.exit：santaStop、finale.stop、煙火停（燈光還原）、按鈕桌收起、小鎮燈還原 → enter 重新開始整個儀式
}
function goHome() { // 「回到主畫面」＝教學開頭（標題畫面只有一開始才用）
  stage3.toTable(false); stopInput(); hud.setSticky(null); hud.hideCard(); hud.showNext(false); music(false);
  try { stopVoice(); } catch (_) { /* 沒聲音 */ }
  try { if (G.pet) G.pet.reset(); } catch (_) { /* 小動物失敗不影響遊戲 */ }
  playSec = 0; resetLevel1Vars(); G.setHeightCm(G.KID_H); if (tool !== 'grab') G.setTool('grab', true);
  setState('intro');
}
const menu = createMenu({ G, hud, camera, scene, renderer, say: speak, sfx,
  vr: () => renderer.xr.isPresenting || VRHUD || input.simActive(), desk: () => !renderer.xr.isPresenting && !VRHUD,
  actions: { finish: finishNow, restart: restartLevel, home: goHome, onOpen: () => { input.toolChanging(); stopInput(); } } });
G.menu = menu;
// ✋：先找飾品（原本的行為），沒有再找畫好的物件；桌機一樣是「點一下拿、再點一下放」。hover／拿著時 drawn.js 會亮細外框
const grab0 = { start: G.tools.grab.start, end: G.tools.grab.end };
input.register('grab', {
  start(s) {
    const h = s.hand; if (drawn.holding(h)) { if (s.kind === 'desktop') drawn.release(h); return; }
    const had = h.held; grab0.start(s); if (!had && !h.held) drawn.grab(h);
  },
  end(s) { grab0.end(s); if (s.kind !== 'desktop') drawn.release(s.hand); },
  update(s, dt) {
    const h = s.hand;
    if (drawn.holding(h)) { // VR 搖桿前後推＝放大／縮小（滿推每秒 2 倍；desktop.js／xr.js 的縮放只管飾品，所以畫好的物件在這裡處理）
      if (s.kind === 'pad') { const y = stickY(s); if (Math.abs(y) > 0.3) drawn.scaleHeld(h, Math.pow(2, -y * dt)); }
      return;
    }
    if (h.held || h.hovered || s.hover || s.palCell >= 0 || !G.playing()) return;
    const d = drawn.hover(h); if (d > 0 && s.kind !== 'desktop') { s.lineLen = d; s.lineOp = 0.9; } // VR：射線畫到指著的物件
  },
});
// 手把搖桿的前後值（往前推 < 0）；測試模擬手把用 sim.stick
function stickY(s) {
  if (s.sim) return s.sim.stick ? s.sim.stick[1] : 0;
  const ses = renderer.xr.getSession(); if (!ses) return 0;
  for (const src of ses.inputSources) if (src.handedness === s.handed && src.gamepad && !src.hand) { const a = src.gamepad.axes; return (a.length >= 4 ? a[3] : a[1]) || 0; }
  return 0;
}
// 桌機：拿著畫好的物件時，滾輪／+ - 縮放（每格 1.15 倍，和飾品一樣）
const scaleDesk = (up) => { if (drawn.holding(desktop.hand)) drawn.scaleHeld(desktop.hand, up ? 1.15 : 1 / 1.15); };
window.addEventListener('wheel', (e) => { if (e.deltaY) scaleDesk(e.deltaY < 0); }, { passive: true });
window.addEventListener('keydown', (e) => { if (e.code === 'Equal' || e.code === 'NumpadAdd') scaleDesk(true); else if (e.code === 'Minus' || e.code === 'NumpadSubtract') scaleDesk(false); });
// 🧽：VR＝筆尖／食指尖 4 cm 內；桌機＝準心射線。按住拖過去連續擦
const eraseWith = (s) => (s.kind === 'desktop' ? drawn.eraseRay(s.hand.pos, s.hand.dir) : drawn.eraseTip(s.tip));
input.register('eraser', { start: eraseWith, hold: eraseWith });
const tutorial = createTutorial(G, { fast: FAST, speak, stopInput, onIntroDone: () => setState('tutorial'), onDone: () => setState('level1') });
hud.onTool((t) => G.setTool(t)); hud.onColor((i) => G.setColor(i)); hud.onNext(() => G.onNext()); hud.onSkip(() => G.skipTutorial());
// 靜音：桌機右上角按鈕＋M 鍵；VR 左搖桿按下長按 1 秒（xr.js）
const muteBtn = $('muteBtn'), syncMute = () => { muteBtn.textContent = audioState.muted ? '🔇' : '🔊'; muteBtn.classList.toggle('off', audioState.muted); };
audioState.onChange(syncMute); syncMute();
muteBtn.addEventListener('click', () => { tryUnlock(); G.toggleMute(); muteBtn.blur(); });
window.addEventListener('keydown', (e) => { if (e.code === 'KeyM' && !e.repeat) G.toggleMute(); });
for (const ev of ['pointerdown', 'keydown']) window.addEventListener(ev, tryUnlock, { passive: true });
hud.setTool('grab'); hud.setColor(0); hud.setHeight(0); xr.setPenColor(0);

// 狀態表（以後加 'tutorial'、'grow'、'level2'、'finale' 只要加項目）
const STATES = {
  title: {
    enter() { $('startOverlay').style.display = ''; hud.showTimer(false); hud.showNext(false); decor.setEnabled(false); music(false); },
    update() {},
    exit() { $('startOverlay').style.display = 'none'; },
  },
  intro: { // 開場介紹卡（約 10 秒，可跳過）
    enter() { hud.showTimer(false); hud.showNext(false); hud.hideHint(); decor.setEnabled(false); music(true, 88, 0.3); tutorial.enterIntro(); },
    update(dt, rdt) { tutorial.updateIntro(rdt); },
    exit() { tutorial.exitIntro(); },
  },
  tutorial: { // 新手導引（不計時）
    enter() { hud.showTimer(false); hud.showNext(false); decor.setEnabled(true); music(true, 88, 0.3); tutorial.enter(); },
    update(dt, rdt, t) { tutorial.update(rdt, t); },
    exit() { stopInput(); tutorial.exit(); },
  },
  level1: {
    enter() {
      timeLeft = LEVEL_SEC; warned = false; lastTick = -1; levelT = 0; hintIdx = 0;
      decor.setEnabled(true); hud.showTimer(true); hud.showNext(false); hud.setTimer(timeLeft, false); music(true, 100, 0.5);
    },
    update(dt, rdt) { // rdt = 真實經過時間（低 FPS 時計時器不會變慢）
      levelT += rdt;
      while (hintIdx < HINTS.length && levelT >= HINTS[hintIdx][0]) { const h = hintTool(HINTS[hintIdx++][1]); hud.showHint(h[0], h[1], { duration: 3.5 }); }
      timeLeft -= rdt;
      if (!warned && timeLeft <= WARN_AT) { warned = true; sfx.warn(); setTempo(120); hud.showHint('⏰', `剩 ${WARN_AT} 秒！`, { silent: true, duration: 3.2 }); speak('快沒時間了'); }
      hud.setTimer(Math.max(0, timeLeft), timeLeft <= WARN_AT);
      const s = Math.ceil(timeLeft); if (timeLeft <= 10 && timeLeft > 0 && s !== lastTick) { lastTick = s; sfx.tick(); }
      if (timeLeft <= 0) setState('level1-done');
    },
    exit() { stopInput(); },
  },
  'level1-done': {
    enter() {
      timeLeft = 0; hud.showTimer(true); hud.setTimer(0, true); music(false); sfx.timeup(); hud.showHint('🎉', '時間到！好漂亮！', { silent: true, duration: 5 }); speak('時間到！好漂亮！');
      decor.setEnabled(false); hud.showNext(true, '下一步 ▶'); doneT = 0;
    },
    update(dt, rdt) { doneT += rdt; if (doneT > (FAST ? 4 : 10)) { sfx.click(); setState('grow'); } }, // v0.6：10 秒沒人按「下一步」就自動往下走
    exit() { hud.showNext(false); },
  },
};
const EARLY = new Set(['title', 'intro', 'tutorial', 'level1', 'level1-done']); // 屋子還在台座上的狀態
function setState(name) {
  if (!STATES[name]) return;
  if (STATES[stateName]) STATES[stateName].exit();
  if (EARLY.has(name) && stage3.phase !== 'table') stage3.toTable(true); // debug 從後面的狀態跳回來：屋子縮回台座
  stateName = name;
  if (name === 'level2') G.setTool('shoot', true); else if (tool === 'shoot') G.setTool('grab', true); // 第二關預設 🎯；其他狀態沒有 🎯 工具
  palette.setShoot(name === 'level2');
  STATES[name].enter();
  refreshColliders();
}
// 飾品落下用的 collider 清單：進入每個狀態／stage3 phase 改變時重新收集一次（不收玩家、HUD、已貼的飾品）
let colPhase = '';
function refreshColliders() { colPhase = stage3.phase; return collectDropColliders(scene, [rig, hud.group, house.decorLayer, drawn.root]); }
// 第 3 段：放大 → 進屋 → 第二關 → 收尾（狀態都在 stage3.js，這裡只接進狀態表）
const demoHand = makeHand({ snapMode: 'near', nearR: 0, instant: true }); decor.hands.add(demoHand); // debug／自動測試用的「手」
const stage3 = createStage3(G, { fast: FAST, levelSec: LEVEL2_SEC, warnAt: WARN_AT, setState, getState: () => stateName, music, setTempo, stopInput, speak,
  lights: { hemi, moon, warm }, pedestal, decor1: decor, demoHand, town }); // town：結尾點燈儀式用 town.setLights
Object.assign(STATES, stage3.states);
// v0.3 第 11 項：小企鵝陪玩（跟著玩家；每貼成功一個就跳一下、拍手）。屋內地面 = ROOM.floorY，屋外／桌面 = 0
const pet = createPet({ scene, camera, fast: FAST,
  groundY: () => (stage3.phase === 'inside' ? ROOM.floorY : 0),
  bounds: (p) => { if (stage3.phase !== 'inside') return; const hx = house.root.position.x, hz = house.root.position.z, mx = ROOM.halfW - 0.3, mz = ROOM.halfD - 0.3;
    p.x = Math.max(hx - mx, Math.min(hx + mx, p.x)); p.z = Math.max(hz - mz, Math.min(hz + mz, p.z)); } });
scene.add(pet.group); pet.setVisible(false); G.pet = pet;
placedEvents.add(() => { try { pet.cheer(1); } catch (_) { /* 小動物失敗不影響遊戲 */ } });
// G.decor.scaleHeld（__gb.grabScale 等）：手上沒有飾品但拿著畫好的物件時，改成縮放那個物件（同樣 0.5～4 倍）
for (const d of [decor, stage3.decor2]) { const f = d.scaleHeld; d.scaleHeld = (h, k) => (!h.held && drawn.holding(h) ? drawn.scaleHeld(h, k) : f(h, k)); }

// ---------- 開始、VR、視窗 ----------
function startGame() { if (stateName === 'title') { tryUnlock(); setState('intro'); } }
$('startBtn').addEventListener('click', startGame);
const vrBtn = VRButton.createButton(renderer, { optionalFeatures: ['bounded-floor', 'hand-tracking'] }); // local-floor 是 VRButton 預設的 optional
 vrBtn.id = 'VRButton'; document.body.appendChild(vrBtn); // 位置由 css 移到右下角
renderer.xr.addEventListener('sessionstart', () => {
  tryUnlock(); if (desktop.hand.held) G.decor.release(desktop.hand); playspace.onSessionStart(renderer.xr.getSession()); xr.onSessionStart(); stage3.rehome(); startGame();
  // v0.5：頭盔休眠／拿下再戴回來後，聲音可能被系統暫停；VR 裡沒有滑鼠點擊，所以按扳機／捏手指、畫面重新顯示時也重新開啟聲音
  const ses = renderer.xr.getSession();
  if (ses) { ses.addEventListener('selectstart', tryUnlock); ses.addEventListener('visibilitychange', () => { if (ses.visibilityState === 'visible') tryUnlock(); }); }
});
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') tryUnlock(); });
renderer.xr.addEventListener('sessionend', () => { playspace.onSessionEnd(); rig.scale.setScalar(1); stage3.rehome(); });
playspace.onChange = () => { if (renderer.xr.isPresenting) stage3.rehome(true); }; // 邊界讀到／重新定位／手動改大小：重新套用縮放與偏移
window.addEventListener('resize', () => { camera.aspect = window.innerWidth / window.innerHeight; camera.updateProjectionMatrix(); renderer.setSize(window.innerWidth, window.innerHeight); });

// ---------- 主迴圈 ----------
if (DEBUG) document.body.classList.add('debug');
const clock = new THREE.Clock(), _cam = new THREE.Vector3(), dbg = $('debug');
let fpsAcc = 0, fpsN = 0, lastNow = performance.now();
// 屋子室內的世界座標 Box3（ROOM 是放大 SCALE 倍後的公尺尺寸 → 除以 SCALE 回到 house.root 區域座標；高度含閣樓到屋脊）
const _roomBox = new THREE.Box3(); let snowPhase = '', snowOverride = null;
function roomWorldBox() {
  house.root.updateWorldMatrix(true, false);
  _roomBox.min.set(-ROOM.halfW, ROOM.floorY, -ROOM.halfD).divideScalar(SCALE);
  _roomBox.max.set(ROOM.halfW, ROOM.floorY + ROOM.wallH + ROOM.halfW, ROOM.frontZ).divideScalar(SCALE);
  return _roomBox.applyMatrix4(house.root.matrixWorld);
}
// 第 8 項：休息提醒。?rest=秒 可以改成測試用的短時間
const REST_SEC = Number(P.get('rest')) > 0 ? Number(P.get('rest')) : 480; let playSec = 0;
function restReminder() { hud.showHint('😴', '玩好久了，休息一下，看看遠方、喝口水吧！', { silent: true, duration: 12 }); speak('休息一下'); }
renderer.setAnimationLoop(() => {
  // dt：動畫用（夾在 0.1）；rdt：計時用的真實經過時間（performance.now 差值，單幀最多 0.5 秒）
  const now = performance.now(), rdt = Math.min(Math.max(0, (now - lastNow) / 1000), 0.5); lastNow = now;
  const dt = Math.min(clock.getDelta(), 0.1), t = clock.elapsedTime, inXR = renderer.xr.isPresenting;
  hud.setXR(inXR || VRHUD);
  const paused = menu.paused; // 大人選單開著：遊戲和倒數暫停（輸入、渲染照常）
  STATES[stateName].update(paused ? 0 : dt, paused ? 0 : rdt, t);
  if (menu.mode === 'confirm' && !finishAllowed()) menu.close(); // 確認框開著時關卡自己結束了（時間到）→ 收起來
  palette.setFinish(finishAllowed());
  if (!paused && stateName !== 'title' && stateName !== 'intro') { playSec += rdt; if (playSec >= REST_SEC) { playSec = 0; restReminder(); } } // v0.3 第 8 項：玩滿 8 分鐘提醒休息（語音＋文字）
  if (inXR) playspace.update(renderer.xr.getFrame(), rdt); else desktop.update(dt);
  turntable.setEnabled(stage3.phase === 'table' && TT_STATES.has(stateName)); // title／intro／第二關以後不顯示牌座
  xr.update(dt); input.update(dt); menu.update(dt, rdt); xr.late(); // 裝置姿勢 → 工具事件（input.js）→ 射線與工具圖示
  turntable.update(paused ? 0 : dt); // 暫停時不轉
  if (demoHand.held) G.decor.updateHand(demoHand, dt);
  drawn.update(dt, rdt); // 自動組合、拿著的物件跟手、落下、外框與淡出
  if (stateName === 'tutorial') tutorial.check();
  const placedAll = decor.placed() + stage3.decor2.placed(), lvl2 = stateName === 'level2' || stateName === 'level2-done';
  hud.setInfo(placedAll, icing.strokes.length, lvl2 ? stage3.timeLeft : stateName === 'level1' || stateName === 'level1-done' ? timeLeft : LEVEL_SEC);
  hud.setInfoVisible(stateName !== 'finale'); // v0.4.1：結尾階段藏起房子上的資訊小標籤（離開結尾／再玩一次回到第一關就恢復）
  minimap.update(rdt, placedAll, inXR);
  const palHand = input.mainHand() || desktop.hand; // 快捷欄亮起的飾品：🎯 工具 = 要射的種類，其他 = 手上拿的
  palette.setActive(G.playing()); palette.setHeld(tool === 'shoot' && G.shooter ? G.shooter.type : palHand.held ? palHand.held.userData.type : null); palette.update(inXR || input.simActive());
  decor.update(dt, t); house.update(dt); stage3.update(dt, rdt, t, paused); // paused：結尾的按鈕與煙火停住
  { const show = stateName !== 'title' && stateName !== 'intro'; if (show !== (pet.state !== 'hidden')) pet.setVisible(show); if (show) pet.update(dt, t); }
  camera.getWorldPosition(_cam); const ts = stage3.townStep(); if (ts) town.update(dt * ts, t, _cam);
  // 飄雪：每幀更新（不受 townStep 降頻影響）。屋子放大後屋內不下雪；finale 雪變多
  const ph = stage3.phase; if (ph !== colPhase) refreshColliders();
  if (ph !== snowPhase || ph !== 'table') { snowPhase = ph; snowfall.setRoom(ph !== 'table' ? roomWorldBox() : null); }
  snowfall.setIndoor(ph === 'inside'); // v0.2：屋內時雪集中在屋子附近、雪花放大，從窗戶看得到
  snowfall.setLevel(snowOverride ?? (stateName === 'finale' ? 2 : 1)); snowfall.update(t, _cam);
  hud.update(dt, t, _cam, playArea.position, camera);
  renderer.render(scene, camera);
  if (DEBUG) { fpsAcc += dt; fpsN++; if (fpsAcc > 0.5) { const i = renderer.info, s = stats(); dbg.textContent = `FPS ${(fpsN / fpsAcc).toFixed(0)}  draw ${i.render.calls}  tri ${i.render.triangles}  tex ${i.memory.textures}  geo ${i.memory.geometries}  strokes ${s.strokes}  decor ${s.decorPlaced}/${s.decorTotal}`; fpsAcc = 0; fpsN = 0; } }
});

// ---------- Debug API（headless 測試與截圖用；桌機模式下都不會拋例外） ----------
function pressButton() { try { return stage3.pressButton(); } catch (e) { console.warn('pressButton', e); return false; } }
const _w = new THREE.Vector3(), _w2 = new THREE.Vector3(), _w3 = new THREE.Vector3();
let santaSimT = 1000; // __gb.santaStep 的模擬時鐘
function stats() {
  const i = renderer.info;
  return { drawCalls: i.render.calls, triangles: i.render.triangles, textures: i.memory.textures, geometries: i.memory.geometries, strokes: icing.strokes.length, ...decor.stats(),
    decor2Placed: stage3.decor2.stats().decorPlaced, phase: stage3.phase, slotsFilled: stage3.level2.filled, slotsTotal: stage3.level2.total, scale: house.root.scale.x };
}
const L2W = (x, y, z, out) => house.root.localToWorld(out.set(x, y, z)); // 屋子區域座標 → 世界
function demoIcing(n = 4) {
  try {
    scene.updateMatrixWorld(true); if (icing.drawing) icing.end();
    const paths = [];
    const mk = (f, a, b, k = 0.01) => { const pts = []; for (let u = a; u <= b + 1e-9; u += k) pts.push(f(u)); return pts; };
    paths.push(mk((x) => [x, 0.43 + 0.03 * Math.sin(x * 30), 0.345], -0.33, 0.33));          // 正面牆上方波浪
    paths.push(mk((z) => [0.445, 0.3 + 0.05 * Math.sin(z * 25), z], -0.28, 0.28));            // 右側牆
    paths.push(mk((z) => [0.47, 0.515, z], -0.3, 0.3));                                        // 屋頂邊緣
    paths.push(mk((x) => [x, 0.62 + 0.05 * ((Math.round(x * 20)) % 2 ? 1 : -1), 0.345], -0.18, 0.18, 0.02)); // 正面山牆鋸齒
    paths.push(mk((z) => [-0.445, 0.25 + 0.04 * Math.sin(z * 30), z], -0.27, 0.27));          // 左側牆
    paths.push(mk((z) => [-0.47, 0.515, z], -0.3, 0.3));                                       // 左屋頂邊緣
    for (let i = 0; i < n; i++) {
      icing.begin(i % ICING_COLORS.length);
      for (const p of paths[i % paths.length]) { L2W(p[0], p[1], p[2], _w); icing.liftTip(_w, _w2); icing.add(_w2); }
      icing.end();
    }
    return true;
  } catch (e) { console.warn('demoIcing', e); return false; }
}
const DEMO_SPOTS = [[-0.28, 0.4, 0.36], [0.46, 0.3, 0.1], [-0.46, 0.3, -0.1], [0.1, 0.3, -0.36], [0.33, 0.72, 0.1], [-0.3, 0.72, -0.1], [0, 0.72, 0.36], [0.46, 0.2, -0.2],
  [0.28, 0.4, 0.36], [0.2, 0.78, -0.15], [-0.2, 0.8, 0.15], [-0.46, 0.4, 0.18]];
function demoDecor(n = 8) {
  try {
    scene.updateMatrixWorld(true); if (demoHand.held) decor.release(demoHand);
    for (let i = 0; i < n; i++) {
      const s = DEMO_SPOTS[i % DEMO_SPOTS.length]; L2W(s[0], s[1], s[2], demoHand.hold); // 手拿著飾品停在表面附近 < 15 cm
      demoHand.holdQuat.identity();
      if (!decor.grabType(demoHand, ITEM_TYPES[i % ITEM_TYPES.length])) continue;
      decor.updateHand(demoHand, 0.016); decor.release(demoHand);
    }
    return true;
  } catch (e) { console.warn('demoDecor', e); return false; }
}
// 自動測試用的「手」：桌機用準心那隻手（飾品浮在畫面中下方，看得到），VR 裡用 demoHand
const autoHand = () => (renderer.xr.isPresenting ? demoHand : desktop.hand);
const GRAB_VIEW = { pos: [0.12, 1.2, -0.02], local: [0.2, 0.42, 0.326] }; // 靠近屋子正面、準心指著門右上方的牆
function demoGrab(type = 'star') {
  try {
    scene.updateMatrixWorld(true);
    for (const h of [demoHand, desktop.hand]) if (h.held) decor.release(h);
    if (renderer.xr.isPresenting) {
      L2W(0.1, 0.42, 0.42, demoHand.hold); demoHand.holdQuat.identity(); // 前牆外 8 cm：顯示吸附預覽
      return decor.grabType(demoHand, type);
    }
    // 桌機：如果準心沒有指著 1.2 m 內的屋子，就把相機移到屋子正面附近，確保看得到手上的飾品＋屋子上的吸附預覽
    desktop.syncHand(); const a = desktop.aim();
    if (!a || a.point.distanceTo(desktop.hand.pos) > 1.2) {
      L2W(GRAB_VIEW.local[0], GRAB_VIEW.local[1], GRAB_VIEW.local[2], _w);
      desktop.setCamera([GRAB_VIEW.pos[0], GRAB_VIEW.pos[1] + playArea.position.y, GRAB_VIEW.pos[2]], [_w.x, _w.y, _w.z]); scene.updateMatrixWorld(true);
    }
    if (tool !== 'grab') G.setTool('grab');
    const h = desktop.hand; h.instant = true;
    const ok = decor.grabType(h, type); if (ok) decor.updateHand(h, 0.016); // 立刻移到手上並算出吸附預覽
    h.instant = false; return ok;
  } catch (e) { console.warn('demoGrab', e); return false; }
}
let lastDropped = null; // __gb.dropTest 最近放開的飾品
function demoDrop() {
  try {
    const h = demoHand.held ? demoHand : desktop.hand.held ? desktop.hand : null; if (!h) return false;
    if (h === demoHand) { demoHand.hold.set(0.25, 1.1, -0.1); decor.updateHand(demoHand, 0.016); }
    h.snapValid = false; decor.release(h); return true;
  } catch (e) { console.warn('demoDrop', e); return false; }
}
// 自動完成導引的第 step 步（1 抓星星、2 貼到目標圈、3 畫一條線）；走真正的抓取／吸附／畫線路徑。
// 前面還沒完成的步驟會先依序做完。省略 step = 做目前這一步。
function tutorialDo(step = tutorial.step) {
  try {
    if (stateName !== 'tutorial' || !tutorial.interactive() || !(step >= 1 && step <= 3) || tutorial.step > step) return false;
    scene.updateMatrixWorld(true);
    for (let guard = 0; guard < 4 && tutorial.interactive() && tutorial.step <= step; guard++) {
      const cur = tutorial.step; let h = null;
      for (const x of decor.hands) if (x.held) h = x;
      if (cur === 1 || (cur === 2 && !h)) { // 抓起桌上的星星
        h = autoHand(); if (tool !== 'grab') G.setTool('grab');
        if (h === desktop.hand) desktop.syncHand(); else { tutorial.targetWorld(h.hold); h.hold.z += 0.06; h.holdQuat.identity(); }
        h.instant = true; const ok = decor.grabType(h, 'star'); if (ok) decor.updateHand(h, 0.016); h.instant = h === demoHand; if (!ok) return false;
      }
      if (cur === 2) { // 把手上的飾品帶到目標圈前面，吸附後放開
        tutorial.targetWorld(_w);
        if (h === desktop.hand) { desktop.setCamera([0, 1.35 + playArea.position.y, 0.55], [_w.x, _w.y, _w.z]); scene.updateMatrixWorld(true); }
        else if (h === demoHand) { h.hold.copy(_w); h.hold.z += 0.06; h.holdQuat.identity(); }
        else return false; // 真的 VR 手把正拿著：讓玩家自己貼
        const keep = h.instant; h.instant = true; decor.updateHand(h, 0.016); h.instant = keep;
        if (!h.snapValid) return false; decor.release(h);
      }
      if (cur === 3) { // 在正面山牆畫一條約 30 cm 的波浪線
        if (icing.drawing) icing.end(); icing.begin(colorIndex);
        for (const p of tutorial.linePoints()) { L2W(p[0], p[1], p[2], _w); icing.liftTip(_w, _w2); icing.add(_w2); }
        icing.end();
      }
      tutorial.check();
      if (cur === step) return true;
    }
    return false;
  } catch (e) { console.warn('tutorialDo', e); return false; }
}
// ---- 第 8＋9 項的測試函式：都走 icing／drawn 真正的程式路徑 ----
// 在相機前 0.8 m 的空中畫 4 筆（小雪人；kind = 'star' 畫 3 筆星星）並立刻組合，回傳物件 id（失敗 = null）
function demoDrawObject(kind = 'snowman') {
  try {
    scene.updateMatrixWorld(true); if (icing.drawing) icing.end(); if (drawn.pending.length) drawn.finish(false);
    const c = camera.getWorldPosition(new THREE.Vector3()), f = camera.getWorldDirection(new THREE.Vector3()), up = new THREE.Vector3(0, 1, 0);
    const r = new THREE.Vector3().crossVectors(f, up).normalize(), K = icing.scale > 1 ? icing.scale * 0.55 : 1; c.addScaledVector(f, 0.8); // 屋內糖霜比較粗 → 圖案也畫大一點
    const ring = (y, rad, n = 28) => { const a = []; for (let i = 0; i <= n; i++) { const t = i / n * Math.PI * 2; a.push([Math.sin(t) * rad, y + Math.cos(t) * rad]); } return a; };
    const paths = kind === 'star'
      ? [[0, [[0, 0.09], [0.055, -0.075], [-0.085, 0.03]]], [4, [[-0.085, 0.03], [0.085, 0.03], [-0.055, -0.075]]], [4, [[-0.055, -0.075], [0, 0.09]]]]
      : [[0, ring(-0.06, 0.06)], [0, ring(0.035, 0.04)], [0, ring(0.1, 0.028, 22)], [2, [[-0.04, 0.128], [0.04, 0.128], [0.025, 0.128], [0.025, 0.165], [-0.025, 0.165], [-0.025, 0.13]]]];
    for (const [ci, pts] of paths) {
      icing.begin(ci);
      for (let i = 0; i < pts.length; i++) { // 直線段補點（每 8 mm 一點），不吸附 = 畫在空中
        const a = pts[i], b = pts[Math.min(i + 1, pts.length - 1)], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.008));
        for (let j = 0; j < n; j++) { const x = a[0] + (b[0] - a[0]) * j / n, y = a[1] + (b[1] - a[1]) * j / n; icing.add(_w.copy(c).addScaledVector(r, x * K).addScaledVector(up, y * K)); }
      }
      icing.end();
    }
    return G.finishDrawing();
  } catch (e) { console.warn('demoDrawObject', e); return null; }
}
// 用 demoHand 拿著物件 id（已經被拿著就沿用那隻手）；center = 物件中心直接到手的位置。回傳物件或 null
function drawnHold(id, center) {
  const o = drawn.byId(id); if (!o) return null; scene.updateMatrixWorld(true);
  if (o.holder) { if (center) drawn.centerHeld(o.holder); return o; }
  if (drawn.holding(demoHand)) drawn.release(demoHand, true);
  camera.getWorldPosition(_w); camera.getWorldDirection(_w2); demoHand.hold.copy(_w).addScaledVector(_w2, 0.5); demoHand.holdQuat.identity(); demoHand.pos.copy(demoHand.hold);
  return drawn.grab(demoHand, o, center) ? o : null;
}
const drawnInfo = (id) => drawn.stats().list.find((x) => x.id === id) || null;
function drawnPlace(id, onHouse) {
  const o = drawnHold(id, true); if (!o) return null; const h = o.holder;
  if (onHouse) { // 手移到屋子表面外 6 cm（屋內＝內牆、屋外＝正面外牆）→ 放開 = 貼到 house.decorLayer
    L2W(0.2, 0.42, house.inside ? 0.2 : 0.42, _w); if (!house.nearestSurface(_w, 2 * house.root.scale.x, _w3, _w2)) return null;
    if (h === demoHand) h.hold.copy(_w3).addScaledVector(_w2, 0.06);
  } else if (h === demoHand) { // 手移到旁邊空的地方 → 放開 = 落到下方表面
    if (stage3.phase === 'table') h.hold.set(0.75, 1.25 + playArea.position.y, -0.35);
    else { camera.getWorldPosition(_w); camera.getWorldDirection(_w2); _w2.y = 0; _w2.normalize(); h.hold.copy(_w).addScaledVector(_w2, 0.7); h.hold.y -= 0.25; }
  }
  drawn.release(h); return o;
}
window.__gb = {
  get praiseStats() { return { ...praiseStats }; }, firePlaced() { for (const f of [...placedEvents]) f(); },
  // v0.3 第 14 項：選單狀態 { mode: 'none'|'confirm'|'adult'|'hold', paused, holdProgress, autoCloseLeft, hover, ... }；menuButton(id) = 按鈕中心世界座標＋從相機指過去的方向
  get menu() { return menu.debug.state; }, openAdult: () => menu.openAdult(), askFinish: () => (finishAllowed() ? menu.askFinish() : false), closeMenu: () => menu.close(),
  menuButton(id) { const p = menu.buttonWorld(id); if (!p) return null; camera.getWorldPosition(_w); const d = p.clone().sub(_w).normalize(); return { pos: p.toArray(), cam: _w.toArray(), dir: d.toArray() }; },
  // v0.4 第 3 項：轉盤狀態；turntableButton('left'|'right') = 按鈕中心世界座標＋從相機指過去的方向
  get turntable() { return { angle: turntable.angle, omega: turntable.omega, enabled: turntable.enabled, held: turntable.held, visible: turntable.sign.visible }; },
  turntableButton(side) { const p = turntable.buttonWorld(side); camera.getWorldPosition(_w); const d = p.clone().sub(_w).normalize(); return { pos: p.toArray(), cam: _w.toArray(), dir: d.toArray() }; },
  get pet() { return pet.stats(); }, petCheer: (k) => pet.cheer(k),
  // 畫好的物件：demoDrawObject() → id；drawnGrab(id) 拿到相機前 0.5 m；drawnScale(id, k) 乘上 k（沒拿著會先原地拿起來，回傳新倍率）；
  // drawnPlaceGround(id) 放開落到下方表面（落定後 resolve { id, scale, state, ... }）；drawnPlaceHouse(id) 貼到屋子；eraseDrawn(id)；undo()；finishDrawing()；
  // drawnStats = { objects, pending, actions, strokes, list:[{ id, scale, state, strokes, visible, y }] }
  demoDrawObject, finishDrawing: () => G.finishDrawing(), undo: () => { try { return G.undo(); } catch (e) { console.warn('undo', e); return null; } },
  drawnGrab(id) { try { return !!drawnHold(id, true); } catch (e) { console.warn('drawnGrab', e); return false; } },
  drawnScale(id, k) { try { const o = drawnHold(id, false); return o ? drawn.scaleHeld(o.holder, +k) : null; } catch (e) { console.warn('drawnScale', e); return null; } },
  drawnPlaceGround(id) {
    return new Promise((resolve) => {
      let o = null; try { o = drawnPlace(id, false); } catch (e) { console.warn('drawnPlaceGround', e); } if (!o) { resolve(null); return; }
      let n = 0; const t = setInterval(() => { if (o.state !== 'fall' || ++n > 200) { clearInterval(t); resolve(drawnInfo(id)); } }, 30);
    });
  },
  drawnPlaceHouse(id) { try { return drawnPlace(id, true) ? drawnInfo(id) : null; } catch (e) { console.warn('drawnPlaceHouse', e); return null; } },
  eraseDrawn(id) { try { return drawn.eraseObject(drawn.byId(id)); } catch (e) { console.warn('eraseDrawn', e); return false; } },
  get drawnStats() { return drawn.stats(); },
  get G() { return G; }, get THREE() { return THREE; },
  get state() { return stateName; }, setState, restNow: restReminder, get playSec() { return playSec; },
  get timeLeft() { return stateName === 'level2' || stateName === 'level2-done' ? stage3.timeLeft : timeLeft; },
  setTimeLeft(s) { if (stateName === 'level2') stage3.timeLeft = s; else timeLeft = s; if (s > WARN_AT) { warned = false; setTempo(100); } },
  // 第 3 段：立刻進屋（跳過等待，直接到第二關）、自動佈置 n 個提示框、拍照（回傳 dataURL）、最後一張照片
  enterHouse() { try { if (stateName !== 'level2') setState('level2'); return true; } catch (e) { console.warn('enterHouse', e); return false; } },
  demoLevel2(n = 4) { try { return stage3.demoLevel2(n); } catch (e) { console.warn('demoLevel2', e); return 0; } },
  takePhoto() { try { return stage3.shoot(); } catch (e) { console.warn('takePhoto', e); return null; } },
  get lastPhoto() { return stage3.finale.lastPhoto; },
  santaStart() { try { return stage3.santaStart(); } catch (e) { console.warn('santaStart', e); return false; } }, get santa() { return stage3.santa; },
  // v0.4 雪橇測試：santaDbg() = 路線／位置／字／星光粉狀態；santaStep(秒, dt=1/60) 固定 dt 手動步進；santaPos = 雪橇世界座標；
  // santaOccluded() = 用 Raycaster 對場景中不透明 mesh 測「頭 → 雪橇」視線有沒有被擋（獨立於 santa.js 自己的包圍盒檢查）
  santaDbg() { const g = scene.getObjectByName('santa-flyby'), a = g && g.userData.api; return a ? a.debug() : null; },
  santaStep(sec = 0, sdt = 1 / 60) {
    const g = scene.getObjectByName('santa-flyby'), a = g && g.userData.api; if (!a) return null;
    const up = a._update || a.update;
    for (let i = 0, n = Math.round(sec / sdt); i < n && a.active; i++) { santaSimT += sdt; up(sdt, santaSimT); }
    return a.debug();
  },
  // santaHold(true)：主迴圈不再推進雪橇（只能用 santaStep 步進），截圖時畫面不會跑掉；false 還原
  santaHold(on) {
    const g = scene.getObjectByName('santa-flyby'), a = g && g.userData.api; if (!a) return false;
    if (on && !a._update) { a._update = a.update; a.update = () => {}; } else if (!on && a._update) { a.update = a._update; delete a._update; }
    return !!a._update;
  },
  get santaPos() { const g = scene.getObjectByName('santa-flyby'); return g && g.visible ? g.position.toArray() : null; },
  santaOccluded() {
    const g = scene.getObjectByName('santa-flyby'); if (!g || !g.visible) return null;
    camera.getWorldPosition(_w); _w2.copy(g.position).sub(_w); const dist = _w2.length(); _w2.normalize();
    const rc = new THREE.Raycaster(_w, _w2, 0.3, dist); rc.camera = camera; const hits = rc.intersectObject(scene, true);
    const hit = hits.find((h) => {
      const o = h.object, m = Array.isArray(o.material) ? o.material[0] : o.material;
      if (!o.isMesh || !m || m.visible === false || m.transparent || m.depthWrite === false) return false;
      for (let p = o; p; p = p.parent) if (!p.visible || p === g) return false;
      return true;
    });
    return { occluded: !!hit, by: hit ? hit.object.name || hit.object.type : null, at: hit ? +hit.distance.toFixed(2) : null, dist: +dist.toFixed(2) };
  },
  // v0.4 結尾：finalePhase = 'button'|'fireworks'|'santa'|'card'|'idle'；pressButton() 直接按下大按鈕（舊名 leverPull 指向同一個函式）；townLights = 小鎮燈亮度 0～1
  get finalePhase() { return stage3.finalePhase; }, pressButton, leverPull: pressButton, get townLights() { return stage3.townLights; },
  // 煙火：fireworks = stats；fireworksStep(秒) 以固定 dt=1/60 步進（headless 用）；fireworksTest(秒, {duration}) 沒在放就先開始再步進
  get fireworks() { return stage3.fireworks.stats; }, fireworksStep: (sec, sdt) => stage3.fireworks.simulate(sec, sdt),
  fireworksTest(sec = 0, o = {}) { const f = stage3.fireworks; if (!f.active) f.start(o); return f.simulate(sec); }, fireworksStop: () => stage3.fireworks.stop(),
  firebuttonWorld() { const b = stage3.firebutton; b.group.updateMatrixWorld(true); const p = new THREE.Vector3(0, 0.875, 0).applyMatrix4(b.group.matrixWorld); camera.getWorldPosition(_w); return { pos: p.toArray(), cam: _w.toArray(), dir: p.clone().sub(_w).normalize().toArray(), active: b.active, pressed: b.pressed }; },
  get lastPhotos() { return stage3.lastPhotos; }, get uploadResults() { return stage3.uploadResults; },
  // 屋內截圖：相機轉向 'fireplace' | 'tree' | 'stairs' | 'table' | 'window' | 'door'（只在屋內有效）
  lookAt(name) { try { return stage3.lookAt(name); } catch (e) { console.warn('lookAt', e); return false; } },
  // 第二關射擊：target = 'fireplace'|'tree'|'stairs'|'window'|'door'|'wall' 或 [x, y, z] 世界座標；相機轉向目標後射一發，回傳 { ok, surface, slot }
  shootAt(target, opts) { try { return stage3.shootAt(target, opts); } catch (e) { console.warn('shootAt', e); return { ok: false, reason: 'error', surface: null, slot: null }; } },
  get shootStats() { return G.shooter ? G.shooter.stats() : null; },
  get tutorialStep() { return tutorial.step; }, get tutorialPhase() { return tutorial.phase; }, tutorialDo,
  skipTutorial: () => G.skipTutorial(), skipIntro: () => tutorial.skipIntro(), toggleMute: () => G.toggleMute(), get muted() { return audioState.muted; },
  // 第 7 項：grabScale(k) 把桌機手上的飾品乘上 k（回傳新的 userScale 或 null）；heldInfo() = 手上（沒有就最近一次 dropTest 的）飾品 { type, userScale, state, held }；
  // dropTest() 放開手上的飾品（不吸附），落定後 resolve { state, y, support, userScale }；手上沒東西 resolve null
  grabScale(k) { try { return G.decor.scaleHeld(desktop.hand, +k); } catch (e) { console.warn('grabScale', e); return null; } },
  heldInfo() {
    let it = desktop.hand.held || demoHand.held, held = !!it; if (!it) for (const s of input.sources) if (s.hand.held) { it = s.hand.held; held = true; }
    it = it || lastDropped; return it ? { type: it.userData.type, userScale: it.userData.userScale || 1, state: it.userData.state, held } : null;
  },
  dropTest() {
    return new Promise((resolve) => {
      const h = desktop.hand.held ? desktop.hand : demoHand.held ? demoHand : null; if (!h) { resolve(null); return; }
      const it = lastDropped = h.held, u = it.userData; h.snapValid = false; G.decor.release(h); let n = 0;
      const id = setInterval(() => { if (u.state !== 'fall' || ++n > 200) { clearInterval(id); resolve({ state: u.state, y: it.position.y, support: u.support || null, userScale: u.userScale || 1 }); } }, 30);
    });
  },
  setCamera: (p, t) => desktop.setCamera(p, t), demoIcing, demoDecor, demoGrab, demoDrop, stats,
  setSnow(level) { snowOverride = level == null ? null : level; snowfall.setLevel(snowOverride ?? 1); return snowfall.level; }, // 0 無、1 正常、2 多；null = 回到自動
  setTool: (t) => G.setTool(t), get tool() { return tool; },
  // 輸入模擬（桌機測試用，走和真實 VR 相同的 input.js 路徑）：id = 'pad-left'|'pad-right'|'hand-left'|'hand-right'；
  // o = { primary, pos:[x,y,z], dir:[x,y,z], pinchDist(公尺), fist, grip, buttons }（grip／buttons 會被忽略：握把與 A/B/X/Y 沒有任何作用）；o = null 移除。
  // 設定後立刻同步跑一次輸入更新，回傳 inputState()。
  inputSim(id, o) {
    try {
      if (renderer.xr.isPresenting) return null;
      input.sim(id, o); scene.updateMatrixWorld(true); xr.update(1 / 72); input.update(1 / 72); xr.late(); return input.state();
    } catch (e) { console.warn('inputSim', e); return null; }
  },
  // 每個來源：{ id, kind, handed, active, primary, tool, held(飾品種類或 null), drawing, hover, palCell, sim }
  inputState: () => input.state(), get inputMode() { return input.mode(); },
  // 快捷欄第 i 格（0 拿取、1 糖霜筆、2.. 顏色、之後飾品，最後是 射、擦、復原）；也可以傳名字 'grab'|'pen'|'shoot'|'eraser'|'undo'|'color0'..|飾品種類。回傳是否成功
  paletteSelect(i) { try { if (typeof i === 'string') i = palette.indexOf(i); return !!palette.select(i); } catch (e) { console.warn('paletteSelect', e); return false; } },
  get paletteCount() { return palette.count; },
  setHeight: (cm) => G.adjustHeight(Math.sign(cm - heightCm) || 0),
  // 遊玩邊界：手動大小（公尺；不給 = 回到自動偵測）與目前狀態 { size, source, scale, near, ... }
  setPlaySpace(w, d) { try { return playspace.setManual(w, d); } catch (e) { console.warn('setPlaySpace', e); return null; } },
  get playSpace() { return playspace.debugInfo(); },
};

G.setHeightCm(G.KID_H); // 第一關預設高度（小朋友）
setState('title');
if (AUTOSTART) setState(TUTORIAL ? 'intro' : 'level1'); // ?autostart=1&tutorial=1：從開場介紹開始
