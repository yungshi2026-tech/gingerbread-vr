// 畫好的物件（第 8＋9 項）：畫在空中的糖霜筆畫＝「待組合」，停筆 3 秒或按 ✅ 就合成一個可以拿的 THREE.Group。
//   - 畫在屋子表面的筆畫（stroke.onSurface）維持原本：屋子的裝飾，不組合。
//   - 物件：{ id, group, strokes, s(玩家縮放 0.5～4), state:'air'|'held'|'fall'|'rest'|'house' }。樞紐＝包圍盒中心。
//   - 拿起／縮放／放下：貼近屋子表面 < 15 cm → attach 到 house.decorLayer；否則落到下方表面並直立（和 decor.js 第 7 項同一套 dropColliders）。
//   - 橡皮擦：筆尖 4 cm 內或射線指到 → 物件整組刪、單獨的筆畫刪單條。
//   - 復原：一個動作堆疊（最多 60）：'stroke' | 'group' | 'move' | 'erase'。icing 擠掉最舊筆畫時（icing.onRemove）同步物件與堆疊。
// 效能：命中測試先用包圍球篩，再比對筆畫的中心線點（不做三角形 raycast）；外框／金色外殼共用筆畫的幾何，只在需要時建立。
import * as THREE from 'three';
import { dropColliders, SCALE_MIN, SCALE_MAX } from './decor.js';

export const MAX_OBJECTS = 30;
const MAX_ACTS = 60, IDLE_SEC = 3, NEAR = 0.06, ERASE_R = 0.04, ATTACH = 0.15, RAY_TOL = 0.012, FX_SEC = 1.2, NP = 40;
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _l = new THREE.Vector3(), _d = new THREE.Vector3(), _p = new THREE.Vector3(), _n = new THREE.Vector3(), _c = new THREE.Vector3(),
  _m1 = new THREE.Matrix4(), _inv = new THREE.Matrix4(), _box = new THREE.Box3(), _b2 = new THREE.Box3(), _q = new THREE.Quaternion(), _e = new THREE.Euler(),
  ONE = new THREE.Vector3(1, 1, 1), UP = new THREE.Vector3(0, 1, 0), DOWN = new THREE.Vector3(0, -1, 0), ray = new THREE.Raycaster(), _hits = [], _found = [], _pk = { o: null, d: 0 };
const shown = (o) => { for (; o; o = o.parent) if (!o.visible) return false; return true; };
const wscale = (o) => o.matrixWorld.getMaxScaleOnAxis() || 1;
// 外殼材質：頂點沿法線往外推固定寬度（view space，公尺），畫背面 → 細外框；加法版本＝金色柔光
function shellMat(color, width, additive) {
  return new THREE.ShaderMaterial({
    uniforms: { uC: { value: new THREE.Color(color) }, uO: { value: 1 }, uW: { value: width } },
    vertexShader: 'uniform float uW; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); mv.xyz += normalize(normalMatrix * normal) * uW; gl_Position = projectionMatrix * mv; }',
    fragmentShader: 'uniform vec3 uC; uniform float uO; void main(){ gl_FragColor = vec4(uC * uO, uO); }',
    side: THREE.BackSide, fog: false, transparent: additive, depthWrite: !additive,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
}

export function createDrawn({ scene, house, icing, hud, sfx, groundY = 0, phase = () => '' }) {
  const layer = house.decorLayer, root = new THREE.Group(); root.name = 'drawnRoot'; scene.add(root); // root：拿著／落在地上的物件（世界座標）
  const objects = [], pending = [], acts = [], held = new Map(); // held：hand → { o, rel, before }
  let nextId = 1, idle = 0, armed = false, rayCd = 0;
  const outlineMat = shellMat(0xfff1a8, 0.0028, false);
  const snd = (...names) => { for (const k of names) if (sfx && typeof sfx[k] === 'function') { sfx[k](); return; } };
  const gy = () => (typeof groundY === 'function' ? groundY() : groundY);
  const live = (s) => icing.strokes.includes(s);
  const center = (o, out) => out.setFromMatrixPosition(o.group.matrixWorld);

  // ---- 擦除的小粒子（一個 40 點的 Points，沒有粒子時隱藏）----
  const pPos = new Float32Array(NP * 3).fill(-999), pVel = new Float32Array(NP * 3), pLife = new Float32Array(NP); let pNext = 0;
  const pGeo = new THREE.BufferGeometry(); pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3).setUsage(THREE.DynamicDrawUsage));
  const points = new THREE.Points(pGeo, new THREE.PointsMaterial({ color: 0xfff6e0, size: 0.012, sizeAttenuation: true, transparent: true, opacity: 0.9, depthWrite: false }));
  points.frustumCulled = false; points.visible = false; root.add(points);
  function puff(p, n = 8) {
    for (let i = 0; i < n; i++) {
      const j = (pNext++ % NP) * 3; pLife[j / 3] = 0.3 + Math.random() * 0.25;
      pPos[j] = p.x + (Math.random() - 0.5) * 0.02; pPos[j + 1] = p.y + (Math.random() - 0.5) * 0.02; pPos[j + 2] = p.z + (Math.random() - 0.5) * 0.02;
      pVel[j] = (Math.random() - 0.5) * 0.5; pVel[j + 1] = 0.1 + Math.random() * 0.35; pVel[j + 2] = (Math.random() - 0.5) * 0.5;
    }
    points.visible = true; pGeo.attributes.position.needsUpdate = true;
  }

  // ---- 外框／金色外殼：共用筆畫幾何的另一組 mesh，掛在物件的 group 底下 ----
  function ghostGroup(o, mat, k) {
    const g = new THREE.Group(); g.scale.setScalar(k);
    for (const s of o.strokes) { const m = new THREE.Mesh(s.mesh.geometry, mat), sm = s.mesh; m.position.copy(sm.position); m.quaternion.copy(sm.quaternion); m.scale.copy(sm.scale); g.add(m); }
    o.group.add(g); return g;
  }
  function dropGhosts(o) {
    if (o.outline) { o.group.remove(o.outline); o.outline = null; }
    if (o.fx) { o.group.remove(o.fx.g); o.fx.mat.dispose(); o.fx = null; }
  }

  // ---- 命中測試（包圍球 → 中心線的點）。rad／tol 是世界公尺；筆畫的點是 mesh 區域座標 ----
  function strokeNear(s, wp, rad) {
    const m = s.mesh, bs = m.geometry.boundingSphere; if (!bs || s.n < 2) return false;
    const lr = rad / wscale(m) + s.r, R = bs.radius + lr; _l.copy(wp).applyMatrix4(_inv.copy(m.matrixWorld).invert());
    if (_l.distanceToSquared(bs.center) > R * R) return false;
    const P = s.pts, r2 = lr * lr;
    for (let i = 0, n = s.n; i < n; i++) { const x = P[i * 3] - _l.x, y = P[i * 3 + 1] - _l.y, z = P[i * 3 + 2] - _l.z; if (x * x + y * y + z * z < r2) return true; }
    return false;
  }
  function strokeRay(s, org, dir, tol) { // 回傳射線上的世界距離；沒指到 = -1
    const m = s.mesh, bs = m.geometry.boundingSphere; if (!bs || s.n < 2) return -1;
    const sc = wscale(m), lr = tol / sc + s.r * 1.2, R = bs.radius + lr; _inv.copy(m.matrixWorld).invert();
    _l.copy(org).applyMatrix4(_inv); _d.copy(dir).transformDirection(_inv);
    _w.subVectors(bs.center, _l); let t = _w.dot(_d); if (_w.lengthSq() - t * t > R * R) return -1;
    const P = s.pts, r2 = lr * lr; let best = Infinity;
    for (let i = 0, n = s.n; i < n; i++) {
      const x = P[i * 3] - _l.x, y = P[i * 3 + 1] - _l.y, z = P[i * 3 + 2] - _l.z; t = x * _d.x + y * _d.y + z * _d.z;
      if (t > 0 && t < best && x * x + y * y + z * z - t * t < r2) best = t;
    }
    return best === Infinity ? -1 : best * sc;
  }
  function objectRay(o, org, dir, tol) { // 先用物件的包圍球篩，再看每條筆畫
    const R = o.r * wscale(o.group) + tol; _w.subVectors(center(o, _c), org); const t = _w.dot(dir);
    if (t < -R || _w.lengthSq() - t * t > R * R) return -1;
    let best = -1; for (const s of o.strokes) { const d = strokeRay(s, org, dir, tol); if (d >= 0 && (best < 0 || d < best)) best = d; }
    return best;
  }

  // ---- 動作堆疊 ----
  function disposeObj(o) { dropGhosts(o); for (const s of o.strokes) icing.dispose(s); o.group.removeFromParent(); }
  function freeAct(a) { // 這個動作再也不會被復原：被擦掉的東西可以真的釋放了
    if (a.t !== 'erase') return;
    if (a.s && !live(a.s)) icing.dispose(a.s);
    if (a.o && !objects.includes(a.o)) disposeObj(a.o);
  }
  function pushAct(a) { acts.push(a); while (acts.length > MAX_ACTS) freeAct(acts.shift()); }
  function purge(test) { for (let i = acts.length - 1; i >= 0; i--) if (test(acts[i])) acts.splice(i, 1); }
  const snap = (o) => ({ parent: o.group.parent, pos: o.group.position.clone(), quat: o.group.quaternion.clone(), scale: o.group.scale.clone(), s: o.s, state: o.state, phase: o.phase });

  // ---- 組合：所有待組合筆畫 → 一個 group（樞紐＝包圍盒中心，世界位置不變）----
  function finish(manual = false) {
    for (let i = pending.length - 1; i >= 0; i--) if (!live(pending[i]) || pending[i].obj) pending.splice(i, 1);
    if (!pending.length) { if (manual) hud.showHint('🖌', '先在空中畫東西，再按 ✅', { silent: true, duration: 2 }); return null; }
    if (objects.length >= MAX_OBJECTS) { armed = false; hud.showHint('🧽', '東西太多了，先擦掉幾個', { silent: true, duration: 2.5 }); return null; }
    _box.makeEmpty();
    for (const s of pending) { const m = s.mesh; if (m.parent !== layer) layer.attach(m); m.updateMatrix(); if (!m.geometry.boundingBox) m.geometry.computeBoundingBox(); _box.union(_b2.copy(m.geometry.boundingBox).applyMatrix4(m.matrix)); }
    const group = new THREE.Group(); group.name = 'drawnObj'; _box.getCenter(group.position); layer.add(group);
    const o = { id: nextId++, group, strokes: pending.slice(), s: 1, state: 'air', r: _box.getSize(_v).length() / 2, outline: null, fx: null, hover: false, holder: null,
      phase: phase(), dropY: 0, vy: 0, dropQ: new THREE.Quaternion() };
    for (const s of o.strokes) { s.mesh.position.sub(group.position); group.add(s.mesh); s.obj = o; }
    group.updateWorldMatrix(true, true);
    pending.length = 0; armed = false; idle = 0; objects.push(o); pushAct({ t: 'group', o });
    // 回饋：金色柔光外殼（背面、加法、放大 1.06）1.2 秒平滑淡出（不閃爍）＋音效＋提示
    const mat = shellMat(0xffc94a, 0.003, true); mat.uniforms.uO.value = 0.6; o.fx = { g: ghostGroup(o, mat, 1.06), mat, t: 0 };
    snd('sparkle', 'success', 'snap'); hud.showHint('✨', '做好了！選 ✋ 按扳機拿起來', { duration: 3 });
    return o;
  }
  function ungroup(o) { // 復原 'group'：拆回待組合（筆畫留在現在的位置）
    if (o.holder) { held.delete(o.holder); o.holder = null; } dropGhosts(o); o.group.updateWorldMatrix(true, true);
    for (const s of o.strokes) { icing.moveTo(s, layer); s.obj = null; pending.push(s); }
    o.strokes.length = 0; o.group.removeFromParent(); const i = objects.indexOf(o); if (i >= 0) objects.splice(i, 1);
    armed = false; idle = 0; // 不會馬上又自動組合：等下一筆畫完或按 ✅
  }
  function killObj(o) { // 物件沒有筆畫了（被擠掉／復原）：整個拿掉，堆疊裡跟它有關的動作也拿掉
    if (o.holder) held.delete(o.holder); o.holder = null; dropGhosts(o); o.group.removeFromParent();
    const i = objects.indexOf(o); if (i >= 0) objects.splice(i, 1); purge((a) => a.o === o);
  }
  function removeFromObj(s) {
    const o = s.obj; if (!o) return; s.obj = null; const i = o.strokes.indexOf(s); if (i >= 0) o.strokes.splice(i, 1);
    dropGhosts(o); if (!o.strokes.length) killObj(o);
  }

  // ---- 拿起／縮放／放下 ----
  const grabbable = (o) => (o.state === 'air' || o.state === 'rest' || o.state === 'house') && o.group.visible;
  function pick(hand) { // 手附近（包圍球＋6 cm）優先，其次射線；結果放在 _pk（d = 射線距離，手附近 = 0）
    let best = null, bd = Infinity; _pk.o = null; _pk.d = 0;
    for (const o of objects) { if (!grabbable(o)) continue; const d = center(o, _c).distanceTo(hand.pos) - o.r * wscale(o.group); if (d < NEAR && d < bd) { bd = d; best = o; } }
    if (best) { _pk.o = best; return _pk; }
    const far = (hand.maxRay || 1.2) * Math.max(1, icing.scale);
    for (const o of objects) { if (!grabbable(o)) continue; const d = objectRay(o, hand.pos, hand.dir, 0.025); if (d >= 0.02 && d < far && d < bd) { bd = d; best = o; } }
    if (best) { _pk.o = best; _pk.d = bd; return _pk; }
    return null;
  }
  const byId = (id) => objects.find((o) => o.id === id) || null;
  // hover（每幀，✋ 工具）：亮細外框；回傳射線距離（手附近 = 0、沒有 = -1）
  function hover(hand) { if (held.has(hand)) return -1; const r = pick(hand); if (!r) return -1; r.o.hover = true; return r.d; }
  function follow(e, hand) { _m1.compose(hand.hold, hand.holdQuat, ONE).multiply(e.rel).decompose(e.o.group.position, e.o.group.quaternion, e.o.group.scale); }
  // 拿起：o 省略 = pick(hand)。center = true：物件中心直接到手上（測試用）；否則保持相對位移與旋轉
  function grab(hand, o = null, center = false) {
    if (!o) { const r = pick(hand); o = r && r.o; }
    if (!o || held.has(hand) || o.state === 'held' || !objects.includes(o)) return false;
    const before = snap(o), g = o.group; g.updateWorldMatrix(true, false); root.attach(g); g.updateMatrix();
    const rel = new THREE.Matrix4().compose(hand.hold, hand.holdQuat, ONE).invert().multiply(g.matrix); if (center) rel.setPosition(0, 0, 0);
    o.state = 'held'; o.holder = hand; o.vy = 0; const e = { o, rel, before }; held.set(hand, e); follow(e, hand); snd('grab'); return true;
  }
  function scaleHeld(hand, k) { // 和飾品一樣：玩家縮放 0.5～4 倍（相對剛畫好的大小），以樞紐為中心
    const e = held.get(hand); if (!e || !(k > 0)) return null;
    const o = e.o, ns = Math.min(SCALE_MAX, Math.max(SCALE_MIN, o.s * k)), f = ns / o.s; o.s = ns; if (f !== 1) e.rel.scale(_v.set(f, f, f)); return ns;
  }
  function nearHouse(o) { // 物件的任何一段離屋子表面 < 15 cm？（先用中心＋包圍球篩）
    const g = o.group; if (!house.nearestSurface(center(o, _c), ATTACH + o.r * wscale(g), _p, _n)) return false;
    for (const s of o.strokes) {
      const m = s.mesh, P = s.pts, step = Math.max(1, Math.floor(s.n / 12)), rr = ATTACH + s.r * wscale(m);
      for (let i = 0; i < s.n; i += step) if (house.nearestSurface(_l.set(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]).applyMatrix4(m.matrixWorld), rr, _p, _n)) return true;
    }
    return false;
  }
  function startDrop(o) { // 直立（只留 yaw）後量包圍盒底部 → 往下 raycast 一次 → 之後每幀只做重力
    const g = o.group, p = g.position; _e.setFromQuaternion(g.quaternion, 'YXZ'); o.dropQ.setFromAxisAngle(UP, _e.y);
    _q.copy(g.quaternion); g.quaternion.copy(o.dropQ); g.updateWorldMatrix(true, true); _box.makeEmpty();
    for (const s of o.strokes) { const gm = s.mesh.geometry; if (!gm.boundingBox) gm.computeBoundingBox(); _box.union(_b2.copy(gm.boundingBox).applyMatrix4(s.mesh.matrixWorld)); }
    const off = _box.isEmpty() ? 0 : p.y - _box.min.y; g.quaternion.copy(_q); g.updateWorldMatrix(true, true);
    ray.set(_v.set(p.x, p.y, p.z), DOWN); ray.far = 80; _hits.length = 0; ray.intersectObjects(dropColliders, false, _hits);
    const ground = gy(); let y = ground;
    for (let i = 0; i < _hits.length; i++) { if (!shown(_hits[i].object)) continue; if (_hits[i].point.y > ground) y = _hits[i].point.y; break; }
    _hits.length = 0; o.dropY = y + off; o.vy = 0; o.state = 'fall';
  }
  function release(hand, quiet = false) {
    const e = hand && held.get(hand); if (!e) return false; held.delete(hand);
    const o = e.o; follow(e, hand); o.holder = null; o.group.updateWorldMatrix(true, true); pushAct({ t: 'move', o, before: e.before });
    if (nearHouse(o)) { layer.attach(o.group); o.state = 'house'; if (!quiet) snd('snap'); } else startDrop(o);
    return true;
  }
  function releaseAll() { for (const h of [...held.keys()]) release(h, true); }
  // ---- 橡皮擦 ----
  function eraseObject(o, at = null) { // 整組刪（筆畫留在 group 裡，復原時整組加回來）
    if (!o || !objects.includes(o)) return false;
    if (o.holder) { held.delete(o.holder); o.holder = null; if (o.state === 'held') o.state = 'rest'; }
    puff(at || center(o, _c), 10); dropGhosts(o);
    for (const s of o.strokes) icing.detach(s, true);
    const parent = o.group.parent; o.group.removeFromParent(); objects.splice(objects.indexOf(o), 1);
    pushAct({ t: 'erase', o, parent }); snd('erase', 'pop', 'squish'); return true;
  }
  function eraseStroke(s, at = null) { // 已組合 → 整組；待組合或屋子上的 → 單條
    if (!live(s)) return false; if (s.obj) return eraseObject(s.obj, at);
    if (at) puff(at, 6); const i = pending.indexOf(s); if (i >= 0) pending.splice(i, 1);
    icing.detach(s); pushAct({ t: 'erase', s, parent: s.parentKeep || layer, pend: i >= 0 }); snd('erase', 'pop', 'squish'); return true;
  }
  // 筆尖（手把筆尖／追蹤手食指尖）4 cm 內的全部擦掉；按住拖過去每幀呼叫
  function eraseTip(tip) {
    _found.length = 0;
    for (const o of objects) {
      if (!o.group.visible || center(o, _c).distanceTo(tip) > o.r * wscale(o.group) + ERASE_R) continue; // 包圍球先篩
      for (const s of o.strokes) if (strokeNear(s, tip, ERASE_R)) { _found.push(s); break; }
    }
    for (const s of icing.strokes) if (!s.obj && strokeNear(s, tip, ERASE_R)) _found.push(s);
    let n = 0; for (const s of _found) if (eraseStroke(s, tip)) n++;
    _found.length = 0; return n;
  }
  // 射線（桌機準心）指到的最近一個；被屋子擋住的不算。按住時每 0.18 秒最多擦一個（不會一口氣擦穿一整疊）
  function eraseRay(org, dir) {
    if (rayCd > 0) return 0;
    ray.set(org, dir); ray.far = 8; _hits.length = 0; ray.intersectObjects(house.surfaces, false, _hits);
    const far = _hits.length ? _hits[0].distance + 0.03 : 8; _hits.length = 0;
    let best = null, bd = far;
    for (const o of objects) { if (!o.group.visible) continue; const d = objectRay(o, org, dir, RAY_TOL); if (d >= 0 && d < bd) { bd = d; best = o.strokes[0]; } }
    for (const s of icing.strokes) { if (s.obj) continue; const d = strokeRay(s, org, dir, RAY_TOL); if (d >= 0 && d < bd) { bd = d; best = s; } }
    if (!best) return 0;
    rayCd = 0.18; return eraseStroke(best, _p.copy(org).addScaledVector(dir, bd)) ? 1 : 0;
  }

  // ---- 復原 ----
  function undoOne(a) { // 回傳做了什麼（字串）；這個動作已經失效 = null（繼續往下一個）
    const o = a.o, s = a.s;
    if (a.t === 'stroke') { if (!live(s)) return null; const i = pending.indexOf(s); if (i >= 0) pending.splice(i, 1); removeFromObj(s); icing.remove(s); return 'stroke'; }
    if (a.t === 'group') { if (!objects.includes(o)) return null; ungroup(o); return 'group'; }
    if (a.t === 'move') {
      if (!objects.includes(o) || !a.before.parent) return null; const b = a.before, g = o.group;
      b.parent.add(g); g.position.copy(b.pos); g.quaternion.copy(b.quat); g.scale.copy(b.scale); g.updateWorldMatrix(true, true);
      o.s = b.s; o.state = b.state === 'held' ? 'rest' : b.state; o.phase = b.phase; o.vy = 0; return 'move';
    }
    if (a.t === 'erase') {
      if (s) { if (live(s)) return null; icing.restore(s, a.parent); if (a.pend) pending.push(s); return 'erase'; }
      if (objects.includes(o)) return null;
      (a.parent || root).add(o.group); objects.push(o); for (const st of o.strokes.slice()) { st.obj = o; icing.restore(st, o.group); }
      o.group.updateWorldMatrix(true, true); return 'erase';
    }
    return null;
  }
  function undo() {
    if (icing.drawing) icing.end(); // 正在畫的那一筆先結束（變成最新的 'stroke' 動作）
    releaseAll();
    while (acts.length) { const r = undoOne(acts.pop()); if (r) { snd('back'); return r; } }
    return null;
  }

  // ---- icing 的通知 ----
  icing.onEnd = (s) => { pushAct({ t: 'stroke', s }); if (!s.onSurface) { pending.push(s); armed = true; idle = 0; } };
  icing.onRemove = (s) => { // 超過 MAX_STROKES 被擠掉：同步待組合清單、物件、堆疊
    const i = pending.indexOf(s); if (i >= 0) pending.splice(i, 1);
    removeFromObj(s); purge((a) => a.s === s);
  };
  function reset() { // icing.clear()：全部清掉
    held.clear(); for (const a of acts) freeAct(a); acts.length = 0; pending.length = 0;
    for (const o of objects) { dropGhosts(o); for (const s of o.strokes) s.obj = null; o.group.removeFromParent(); }
    objects.length = 0; armed = false; idle = 0;
  }
  icing.onClear = reset;

  const followEach = (e, hand) => follow(e, hand);
  function update(dt, rdt = dt) { // rdt：真實經過時間（低 FPS 時 3 秒還是 3 秒）
    const ph = phase();
    if (armed && pending.length) { if (icing.drawing) idle = 0; else if ((idle += rdt) >= IDLE_SEC) { idle = 0; finish(false); } } // 停筆 3 秒自動組合
    if (rayCd > 0) rayCd -= dt;
    held.forEach(followEach);
    for (let i = 0; i < objects.length; i++) {
      const o = objects[i], g = o.group;
      if (o.state === 'fall') { // 落到下方表面並直立
        o.vy -= 9.8 * dt; g.position.y += o.vy * dt; g.quaternion.slerp(o.dropQ, Math.min(1, dt * 12));
        if (g.position.y <= o.dropY) { g.position.y = o.dropY; g.quaternion.copy(o.dropQ); o.state = 'rest'; o.vy = 0; o.phase = ph; snd('land', 'drop'); }
      }
      g.visible = o.state !== 'rest' || o.phase === ph; // 放在地上的東西只在當時的場景階段顯示（屋子放大後桌子那邊的不跟著進屋）
      const on = (o.hover || o.state === 'held') && g.visible; o.hover = false;
      if (on && !o.outline) o.outline = ghostGroup(o, outlineMat, 1);
      if (o.outline) o.outline.visible = on;
      if (o.fx) { // 金色外殼：1.2 秒平滑淡出
        const k = 1 - (o.fx.t += dt) / FX_SEC;
        if (k <= 0) { g.remove(o.fx.g); o.fx.mat.dispose(); o.fx = null; } else o.fx.mat.uniforms.uO.value = 0.6 * k * k * (3 - 2 * k);
      }
    }
    if (points.visible) {
      let any = false;
      for (let j = 0; j < NP; j++) {
        if (pLife[j] <= 0) continue; const k = j * 3;
        if ((pLife[j] -= dt) <= 0) { pPos[k + 1] = -999; continue; }
        pVel[k + 1] -= 1.6 * dt; pPos[k] += pVel[k] * dt; pPos[k + 1] += pVel[k + 1] * dt; pPos[k + 2] += pVel[k + 2] * dt; any = true;
      }
      pGeo.attributes.position.needsUpdate = true; points.visible = any;
    }
  }
  const info = (o) => ({ id: o.id, scale: +o.s.toFixed(3), state: o.state, strokes: o.strokes.length, visible: o.group.visible, y: +center(o, _c).y.toFixed(3) });
  return {
    root, objects, pending, MAX_OBJECTS,
    finish, update, pick, hover, grab, release, releaseAll, scaleHeld, eraseTip, eraseRay, eraseObject, eraseStroke, undo, reset, byId,
    holding: (hand) => held.has(hand),
    centerHeld(hand) { const e = held.get(hand); if (e) e.rel.setPosition(0, 0, 0); }, // 測試用：物件中心移到手的位置
    stats: () => ({ objects: objects.length, pending: pending.length, actions: acts.length, strokes: icing.strokes.length, list: objects.map(info) }),
  };
}
