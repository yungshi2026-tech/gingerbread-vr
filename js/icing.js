// 糖霜筆：沿筆畫產生「管狀」立體幾何（8 邊圓環、頭尾收圓、表面微微起伏像擠出來的）。
// 畫的點會吸附到薑餅屋表面（沿 world normal 抬高一個半徑），離屋子太遠就在空中畫。
// 筆畫存成 house.decorLayer 的子物件（區域座標），所以屋子放大時糖霜會跟著放大。
import * as THREE from 'three';
import { sfx } from './audio.js';

export const ICING_COLORS = ['#fffaf0', '#ff8fb8', '#e02b2b', '#2fae4e', '#ffd23a', '#4fb6ff'];
export const ICING_NAMES = ['白', '粉紅', '紅', '綠', '黃', '天藍'];
const S = 8;                    // 圓環邊數
const MAX_POINTS = 800, MAX_STROKES = 120, MIN_STEP = 0.006, SNAP_DIST = 0.10;
const V_TOTAL = 2 + MAX_POINTS * S;                         // 兩個端點中心 + 每點一圈
const I_TOTAL = S * 3 * 2 + (MAX_POINTS - 1) * S * 6;      // 起點蓋 + 管身 + 終點蓋

const _p = new THREE.Vector3(), _n = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _t = new THREE.Vector3(),
  _u = new THREE.Vector3(), _v = new THREE.Vector3(), _w = new THREE.Vector3(), _inv = new THREE.Matrix4();

export function createIcing(house) {
  const layer = house.decorLayer;
  const mats = ICING_COLORS.map((c) => { const m = new THREE.MeshLambertMaterial({ color: c, emissive: new THREE.Color(c).multiplyScalar(0.14) }); m.userData.keepAlive = true; return m; });
  const strokes = [];
  let cur = null, lastSquish = 0, K = 1, snapFlag = false, nextId = 1; // snapFlag：最近一次 liftTip／liftHit 有沒有吸附到表面（add 用掉就清除）
  // K：新筆畫的粗細倍數（屋子放大後在屋內畫要粗一點，setScale）

  function newStroke(ci) {
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(V_TOTAL * 3), nor = new Float32Array(V_TOTAL * 3), idx = new Uint16Array(I_TOTAL);
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3).setUsage(THREE.DynamicDrawUsage));
    g.setIndex(new THREE.BufferAttribute(idx, 1).setUsage(THREE.DynamicDrawUsage)); g.setDrawRange(0, 0);
    const mesh = new THREE.Mesh(g, mats[ci]); mesh.frustumCulled = false; mesh.name = 'icing';
    layer.updateWorldMatrix(true, false);
    const k = layer.matrixWorld.getMaxScaleOnAxis() || 1;
    return {
      id: nextId++, onSurface: false, snapN: 0, obj: null, // onSurface：多數點吸附在表面（end 時決定）；obj：drawn.js 組合後所屬的物件
      mesh, g, pos, nor, idx, ci, n: 0, k, K, r: (0.006 + Math.random() * 0.003) * K / k, phase: Math.random() * 6,
      pts: new Float32Array(MAX_POINTS * 3), us: new Float32Array(MAX_POINTS * 3), len: new Float32Array(MAX_POINTS), last: new THREE.Vector3(), hasLast: false,
    };
  }

  // 寫第 i 圈的頂點與法線（切線 = 前後線段平均；u 以平行傳遞避免扭轉）
  function writeRing(s, i) {
    const P = s.pts, n = s.n;
    const ia = Math.max(0, i - 1), ib = Math.min(n - 1, i + 1);
    _t.set(P[ib * 3] - P[ia * 3], P[ib * 3 + 1] - P[ia * 3 + 1], P[ib * 3 + 2] - P[ia * 3 + 2]);
    if (_t.lengthSq() < 1e-12) _t.set(1, 0, 0); _t.normalize();
    _u.set(s.us[i * 3], s.us[i * 3 + 1], s.us[i * 3 + 2]); _u.addScaledVector(_t, -_u.dot(_t));
    if (_u.lengthSq() < 1e-8) _u.set(0, 1, 0).addScaledVector(_t, -_t.y);
    if (_u.lengthSq() < 1e-8) _u.set(1, 0, 0);
    _u.addScaledVector(_t, -_u.dot(_t)).normalize(); s.us[i * 3] = _u.x; s.us[i * 3 + 1] = _u.y; s.us[i * 3 + 2] = _u.z;
    _v.crossVectors(_t, _u);
    const taper = i === 0 || i === n - 1 ? 0.5 : (i === 1 || i === n - 2) ? 0.85 : 1;
    const rad = s.r * taper * (1 + 0.12 * Math.sin(s.len[i] * s.k * 430 / s.K + s.phase));
    for (let k = 0; k < S; k++) {
      const a = (k / S) * Math.PI * 2, c = Math.cos(a), sn = Math.sin(a), o = (2 + i * S + k) * 3;
      _w.copy(_u).multiplyScalar(c).addScaledVector(_v, sn);
      s.nor[o] = _w.x; s.nor[o + 1] = _w.y; s.nor[o + 2] = _w.z;
      s.pos[o] = P[i * 3] + _w.x * rad; s.pos[o + 1] = P[i * 3 + 1] + _w.y * rad; s.pos[o + 2] = P[i * 3 + 2] + _w.z * rad;
    }
    if (i === 0 || i === n - 1) { // 端點中心：往外凸一點，收成圓頭
      const end = i === 0 ? 0 : 1, sg = i === 0 ? -1 : 1, o = end * 3;
      s.pos[o] = P[i * 3] + _t.x * sg * rad * 0.6; s.pos[o + 1] = P[i * 3 + 1] + _t.y * sg * rad * 0.6; s.pos[o + 2] = P[i * 3 + 2] + _t.z * sg * rad * 0.6;
      s.nor[o] = _t.x * sg; s.nor[o + 1] = _t.y * sg; s.nor[o + 2] = _t.z * sg;
    }
  }

  // 加一個區域座標的點
  function pushLocal(s, x, y, z) {
    const i = s.n, P = s.pts;
    P[i * 3] = x; P[i * 3 + 1] = y; P[i * 3 + 2] = z;
    s.len[i] = i === 0 ? 0 : s.len[i - 1] + Math.hypot(x - P[i * 3 - 3], y - P[i * 3 - 2], z - P[i * 3 - 1]);
    if (i === 1) { // 第一圈的 u：任選垂直於第一段方向的向量
      _t.set(P[3] - P[0], P[4] - P[1], P[5] - P[2]).normalize();
      _u.set(0, 1, 0); if (Math.abs(_t.y) > 0.9) _u.set(1, 0, 0); _u.addScaledVector(_t, -_u.dot(_t)).normalize();
      s.us[0] = _u.x; s.us[1] = _u.y; s.us[2] = _u.z;
    }
    if (i >= 1) { s.us[i * 3] = s.us[i * 3 - 3]; s.us[i * 3 + 1] = s.us[i * 3 - 2]; s.us[i * 3 + 2] = s.us[i * 3 - 1]; }
    s.n++;
    if (s.n < 2) return;
    for (let r = Math.max(0, s.n - 4); r < s.n; r++) writeRing(s, r);
    const idx = s.idx, n = s.n;
    if (n === 2) for (let k = 0; k < S; k++) { const k1 = (k + 1) % S; idx.set([0, 2 + k1, 2 + k], k * 3); } // 起點蓋
    const seg = n - 2, A = 2 + seg * S, B = 2 + (seg + 1) * S;
    for (let k = 0; k < S; k++) {
      const k1 = (k + 1) % S, o = S * 3 + (seg * S + k) * 6;
      idx.set([A + k, A + k1, B + k, A + k1, B + k1, B + k], o);
    }
    const eo = S * 3 + (seg + 1) * S * 6; // 終點蓋接在最後一段後面（下一點加入時會被新管段覆蓋再重寫）
    for (let k = 0; k < S; k++) idx.set([1, B + k, B + (k + 1) % S], eo + k * 3);
    s.g.setDrawRange(0, eo + S * 3);
    const at = s.g.attributes; at.position.needsUpdate = at.normal.needsUpdate = true; s.g.index.needsUpdate = true;
  }

  function removeStroke(s) { s.mesh.removeFromParent(); s.g.dispose(); }
  // 被動移除（超過上限擠掉最舊的／舊的 undo）：先通知 drawn.js 同步物件與復原堆疊，再釋放
  function evict(s) { if (api.onRemove) api.onRemove(s); removeStroke(s); }

  const api = {
    strokes, get drawing() { return !!cur; },
    // 筆尖（世界座標）→ 糖霜位置：離表面 < 10 cm 吸附並抬高一個半徑；否則空中。回傳是否吸附
    liftTip(tip, out) {
      if (house.nearestSurface(tip, SNAP_DIST * K, _a, _b)) { out.copy(_a).addScaledVector(_b, 0.0075 * K); snapFlag = true; return true; }
      out.copy(tip); snapFlag = false; return false;
    },
    liftHit(point, normal, out) { out.copy(point).addScaledVector(normal, 0.0075 * K); snapFlag = true; return true; },
    setScale(k) { K = k > 0 ? k : 1; }, get scale() { return K; },
    begin(colorIndex) {
      if (cur) api.end();
      while (strokes.length >= MAX_STROKES) evict(strokes.shift()); // 超過上限：移除最舊並釋放（drawn.js 同步）
      cur = newStroke(colorIndex); layer.add(cur.mesh); strokes.push(cur); sfx.strokeStart(); return true;
    },
    // 加入一個世界座標的點（已經 lift 過）。回傳是否真的加了
    add(world) {
      const s = cur, snapped = snapFlag; snapFlag = false; if (!s || s.n >= MAX_POINTS) return false;
      if (s.hasLast && s.last.distanceToSquared(world) < MIN_STEP * MIN_STEP * s.K * s.K) return false;
      s.last.copy(world); s.hasLast = true;
      layer.updateWorldMatrix(true, false); _inv.copy(layer.matrixWorld).invert();
      _p.copy(world).applyMatrix4(_inv); pushLocal(s, _p.x, _p.y, _p.z); if (snapped) s.snapN++;
      const now = performance.now(); if (now - lastSquish > 120) { lastSquish = now; sfx.squish(); }
      return true;
    },
    end() {
      const s = cur; if (!s) return; cur = null;
      const n0 = s.n; if (s.n === 1) pushLocal(s, s.pts[0] + 0.0004 / s.k, s.pts[1], s.pts[2]); // 單點：變成一個小圓點
      s.onSurface = s.snapN * 2 > n0; // 多數點吸附在屋子表面 = 屋子的裝飾；否則是畫在空中的（待組合）
      if (s.n < 2) { strokes.splice(strokes.indexOf(s), 1); removeStroke(s); return; }
      // 壓成剛好大小的靜態幾何，省記憶體
      const V = 2 + s.n * S, I = S * 3 + (s.n - 1) * S * 6 + S * 3, g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(s.pos.slice(0, V * 3), 3));
      g.setAttribute('normal', new THREE.BufferAttribute(s.nor.slice(0, V * 3), 3));
      g.setIndex(new THREE.BufferAttribute(s.idx.slice(0, I), 1)); g.computeBoundingSphere();
      g.computeBoundingBox(); s.g.dispose(); s.g = g; s.mesh.geometry = g; s.mesh.frustumCulled = true;
      if (api.onEnd) api.onEnd(s);
    },
    undo() { if (cur) api.end(); const s = strokes.pop(); if (s) { evict(s); sfx.back(); return true; } return false; }, // 舊路徑；G.undo 改走 drawn.js 的動作堆疊
    clear() { if (cur) api.end(); if (api.onClear) api.onClear(); while (strokes.length) removeStroke(strokes.pop()); },
    // ---- 給 drawn.js 用（HUD 筆畫數永遠是 strokes.length）----
    onEnd: null, onRemove: null, onClear: null, // 筆畫完成／被動移除／全部清除的通知
    layer, MAX_STROKES,
    // 把筆畫的 mesh 移到 parent 底下（group 或 layer），保持世界位置
    moveTo(s, parent) { if (s.mesh.parent !== parent) parent.attach(s.mesh); },
    // 從清單與場景拿掉但不釋放（橡皮擦：之後可以 restore 加回來）
    // keepMesh = true：mesh 留在原本的 group 裡（整個物件一起被擦掉時）
    detach(s, keepMesh = false) { const i = strokes.indexOf(s); if (i >= 0) strokes.splice(i, 1); s.parentKeep = s.mesh.parent; if (!keepMesh) s.mesh.removeFromParent(); return i >= 0; },
    // 加回來（復原擦除）；parent 省略 = 拿掉之前的父物件。超過上限一樣擠掉最舊的
    restore(s, parent = s.parentKeep || layer) {
      if (strokes.includes(s)) return false;
      while (strokes.length >= MAX_STROKES) evict(strokes.shift());
      parent.add(s.mesh); strokes.push(s); return true;
    },
    // 刪單條並釋放（不通知 onRemove：呼叫的人自己處理）
    remove(s) { const i = strokes.indexOf(s); if (i >= 0) strokes.splice(i, 1); removeStroke(s); },
    dispose(s) { s.mesh.removeFromParent(); s.g.dispose(); }, // 已經 detach 的筆畫不會再加回來時釋放
    material(i) { return mats[i]; },
    // 第 i 條筆畫的長度（公尺，世界尺度）；i 省略 = 最後一條
    lengthOf(i = strokes.length - 1) { const s = strokes[i]; return s && s.n > 0 ? s.len[s.n - 1] * s.k : 0; },
  };
  return api;
}
