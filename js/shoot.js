// 第二關「射擊掛飾品」：屋內空間小，小朋友走不到牆邊 → 用手把（或桌機準心）瞄準，按扳機把飾品「拋」到表面上貼住。
// 可射表面在進第二關時收集一次（interior shell / room 底下不透明的 Mesh＋屋子本體的門牆），之後每幀只做一次 raycast（而且隔幀才重算）。
// 打到發光提示框附近（射線離框中心 0.45 m 內）→ 預覽吸到框中心並變金色，命中就填滿那個框。打到地板 → 掉在地上滾一下，不計分。
// 不新增任何燈光；預覽只有一條線、一個半透明 ghost、一個小圓圈（共 3 個 draw call）。
import * as THREE from 'three';
import { sfx } from './audio.js';

const FAR = 8, FLY = 0.3, COOL = 0.25, SLOT_R = 0.45, ROLL = 0.45; // 最遠距離、飛行秒數、冷卻秒數、框的吸附半徑、落地後滾動秒數
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _n = new THREE.Vector3(), _v = new THREE.Vector3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0), _z = new THREE.Vector3(0, 0, 1);
// 追蹤手丟擲（v0.3）：重力、丟出速度倍率／上限、模擬步長、最長預測秒數、每幾步 raycast 一次、點陣列長度、同時飛行上限
const GRAV = 9.8, THROW_K = 1.15, THROW_MAX = 7, STEP = 1 / 90, MAXT = 2.5, RSTEP = 3, NPTS = 230, POOL = 4;
const THROW_V = 0.8, STICK_R = 0.15, STICK_T = 0.12, FLY_MIN = 0.25, FLY_MAX = 1.6, SLOT_COS = 0.5; // 丟／貼的手速門檻、貼上距離與秒數、飛行秒數範圍、框法線夾角 < 60°
const _tv = new THREE.Vector3(), _d = new THREE.Vector3(), _hp = new THREE.Vector3(), _hn = new THREE.Vector3();
const AXES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].map((a) => new THREE.Vector3().fromArray(a));
// 命中面的世界法線（InstancedMesh 先套 instance 矩陣），朝向和 dir 相反；沒有 face 就用 -dir
function faceNormal(h, dir, out) {
  if (!h.face) return out.copy(dir).negate();
  out.copy(h.face.normal); if (h.object.isInstancedMesh && h.instanceId !== undefined) { h.object.getMatrixAt(h.instanceId, _m); out.transformDirection(_m); }
  out.transformDirection(h.object.matrixWorld); if (out.dot(dir) > 0) out.negate(); return out;
}

export function createShooter({ scene, camera, house, interior, level2, decor2, onHit }) {
  const kit = decor2.kit, types = decor2.types;
  const ray = new THREE.Raycaster(); ray.far = FAR;
  const list = [], hits = [], flights = [], infos = {};
  const st = { shots: 0, hits: 0, slots: 0, floor: 0, misses: 0, throws: 0, sticks: 0 };
  const ray2 = new THREE.Raycaster(); // 丟擲預測／貼上專用（不動 aim 用的 ray.far）
  // 丟擲飛行物件池：每個都預先配置好 NPTS 個點；在 flights 裡 = 使用中
  const pool = Array.from({ length: POOL }, () => ({ it: null, t: 0, roll: null, from: new THREE.Vector3(), q0: new THREE.Quaternion(), to: new THREE.Vector3(), q1: new THREE.Quaternion(),
    slot: null, floor: false, surface: '', h: 0, back: new THREE.Vector3(), pts: Array.from({ length: NPTS }, () => new THREE.Vector3()), n: 0, T: 0, dur: 0 }));
  let enabled = false, type = types[0], cd = 0, tick = 0, floorY = 0;
  // 目前的瞄準結果（最後一次 aim 的那隻手）
  const cur = { hand: null, ok: false, type: null, point: new THREE.Vector3(), normal: new THREE.Vector3(), slot: null, floor: false, surface: '' };

  // ---- 預覽：瞄準線＋半透明 ghost（打到提示框時換成金色材質）＋貼在表面上的小圓圈 ----
  // 瞄準線：細長圓柱（WebGL 的 Line 只有 1 px，Quest 上幾乎看不到；v0.2 手動改）。軸沿 +Z、長度 1，用 scale.z 拉到命中點
  const lineGeo = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true).rotateX(Math.PI / 2).translate(0, 0, 0.5);
  const lineMat = new THREE.MeshBasicMaterial({ color: 0xfff2b0, transparent: true, opacity: 0.55, depthWrite: false, fog: false });
  const line = new THREE.Mesh(lineGeo, lineMat); line.frustumCulled = false; line.visible = false; line.name = 'shoot-line'; line.raycast = () => {}; line.renderOrder = 4; scene.add(line);
  const goldMat = kit.ghostMat.clone(); if (goldMat.color) goldMat.color.set(0xffd23a); if (goldMat.emissive) goldMat.emissive.set(0x6a4a00);
  const ghost = new THREE.Mesh(kit.geoFor(types[0]), kit.ghostMat); ghost.visible = false; ghost.name = 'shoot-ghost'; ghost.raycast = () => {}; scene.add(ghost);
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xfff2b0, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide, fog: false });
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.07, 0.095, 24), ringMat); ring.visible = false; ring.renderOrder = 4; ring.name = 'shoot-ring'; ring.raycast = () => {}; scene.add(ring);
  const hide = () => { line.visible = ghost.visible = ring.visible = false; };
  function setLine(hand) { // 線的起點：手上飾品的位置（桌機 = 準心下方一點，才看得到線）
    const st = hand.hold || hand.pos, len = Math.max(0.01, st.distanceTo(cur.point));
    line.position.copy(st); line.lookAt(cur.point); line.scale.set(0.004, 0.004, len);
  }


  // ---- 可射表面清單：進第二關時收集一次（工作桌整個子樹跳過；地板標記 shootFloor）----
  function collect() {
    list.length = 0; house.root.updateMatrixWorld(true);
    const add = (o) => {
      if (!o.isMesh || !o.visible || o.userData.noRaycast || list.includes(o)) return;
      const m = Array.isArray(o.material) ? o.material[0] : o.material; if (!m || m.transparent) return;
      if (o.name === 'floor' || o.name === 'rug') o.userData.shootFloor = true;
      list.push(o);
    };
    const walk = (o) => { if (o === decor2.table || !o.visible) return; add(o); for (const c of o.children) walk(c); };
    walk(interior.shell); walk(interior.room);
    for (const o of house.surfaces || []) add(o); // 屋子本體（門板、牆）：內牆板有開洞的地方會打到這裡
    floorY = interior.toWorld(0, 0, 0, _v).y;
  }

  // 這種飾品的 { up, depth }（placement 對齊用）：從手上或桌上現成的飾品讀，找不到就用預設值
  function infoFor(t, held) {
    if (held) return held.userData;
    if (infos[t]) return infos[t];
    let src = decor2.trayItem(t); if (!src) for (const it of decor2.items) if (it.userData.type === t) { src = it; break; }
    if (!src) return { up: false, depth: 0.03 };
    return (infos[t] = { up: !!src.userData.up, depth: src.userData.depth || 0.03 });
  }
  const reserved = (s) => { for (const f of flights) if (f.slot === s) return true; return false; };
  // 射線附近的空提示框（跟 level2.slotSnap 的 ray 模式相同：射線離框中心的距離）；被前面的東西擋住就不算
  function findSlot(hand, hitDist) {
    if (!level2.active) return null;
    let best = null, bd = SLOT_R;
    for (const s of level2.slots) {
      if (s.filled || reserved(s) || s.normal.dot(hand.dir) > 0) continue;
      _a.subVectors(s.center, hand.pos); const t = _a.dot(hand.dir); if (t < 0.2 || t > FAR || hitDist < t - 0.6) continue;
      const d = _b.copy(hand.dir).multiplyScalar(t).sub(_a).length(); if (d < bd) { bd = d; best = s; }
    }
    return best;
  }
  function surfaceName(o) { for (let p = o; p; p = p.parent) { if (p.name) return p.name; if (p === interior.shell || p === interior.room) break; } return 'surface'; }

  // 每幀由 xr.js / desktop.js 呼叫（hand = null：收起預覽）。隔幀才重新 raycast，中間那幀只更新線的起點。
  function aim(hand, force = false) {
    if (!enabled || !hand) { cur.hand = null; cur.ok = false; hide(); return false; }
    const held = hand.held || null, t = held ? held.userData.type : type; tick++;
    if (!force && cur.hand === hand && cur.type === t && (tick & 1)) { if (cur.ok) setLine(hand); return cur.ok; }
    cur.hand = hand; cur.type = t;
    ray.set(hand.pos, hand.dir); hits.length = 0; ray.intersectObjects(list, false, hits);
    const h = hits[0] || null, slot = findSlot(hand, h ? h.distance : Infinity);
    if (!h && !slot) { cur.ok = false; hide(); return false; }
    const u = infoFor(t, held);
    if (slot) { // 吸到框中心、變金色
      cur.slot = slot; cur.floor = false; cur.surface = 'slot'; cur.point.copy(slot.center); cur.normal.copy(slot.normal);
      ghost.position.copy(slot.center).addScaledVector(slot.normal, u.depth); ghost.quaternion.copy(slot.quat);
    } else {
      faceNormal(h, hand.dir, _n);
      cur.slot = null; cur.point.copy(h.point); cur.normal.copy(_n); cur.surface = surfaceName(h.object);
      cur.floor = !!h.object.userData.shootFloor || (_n.y > 0.7 && h.point.y < floorY + 0.06);
      decor2.placement({ userData: u }, cur.point, cur.normal, ghost.position, ghost.quaternion);
    }
    ghost.geometry = kit.geoFor(t, held ? held.userData.variant : 0); ghost.material = slot ? goldMat : kit.ghostMat;
    const col = slot ? 0xffd23a : 0xfff2b0; lineMat.color.set(col); ringMat.color.set(col); ringMat.opacity = cur.floor ? 0.4 : 0.8;
    ring.position.copy(cur.point).addScaledVector(cur.normal, 0.012); ring.quaternion.setFromUnitVectors(_z, cur.normal); ring.scale.setScalar(slot ? 1.6 : 1);
    setLine(hand); line.visible = ghost.visible = ring.visible = true; cur.ok = true;
    if (held) decor2.ghost.visible = false; // 手上拿著飾品時，decor 自己的吸附預覽讓位
    return true;
  }

  const emit = (r) => { try { if (onHit) onHit(r); } catch (e) { console.warn('shoot onHit', e); } };
  // 飛到了：貼上（計分在 decor2.addPlaced → level2.onPlace）或落地開始滾
  function land(f) {
    const it = f.it, slotName = f.slot ? f.slot.name : null;
    if (f.floor) { st.floor++; f.roll = 0; it.position.copy(f.to); emit({ ok: true, floor: true, surface: f.surface, slot: null, item: it }); return; }
    const slot = f.slot && !f.slot.filled ? f.slot : null; f.slot = null;
    decor2.addPlaced(it, f.to, f.q1, slot); st.hits++; if (slot) st.slots++;
    emit({ ok: true, floor: false, surface: f.surface, slot: slot ? slotName : null, item: it, placed: decor2.placed() });
  }

  // 發射：手上有飾品就拋那一個，否則生成一個目前選的種類。opts.force = 不管冷卻；opts.instant = 不飛、直接到位（測試用）
  function fire(hand, opts = {}) {
    if (!enabled || !hand) return { ok: false, reason: 'disabled', surface: null, slot: null };
    if (cd > 0 && !opts.force) return { ok: false, reason: 'cooldown', surface: null, slot: null };
    if (cur.hand !== hand || opts.force) aim(hand, true);
    if (!cur.ok) { st.misses++; return { ok: false, reason: 'no-surface', surface: null, slot: null }; }
    const held = hand.held || null;
    const it = held ? decor2.detach(hand) : decor2.spawnFree(type, (Math.random() * 3) | 0);
    if (!it) { emit({ ok: false, full: true }); return { ok: false, reason: 'full', surface: null, slot: null }; }
    if (!held) { it.position.copy(hand.hold || hand.pos); if (hand.quat) it.quaternion.copy(hand.quat); }
    const f = { it, t: 0, roll: null, from: it.position.clone(), q0: it.quaternion.clone(), to: new THREE.Vector3(), q1: new THREE.Quaternion(),
      slot: cur.slot, floor: cur.floor, surface: cur.surface, h: 0, back: new THREE.Vector3(-hand.dir.x, 0, -hand.dir.z) };
    if (f.slot) { f.to.copy(f.slot.center).addScaledVector(f.slot.normal, it.userData.depth); f.q1.copy(f.slot.quat); }
    else decor2.placement(it, cur.point, cur.normal, f.to, f.q1);
    f.h = 0.1 + 0.04 * f.from.distanceTo(f.to); // 稍微往上拋的弧線高度
    if (f.back.lengthSq() < 1e-4) f.back.set(0, 0, 1); f.back.normalize();
    cd = COOL; st.shots++; flights.push(f); try { sfx.grab(); } catch (_) { /* 還沒有聲音也沒關係 */ }
    const res = { ok: true, surface: f.surface, slot: f.slot ? f.slot.name : null, floor: f.floor };
    cur.hand = null; // 下一幀重新瞄準（剛被預約的框不能再吸）
    if (opts.instant) { it.position.copy(f.to); it.quaternion.copy(f.q1); land(f); if (f.roll === null) flights.pop(); }
    return res;
  }

  // ================= 追蹤手：放開＝丟出去（拋物線）／靠近表面慢慢放開＝直接貼上 =================
  const _vel = new THREE.Vector3();
  const isFloor = (h, n) => !!h.object.userData.shootFloor || (n.y > 0.7 && h.point.y < floorY + 0.06);
  // 命中點附近的空提示框：距離 ≤ SLOT_R、沒填、沒被飛行中的飾品預約、法線夾角 < 60°
  function slotNear(p, n) {
    if (!level2.active) return null; let best = null, bd = SLOT_R;
    for (const s of level2.slots) { if (s.filled || reserved(s) || s.normal.dot(n) < SLOT_COS) continue; const d = s.center.distanceTo(p); if (d <= bd) { bd = d; best = s; } }
    return best;
  }
  // 沿點陣列走：k（0..1）→ 預測時間 k*T，相鄰兩點線性內插（最後一段不一定是整步）
  function along(f, k) {
    const tt = k * f.T, last = f.n - 1, i = Math.max(0, Math.min(Math.floor(tt / STEP), last - 1)), t0 = i * STEP, t1 = i + 1 === last ? f.T : t0 + STEP;
    f.it.position.lerpVectors(f.pts[i], f.pts[i + 1], t1 > t0 ? Math.min(1, Math.max(0, (tt - t0) / (t1 - t0))) : 1);
  }
  // 放開那一刻只跑一次：固定步長模擬拋物線，每 RSTEP 步對 list 做一次 raycast（段長＝弦長＋3 cm）。
  // 結果寫進 f.n（點數，最後一點之後換成貼附位置）、f.T（預測秒數）、_hp/_hn（命中點／法線）；回傳命中的 intersection，沒打到任何東西＝ null（落到 floorY）
  function predict(f, v0) {
    const P = f.pts, maxN = Math.min(NPTS - 1, Math.round(MAXT / STEP)); _tv.copy(v0); let a = 0;
    for (let i = 1; i <= maxN; i++) {
      _tv.y -= GRAV * STEP; P[i].copy(P[i - 1]).addScaledVector(_tv, STEP);
      const below = P[i].y < floorY;
      if (i - a < RSTEP && i < maxN && !below) continue;
      _d.subVectors(P[i], P[a]); const L = _d.length();
      if (L > 1e-6) {
        _d.divideScalar(L); ray2.set(P[a], _d); ray2.far = L + 0.03; hits.length = 0; ray2.intersectObjects(list, false, hits);
        const h = hits[0]; hits.length = 0;
        if (h) { f.n = a + 2; f.T = (a + Math.min(1, h.distance / L) * (i - a)) * STEP; _hp.copy(h.point); faceNormal(h, _d, _hn); return h; }
      }
      if (below) {
        const fr = Math.min(1, Math.max(0, (P[a].y - floorY) / Math.max(1e-6, P[a].y - P[i].y)));
        f.n = a + 2; f.T = (a + fr * (i - a)) * STEP; _hp.lerpVectors(P[a], P[i], fr); _hp.y = floorY; _hn.copy(_up); return null;
      }
      a = i;
    }
    f.n = maxN + 1; f.T = maxN * STEP; _hp.set(P[maxN].x, floorY, P[maxN].z); _hn.copy(_up); return null;
  }
  // 手的 hold 點附近 STICK_R 內最近的可貼表面（6 個軸向＋手的朝向各一條射線；地板不算）
  function nearestSurface(p, dir) {
    let best = null, bd = Infinity;
    for (let k = 0; k <= AXES.length; k++) {
      const d = k < AXES.length ? AXES[k] : dir; if (k === AXES.length && Math.abs(d.lengthSq() - 1) > 0.1) continue;
      ray2.set(p, d); ray2.far = STICK_R; hits.length = 0; ray2.intersectObjects(list, false, hits);
      const h = hits[0]; hits.length = 0; if (!h || h.distance >= bd) continue;
      faceNormal(h, d, _n); if (isFloor(h, _n)) continue;
      bd = h.distance; best = h; _hp.copy(h.point); _hn.copy(_n);
    }
    return best;
  }
  // 放開手指時由 input.js 呼叫（hand.held 一定有飾品）。true = 已處理（丟出或貼上）；false = 交給原本的 decor.release。
  // 不套用 COOL 冷卻；同時最多 POOL 個在飛。opts.instant = 不飛、直接到位（測試用）
  const res = { ok: false, kind: 'none', surface: null, slot: null, floor: false, flightSec: 0, points: 0 };
  function releaseHeld(hand, vel, opts = {}) {
    res.ok = false; res.kind = 'none'; res.surface = res.slot = null; res.floor = false; res.flightSec = 0; res.points = 0;
    if (!enabled || !hand || !hand.held) return false;
    let f = null; for (const p of pool) if (!flights.includes(p)) { f = p; break; }
    if (!f) return false; // 已經 4 個在飛
    if (!vel) _vel.set(0, 0, 0); else if (Array.isArray(vel)) _vel.set(+vel[0] || 0, +vel[1] || 0, +vel[2] || 0); else _vel.copy(vel);
    const kind = _vel.length() >= THROW_V ? 'throw' : 'stick';
    let h = null;
    if (kind === 'stick') { h = nearestSurface(hand.hold, hand.dir); if (!h) return false; } // 慢慢放開、附近沒有表面 → 原本的放下
    const it = decor2.detach(hand); if (!it) return false;
    f.it = it; f.t = 0; f.roll = null; f.slot = null; f.h = 0; f.from.copy(it.position); f.q0.copy(it.quaternion); f.pts[0].copy(it.position);
    if (kind === 'throw') {
      _vel.multiplyScalar(THROW_K); if (_vel.length() > THROW_MAX) _vel.setLength(THROW_MAX);
      h = predict(f, _vel); f.dur = Math.min(FLY_MAX, Math.max(FLY_MIN, f.T)); st.throws++;
      try { sfx.grab(); } catch (_) { /* 還沒有聲音也沒關係 */ }
    } else { f.n = 2; f.T = f.dur = STICK_T; st.sticks++; }
    f.T = Math.max(f.T, 1e-3);
    f.floor = !h || isFloor(h, _hn); f.surface = h ? surfaceName(h.object) : 'floor';
    if (!f.floor) f.slot = slotNear(_hp, _hn);
    if (f.slot) { f.to.copy(f.slot.center).addScaledVector(f.slot.normal, it.userData.depth); f.q1.copy(f.slot.quat); f.surface = 'slot'; }
    else decor2.placement(it, _hp, _hn, f.to, f.q1);
    f.pts[f.n - 1].copy(f.to);
    f.back.set(_vel.x, 0, _vel.z); if (f.back.lengthSq() < 1e-4) f.back.set(0, 0, 1); f.back.normalize(); // 落地後順著丟的方向滾
    flights.push(f); cur.hand = null;
    res.ok = true; res.kind = kind; res.surface = f.surface; res.slot = f.slot ? f.slot.name : null; res.floor = f.floor; res.flightSec = f.dur; res.points = f.n;
    if (opts.instant) { it.position.copy(f.to); it.quaternion.copy(f.q1); land(f); if (f.roll === null) flights.pop(); }
    return true;
  }

  function update(dt) {
    if (cd > 0) cd -= dt;
    for (let i = flights.length - 1; i >= 0; i--) {
      const f = flights[i], it = f.it, u = it.userData;
      if (u.state !== 'fly') { flights.splice(i, 1); continue; } // 被清掉了（再玩一次／時間到）
      if (f.roll !== null) { // 地板上滾一下（往玩家方向 0.3 m，越滾越慢），然後交給 decor 飛回托盤
        f.roll += dt; const k = Math.min(1, f.roll / ROLL), e = 1 - (1 - k) * (1 - k);
        it.position.copy(f.to).addScaledVector(f.back, 0.3 * e);
        _a.crossVectors(_up, f.back).normalize(); it.quaternion.copy(_q.setFromAxisAngle(_a, e * 3.2)).multiply(f.q1);
        if (k >= 1) { u.state = 'ground'; u.t = 0; flights.splice(i, 1); }
        continue;
      }
      f.t += dt; const k = Math.min(1, f.t / (f.pts ? f.dur : FLY));
      if (f.pts) along(f, k); // 丟擲：沿預先算好的點走（不 raycast）
      else { it.position.lerpVectors(f.from, f.to, k); it.position.y += Math.sin(Math.PI * k) * f.h; }
      it.quaternion.slerpQuaternions(f.q0, f.q1, k);
      if (k >= 1) { land(f); if (f.roll === null) flights.splice(i, 1); }
    }
  }
  // 停用時：還在飛的直接到位（才不會漏算），在地上滾的直接交給 decor
  function finishAll() {
    for (const f of flights) {
      const it = f.it, u = it.userData; if (u.state !== 'fly') continue;
      if (f.roll === null) { it.position.copy(f.to); it.quaternion.copy(f.q1); land(f); }
      if (f.roll !== null) { u.state = 'ground'; u.t = 0; }
    }
    flights.length = 0;
  }

  // 測試／debug：從 fromPos（省略 = 相機位置）朝世界座標 worldPoint 射一發，回傳 { ok, surface, slot }
  const tmp = { pos: new THREE.Vector3(), dir: new THREE.Vector3(), quat: new THREE.Quaternion(), hold: new THREE.Vector3(), held: null };
  function shootAt(worldPoint, fromPos, opts = {}) {
    const p = Array.isArray(worldPoint) ? _v.set(worldPoint[0], worldPoint[1], worldPoint[2]) : _v.copy(worldPoint);
    if (fromPos) tmp.pos.copy(Array.isArray(fromPos) ? _a.set(fromPos[0], fromPos[1], fromPos[2]) : fromPos); else camera.getWorldPosition(tmp.pos);
    tmp.dir.subVectors(p, tmp.pos); if (tmp.dir.lengthSq() < 1e-6) return { ok: false, reason: 'no-surface', surface: null, slot: null };
    tmp.dir.normalize(); camera.getWorldQuaternion(tmp.quat); tmp.hold.copy(tmp.pos).addScaledVector(tmp.dir, 0.2); tmp.hold.y -= 0.1;
    return fire(tmp, { force: true, ...opts });
  }
  // 測試／debug：模擬追蹤手在 fromPos（省略 = 相機前方 30 cm）拿著飾品、以手速 velArray（世界 m/s）放開。
  // opts = { type, variant, dir:[x,y,z]（手的朝向，貼上時多一條射線）, instant }；回傳 { ok, kind:'throw'|'stick'|'none', surface, slot, floor, flightSec, points }
  function throwTest(fromPos, velArray, opts = {}) {
    if (!enabled) return { ...res, ok: false, kind: 'none', reason: 'disabled' };
    camera.getWorldQuaternion(tmp.quat); camera.getWorldDirection(tmp.dir);
    if (fromPos) tmp.hold.copy(Array.isArray(fromPos) ? _a.set(fromPos[0], fromPos[1], fromPos[2]) : fromPos); else camera.getWorldPosition(tmp.hold).addScaledVector(tmp.dir, 0.3);
    if (opts.dir) { tmp.dir.set(opts.dir[0], opts.dir[1], opts.dir[2]); if (tmp.dir.lengthSq() < 1e-8) tmp.dir.set(0, 0, -1); tmp.dir.normalize(); }
    tmp.pos.copy(tmp.hold);
    const it = decor2.spawnFree(opts.type || type, opts.variant || 0); if (!it) return { ...res, ok: false, kind: 'none', reason: 'full' };
    it.position.copy(tmp.hold); it.quaternion.copy(tmp.quat); tmp.held = it;
    const ok = releaseHeld(tmp, velArray || [0, 0, 0], opts);
    if (!ok) { decor2.release(tmp); tmp.held = null; return { ...res, ok: false, kind: 'none' }; } // 沒處理：照原本的放下（落下、飛回桌上）
    return { ...res };
  }

  return {
    setEnabled(v) { v = !!v; if (v === enabled) { if (v) collect(); return; } if (!v) finishAll(); enabled = v; cd = 0; cur.hand = null; cur.ok = false; hide(); if (v) collect(); },
    get enabled() { return enabled; },
    aim, fire, update, shootAt, releaseHeld, throwTest,
    aimOk: (hand) => cur.ok && cur.hand === hand,
    // 快捷欄選的飾品種類（main.js 的 paletteSelect 會設定）
    setType(t) { if (types.includes(t)) type = t; return type; },
    get type() { return type; },
    stats: () => ({ ...st, type, flying: flights.length, surfaces: list.length, enabled, aiming: cur.ok, placed: decor2.placed() }),
  };
}
