// 聖誕薑餅屋：音效與配樂都用 WebAudio 即時合成；語音提示是預錄的 mp3（assets/voice/，v0.5 起為 edge-tts 曉臻事先產生），找不到時才退回瀏覽器語音。
//  配樂（v0.5）：assets/music/bgm.mp3 爵士聖誕背景樂循環、小聲襯托（有語音時再壓低）；按下煙火按鈕後播 assets/music/finale.mp3 當結尾（來源見 CREDITS.md）。
//  mp3 載入失敗時才退回原本的音樂盒（公有領域曲調 Jingle Bells、Deck the Halls，即時合成）。
//  環境音：風聲（濾波噪音、慢速起伏）、遠處雪橇鈴鐺、屋內壁爐劈啪聲
//  音效：抓起、貼上、糖霜擠出、回到桌上、倒數、時間到、完成、快門（即時合成）
//  v0.5：鈴鐺（雪橇＋遠處鈴聲）用 assets/sfx/jingle.mp3、煙火爆炸用 assets/sfx/fireworks.mp3（切成單發），載入失敗才退回合成音。
let ctx = null, master = null, sfxBus = null, musicBus = null, ambBus = null, noiseBuf = null, delay = null;
const store = (() => { try { return window.localStorage; } catch { return null; } })();
let volume = Number(store?.getItem('gb-volume') ?? 0.8); if (!(volume >= 0 && volume <= 1)) volume = 0.8;
let muted = store?.getItem('gb-muted') === '1';
const listeners = new Set();
export const audioState = { get volume() { return volume; }, get muted() { return muted; }, get ready() { return !!ctx; }, onChange(f) { listeners.add(f); } };

export function unlockAudio() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = muted ? 0 : volume; master.connect(ctx.destination);
    // 輕微延遲回音（讓音樂盒有空間感）
    delay = ctx.createDelay(1); delay.delayTime.value = 0.32; const fb = ctx.createGain(); fb.gain.value = 0.28; const dl = ctx.createGain(); dl.gain.value = 0.25;
    delay.connect(fb); fb.connect(delay); delay.connect(dl); dl.connect(master);
    sfxBus = ctx.createGain(); sfxBus.connect(master);
    musicBus = ctx.createGain(); musicBus.gain.value = musicGain; musicBus.connect(master); musicBus.connect(delay);
    ambBus = ctx.createGain(); ambBus.gain.value = 0.9; ambBus.connect(master);
    const n = ctx.sampleRate * 2; noiseBuf = ctx.createBuffer(1, n, ctx.sampleRate); const d = noiseBuf.getChannelData(0);
    let b = 0; for (let i = 0; i < n; i++) { const w = Math.random() * 2 - 1; d[i] = w; }
    startAmbience();
  }
  if (ctx.state === 'suspended') ctx.resume();
  try { loadMusic(); } catch (_) { /* 沒有音樂檔就用音樂盒 */ }
  try { preloadVoice(); } catch (_) { /* 沒有語音檔也能玩 */ }
}
const applyMaster = () => { if (master) master.gain.setTargetAtTime(muted ? 0 : volume, ctx.currentTime, 0.08); store?.setItem('gb-volume', String(volume)); store?.setItem('gb-muted', muted ? '1' : '0'); listeners.forEach((f) => f()); };
export function setVolume(v) { volume = Math.max(0, Math.min(1, Math.round(v * 10) / 10)); if (volume > 0) muted = false; applyMaster(); }
export function toggleMute() { muted = !muted; applyMaster(); }

const limits = {};
function ok(key, win, max) { if (!ctx) return false; const t = ctx.currentTime, a = (limits[key] ||= []); while (a.length && a[0] < t - win) a.shift(); if (a.length >= max) return false; a.push(t); return true; }
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

function tone(freq, t0, dur, type = 'sine', vol = 0.2, bus = sfxBus, attack = 0.005) {
  if (!ctx) return;
  const o = ctx.createOscillator(), g = ctx.createGain(), T = ctx.currentTime + t0;
  o.type = type; o.frequency.setValueAtTime(freq, T);
  g.gain.setValueAtTime(0.0001, T); g.gain.exponentialRampToValueAtTime(vol, T + attack); g.gain.exponentialRampToValueAtTime(0.0001, T + dur);
  o.connect(g); g.connect(bus); o.start(T); o.stop(T + dur + 0.05);
  return o;
}
function noise(t0, dur, { type = 'bandpass', freq = 1000, q = 1, vol = 0.2, bus = sfxBus, attack = 0.005 } = {}) {
  if (!ctx) return;
  const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(), T = ctx.currentTime + t0;
  s.buffer = noiseBuf; s.loop = true; f.type = type; f.frequency.value = freq; f.Q.value = q;
  g.gain.setValueAtTime(0.0001, T); g.gain.exponentialRampToValueAtTime(vol, T + attack); g.gain.exponentialRampToValueAtTime(0.0001, T + dur);
  s.connect(f); f.connect(g); g.connect(bus); s.start(T, Math.random() * 1.5); s.stop(T + dur + 0.05);
}
// 鈴鐺：幾個不和諧泛音、快速衰減
function bell(t0, base = 2600, vol = 0.05, bus = sfxBus) { for (const r of [1, 1.51, 2.32, 3.1]) tone(base * r * (0.98 + Math.random() * 0.04), t0, 0.25 + Math.random() * 0.15, 'sine', vol / r, bus); }
// 音樂盒音色
function box(m, t0, vol = 0.12, bus = musicBus) { const f = mtof(m); tone(f, t0, 1.6, 'sine', vol, bus, 0.004); tone(f * 2, t0, 0.5, 'sine', vol * 0.35, bus, 0.003); tone(f * 4.02, t0, 0.18, 'sine', vol * 0.12, bus, 0.002); }

export const sfx = {
  click() { if (ok('click', 0.05, 2)) { tone(1200, 0, 0.06, 'triangle', 0.12); tone(1800, 0.02, 0.05, 'sine', 0.06); } },
  grab() { if (ok('grab', 0.08, 3)) { const o = tone(500, 0, 0.14, 'sine', 0.18); o && o.frequency.exponentialRampToValueAtTime(900, ctx.currentTime + 0.1); } },
  ding() { if (ok('ding', 0.12, 2)) { tone(mtof(88), 0, 0.9, 'sine', 0.13); tone(mtof(95), 0.03, 0.6, 'sine', 0.06); tone(mtof(88) * 2.76, 0, 0.25, 'sine', 0.035); } }, // v0.3：貼成功的「叮」
  snap() { if (ok('snap', 0.08, 3)) { noise(0, 0.05, { freq: 3000, q: 2, vol: 0.12 }); tone(mtof(84), 0.03, 0.4, 'sine', 0.12); tone(mtof(91), 0.08, 0.5, 'sine', 0.08); } },
  back() { if (ok('back', 0.15, 3)) { const o = tone(700, 0, 0.35, 'sine', 0.1); o && o.frequency.exponentialRampToValueAtTime(300, ctx.currentTime + 0.3); noise(0, 0.3, { freq: 1500, q: 0.7, vol: 0.05, attack: 0.1 }); } },
  squish() { if (ok('squish', 0.12, 2)) noise(0, 0.12, { type: 'lowpass', freq: 700, q: 3, vol: 0.06, attack: 0.02 }); },
  strokeStart() { if (ok('ss', 0.1, 2)) { noise(0, 0.15, { type: 'lowpass', freq: 500, q: 5, vol: 0.1, attack: 0.02 }); } },
  target() { if (ok('target', 0.2, 2)) [0, 4, 7, 12, 16].forEach((d, i) => box(79 + d, i * 0.07, 0.1, sfxBus)); },
  wrong() { if (ok('wrong', 0.4, 1)) { tone(300, 0, 0.25, 'sine', 0.12); tone(250, 0.12, 0.3, 'sine', 0.1); } },
  tick() { if (ok('tick', 0.5, 1)) tone(1500, 0, 0.05, 'sine', 0.06); },
  warn() { [0, 0.25].forEach((t) => { tone(mtof(81), t, 0.45, 'sine', 0.16); tone(mtof(88), t + 0.12, 0.45, 'sine', 0.1); }); },
  timeup() { [72, 76, 79, 84].forEach((m, i) => box(m, i * 0.12, 0.16, sfxBus)); bell(0.5, 2200, 0.08); bell(0.7, 2600, 0.06); },
  grow() { for (let i = 0; i < 14; i++) box(67 + [0, 2, 4, 7, 9][i % 5] + 12 * Math.floor(i / 5), i * 0.16, 0.07, sfxBus); },
  open() { noise(0, 0.6, { freq: 400, q: 4, vol: 0.05, attack: 0.2 }); tone(180, 0, 0.5, 'triangle', 0.05); },
  done() { [72, 76, 79, 84, 88, 91].forEach((m, i) => box(m, i * 0.09, 0.12, sfxBus)); },
  firework() { if (!ok('fw', 0.3, 2)) return; noise(0, 0.5, { type: 'lowpass', freq: 160, q: 1, vol: 0.18, attack: 0.01 }); for (let i = 0; i < 6; i++) noise(0.25 + Math.random() * 0.6, 0.06, { freq: 3000 + Math.random() * 2000, q: 3, vol: 0.025 }); },
  shutter() { noise(0, 0.04, { freq: 4000, q: 1, vol: 0.2 }); noise(0.08, 0.05, { freq: 2500, q: 1, vol: 0.15 }); },
  hint() { if (ok('hint', 0.5, 1)) { box(84, 0, 0.08, sfxBus); box(88, 0.1, 0.06, sfxBus); } },
  // v0.3 點燈儀式：拉桿「卡嗒」（兩下短促的木頭聲＋低音）
  lever() { if (!ok('lever', 0.3, 1)) return; noise(0, 0.03, { freq: 2600, q: 2, vol: 0.2 }); tone(160, 0, 0.12, 'triangle', 0.12); noise(0.07, 0.04, { freq: 1400, q: 3, vol: 0.16 }); tone(110, 0.07, 0.15, 'triangle', 0.1); },
  // 燈一盞盞亮起：上行大調音階的第 i 個音（音樂盒音色，短）
  lightNote(i) { if (ok('lnote', 0.15, 2)) box(72 + [0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 17, 19, 21, 23, 24][Math.max(0, Math.min(14, i | 0))], 0, 0.08, sfxBus); },
  // v0.4 結尾大按鈕：「叮咚」（兩個音樂盒音＋一點鈴聲）
  bigButton() { if (!ok('bigbtn', 0.4, 1)) return; tone(140, 0, 0.12, 'triangle', 0.12); }, // v0.5：拿掉音樂盒「叮咚」（按下去就開始播結尾曲，兩個會打架）
  // v0.4 煙火升空「咻」：帶通噪音由低往高掃頻；dist 公尺（越遠越小聲）、pan -1～1
  fireworkLaunch(dist = 40, pan = 0) { if (fwBuf || !ok('fwl', 0.15, 3)) return; fwWhoosh(dist, pan); }, // v0.5：有煙火音檔就不放合成的「咻」（音檔本身有升空聲）
  // v0.4 煙火爆炸：延遲 dist/70 秒（聲音比光慢）＋低頻 thump＋噪音爆裂＋之後一串劈啪；size 0.6～1.6
  fireworkBoom(dist = 50, size = 1, pan = 0) { if (!ok('fwb', 0.12, 4)) return; if (fwBuf) fwBoomSample(dist, size, pan); else fwBoom(dist, size, pan); },
};

// ---------- v0.4 煙火聲（純合成） ----------
function fwOut(pan, vol) { // 每發一組 gain → StereoPanner → sfxBus；回傳 gain 節點
  const g = ctx.createGain(); g.gain.value = vol;
  if (ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan)) * 0.85; g.connect(p); p.connect(sfxBus); } else g.connect(sfxBus);
  return g;
}
const fwVol = (dist) => Math.max(0.15, Math.min(1, 30 / Math.max(10, dist))); // 30 m 內全音量，越遠越小
function fwWhoosh(dist, pan) {
  const T = ctx.currentTime, dur = 0.9, out = fwOut(pan, fwVol(dist) * 0.7);
  const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  s.buffer = noiseBuf; s.loop = true; f.type = 'bandpass'; f.Q.value = 6;
  f.frequency.setValueAtTime(700, T); f.frequency.exponentialRampToValueAtTime(5200, T + dur);
  g.gain.setValueAtTime(0.0001, T); g.gain.exponentialRampToValueAtTime(0.09, T + 0.08); g.gain.exponentialRampToValueAtTime(0.0001, T + dur);
  s.connect(f); f.connect(g); g.connect(out); s.start(T, Math.random() * 1.5); s.stop(T + dur + 0.05);
}
// v0.5 煙火音檔（6 秒、5 發）切成單發：[開始, 結束] 秒；最後一發最大、後面有一長串劈啪，只給大煙火用
const FW_SLICES = [[0.0, 0.76], [0.76, 1.62], [1.62, 2.06], [2.06, 2.48], [2.48, 6.0]];
const FW_GAIN = 0.9;
function fwBoomSample(dist, size, pan) {
  const k = Math.max(0.5, Math.min(1.8, size)), big = k >= 1.3 && Math.random() < 0.6;
  const [a, b] = big ? FW_SLICES[4] : FW_SLICES[Math.floor(Math.random() * 4)];
  const rate = Math.max(0.8, Math.min(1.2, 1.15 - 0.2 * k + Math.random() * 0.1)); // 越大發越低沉
  const T = ctx.currentTime + Math.max(0, dist) / 70, len = (b - a) / rate; // 聲音比光慢
  const out = fwOut(pan, fwVol(dist) * FW_GAIN), g = ctx.createGain(), src = ctx.createBufferSource();
  g.gain.setValueAtTime(1, T); g.gain.setValueAtTime(1, T + len - 0.07); g.gain.linearRampToValueAtTime(0, T + len); // 切口淡出，不會「啪」一聲斷掉
  src.buffer = fwBuf; src.playbackRate.value = rate; src.connect(g); g.connect(out); src.start(T, a, b - a);
}
// v0.5 鈴鐺音檔（一次搖鈴約 0.7 秒）：rate 略變化，聽起來不會每次一模一樣
function jingle(t0, vol, bus, rate = 1, lowpass = 0) {
  const T = ctx.currentTime + t0, src = ctx.createBufferSource(), g = ctx.createGain(); g.gain.value = vol;
  src.buffer = jingleBuf; src.playbackRate.value = rate * (0.96 + Math.random() * 0.08); src.connect(g);
  if (lowpass) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = lowpass; g.connect(f); f.connect(bus); } else g.connect(bus);
  src.start(T);
}
function fwBoom(dist, size, pan) {
  const d = Math.max(0, dist) / 70, out = fwOut(pan, fwVol(dist)), k = Math.max(0.5, Math.min(1.8, size));
  noise(d, 0.5 + 0.4 * k, { type: 'lowpass', freq: 900 / k, q: 0.8, vol: 0.22 * k, bus: out, attack: 0.004 }); // 爆裂主體
  const o = tone(95 / Math.sqrt(k), d, 0.45 + 0.3 * k, 'sine', 0.3 * k, out, 0.004); // 低頻 thump（往下掉）
  if (o) o.frequency.exponentialRampToValueAtTime(38, ctx.currentTime + d + 0.4);
  const n = Math.round(6 + 8 * k); // 0.1～0.3 秒後開始的劈啪
  for (let i = 0; i < n; i++) noise(d + 0.1 + Math.random() * (0.2 + 0.6 * k), 0.025 + Math.random() * 0.03, { freq: 2500 + Math.random() * 3500, q: 2.5, vol: 0.04 + Math.random() * 0.04, bus: out, attack: 0.002 });
}

// ---------- 配樂（公有領域曲調，音樂盒編曲） ----------
// [midi, 拍數]；0 = 休止
const JINGLE = [[76,1],[76,1],[76,2],[76,1],[76,1],[76,2],[76,1],[79,1],[72,1.5],[74,.5],[76,4],
  [77,1],[77,1],[77,1.5],[77,.5],[77,1],[76,1],[76,1],[76,.5],[76,.5],[76,1],[74,1],[74,1],[76,1],[74,2],[79,2],
  [76,1],[76,1],[76,2],[76,1],[76,1],[76,2],[76,1],[79,1],[72,1.5],[74,.5],[76,4],
  [77,1],[77,1],[77,1],[77,1],[77,1],[76,1],[76,1],[76,.5],[76,.5],[79,1],[79,1],[77,1],[74,1],[72,4],[0,4]];
const DECK = [[79,1.5],[77,.5],[76,1],[74,1],[72,1],[74,1],[76,1],[72,1],[74,.5],[76,.5],[77,.5],[74,.5],[76,1.5],[74,.5],[72,1],[71,1],[72,2],[0,2],
  [79,1.5],[77,.5],[76,1],[74,1],[72,1],[74,1],[76,1],[72,1],[74,.5],[76,.5],[77,.5],[74,.5],[76,1.5],[74,.5],[72,1],[71,1],[72,2],[0,6]];
let musicOn = false, musicTimer = 0, songIdx = 0, musicGain = 0.5, tempo = 96;
let curSong = JINGLE, noteIdx = 0, beatCount = 0, nextT = 0;
function bassFor(m) { return m >= 79 ? 55 : m >= 77 ? 53 : m >= 74 ? 55 : 48; }
// 小段預排（每 120 ms 排接下來 0.4 秒的音符），所以 setTempo 幾乎立刻生效
function playSong() {
  clearTimeout(musicTimer);
  if (!ctx || !musicOn || bgmBuf) return; // 有 mp3 配樂就不彈音樂盒
  const now = ctx.currentTime; if (nextT < now) nextT = now + 0.1;
  let guard = 0;
  while (nextT < now + 0.4 && guard++ < 32) {
    if (noteIdx >= curSong.length) { curSong = ++songIdx % 2 ? DECK : JINGLE; noteIdx = 0; beatCount = 0; nextT += 2.5; continue; } // 曲間休息
    const [m, d] = curSong[noteIdx++], t0 = Math.max(0, nextT - now);
    if (m) box(m + 12, t0, 0.1);
    if (m && Math.floor(beatCount) % 2 === 0 && beatCount % 1 === 0) box(bassFor(m), t0, 0.05); // 每兩拍一個很輕的低音
    nextT += d * 60 / tempo; beatCount += d;
  }
  musicTimer = setTimeout(playSong, 120);
}
export function setMusic(on, opts = {}) {
  if (opts.tempo) tempo = opts.tempo;
  if (on === musicOn) return; musicOn = on; clearTimeout(musicTimer); applyBgm();
  if (on && !bgmBuf) { curSong = songIdx % 2 ? DECK : JINGLE; noteIdx = 0; beatCount = 0; nextT = 0; if (ctx) playSong(); }
}
// 只改速度（例如剩 30 秒時加快），不重新開始曲子
export function setTempo(bpm) { if (bpm > 20 && bpm < 300) tempo = bpm; }
export const musicState = { get on() { return musicOn; }, get tempo() { return tempo; }, get level() { return musicGain; }, get mp3() { return !!bgmBuf; }, get sfxFiles() { return { fireworks: !!fwBuf, jingle: !!jingleBuf }; }, get finale() { return !!finSrc; }, get bgmGain() { return bgmG ? bgmG.gain.value : 0; }, get duck() { return duckG ? duckG.gain.value : 1; } };
export function setMusicLevel(v) { musicGain = v; if (musicBus) musicBus.gain.setTargetAtTime(v, ctx.currentTime, 0.4); applyBgm(); }

// ---------- v0.5 配樂 mp3：背景樂循環（小聲）＋結尾曲 ----------
const BGM_BASE = 0.2; // 背景樂音量（語音 = 1；兩者都已統一到約 -16 LUFS，所以背景樂約小 14 dB）。setMusicLevel 的 0.5 = 這個值
const BGM_XF = 2.4;   // 循環接縫：下一輪提早這麼多秒開始（曲尾本身約 2.5 秒淡出、曲頭約 1.5 秒淡入，疊在一起不會有空白）
const BGM_DUCK = 0.5; // 播語音時背景樂再壓低到這個比例
const FIN_VOL = 0.6;  // 結尾曲音量（要壓得過煙火聲但不蓋掉）
let bgmBuf = null, finBuf = null, fwBuf = null, jingleBuf = null, musicLoading = null, bgmG = null, duckG = null, bgmNext = 0, bgmTimer = 0, finSrc = null, finG = null;
function loadMusic() {
  if (musicLoading || !ctx) return musicLoading;
  bgmG = ctx.createGain(); bgmG.gain.value = 0; duckG = ctx.createGain(); bgmG.connect(duckG); duckG.connect(master);
  const get = (u) => fetch(u).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(r.status))).then((ab) => new Promise((res, rej) => ctx.decodeAudioData(ab, res, rej))).catch(() => null);
  musicLoading = Promise.all([get('assets/music/bgm.mp3'), get('assets/music/finale.mp3'), get('assets/sfx/fireworks.mp3'), get('assets/sfx/jingle.mp3')]).then(([a, b, c, d]) => {
    finBuf = b; fwBuf = c; jingleBuf = d; if (!a) return; // 背景樂沒載到 → 繼續用音樂盒
    bgmBuf = a; clearTimeout(musicTimer); bgmNext = ctx.currentTime + 0.05; scheduleBgm(); applyBgm(1.2);
  });
  return musicLoading;
}
// 背景樂一直在跑（關掉時只是音量 0），所以再打開會接著播，不會每次從頭；每輪往前排 3 秒
function scheduleBgm() {
  clearTimeout(bgmTimer);
  while (bgmNext < ctx.currentTime + 3) {
    const s = ctx.createBufferSource(); s.buffer = bgmBuf; s.connect(bgmG); s.start(Math.max(bgmNext, ctx.currentTime));
    bgmNext += bgmBuf.duration - BGM_XF;
  }
  bgmTimer = setTimeout(scheduleBgm, 1000);
}
function applyBgm(tc = 0.6) { if (bgmG) bgmG.gain.setTargetAtTime(musicOn && !finSrc ? BGM_BASE * musicGain / 0.5 : 0, ctx.currentTime, tc); }
function duck(on) { if (duckG) duckG.gain.setTargetAtTime(on ? BGM_DUCK : 1, ctx.currentTime, on ? 0.12 : 0.5); }
// 結尾曲：背景樂先淡出；播完背景樂再慢慢回來（雪橇、拍照時小聲陪著）。回傳是否有播
export function playFinaleMusic() {
  if (!ctx || !finBuf) return false;
  stopFinaleMusic(false);
  finG = ctx.createGain(); finG.gain.value = FIN_VOL; finG.connect(master);
  const s = ctx.createBufferSource(); s.buffer = finBuf; s.connect(finG); s.start(ctx.currentTime + 0.15);
  s.onended = () => { if (finSrc === s) { finSrc = null; applyBgm(1.5); } };
  finSrc = s; applyBgm(0.25); return true;
}
export function stopFinaleMusic(restore = true) {
  if (finSrc && ctx) { const s = finSrc, g = finG; finSrc = null; try { g.gain.setTargetAtTime(0, ctx.currentTime, 0.2); s.stop(ctx.currentTime + 0.8); } catch (_) { /* 已經停了 */ } }
  if (restore) applyBgm();
}

// ---------- 環境音 ----------
let wind = null, fireG = null, bellTimer = 0, crackTimer = 0, indoor = false;
function startAmbience() {
  // 風：低通噪音＋慢 LFO
  const s = ctx.createBufferSource(); s.buffer = noiseBuf; s.loop = true;
  const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 380; f.Q.value = 0.7;
  const g = ctx.createGain(); g.gain.value = 0.05;
  const lfo = ctx.createOscillator(); lfo.frequency.value = 0.07; const lg = ctx.createGain(); lg.gain.value = 0.03; lfo.connect(lg); lg.connect(g.gain);
  const lfo2 = ctx.createOscillator(); lfo2.frequency.value = 0.13; const lg2 = ctx.createGain(); lg2.gain.value = 160; lfo2.connect(lg2); lg2.connect(f.frequency);
  s.connect(f); f.connect(g); g.connect(ambBus); s.start(); lfo.start(); lfo2.start(); wind = g;
  fireG = ctx.createGain(); fireG.gain.value = 0; fireG.connect(ambBus);
  const bells = () => { if (!indoor) { if (jingleBuf) { const n = 1 + Math.floor(Math.random() * 2); for (let i = 0; i < n; i++) jingle(i * 0.32, 0.05, ambBus, 0.92, 3500); } else { const n = 6 + Math.floor(Math.random() * 6); for (let i = 0; i < n; i++) bell(i * 0.11 + Math.random() * 0.03, 2300 + Math.random() * 800, 0.012, ambBus); } } bellTimer = setTimeout(bells, 7000 + Math.random() * 7000); };
  bellTimer = setTimeout(bells, 3000);
  const crack = () => { if (indoor) { for (let i = 0; i < 1 + Math.floor(Math.random() * 3); i++) noise(Math.random() * 0.2, 0.03, { freq: 1800 + Math.random() * 2500, q: 2, vol: 0.05, bus: fireG }); } crackTimer = setTimeout(crack, 120 + Math.random() * 500); };
  crack();
  if (musicOn) playSong();
}
export function setIndoor(v) {
  indoor = v; if (!ctx) return;
  wind.gain.setTargetAtTime(v ? 0.012 : 0.05, ctx.currentTime, 0.6);
  fireG.gain.setTargetAtTime(v ? 1 : 0, ctx.currentTime, 0.6);
  // 屋內的爐火低鳴
}

// ---------- 語音提示（瀏覽器內建語音；沒有中文語音就只播提示音） ----------
let voiceOn = store?.getItem('gb-voice') !== '0', zhVoice = null;
function pickVoice() { const vs = window.speechSynthesis?.getVoices?.() || []; zhVoice = vs.find((v) => /zh[-_]TW/i.test(v.lang)) || vs.find((v) => /zh/i.test(v.lang)) || null; }
if (window.speechSynthesis) { pickVoice(); window.speechSynthesis.onvoiceschanged = pickVoice; }
export const voiceState = { get on() { return voiceOn; }, get available() { return !!zhVoice || !!vManifest; } };
export function toggleVoice() { voiceOn = !voiceOn; store?.setItem('gb-voice', voiceOn ? '1' : '0'); if (!voiceOn) { window.speechSynthesis?.cancel(); try { vSrc && vSrc.stop(); } catch (_) { /* 沒在播 */ } } }
// ---------- v0.3：預錄語音（assets/voice/*.mp3，事先產生，見 CREDITS.md，執行時不連網、不即時合成） ----------
// manifest.json：byText（提示文字 → 語音 id）、lines（id → files）。每個 id 有 2～5 種說法，隨機挑，而且不會連續兩次同一種。
// 播放走 WebAudio（decode 一次、快取）；同一時間只播一句（新的一句會讓舊的淡出）。找不到 id／檔案時退回瀏覽器語音（沒有就只播提示音）。
let vManifest = null, vLoading = null, vSrc = null, vGain = null, vEnd = 0;
// v0.6：目前這句語音還在講嗎（開場介紹卡等語音講完才換下一張；新配音比較長）
export function voiceBusy() { return !!ctx && ctx.currentTime < vEnd; }
const vBuf = new Map(), vLast = new Map(), vBusy = new Map();
function vLoad() {
  if (!vLoading) vLoading = fetch('assets/voice/manifest.json').then((r) => (r.ok ? r.json() : null)).then((m) => { vManifest = m; return m; }).catch(() => null)
    .then((m) => { if (!m) vLoading = null; return m; }); // v0.5：網路不穩載入失敗 → 下一句再重抓（原本失敗一次就整場都沒有預錄語音）
  return vLoading;
}
function vBuffer(file) {
  if (vBuf.has(file)) return Promise.resolve(vBuf.get(file));
  if (vBusy.has(file)) return vBusy.get(file);
  const p = fetch('assets/voice/' + file).then((r) => r.arrayBuffer()).then((ab) => new Promise((res, rej) => ctx.decodeAudioData(ab, res, rej)))
    .then((b) => { vBuf.set(file, b); return b; }).catch(() => null).finally(() => vBusy.delete(file));
  vBusy.set(file, p); return p;
}
// 之後會用到的語音先抓好（遊戲開始後呼叫一次；不阻塞）
export function preloadVoice() { return vLoad().then((m) => { if (m && ctx) for (const l of Object.values(m.lines)) for (const f of l.files) vBuffer(f); }); }
export const voiceLog = []; // 測試用：最近播放的 { id, file }
export function sayId(id, opts = {}) {
  if (opts.hint !== false) sfx.hint();
  if (!voiceOn || muted || !ctx) return Promise.resolve(false);
  return vLoad().then((m) => {
    const l = m && m.lines[id]; if (!l || !l.files.length) return false;
    let k = Math.floor(Math.random() * l.files.length); const last = vLast.get(id);
    if (l.files.length > 1 && k === last) k = (k + 1 + Math.floor(Math.random() * (l.files.length - 1))) % l.files.length; // 不連續兩次同一種
    vLast.set(id, k); const file = l.files[k]; voiceLog.push({ id, file }); if (voiceLog.length > 40) voiceLog.shift();
    return vBuffer(file).then((buf) => {
      if (!buf || !ctx) return false;
      if (vSrc) { try { vGain.gain.setTargetAtTime(0, ctx.currentTime, 0.04); vSrc.stop(ctx.currentTime + 0.2); } catch (_) { /* 已經停了 */ } }
      vGain = ctx.createGain(); vGain.gain.value = opts.volume ?? 1; vGain.connect(master || ctx.destination);
      const src = ctx.createBufferSource(); src.buffer = buf; src.connect(vGain); src.start(); vSrc = src; vEnd = ctx.currentTime + buf.duration;
      duck(true); src.onended = () => { if (vSrc === src) duck(false); }; return true; // 講話時背景樂讓開
    });
  });
}
// v0.3 第 14 項：停止目前這句語音（預錄語音淡出＋瀏覽器語音取消），「回到主畫面」時用
export function stopVoice() {
  try { window.speechSynthesis?.cancel(); } catch (_) { /* 沒有瀏覽器語音 */ }
  if (vSrc && ctx) { try { vGain.gain.setTargetAtTime(0, ctx.currentTime, 0.03); vSrc.stop(ctx.currentTime + 0.12); } catch (_) { /* 已經停了 */ } }
  vSrc = null; vEnd = 0; duck(false);
}
// opts（可省略）：{ volume: 0～1 相對音量, pitch, rate（只對瀏覽器語音）, hint: false = 不播提示音, id: 直接指定語音 id }
export function say(text, opts = {}) {
  const known = vManifest ? vManifest.byText[text] : undefined;
  if (opts.id || known) { sayId(opts.id || known, opts); return; }
  if (!vManifest) { vLoad().then((m) => { if (m && m.byText[text]) sayId(m.byText[text], { ...opts, hint: false }); else sayBrowser(text, { ...opts, hint: false }); }); if (opts.hint !== false) sfx.hint(); return; }
  sayBrowser(text, opts);
}
// v0.5：不再用頭盔／瀏覽器內建的語音念（Quest 內建中文語音是中國口音，而且會把「呵呵呵，聖誕快樂！」念成中文）；找不到預錄語音就只播提示音
const BROWSER_TTS = false;
function sayBrowser(text, opts = {}) {
  if (opts.hint !== false) sfx.hint();
  if (!BROWSER_TTS) return;
  if (!voiceOn || muted || !window.speechSynthesis || !zhVoice) return;
  try {
    window.speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); u.voice = zhVoice; u.lang = zhVoice.lang;
    u.rate = opts.rate ?? 1.0; u.pitch = opts.pitch ?? 1.15; u.volume = Math.min(1, volume + 0.2) * (opts.volume ?? 1); window.speechSynthesis.speak(u);
  } catch {}
}

// ---------- 雪橇鈴鐺（結尾彩蛋）：一串串高頻 sine 鈴聲快速衰減，循環到 stop()；pan(-1～1) 跟著雪橇左右移動 ----------
let sleighTimer = 0, sleighStopT = 0, sleighG = null, sleighPan = null;
export const sleighBells = {
  start(vol = 0.5) {
    if (!ctx) return;
    clearTimeout(sleighTimer); clearTimeout(sleighStopT);
    if (!sleighG) {
      sleighG = ctx.createGain(); sleighG.gain.value = 0;
      if (ctx.createStereoPanner) { sleighPan = ctx.createStereoPanner(); sleighG.connect(sleighPan); sleighPan.connect(sfxBus); } else sleighG.connect(sfxBus);
    }
    sleighG.gain.cancelScheduledValues(ctx.currentTime); sleighG.gain.setTargetAtTime(vol, ctx.currentTime, 0.5); // 慢慢變大聲（遠處飛來）
    let k = 0;
    const shake = () => { // 一次搖鈴 = 3～5 個鈴鐺很快地連響（jingle），每 0.28～0.34 秒一次
      const n = 3 + (k++ % 3);
      if (jingleBuf) { jingle(0, 0.7, sleighG, k % 2 ? 1.04 : 0.98); } // v0.5：真的鈴鐺聲
      else for (let i = 0; i < n; i++) bell(i * 0.045 + Math.random() * 0.02, 2700 + Math.random() * 900, 0.05, sleighG);
      sleighTimer = setTimeout(shake, 280 + Math.random() * 60);
    };
    shake();
  },
  stop() { // 慢慢淡出，淡完才停止排程
    if (!ctx || !sleighG) return;
    sleighG.gain.cancelScheduledValues(ctx.currentTime); sleighG.gain.setTargetAtTime(0, ctx.currentTime, 0.4);
    clearTimeout(sleighStopT); sleighStopT = setTimeout(() => clearTimeout(sleighTimer), 1800);
  },
  pan(v) { if (sleighPan) sleighPan.pan.setTargetAtTime(Math.max(-1, Math.min(1, v)) * 0.8, ctx.currentTime, 0.1); },
};
