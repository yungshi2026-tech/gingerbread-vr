// 第 3 段的狀態與場景切換：'grow'（屋子放大）→ 'enter'（開門、走進去）→ 'level2'（佈置屋內）→ 'level2-done' → 'finale'（點燈儀式＋煙火＋拍照）。
// v0.4 finale：桌上大按鈕(firebutton.js) → 按下放煙火(fireworks.js，約 17 秒；第一發爆開時小鎮燈串依序亮 town.setLights 0→1)
//   → 鈴鐺＋抬頭看 → 雪橇 → 祝福字 → 拍照＋照片卡片（卡片裡有「再玩一次」）（ritual 階段 fphase）。
// main.js 只把這裡回傳的 states 併進 STATES。每個狀態的 enter 都會自己把前置條件補好（debug 直接跳狀態也沒問題）。
// phase：'table' = 小屋子在台座上、'outside' = 屋子已放大而玩家在屋外、'inside' = 玩家在屋內。
import * as THREE from 'three';
import { setIndoor, sfx, playFinaleMusic, stopFinaleMusic } from './audio.js';
import { createInterior, SCALE, ROOM } from './interior.js';
import { createItemKit2, createTable2, ITEM_TYPES2, TABLE2 } from './items2.js';
import { createDecor } from './decor.js';
import { createFade } from './fade.js';
import { createGrow } from './grow.js';
import { createLevel2 } from './level2.js';
import { createFinale } from './finale.js';
import { createTeleport } from './teleport.js';
import { createShooter } from './shoot.js';
import { createSantaFlyby } from './santa.js';
import { createFireButton } from './firebutton.js';
import { createFireworks } from './fireworks.js';

const EYE = 1.55, _v = new THREE.Vector3(), _d = new THREE.Vector3();

export function createStage3(G, { fast, levelSec, warnAt, setState, getState, music, setTempo, stopInput, speak, lights, pedestal, decor1, demoHand, town }) {
  const { renderer, scene, camera, playArea, house, icing, hud, minimap, desktop, xr } = G;
  const HX = house.root.position.x, HZ = house.root.position.z, FRONT = HZ + ROOM.frontZ, FLOOR = ROOM.floorY; // 屋子中心、前牆的世界 z、屋內地板高度
  const center = new THREE.Vector3(HX, 0, HZ), inXR = () => renderer.xr.isPresenting;
  const fade = createFade(camera), grow = createGrow({ scene, house, scale: SCALE }), interior = createInterior(house);
  const table2 = createTable2(); table2.position.set(0, 0, 0.25); interior.room.add(table2); // 長方形工作桌，靠玩家的長邊離玩家約 0.5 m
  const level2 = createLevel2({ house, interior, scale: SCALE, onFill });
  const bounds = (p, v) => { // 掉落的飾品留在屋內
    const mx = ROOM.halfW - 0.12, mz = ROOM.halfD - 0.12;
    if (Math.abs(p.x - HX) > mx) { p.x = HX + Math.sign(p.x - HX) * mx; v.x = 0; } if (Math.abs(p.z - HZ) > mz) { p.z = HZ + Math.sign(p.z - HZ) * mz; v.z = 0; }
  };
  const decor2 = createDecor({ scene, house, playArea, onHint: (i, t) => hud.showHint(i, t), kit: createItemKit2(), table: table2, types: ITEM_TYPES2, refill: 1, slots: 2,
    snapDist: 0.35, rayFar: 8, sparkle: 0.1, env: { groundY: () => FLOOR, bounds }, slotSnap: level2.slotSnap, onPlace: level2.onPlace });
  decor2.setEnabled(false); decor2.hands.add(desktop.hand); decor2.hands.add(demoHand);
  const finale = createFinale({ renderer, scene, center, inside: { setup: insideSetup, pose: insidePose },
    onUpload: (rs, ok) => { if (ok > 0) hud.showHint('📸', '照片已存到電腦', { silent: true, duration: 3 }); } });
  finale.onReplay(() => { if (G.onNext) G.onNext(); }); // v0.4 第 2 項：卡片裡的「再玩一次」
  const teleport = createTeleport({ scene, floorAt, onLand });
  G.teleport = teleport;
  // 第二關射擊掛飾品：瞄準 → 扳機把飾品拋到牆上（xr.js / desktop.js 透過 G.shooter 呼叫）
  const shooter = createShooter({ scene, camera, house, interior, level2, decor2, onHit: onShot });
  G.shooter = shooter;
  // v0.4 結尾：桌上的放煙火大按鈕（每幀讀 G.input.sources 判斷手指有沒有戳下去）＋真實感煙火
  const fbtn = createFireButton({ scene, camera, input: G.input, sfx, timeout: fast ? 12 : 20, remind: fast ? 6 : 10 });
  const fireworks = createFireworks({ scene, camera, lights, town, sfx, fast });
  fireworks.onFirstBurst(() => { if (fphase === 'fireworks' && !lightsOn) { lightsOn = true; lightT = 0; noteI = 0; } }); // 第一發煙火爆開的那一刻，燈串才開始亮

  let phase = 'table', seq = 0, home = null, tableCm = 0, frame = 0;
  let timeLeft = levelSec, warned = false, lastTick = -1, allT = -1, waitT = 0, entering = false, growDone = false, finT = -1, photoDone = false, replayReady = false;
  const st = () => getState();
  // 淡出 → mid（全黑時換場景）→ 淡入 → done；狀態中途被換掉的話，callback 就不再執行
  function transition(mid, done) { const tok = ++seq; fade.run(() => { if (tok === seq) mid(); }, () => { if (tok === seq && done) done(); }); }

  // ---------- 場景切換（都是立刻完成、可重複呼叫）----------
  // play = { x, z }：這個階段的遊玩中心（VR 裡把遊玩邊界中心對到這裡，見 playspace.js）；省略 = 站位本身
  function placePlayer(x, z, yaw, floorY = 0, pitch = 0, play = null) {
    home = { x, z, yaw, floorY, pitch, play: play || { x, z } };
    if (inXR()) xr.placeAt(x, floorY, z, yaw, home.play); else desktop.setPose(x, floorY + EYE, z, yaw, pitch);
  }
  function setLights(mode) {
    const { hemi, moon, warm } = lights;
    G.renderer.toneMappingExposure = mode === 'inside' ? 0.78 : 0.85; // v0.5：屋內曝光再壓低一點（暖光不過曝）
    if (mode === 'inside') { hemi.color.set(0xffe2c0); hemi.groundColor.set(0x9a6a48); hemi.intensity = 0.28; moon.intensity = 0; interior.lampWorld(warm.position); warm.intensity = 1.4; warm.distance = 8; } // v0.3：壁爐火光是主光源，吊燈只留一點點填光
    else {
      hemi.color.set(0x8a86d8); hemi.groundColor.set(0x8a6a52); hemi.intensity = 1.0; moon.intensity = 0.7;
      if (mode === 'outside') { warm.position.set(HX + 1.2, 3.4, FRONT + 3.2); warm.intensity = 24; warm.distance = 18; } else { warm.position.set(0.5, 1.9, -0.3); warm.intensity = 2.2; warm.distance = 7; }
    }
  }
  const indoorSound = (v) => { try { setIndoor(v); } catch (_) { /* 還沒有聲音也沒關係 */ } };
  // 桌子、台座、沒貼的飾品收起來；屋子放到地面（k = 1 放大完成、0 還是小的，等動畫）
  function prepGrown(k = 1) {
    stopInput(); decor1.setEnabled(false); decor1.clearLoose(); decor1.table.visible = false; pedestal.visible = false; G.resetHeight();
    if (G.turntable) { G.turntable.setEnabled(false); G.turntable.reset(); } // v0.4 第 3 項：放大前（畫面全黑）屋子角度直接歸零
    interior.setVisible(true); interior.setLit(true); grow.set(k); minimap.setBig(SCALE); level2.refresh();
  }
  function goOutside(dist) { // 玩家站在屋子前方 dist 公尺的雪地上，面向屋子
    phase = 'outside'; house.setInside(false); indoorSound(false); setLights('outside'); icing.setScale(1);
    const pz = HZ + dist; placePlayer(HX, pz, 0, 0, 0.12); hud.setAnchor(HX, 0, pz, 0); hud.hintMesh.position.set(0, 1.82, -1.2); hud.setTimerWall(null);
    desktop.setArea((p) => { p.x = Math.max(HX - 7, Math.min(HX + 7, p.x)); p.z = Math.max(FRONT + 0.8, Math.min(HZ + 11, p.z)); }); desktop.setReach({ reach: 14 });
  }
  const KID_TABLE_CM = -10; function setTableCm(n) { decor2.shift((n - tableCm) / 100); tableCm = n; table2.position.y = n / 100; hud.setHeight(n); }
  // 第 3 項：屋內倒數放大，掛在壁爐上方的牆上（壁爐煙囪前方、面向房間中央）；回到屋外／桌上就恢復
  function placeWallTimer() {
    scene.updateMatrixWorld(true);
    const F = interior.furniture || {}, p = F.fireplace, fx = p ? (p.isObject3D ? p.position.x : Array.isArray(p) ? p[0] : p.x) : 0, fz = p ? (p.isObject3D ? p.position.z : Array.isArray(p) ? p[2] : p.z) : -ROOM.halfD;
    let dx = -fx, dz = -fz; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    const my = Number.isFinite(F.mantelY) ? F.mantelY : 1.2, rs = interior.room.getWorldScale(new THREE.Vector3()).x;
    const w = interior.toWorld(fx + dx * 0.3, my + 0.75, fz + dz * 0.3, new THREE.Vector3());
    hud.setTimerWall(w, Math.atan2(dx, dz), 1.5 * rs / 0.62); // 寬約 1.5 個房間公尺
  }
  function goInside() { // 玩家站在屋內中央（圓桌後面），面向前牆
    if (tableCm === 0) setTableCm(KID_TABLE_CM); // 第 8 項：屋內圓桌預設降低 10 cm
    phase = 'inside'; house.setInside(true); indoorSound(true); setLights('inside'); icing.setScale(3); level2.refresh();
    placePlayer(HX, HZ - 0.6, Math.PI, FLOOR, -0.18, { x: HX, z: HZ }); // VR：邊界中心 = 房間中央
    hud.setAnchor(HX, FLOOR + 0.37, HZ + 0.1, Math.PI); hud.hintMesh.position.set(0, 2.45, -0.9); placeWallTimer(); // v0.3：修好被註解吃掉的 HUD 錨點（v0.2 屋內面板漂在遠處的原因）；倒數掛到壁爐上方
    const mx = ROOM.halfW - 0.35, mz = ROOM.halfD - 0.35; // 桌機 WASD：限制在屋內，不能穿牆
    desktop.setArea((p) => { p.x = Math.max(HX - mx, Math.min(HX + mx, p.x)); p.z = Math.max(HZ - mz, Math.min(HZ + mz, p.z)); }); desktop.setReach({ hold: 0.8, drop: 0.2, reach: 8, pick: 5 });
  }
  // 回到台座上的小屋子（keep = 保留已貼的飾品和糖霜；再玩一次時全部清掉）
  function toTable(keep = true, soft = false) { // soft = 正在淡出淡入的過程中呼叫，不要打斷它
    if (!soft) { seq++; fade.clear(); } stopInput(); finale.stop(); fireworks.stop(); stopFinaleMusic(); santaStop(); santaWait = -1; fbtn.setActive(false); setTown(1); ritualTo('idle'); cardWait = -1; teleport.setEnabled(false); grow.showMarker(false); grow.door(0, true); grow.set(0);
    shooter.setEnabled(false); decor2.setEnabled(false); level2.setActive(false); G.setActiveDecor(decor1);
    if (!keep) { icing.clear(); decor2.reset(); level2.reset(); decor1.reset(); } else decor1.refill();
    if (G.turntable) G.turntable.reset(); // v0.4 第 3 項：回到台座一律角度歸零（牌座的顯示由 main.js 依狀態決定）
    pedestal.visible = true; decor1.table.visible = true; interior.setVisible(false); interior.setLit(false); minimap.setBig(1);
    house.setInside(false); indoorSound(false); setLights('table'); icing.setScale(1); hud.setAnchor(); hud.hintMesh.position.set(0, 1.82, -1.2); hud.setTimerWall(null); hud.setSticky(null);
    tableCm = 0; table2.position.y = 0; G.setHeightCm(G.KID_H); desktop.setArea(null); desktop.setReach(); home = null; phase = 'table'; replayReady = false;
    if (inXR()) xr.onSessionStart(); else desktop.home();
  }
  function ensure(want, dist = 7) { // debug 直接跳狀態：把世界立刻擺成需要的樣子
    seq++; fade.clear(); if (phase === 'table') prepGrown(1); else if (grow.k < 1 || grow.busy) grow.set(1);
    if (want === 'inside') { if (phase !== 'inside') goInside(); } else goOutside(dist);
  }

  // ---------- 瞬移（VR 右搖桿）：只能落在屋內地板，'enter' 時還可以落在門口 ----------
  function floorAt(x, z) {
    const dx = Math.abs(x - HX), dz = z - HZ;
    if (dx < ROOM.halfW + 0.2 && Math.abs(dz) < ROOM.halfD + 0.2) return { y: FLOOR, ok: dx < ROOM.halfW - 0.3 && Math.abs(dz) < ROOM.halfD - 0.3 };
    return { y: 0, ok: st() === 'enter' && dx < 1.4 && z > FRONT && z < FRONT + 3.2 };
  }
  function onLand(p) {
    if (p.y > 0.05 && phase !== 'inside') { enterHouse(); return; } // 從屋外落到屋內 = 走進屋子
    sfx.click(); if (inXR()) xr.placeAt(p.x, p.y, p.z); else desktop.setPose(p.x, p.y + EYE, p.z, desktop.state.yaw, desktop.state.pitch);
  }
  // 走進屋子：淡出 → 搬到屋內 → 淡入 → 第二關
  function enterHouse() {
    if (st() !== 'enter' || entering) return false;
    entering = true; sfx.click(); grow.showMarker(false); hud.setSticky(null);
    transition(() => { goInside(); setState('level2'); }); return true;
  }
  const BTN_ENTER = { mesh: grow.hit, click: enterHouse, desktop: true };
  window.addEventListener('keydown', (e) => { if (e.code === 'Enter' && !e.repeat && st() === 'enter') enterHouse(); });

  function onFill(slot, count, total) {
    sfx.target(); decor2.burst(slot.center, 26);
    if (count >= total) { hud.showHint('🌟', '全部佈置好了！', { duration: 4 }); speak('全部佈置好了！'); allT = 1.6; }
    else hud.showHint('⭐', `${count} / ${total}`, { silent: true, duration: 1.6 });
  }
  function onShot(r) { // 射擊結果的短提示（命中提示框的提示由 onFill 負責）
    if (r.full) hud.showHint('📦', '飾品太多了', { silent: true, duration: 1.6 });
    else if (r.floor) { hud.showHint('⬇️', '掉到地上了，飾品飛回桌上', { silent: true, duration: 1.6 }); speak('飾品飛回桌上'); }
    else if (r.ok && !r.slot) hud.showHint('✨', `貼上了！已貼 ${r.placed} 個`, { silent: true, duration: 1.2 });
  }
  // debug：朝目標射一發。target = 'fireplace'|'tree'|'stairs'|'window'|'door'|'wall' 或 [x, y, z] 世界座標；回傳 { ok, surface, slot }
  function shootAt(target, opts = {}) {
    const fail = (reason) => ({ ok: false, reason, surface: null, slot: null });
    if (st() !== 'level2' || phase !== 'inside') return fail('not-level2');
    const F = interior.furniture || {}; let T = null;
    if (Array.isArray(target)) T = new THREE.Vector3(target[0], target[1], target[2]);
    else {
      const pts = { fireplace: F.fireplace, tree: F.tree, stairs: F.stairsLanding, window: [-1.43, 1.62, ROOM.halfD], door: [0, 1.1, ROOM.halfD], wall: [0.84, 2.55, ROOM.halfD] };
      if (!(target in pts)) return fail('bad-target');
      T = roomPt(pts[target]);
    }
    if (!T || !Number.isFinite(T.x + T.y + T.z)) return fail('bad-target');
    const o = { instant: true, ...opts }; // 預設直接到位（headless 測試馬上讀得到結果）；{ instant: false } 可以看飛行動畫
    if (inXR()) return shooter.shootAt(T, null, o);
    // 桌機：相機轉向目標（有名字的先用 lookAt 站到好位置，再把準心對準目標點），更新預覽後發射
    if (typeof target !== 'string' || !lookAt(target)) desktop.setCamera([HX, FLOOR + 1.5, HZ - 0.6], [T.x, T.y, T.z]);
    else desktop.setCamera([desktop.state.pos.x, desktop.state.pos.y, desktop.state.pos.z], [T.x, T.y, T.z]);
    scene.updateMatrixWorld(true); desktop.syncHand();
    if (desktop.hand.held) decor2.release(desktop.hand);
    shooter.aim(desktop.hand, true); return shooter.fire(desktop.hand, { force: true, ...o });
  }
  function shoot() { // 拍成果照（屋外＋屋內兩張）：快門聲＋柔和的白色淡入淡出（最大透明度 0.5）；回傳第一張的 dataURL
    const photos = finale.takePhotos(); sfx.shutter(); fade.flash(0.5, 0.3);
    camera.getWorldPosition(_v); camera.getWorldDirection(_d); finale.showPhoto(_v, Math.atan2(-_d.x, -_d.z)); return photos.length ? photos[0].dataURL : null;
  }
  // 屋內照：暫時打開屋內（看得見、內側玻璃、屋內燈光），回傳還原函式
  function insideSetup() {
    const wasIn = house.inside, wasVis = interior.room.visible;
    interior.setVisible(true); house.setInside(true); setLights('inside');
    return () => { house.setInside(wasIn); interior.setVisible(wasVis); setLights(phase === 'inside' ? 'inside' : phase === 'outside' ? 'outside' : 'table'); };
  }
  // 屋內相機：房間四個高處角落（約 2.4 m）之中，避開樓梯那一角，挑離壁爐和聖誕樹都夠遠的，往房間中央斜下看
  function insidePose(cam) {
    scene.updateMatrixWorld(true);
    const F = interior.furniture || {}, xz = (p) => (p ? (p.isObject3D ? p.position : Array.isArray(p) ? { x: p[0], z: p[2] } : p) : null);
    const fp = xz(F.fireplace), tr = xz(F.tree), stl = xz(F.stairsLanding), cx = ROOM.halfW - 0.4, cz = ROOM.halfD - 0.35;
    const ok = (p) => p && Number.isFinite(p.x) && Number.isFinite(p.z), d2 = (a, b) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2;
    let corners = [[1, 1], [-1, 1], [1, -1], [-1, -1]].map(([sx, sz]) => ({ x: sx * cx, z: sz * cz }));
    if (ok(stl)) { corners.sort((a, b) => d2(a, stl) - d2(b, stl)); corners = corners.slice(1); }
    const score = (c) => Math.min(ok(fp) ? d2(c, fp) : 99, ok(tr) ? d2(c, tr) : 99);
    corners.sort((a, b) => score(b) - score(a));
    const c = corners[0], tgt = { x: 0, z: 0 }; let n = 1;
    for (const p of [fp, tr]) if (ok(p)) { tgt.x += p.x; tgt.z += p.z; n++; }
    tgt.x /= n; tgt.z /= n;
    const y = Math.min(2.4, ROOM.wallH - 0.15), pos = interior.toWorld(c.x, y, c.z, new THREE.Vector3()), at = interior.toWorld(tgt.x, 0.85, tgt.z, new THREE.Vector3());
    cam.position.copy(pos); cam.lookAt(at);
  }

  // ---------- 結尾彩蛋：聖誕老公公雪橇飛過＋星光大字（santa.js）；每次觸發新建，結束就 dispose ----------
  let santa = null, santaWait = -1, santaInfo = { active: false, done: false, phase: 'idle', t: 0 };
  function santaStop() { if (santa) { santa.dispose(); santa = null; } santaInfo.active = false; }
  function onSantaPhase(p) { // 前奏：「抬頭看！」提示（語音由 santa.js 自己說）；結束：儀式往下走到拍照
    if (p === 'prelude') hud.showHint('👆', '抬頭看！', { duration: 3, silent: true });
    else if (p === 'done') santaFinished();
  }
  function santaStart() {
    santaStop(); santaWait = -1;
    try { santa = createSantaFlyby({ scene, camera, speed: fast ? 2 : 1, onPhase: onSantaPhase, town }); santa.start(); santaInfo = { active: true, done: false, phase: santa.phase, t: 0 }; return true; }
    catch (e) { console.warn('santa', e); santaStop(); santaInfo = { active: false, done: true, phase: 'done', t: 0 }; return false; } // 失敗也要讓「再玩一次」出現
  }

  // ---------- 結尾儀式（finale 狀態內）：fphase = 'idle' | 'button' | 'fireworks' | 'santa' | 'card'；每一步最多 90 秒（真實時間）就自動往下走 ----------
  let fphase = 'idle', stepT = 0, lightT = 0, noteI = 0, cardWait = -1, buttonPlace = false, townP = 1, lightsOn = false;
  const STEP_MAX = 90, LIGHT_SEC = fast ? 1.8 : 4.5, NOTE_SEC = 0.35;
  const easeIO = (x) => (x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2);
  function setTown(p) { townP = p; try { if (town && town.setLights) town.setLights(p); } catch (e) { console.warn('town.setLights', e); } }
  function ritualTo(p) { fphase = p; stepT = 0; }
  let deskTw = null; // v0.5：桌機結尾的視角緩動 { a, b, t, dur }
  function deskPitch(to, dur = 0.9) { if (!inXR()) deskTw = { a: desktop.state.pitch, b: to, t: 0, dur }; }
  function buttonText() { // 依目前的輸入方式換說法
    const m = G.input && G.input.mode ? G.input.mode() : 'desktop';
    return m === 'hand' ? '用手指按下紅色大按鈕' : m === 'pad' || inXR() ? '指著紅色大按鈕，按扳機' : '點一下紅色大按鈕';
  }
  function santaFinished() { if (fphase === 'santa' && cardWait < 0) cardWait = 0.6; } // 雪橇彩蛋結束 → 0.6 秒後拍照
  function toCard() { // 拍照（此時小鎮燈全亮）＋照片卡片 → 再玩一次
    santaStop(); santaWait = -1; cardWait = -1; ritualTo('card');
    photoDone = true; shoot(); showReplay();
  }
  function ritualUpdate(rdt) {
    stepT += rdt;
    if (buttonPlace) { // 進到屋外後的第一幀：用當下的頭位置與朝向擺按鈕桌（前方 1.0 m、偏右 0.55 m、地面上），之後固定
      buttonPlace = false; camera.getWorldPosition(_v); camera.getWorldDirection(_d); fbtn.placeFor(_v, Math.atan2(-_d.x, -_d.z), 0);
      deskPitch(-0.36); // v0.5 桌機：低頭看得到紅色大按鈕（原本按鈕在畫面下緣外面）
    }
    if (deskTw) { // 桌機視角緩動（VR 不動玩家的頭）
      if (inXR()) deskTw = null;
      else { deskTw.t = Math.min(1, deskTw.t + rdt / deskTw.dur); desktop.state.pitch = deskTw.a + (deskTw.b - deskTw.a) * easeIO(deskTw.t); if (deskTw.t >= 1) deskTw = null; }
    }
    if (fphase === 'button') {
      if (fbtn.pressed) { // 按下 → 放煙火（大雪也開始）；燈串等第一發爆開才亮（onFirstBurst）
        hud.setSticky(null); hud.hideHint(); ritualTo('fireworks'); lightsOn = false; lightT = 0; noteI = 0;
        fireworks.start({ duration: fast ? 9 : 17 }); finale.start(); playFinaleMusic(); // v0.5：結尾曲（約 15 秒，和煙火差不多長）
        deskPitch(0.42, 1.6); // v0.5 桌機：慢慢抬頭看煙火（屋頂上方的天空）
      } else if (stepT > STEP_MAX) fbtn.debugPress();
    } else if (fphase === 'fireworks') { // 燈串 0 → 1（easeInOut），每 0.35 秒一個上行音符；煙火放完再 1 秒 → 雪橇
      if (lightsOn) {
        lightT += rdt; setTown(easeIO(Math.min(1, lightT / LIGHT_SEC)));
        // v0.5：拿掉燈亮起時的音樂盒音階（會和結尾曲混在一起）
        if (lightT >= LIGHT_SEC) { setTown(1); lightsOn = false; }
      }
      if (!fireworks.active || stepT > STEP_MAX) { lightsOn = false; setTown(1); ritualTo('santa'); santaWait = 1.0; cardWait = -1; }
    } else if (fphase === 'santa') { // 煙火結束 1 秒 → 鈴鐺＋抬頭看 → 雪橇 → 祝福字；結束（或卡住 90 秒）才拍照
      if (santaWait > 0) { santaWait -= rdt; if (santaWait <= 0) { santaWait = -1; if (!santaStart()) santaFinished(); } }
      if (cardWait >= 0) { cardWait -= rdt; if (cardWait <= 0) toCard(); }
      else if (stepT > STEP_MAX) { santaStop(); toCard(); }
    }
  }
  function showReplay() { if (st() === 'finale' && photoDone && !replayReady) { replayReady = true; if (finale.hasCard) finale.setReplay(true); else hud.showNext(true, '🔁 再玩一次'); } }

  // ---------- 截圖用：桌機相機在屋內轉向指定物件（只在 phase === 'inside' 有效）----------
  const roomPt = (p) => { // 房間公尺座標 → 世界座標（接受 Object3D / Vector3 / 陣列）
    if (!p) return null;
    if (p.isObject3D) return p.getWorldPosition(new THREE.Vector3());
    const [x, y, z] = Array.isArray(p) ? p : [p.x, p.y, p.z];
    const w = interior.toWorld(x, Number.isFinite(y) ? y : 1.1, z, new THREE.Vector3()); // toWorld(x, y, z, out)；沒有 y 的物件看 1.1 m 高
    return w && Number.isFinite(w.x) ? w : null;
  };
  function lookAt(name) {
    if (phase !== 'inside' || inXR()) return false;
    const F = interior.furniture || {}, top = TABLE2.topY;
    const pts = { fireplace: F.fireplace, tree: F.tree, stairs: F.stairsLanding, window: [-1.43, 1.62, 1.8], door: [0, 1.1, 1.8] };
    let T;
    if (name === 'table') { scene.updateMatrixWorld(true); T = table2.localToWorld(new THREE.Vector3(0, top, 0)); }
    else if (name === 'window') { const a = roomPt(pts.window), b = roomPt([1.43, 1.62, 1.8]); T = a && b ? a.add(b).multiplyScalar(0.5) : null; } // 兩扇前窗一起看
    else if (name in pts) T = roomPt(pts[name]);
    if (!T) return false;
    // 相機站在目標的「房間中央那一側」約 2.2 m、眼睛高度，限制在牆內
    const mx = ROOM.halfW - 0.3, mz = ROOM.halfD - 0.3;
    let dx = HX - T.x, dz = HZ - T.z; const len = Math.hypot(dx, dz);
    if (len < 0.3) { dx = 0; dz = -1; } else { dx /= len; dz /= len; }
    const d = name === 'table' ? 1.3 : 2.2;
    const px = Math.max(HX - mx, Math.min(HX + mx, T.x + dx * d)), pz = Math.max(HZ - mz, Math.min(HZ + mz, T.z + dz * d));
    desktop.setCamera([px, FLOOR + (name === 'table' ? 1.45 : 1.5), pz], [T.x, T.y, T.z]); scene.updateMatrixWorld(true);
    return true;
  }

  // ---------- 狀態 ----------
  const states = {
    grow: {
      enter() {
        hud.showTimer(false); hud.showNext(false); hud.hideHint(); decor1.setEnabled(false); music(true, 96, 0.4); growDone = false; waitT = 0;
        if (G.turntable) G.turntable.home(0.6); // 牌座收起、屋子在淡出的 0.5 秒內平順轉回 0（全黑時 prepGrown 再直接歸零）
        transition(() => { grow.door(0, true); prepGrown(0); goOutside(7); }, () => {
          sfx.grow(); hud.showHint('✨', '薑餅屋變大了！', { silent: true, duration: 4 }); speak('薑餅屋變大了！');
          grow.start(fast ? 2 : 5, () => { growDone = true; });
        });
      },
      update(dt, rdt) { if (growDone) { waitT += rdt; if (waitT > 0.5) setState('enter'); } },
      exit() {},
    },
    enter: {
      enter() {
        if (phase !== 'outside' || grow.k < 1 || grow.busy) ensure('outside');
        hud.showTimer(false); hud.showNext(false); entering = false; waitT = 0;
        grow.door(1); sfx.open(); grow.showMarker(true, HX, FRONT + 1.3); teleport.setEnabled(true);
        hud.setSticky('🚪', inXR() ? '走進屋子！指著發光圈按扳機' : '走進屋子！點發光圈或按 Enter'); speak('走進屋子！');
      },
      update(dt, rdt) {
        if (entering) return;
        waitT += rdt; camera.getWorldPosition(_v);
        if (waitT > (fast ? 4 : 5) || Math.hypot(_v.x - HX, _v.z - (FRONT + 1.3)) < 0.6) enterHouse(); // v0.6：5 秒沒動作就自動進去（原本 8 秒）；走到圈上也算
      },
      exit() { grow.showMarker(false); hud.setSticky(null); entering = false; teleport.cancel(); },
    },
    level2: {
      enter() {
        if (phase !== 'inside') ensure('inside');
        timeLeft = levelSec; warned = false; lastTick = -1; allT = level2.filled >= level2.total ? 1.6 : -1;
        grow.door(0); G.setActiveDecor(decor2); decor2.refill(); decor2.setEnabled(true); level2.setActive(true); shooter.setEnabled(true); teleport.setEnabled(true);
        hud.showTimer(true); hud.showNext(false); hud.setTimer(timeLeft, false); music(true, 100, 0.5);
        hud.showHint('🎀', '把飾品放進發光的框框！', { duration: 4.5 }); speak('把飾品放進發光的框框！');
      },
      update(dt, rdt) {
        timeLeft -= rdt;
        if (!warned && timeLeft <= warnAt) { warned = true; sfx.warn(); setTempo(120); hud.showHint('⏰', `剩 ${warnAt} 秒！`, { silent: true, duration: 3.2 }); speak('快沒時間了'); }
        hud.setTimer(Math.max(0, timeLeft), timeLeft <= warnAt);
        const s = Math.ceil(timeLeft); if (timeLeft <= 10 && timeLeft > 0 && s !== lastTick) { lastTick = s; sfx.tick(); }
        if (allT > 0) { allT -= rdt; if (allT <= 0) { setState('level2-done'); return; } } // 全部放滿：提前過關
        if (timeLeft <= 0) setState('level2-done');
      },
      exit() { stopInput(); shooter.setEnabled(false); decor2.setEnabled(false); level2.setActive(false); teleport.setEnabled(false); }, // shooter 先停：還在飛的飾品直接貼上
    },
    'level2-done': {
      enter() {
        if (phase !== 'inside') ensure('inside');
        G.setActiveDecor(decor2); decor2.setEnabled(false); waitT = 0; hud.showTimer(true); hud.setTimer(Math.max(0, timeLeft), true);
        music(false); sfx.timeup(); hud.showHint('🎉', '完成！', { silent: true, duration: 3 });
      },
      update(dt, rdt) { waitT += rdt; if (waitT > (fast ? 1.5 : 3)) setState('finale'); },
      exit() {},
    },
    finale: {
      enter() {
        hud.showTimer(false); hud.showNext(false); decor2.setEnabled(false); level2.setActive(false); teleport.setEnabled(false); finT = -1; photoDone = false; replayReady = false;
        santaStop(); santaWait = -1; cardWait = -1; fireworks.stop(); fbtn.setActive(false); ritualTo('idle'); lightsOn = false;
        transition(() => { // 站在街燈圈裡面（再往後，頭頂的燈串會擋住屋子）；小鎮燈先全暗、出現桌上的大按鈕（煙火和拍照都等到後面）
          if (phase === 'table') prepGrown(1); else grow.set(1);
          grow.door(0, true); grow.showMarker(false); goOutside(7.7); setTown(0); music(true, 104, 0.5); finT = 0;
          fbtn.setActive(true); buttonPlace = true; ritualTo('button'); hud.setSticky('🎆', buttonText(), true); // 語音 press_button 由 firebutton.js 說
        });
      },
      update(dt, rdt) { if (finT < 0) return; finT += rdt; ritualUpdate(rdt); },
      exit() {
        finale.stop(); santaStop(); santaWait = -1; cardWait = -1; hud.showNext(false); hud.setSticky(null); replayReady = false; finT = -1;
        fireworks.stop(); stopFinaleMusic(); fbtn.setActive(false); setTown(1); ritualTo('idle'); lightsOn = false; // 離開結尾：煙火停（燈光還原）、按鈕桌收起、燈串還原
      },
    },
  };

  return {
    states, fade, grow, interior, level2, decor2, finale, teleport, shooter, shootAt,
    get phase() { return phase; }, get replayReady() { return replayReady; }, get replayBtn() { return finale.hasCard ? finale.replayBtn : null; },
    get lastPhotos() { return finale.lastPhotos; }, get uploadResults() { return finale.uploadResults; },
    get timeLeft() { return timeLeft; }, set timeLeft(s) { timeLeft = s; if (s > warnAt) warned = false; },
    button: (name) => (name === 'enter' && !entering ? BTN_ENTER : name === 'finale' && fphase === 'button' && fbtn.active && !fbtn.pressed ? fbtn.button : null), // 結尾：放煙火大按鈕（指著按扳機／捏合／桌機點一下）
    enterHouse, toTable, shoot,
    // v0.3 第 14 項：「我畫好了」→「好了，下一關！」：停止射擊／輸入，等同 level2-done 但不等 3 秒，直接到結尾（點燈儀式）
    finishLevel2Now() {
      if (st() !== 'level2' && st() !== 'level2-done') return false;
      stopInput(); shooter.setEnabled(false); decor2.setEnabled(false); level2.setActive(false); teleport.setEnabled(false);
      music(false); sfx.timeup(); setState('finale'); return true;
    },
    // 大人選單「這關重來」（第二關）：提示框全部重新空著、飛行中的飾品清掉、計時回滿；人已經在屋內，所以不重新放大／傳送
    restartLevel2() {
      if (st() !== 'level2' && st() !== 'level2-done') return false;
      stopInput(); shooter.setEnabled(false); // 先停：還在飛的飾品落定，下面再一起清掉
      decor2.reset(); level2.reset(); level2.refresh(); hud.setSticky(null);
      timeLeft = levelSec; warned = false; lastTick = -1; allT = -1; setTempo(100);
      if (phase !== 'inside') ensure('inside');
      setState('level2'); return true; // phase 已是 'inside'：level2.enter 不會再呼叫 ensure
    },
    santaStart, // 測試用：直接觸發結尾彩蛋
    get santa() { return { ...santaInfo }; },
    // 結尾儀式（測試用）：目前階段、直接按下大按鈕、小鎮燈目前亮度（0～1）、煙火（stats、simulate）
    get finalePhase() { return fphase; }, pressButton: () => fbtn.debugPress(), get townLights() { return townP; }, firebutton: fbtn, fireworks,
    // 再玩一次：淡出 → 全部清掉、屋子縮回台座 → 第一關
    replay() { if (st() !== 'finale') return false; sfx.click(); hud.showNext(false); finale.setReplay(false); replayReady = false; transition(() => { toTable(false, true); setState('level1'); }); return true; },
    // 進／出 VR 之後，把玩家放回這個階段該站的位置
    // live = VR 進行中（遊玩邊界剛讀到／重新定位）：保留目前頭的姿勢，只重新套用縮放與邊界中心
    rehome(live = false) {
      if (!home) { if (inXR()) xr.onSessionStart(); return; } // 第一關：xr.onSessionStart 會對齊台座旁的遊玩中心
      if (inXR() && !live) { camera.position.set(0, 1.6, 0); camera.quaternion.identity(); }
      placePlayer(home.x, home.z, home.yaw, home.floorY, home.pitch, home.play);
    },
    // 屋內調高度：只動圓桌（屋子已經在地上了）
    adjustHeight(dir) {
      const n = Math.max(-20, Math.min(30, tableCm + dir * 5)); if (n === tableCm || phase !== 'inside') return;
      decor2.shift((n - tableCm) / 100); tableCm = n; table2.position.y = n / 100; hud.setHeight(n); sfx.click();
    },
    lookAt,
    // 自動把 n 個第二關飾品放到提示框上（走真正的抓取 → 吸附 → 放開路徑）
    demoLevel2(n = 4) {
      if (st() !== 'level2') setState('level2');
      scene.updateMatrixWorld(true); level2.refresh(); if (demoHand.held) decor2.release(demoHand);
      let done = 0;
      for (const s of level2.slots) {
        if (done >= n) break; if (s.filled) continue;
        decor2.refill(); demoHand.hold.copy(s.center).addScaledVector(s.normal, 0.25); demoHand.holdQuat.copy(s.quat);
        if (!decor2.grabType(demoHand, s.type)) continue;
        decor2.updateHand(demoHand, 0.016); if (!demoHand.snapValid) { demoHand.snapValid = false; decor2.release(demoHand); continue; }
        decor2.release(demoHand); done++;
      }
      return done;
    },
    update(dt, rdt, t, paused = false) { // paused：大人選單開著 → 按鈕與煙火停住
      frame++; fade.update(rdt); grow.update(dt, t); interior.update(dt, t); teleport.update(t);
      if (phase !== 'table') { shooter.update(dt); decor2.update(dt, t); level2.update(dt, t); }
      finale.update(dt);
      fbtn.update(paused ? 0 : rdt, t); fireworks.update(paused ? 0 : dt, t);
      if (santa) {
        santa.update(rdt, t); santaInfo.active = santa.active; santaInfo.done = santa.done; santaInfo.phase = santa.phase; santaInfo.t = santa.t;
        if (santa.done) { santaStop(); santaFinished(); showReplay(); } // 儀式中：santaFinished 排拍照；照片拍好之後才會出現「再玩一次」
      }
    },
    // 進屋後小鎮只要每兩幀更新一次（從窗戶看出去的雪）
    townStep: () => (phase === 'inside' ? (frame & 1 ? 2 : 0) : 1),
  };
}
