// 開場介紹（'intro'）＋新手導引（'tutorial'）：
//  intro：4 張大圖示卡依序出現（可按扳機／點擊跳過）
//  tutorial：1 抓星星 → 2 貼到屋子 → 3 畫一條糖霜線 →「你學會了」→ 3、2、1 → 第一關
// 指示用的光圈／箭頭都是柔和的呼吸動畫（週期 ≥ 2 秒），不閃爍。導引不計時，貼上的星星與糖霜會留在屋子上。
import * as THREE from 'three';
import { sfx, voiceBusy } from './audio.js';
import { softDotTexture } from './textures.js';
import { HOUSE } from './house.js';

const CARDS = [['🏠', '裝飾薑餅屋'], ['🖌', '擠糖霜畫畫'], ['⭐', '把飾品貼上去'], ['⏱', '你有兩分半！']];
const TARGET = [0, 0.44, HOUSE.D / 2 + 0.01];   // 目標圈（屋子區域座標，正面門的上方）
const LINE_Y = 0.57, LINE_HW = 0.15;             // 第 3 步建議畫線的位置（正面山牆）
const TAU = Math.PI * 2;

export function createTutorial(G, { fast, speak, onIntroDone, onDone, stopInput }) {
  const { scene, hud, decor, house, icing, renderer } = G;
  let phase = 'off', step = 0, tT = 0, introT = 0, cardIdx = -1, count = 0, hintKey = '', placed0 = 0, strokes0 = 0;
  const CARD_SEC = fast ? 1.0 : 2.6, COUNT_SEC = fast ? 0.6 : 1.0, PRAISE_SEC = fast ? 1.0 : 2.2;
  const CARD_MAX = fast ? 1.5 : 5.0; let cardT = 0; // v0.6：每張卡至少 CARD_SEC 秒；語音還沒講完就再等（最多 CARD_MAX 秒），不會把話切掉
  const STEPS_MAX = fast ? 15 : 60; let stepsT = 0; // v0.6：導引最多 60 秒，還沒學完也直接 3、2、1 開始（控制整趟時間）

  // ---- 指示物件：桌上星星的金色光圈、往下指的箭頭、屋子上的目標圈 ----
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: softDotTexture(), color: 0xffc94a, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, fog: false }));
  glow.visible = false; glow.name = 'tut-glow'; scene.add(glow);
  const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.07, 14), new THREE.MeshBasicMaterial({ color: 0xffd23a, transparent: true, opacity: 0.95, fog: false }));
  arrow.rotation.x = Math.PI; arrow.visible = false; arrow.name = 'tut-arrow'; scene.add(arrow);
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xffd23a, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false, fog: false });
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.05, 0.068, 48), ringMat); ring.visible = false; ring.name = 'tut-ring'; house.root.add(ring);
  const ringGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: softDotTexture(), color: 0xffc94a, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
  ringGlow.scale.setScalar(0.3); ring.add(ringGlow);
  const hideMarks = () => { glow.visible = arrow.visible = ring.visible = false; };

  const anyHeld = () => { for (const h of decor.hands) if (h.held) return true; return false; };
  const inXR = () => renderer.xr.isPresenting;
  // 提示依輸入模式換說法（G.input.mode()：'pad' 手把只按扳機、'hand' 追蹤手捏手指、'desktop' 滑鼠）
  const mode = () => (G.input ? G.input.mode() : inXR() ? 'pad' : 'desktop');
  function hintFor(s, m) {
    if (m === 'hand') return s === 1 ? ['✋', '捏一下手指抓起星星'] : s === 2 ? ['⭐', '拿到屋子旁，放開手指貼上'] : ['🖌', '選 🖌，捏住手指畫線'];
    if (m === 'pad') return s === 1 ? ['✋', '選 ✋，按扳機抓起星星'] : s === 2 ? ['⭐', '拿到屋子旁，放開扳機貼上'] : ['🖌', '選 🖌，按住扳機畫線'];
    return s === 1 ? ['✋', '點一下星星'] : s === 2 ? ['⭐', '把星星貼到屋子上'] : ['🖌', '按 2 換糖霜筆，按住滑鼠畫'];
  }
  function refreshHint(silent) {
    const m = mode(), key = step + m; if (key === hintKey) return; hintKey = key;
    const h = hintFor(step, m); hud.setSticky(h[0], h[1], silent); if (!silent) speak(h[1]);
  }
  function setStep(n) {
    step = n; tT = 0; hintKey = '';
    if (n === 2) placed0 = decor.placed();
    if (n === 3) strokes0 = icing.strokes.length;
    ring.position.set(TARGET[0], n === 3 ? LINE_Y : TARGET[1], TARGET[2]); ring.scale.set(n === 3 ? 2.6 : 1, n === 3 ? 0.42 : 1, 1);
    refreshHint(false);
  }
  function finish() {
    phase = 'praise'; step = 0; tT = 0; stopInput(); hideMarks(); hud.setSticky(null); hud.showSkip(false);
    sfx.done(); hud.showCard('👍', '你學會了！準備開始！'); speak('你學會了！準備開始！');
  }
  function startCount() {
    phase = 'count'; step = 0; tT = 0; count = 3; stopInput(); hideMarks(); hud.setSticky(null); hud.showSkip(false);
    hud.showCard('3'); sfx.tick();
  }
  // 檢查目前這一步是否完成（每幀呼叫；debug 的 tutorialDo 也會同步呼叫）
  function check() {
    if (phase !== 'steps') return;
    if (step === 1) { if (anyHeld()) setStep(2); }
    else if (step === 2) {
      const p = decor.placed(); if (p < placed0) placed0 = p;
      if (p > placed0) { sfx.target(); setStep(3); }
    } else if (step === 3) {
      for (let i = strokes0; i < icing.strokes.length; i++) if (icing.lengthOf(i) > 0.10) { finish(); return; }
    }
  }
  function updateMarks(t) {
    const br = 0.5 + 0.5 * Math.sin(t * TAU / 2.4), bob = 0.02 * Math.sin(t * TAU / 2.0); // 呼吸 2.4 秒、箭頭上下 2 秒
    const held = anyHeld(), star = step <= 2 && !held ? decor.trayItem('star') : null;
    glow.visible = !!star;
    if (star) { star.getWorldPosition(glow.position); glow.position.y += 0.01; glow.scale.setScalar(0.24 + 0.06 * br); glow.material.opacity = 0.45 + 0.3 * br; }
    ring.visible = step >= 2; ringMat.opacity = 0.55 + 0.35 * br; ringGlow.material.opacity = 0.2 + 0.2 * br;
    if (step === 1 || (step === 2 && !held)) { arrow.visible = !!star; if (star) arrow.position.copy(glow.position).setY(glow.position.y + 0.15 + bob); }
    else { arrow.visible = true; ring.getWorldPosition(arrow.position); arrow.position.y += (step === 3 ? 0.1 : 0.14) + bob; arrow.position.z += 0.03; }
  }

  return {
    get step() { return step; }, get phase() { return phase; },
    interactive: () => phase === 'steps',
    // 目標圈中心與第 3 步畫線位置（屋子區域座標 → 世界）
    targetWorld(out) { return house.root.localToWorld(out.set(TARGET[0], TARGET[1], TARGET[2] - 0.009)); },
    linePoints() { const a = []; for (let x = -LINE_HW; x <= LINE_HW + 1e-9; x += 0.01) a.push([x, LINE_Y + 0.012 * Math.sin(x * 40), TARGET[2] - 0.009]); return a; },

    // ---- intro ----
    enterIntro() { phase = 'intro'; step = 0; introT = 0; cardIdx = -1; cardT = 0; },
    updateIntro(rdt) {
      introT += rdt; cardT += rdt;
      if (cardIdx >= 0 && (cardT < CARD_SEC || (voiceBusy() && cardT < CARD_MAX))) return;
      const i = cardIdx + 1; cardT = 0;
      if (i >= CARDS.length) { onIntroDone(); return; }
      cardIdx = i; hud.showCard(CARDS[i][0], CARDS[i][1]); speak(CARDS[i][1]);
    },
    skipIntro() { if (phase === 'intro' && introT > 0.5) { sfx.click(); onIntroDone(); return true; } return false; },
    exitIntro() { hud.hideCard(); if (phase === 'intro') phase = 'off'; },

    // ---- tutorial ----
    enter() { phase = 'steps'; stepsT = 0; hud.showSkip(true); setStep(1); },
    update(rdt, t) {
      tT += rdt;
      if (phase === 'steps') { stepsT += rdt; if (stepsT >= STEPS_MAX) { startCount(); return; } refreshHint(true); check(); if (phase === 'steps') updateMarks(t); }
      else if (phase === 'praise') { if (tT >= PRAISE_SEC) startCount(); }
      else if (phase === 'count' && tT >= COUNT_SEC) {
        tT = 0; count--;
        if (count <= 0) { onDone(); return; }
        hud.showCard(String(count)); sfx.tick();
      }
    },
    exit() { phase = 'off'; step = 0; hideMarks(); hud.setSticky(null); hud.showSkip(false); hud.hideCard(); },
    // 跳過導引：直接 3、2、1 → 第一關
    skip() { if (phase !== 'steps' && phase !== 'praise') return false; sfx.click(); startCount(); return true; },
    check,
  };
}
