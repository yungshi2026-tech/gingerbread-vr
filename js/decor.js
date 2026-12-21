// 飾品互動：擺飾桌（無限補充）、抓取（手把附近 14 cm 球形範圍優先、其次射線）、吸附預覽、
// 貼到屋子（成為 decorLayer 的子物件）、放開沒吸附就直直落下，停在下方第一個表面（dropColliders，只 raycast 一次），之後還能再抓。
// 抓著時可以縮放：u.userScale（0.5～4 倍，相對原始大小）；貼上／落下後都維持大小，飛回托盤才變回 1。
// 「手」(hand) 是一個純資料物件，由 main/xr/desktop 每幀更新：
//   { pos, dir, quat, hold, held, hovered, snapMode:'near'|'ray', nearR, maxRay, instant, snapValid }
import * as THREE from 'three';
import { sfx } from './audio.js';
import { createItemKit, createTable, ITEM_TYPES, TABLE } from './items.js';
import { softDotTexture } from './textures.js';

export const MAX_ITEMS = 220;
const STEP = 1 / 90, PED = { x: 0, z: -1.1, r: 0.62, top: 0.55 };
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _p = new THREE.Vector3(), _n = new THREE.Vector3(), _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3(),
  _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _m = new THREE.Matrix4(), _e = new THREE.Euler(), _up = new THREE.Vector3(0, 1, 0);
const _box = new THREE.Box3(), _b2 = new THREE.Box3(), _down = new THREE.Vector3(0, -1, 0), _hits = [], dropRay = new THREE.Raycaster();
export const SCALE_MIN = 0.5, SCALE_MAX = 4;

// ---- 落下用的 collider 清單（兩關的飾品系統共用）：進入每個階段時由 main.js 呼叫 collectDropColliders 收集一次 ----
// 只收「大物件」的 Mesh（世界半徑 ≥ 12 cm）；不收 InstancedMesh、加法／不寫深度／背面材質（光暈、天空、提示框）、飾品本身、skip 裡的子樹。
// 不看 visible（之後可能顯示）：落下時才檢查命中的物件現在看不看得到。
export const dropColliders = [];
export function collectDropColliders(scene, skip = []) {
  dropColliders.length = 0; scene.updateMatrixWorld(true);
  const walk = (o) => {
    if (skip.includes(o) || o.name === 'looseDecor' || o.name === 'ghost' || (o.userData.outline && o.userData.center)) return;
    if (o.isMesh && !o.isInstancedMesh && !o.isSkinnedMesh && o.geometry && o.geometry.attributes.position) {
      const m = Array.isArray(o.material) ? o.material[0] : o.material, g = o.geometry;
      if (m && m.depthWrite !== false && m.blending !== THREE.AdditiveBlending && m.side !== THREE.BackSide && !(m.transparent && m.opacity < 0.5)) {
        if (!g.boundingSphere) g.computeBoundingSphere();
        if (g.boundingSphere.radius * o.matrixWorld.getMaxScaleOnAxis() >= 0.12) dropColliders.push(o);
      }
    }
    for (const c of o.children) walk(c);
  };
  walk(scene); return dropColliders.length;
}
const shown = (o) => { for (; o; o = o.parent) if (!o.visible) return false; return true; };
const under = (o, root) => { for (; o; o = o.parent) if (o === root) return true; return false; };

const easeOutBack = (t) => { const c = 1.9; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); };

export function makeHand(opts = {}) {
  return { pos: new THREE.Vector3(), dir: new THREE.Vector3(0, 0, -1), quat: new THREE.Quaternion(), hold: new THREE.Vector3(), holdQuat: new THREE.Quaternion(),
    held: null, hovered: null, rayCand: false, snapMode: 'near', nearR: 0.14, maxRay: 1.2, instant: false, snapValid: false, snapPos: new THREE.Vector3(), snapQuat: new THREE.Quaternion(),
    last: new THREE.Vector3(), vel: new THREE.Vector3(), ...opts };
}

// v0.3 第 13 項：飾品桌不能穿進粉色台座。用台座的實際外框（Box3）算半徑，桌子沿「台座→桌子」方向往外移，
// 直到桌面（含邊緣）離台座邊緣至少 GAP（12.5 cm）；桌子仍然朝向玩家站的位置（原點），並同步 TABLE.x/z（小地圖用）。
// 每貼成功一個飾品就通知（第一關、第二關、射擊、丟出去都會經過 addPlaced）：f(item, worldPos)
export const placedEvents = new Set();
const TABLE_GAP = 0.125, REST_RETURN_SEC = 2.2;
export function fitTableToPedestal(table, pedestal) {
  pedestal.updateWorldMatrix(true, true);
  const bb = new THREE.Box3().setFromObject(pedestal), R = Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z) / 2, cx = (bb.max.x + bb.min.x) / 2, cz = (bb.max.z + bb.min.z) / 2;
  let dx = TABLE.x - cx, dz = TABLE.z - cz; const len = Math.hypot(dx, dz) || 1; dx /= len; dz /= len;
  const gap = (x, z) => { // 台座圓心到桌面長方形的最短距離（桌面座標：長軸 = 本地 x）
    const yaw = Math.atan2(-x, -z), c = Math.cos(yaw), s = Math.sin(yaw), rx = cx - x, rz = cz - z;
    const lx = c * rx - s * rz, lz = s * rx + c * rz; // 世界 → 桌子本地（rotation.y = yaw）
    return Math.hypot(Math.max(Math.abs(lx) - TABLE.hw, 0), Math.max(Math.abs(lz) - TABLE.hd, 0)) - R;
  };
  let d = len, guard = 0; while (gap(cx + dx * d, cz + dz * d) < TABLE_GAP && guard++ < 200) d += 0.01;
  TABLE.x = cx + dx * d; TABLE.z = cz + dz * d;
  table.position.set(TABLE.x, 0, TABLE.z); table.rotation.y = Math.atan2(-TABLE.x, -TABLE.z);
  return { radius: R, center: [cx, cz], table: [TABLE.x, TABLE.z], gap: gap(TABLE.x, TABLE.z) };
}

// 參數化（第二關共用）：kit / table / types 可以換成 items2.js 那一套；refill = 每個托盤自動補充的格數、slots = 每個托盤總格數；
// snapDist = 貼牆吸附距離；rayFar = 桌機準心射線長度；sparkle = 星星粒子大小；env = { groundY(), bounds(p, v) }（省略 = 第一關的台座＋桌子＋地面）；
// slotSnap(it, hand) → { pos, quat } 或 null（第二關的發光提示框，優先於牆面吸附）；onPlace(it, slot) 貼上之後呼叫。
export function createDecor({ scene, house, playArea, onHint, kit = createItemKit(), table = null, types = ITEM_TYPES, refill = 3, slots = 4, snapDist = 0.15, rayFar = 3, pedestal = null, sparkle = 0.03, env = null, slotSnap = null, onPlace = null }) {
  if (!table) { table = createTable(); table.position.set(TABLE.x, 0, TABLE.z); table.rotation.y = Math.atan2(-TABLE.x, -TABLE.z); playArea.add(table); if (pedestal) fitTableToPedestal(table, pedestal); }
  const cfg = table.userData.cfg || { topY: TABLE.topY, hit: (v) => Math.abs(v.x) < TABLE.hw && Math.abs(v.z) < TABLE.hd }, PK = sparkle / 0.03;
  const loose = new THREE.Group(); loose.name = 'looseDecor'; scene.add(loose);
  const items = new Set(), hands = new Set(), pending = [];
  const trays = types.map(() => new Array(slots).fill(null)); // 每個托盤 slots 格（前 refill 格會自動補充，其餘是飛回來的多餘飾品）
  const ray = new THREE.Raycaster(); ray.far = rayFar;
  let enabled = true, acc = 0, warnedFull = false, placedCount = 0;

  // 幽靈預覽（半透明，共用材質）
  const ghost = new THREE.Mesh(kit.geoFor(types[0]), kit.ghostMat); ghost.visible = false; ghost.name = 'ghost'; scene.add(ghost);

  // 柔和的星星粒子（單一 Points、加法混合）
  const NP = 100, pPos = new Float32Array(NP * 3).fill(-100), pCol = new Float32Array(NP * 3), pVel = new Float32Array(NP * 3), pLife = new Float32Array(NP);
  const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.BufferAttribute(pPos, 3)); pg.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
  const pts = new THREE.Points(pg, new THREE.PointsMaterial({ size: sparkle, map: softDotTexture(), vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  pts.frustumCulled = false; scene.add(pts);
  let pNext = 0;
  function burst(p, n = 12) {
    for (let i = 0; i < n; i++) {
      const k = pNext = (pNext + 1) % NP; pPos.set([p.x, p.y, p.z], k * 3); pLife[k] = 0.9;
      pVel.set([(Math.random() - 0.5) * 0.5 * PK, (Math.random() * 0.4 + 0.1) * PK, (Math.random() - 0.5) * 0.5 * PK], k * 3);
    }
  }

  // ---- 托盤與生成 ----
  function restQuat(it, out) { _e.set(it.userData.up ? 0 : -1.15, it.userData.yaw, 0, 'YXZ'); return out.setFromEuler(_e); }
  function spawn(tray, slot, pop = true) {
    if (items.size >= MAX_ITEMS) return null;
    const it = kit.make(types[tray], slot % 3), u = it.userData;
    u.home = tray; u.slot = slot; u.yaw = table.userData.yawFor ? table.userData.yawFor() : Math.random() * 6.28; u.state = 'tray'; trays[tray][slot] = it;
    table.userData.slotLocal(tray, slot, u.up, it.position); restQuat(it, it.quaternion); table.add(it); items.add(it);
    if (pop) { u.anim = { t: 0, dur: 0.4, kind: 'spawn' }; it.scale.setScalar(0.01); }
    it.updateWorldMatrix(true, false); return it;
  }
  const fillTrays = (pop) => { for (let t = 0; t < types.length; t++) for (let s = 0; s < refill; s++) if (!trays[t][s]) spawn(t, s, pop); };
  fillTrays(false);

  function kill(it) {
    items.delete(it); it.userData.state = 'dead'; it.removeFromParent();
    for (const h of hands) { if (h.hovered === it) h.hovered = null; if (h.held === it) h.held = null; }
  }
  function freeFromTray(it) {
    const u = it.userData; if (u.home >= 0 && trays[u.home][u.slot] === it) {
      trays[u.home][u.slot] = null; if (u.slot < refill) pending.push({ tray: u.home, slot: u.slot, t: 0.6 });
    }
  }

  // ---- 挑選（hover） ----
  function centerOf(it, out) { return out.copy(it.userData.center).applyMatrix4(it.matrixWorld); }
  function pick(hand) {
    let best = null, bd = Infinity; hand.rayCand = false;
    const grabbable = (u) => u.state === 'tray' || u.state === 'rest' || u.state === 'placed';
    if (hand.nearR > 0) for (const it of items) { // 先找手附近的球形範圍
      if (!grabbable(it.userData)) continue;
      const d = centerOf(it, _v).distanceTo(hand.pos); if (d < Math.max(hand.nearR, it.userData.radius * (it.userData.userScale || 1) * 0.9) && d < bd) { bd = d; best = it; }
    }
    if (best) return best;
    bd = Infinity;
    for (const it of items) { // 再用射線（容許半徑 7 cm，對小朋友寬鬆）
      if (!grabbable(it.userData)) continue;
      _w.subVectors(centerOf(it, _v), hand.pos); const t = _w.dot(hand.dir);
      if (t < 0.02 || t > hand.maxRay) continue;
      const rad = it.userData.radius * (it.userData.userScale || 1) + 0.025; if (_w.lengthSq() - t * t < rad * rad && t < bd) { bd = t; best = it; hand.rayCand = true; }
    }
    return best;
  }

  function grab(hand, it = hand.hovered) {
    if (!enabled || !it || hand.held || it.userData.state === 'dead') return false;
    const u = it.userData;
    if (u.state === 'tray') freeFromTray(it);
    if (u.state === 'placed') placedCount--;
    loose.attach(it); u.state = 'held'; u.hover = false; u.anim = null; if (!u.userScale) u.userScale = 1; u.bs = u.userScale; u.holder = hand; it.scale.setScalar(u.bs); // 再抓起來時維持之前縮放的大小
    hand.held = it; hand.hovered = null; hand.snapValid = false; hand.last.copy(it.position);
    if (hand.instant) { it.position.copy(hand.hold); it.quaternion.copy(hand.holdQuat); }
    sfx.grab(); return true;
  }
  // 縮放手上的飾品（VR 搖桿、桌機滾輪／+/-、__gb.grabScale 都走這裡）：userScale 乘上 k，夾在 0.5～4；回傳新的倍率（沒拿東西 = null）
  function scaleHeld(hand, k) {
    const it = hand.held; if (!it || !(k > 0)) return null;
    const u = it.userData; u.userScale = Math.min(SCALE_MAX, Math.max(SCALE_MIN, (u.userScale || 1) * k)); u.bs = u.userScale; return u.userScale;
  }

  // 對齊表面：回傳世界座標的位置與朝向。'up' 類在朝上的屋頂上直立；其他背面貼牆、上方盡量朝上
  function placement(it, p, n, outPos, outQuat) {
    const u = it.userData, s = u.userScale || 1;
    if (u.up && n.y > 0.5) { _y.copy(_up); _z.set(n.x, 0, n.z); if (_z.lengthSq() < 1e-4) _z.set(0, 0, 1); _z.normalize(); outPos.copy(p).addScaledVector(n, -0.004); }
    else {
      _z.copy(n); _y.copy(_up).addScaledVector(n, -n.y); if (_y.lengthSq() < 1e-4) _y.set(0, 0, -1).addScaledVector(n, n.z); _y.normalize();
      outPos.copy(p).addScaledVector(n, u.depth * s);
    }
    _x.crossVectors(_y, _z).normalize(); _y.crossVectors(_z, _x); outQuat.setFromRotationMatrix(_m.makeBasis(_x, _y, _z)); return outQuat;
  }
  // 此手的吸附目標（near：飾品離表面 < 15 cm；ray：準心射線打到屋子）
  function findSnap(hand, it) {
    hand.snapSlot = slotSnap ? slotSnap(it, hand) : null;
    if (hand.snapSlot) { hand.snapPos.copy(hand.snapSlot.pos); hand.snapQuat.copy(hand.snapSlot.quat); return true; }
    if (hand.snapMode === 'ray') {
      ray.set(hand.pos, hand.dir); const hit = ray.intersectObjects(house.surfaces, false)[0]; if (!hit) return false;
      _p.copy(hit.point); _n.copy(hit.face.normal).transformDirection(hit.object.matrixWorld); if (_n.dot(hand.dir) > 0) _n.negate();
    } else if (!house.nearestSurface(it.position, snapDist * (it.userData.userScale || 1), _p, _n)) return false;
    placement(it, _p, _n, hand.snapPos, hand.snapQuat); return true;
  }

  // ---- 每隻手每幀 ----
  function updateHand(hand, dt) {
    hands.add(hand);
    const it = hand.held;
    if (!enabled) { ghost.visible = false; return; }
    if (it) {
      if (hand.hovered) { hand.hovered.userData.hover = false; hand.hovered = null; }
      const k = hand.instant ? 1 : 1 - Math.exp(-dt * 18); it.position.lerp(hand.hold, k); it.quaternion.slerp(hand.holdQuat, k);
      if (dt > 0) { _v.subVectors(it.position, hand.last).divideScalar(dt); hand.vel.lerp(_v, 0.3); } hand.last.copy(it.position);
      it.updateWorldMatrix(true, false);
      hand.snapValid = findSnap(hand, it);
      if (hand.snapValid) { ghost.geometry = kit.geoFor(it.userData.type, it.userData.variant); ghost.position.copy(hand.snapPos); ghost.quaternion.copy(hand.snapQuat); ghost.scale.setScalar(it.userData.userScale || 1); ghost.visible = true; } else ghost.visible = false;
      return;
    }
    const c = pick(hand);
    if (c !== hand.hovered) { if (hand.hovered) hand.hovered.userData.hover = false; if (c) c.userData.hover = true; hand.hovered = c; }
  }

  // 把飾品貼在世界座標 pos / quat（彈跳＋粒子＋音效＋計數）；slot = 第二關的提示框（沒有就 null）。shoot.js 也用這個。
  function addPlaced(it, pos, quat, slot = null) {
    const u = it.userData; it.position.copy(pos); it.quaternion.copy(quat); it.scale.setScalar(u.userScale || 1); // 維持玩家縮放的大小
    house.decorLayer.attach(it); u.state = 'placed'; u.bs = it.scale.x; u.anim = { t: 0, dur: 0.6, kind: 'bounce' }; placedCount++;
    sfx.snap(); sfx.ding(); burst(pos, 24); // v0.3 第 7 項：貼成功 = 叮一聲＋更亮的星光；星星數字跳動、語音稱讚由 placedEvents 的監聽者處理（main.js）
    for (const f of placedEvents) { try { f(it, pos); } catch (e) { console.warn('placedEvents', e); } }
    if (onPlace) onPlace(it, slot || null);
  }
  function place(hand, it) { addPlaced(it, hand.snapPos, hand.snapQuat, hand.snapSlot || null); hand.snapSlot = null; }
  // ---- 射擊模式（shoot.js）：生成一個不在托盤上的飾品／把手上的飾品交出去；state 'fly' 期間由 shoot.js 負責移動 ----
  function spawnFree(type, variant = 0) {
    const tray = types.indexOf(type); if (tray < 0 || items.size >= MAX_ITEMS) return null;
    const it = kit.make(type, variant), u = it.userData;
    u.home = tray; u.slot = -1; u.yaw = Math.random() * 6.28; u.state = 'fly'; if (u.bs === undefined) u.bs = 1;
    loose.add(it); items.add(it); return it;
  }
  function detach(hand) {
    const it = hand.held; if (!it) return null;
    hand.held = null; hand.snapValid = false; hand.snapSlot = null; ghost.visible = false; ghost.scale.setScalar(1); it.userData.holder = null; it.userData.state = 'fly'; return it;
  }
  function release(hand) {
    const it = hand.held; if (!it) return false; hand.held = null; ghost.visible = false; ghost.scale.setScalar(1); it.userData.holder = null;
    if (hand.snapValid) { hand.snapValid = false; place(hand, it); return true; }
    startDrop(it); return true;
  }
  // 沒吸附到屋子：直直落下，停在下方第一個表面。只在放開的這一刻往下 raycast 一次；之後每幀只做重力積分。
  // 目標高度 = 命中點＋（直立、只保留 yaw 時）包圍盒底部到原點的距離 → 底部剛好貼著表面。
  function addBox(o) {
    if (!o.isMesh || !o.visible || o === this.outline || !o.geometry) return;
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    _box.union(_b2.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld));
  }
  function startDrop(it) {
    const u = it.userData, s = u.userScale || 1, p = it.position;
    if (it.parent !== loose) loose.attach(it);
    _e.setFromQuaternion(it.quaternion, 'YXZ'); if (!u.dropQ) u.dropQ = new THREE.Quaternion(); u.dropQ.setFromAxisAngle(_up, _e.y);
    _q.copy(it.quaternion); it.quaternion.copy(u.dropQ); it.scale.setScalar(s); it.updateWorldMatrix(true, true); // 暫時擺成直立來量包圍盒
    _box.makeEmpty(); it.traverse(addBox.bind(u));
    const off = _box.isEmpty() ? 0 : p.y - _box.min.y, cy = _box.isEmpty() ? p.y : (_box.min.y + _box.max.y) / 2;
    it.quaternion.copy(_q);
    dropRay.set(_v.set(p.x, cy, p.z), _down); dropRay.far = 80; _hits.length = 0; dropRay.intersectObjects(dropColliders, false, _hits);
    const ground = env ? env.groundY() : 0; let y = ground, support = 'ground', onPlay = false;
    for (let i = 0; i < _hits.length; i++) { // 由近到遠：第一個「現在看得到」的表面
      const h = _hits[i], o = h.object; if (!shown(o)) continue;
      if (h.point.y > ground) {
        y = h.point.y; onPlay = under(o, playArea); support = under(o, table) ? 'table' : under(o, house.root) ? 'house' : 'surface';
        if (support === 'surface') for (let a = o; a; a = a.parent) if (a.name) { support = a.name; break; }
      }
      break;
    }
    _hits.length = 0;
    u.dropY = y + off; u.vy = 0; u.support = support; u.onPlay = onPlay; u.state = 'fall'; u.hover = false; u.vel.set(0, 0, 0);
  }
  // 時間到：手上的東西直接放回桌上
  function releaseAll() { for (const h of hands) { const it = h.held; if (it) { h.held = null; startReturn(it); } } ghost.visible = false; }
  function startReturn(it) {
    const u = it.userData, tr = trays[u.home]; let slot = -1;
    for (let s = 0; s < slots; s++) if (!tr[s]) { slot = s; break; }
    if (slot < 0) { kill(it); return; } // 同一托盤放滿了：直接消失
    for (let i = pending.length - 1; i >= 0; i--) if (pending[i].tray === u.home && pending[i].slot === slot) pending.splice(i, 1);
    tr[slot] = it; u.slot = slot; u.userScale = 1; u.bs = 1; u.state = 'return'; u.ret = { t: 0, dur: 0.8, from: it.position.clone(), q0: it.quaternion.clone() }; u.holder = null; u.hover = false; sfx.back();
    if (it.parent !== loose) loose.attach(it);
  }

  // ---- 物理（固定步長）：平面碰撞 台座 / 桌面 / 地面；屋身會把飾品推開（滑落） ----
  function land(it, surfY, support, tmpVy) {
    const u = it.userData, v = u.vel, p = it.position;
    if (tmpVy < -0.8) { v.y = -tmpVy * 0.25; v.x *= 0.6; v.z *= 0.6; p.y = surfY + 0.02; return; }
    u.state = 'rest'; u.support = support; u.onPlay = true; v.set(0, 0, 0); p.y = surfY + (u.up ? 0 : u.restH !== undefined ? u.restH : u.depth * 0.6 + 0.004); restQuat(it, it.quaternion);
  }
  function step(it) {
    const u = it.userData, v = u.vel, p = it.position, ground = env ? env.groundY() : 0;
    v.y -= 9.8 * STEP; p.addScaledVector(v, STEP);
    if (!env) { // 第一關：屋身把飾品往外推（慢慢滑下來）、台座
      const ped = PED.top + playArea.position.y, dx = p.x - PED.x, dz = p.z - PED.z;
      if (Math.abs(dx) < 0.5 && Math.abs(dz) < 0.4 && p.y > ped + 0.05 && p.y < ped + 0.95) {
        const l = Math.hypot(dx, dz) || 1; v.x += (dx / l) * 14 * STEP; v.z += (dz / l) * 14 * STEP; v.y *= 0.97;
      }
      if (v.y < 0 && dx * dx + dz * dz < PED.r * PED.r && p.y < ped + 0.02 && p.y > ped - 0.12) { land(it, ped, 'pedestal', v.y); return; }
    } else if (env.bounds) env.bounds(p, v); // 第二關：留在屋內
    _v.copy(p); table.worldToLocal(_v);
    if (v.y < 0 && cfg.hit(_v) && _v.y < cfg.topY + 0.02 && _v.y > cfg.topY - 0.15) { _w.set(_v.x, cfg.topY, _v.z); table.localToWorld(_w); land(it, _w.y, 'table', v.y); return; }
    if (p.y < ground + 0.05) { u.state = 'ground'; u.t = 0; p.y = ground + 0.04; v.set(0, 0, 0); }
  }

  function update(dt, t) {
    kit.update(t);
    for (let i = pending.length - 1; i >= 0; i--) {
      const pd = pending[i]; pd.t -= dt; if (pd.t > 0) continue; pending.splice(i, 1);
      if (trays[pd.tray][pd.slot]) continue;
      if (items.size >= MAX_ITEMS) { if (!warnedFull) { warnedFull = true; onHint && onHint('📦', '飾品太多了'); } } else spawn(pd.tray, pd.slot);
    }
    acc += Math.min(dt, 0.05);
    while (acc >= STEP) { acc -= STEP; for (const it of items) if (it.userData.state === 'loose') step(it); }
    for (const it of items) {
      const u = it.userData;
      if (u.state === 'fall') { // 簡單重力落下；同時轉成直立（只留 yaw）；到目標高度就停住
        u.vy -= 9.8 * dt; it.position.y += u.vy * dt; it.quaternion.slerp(u.dropQ, Math.min(1, dt * 12));
        if (it.position.y <= u.dropY) { it.position.y = u.dropY; it.quaternion.copy(u.dropQ); u.state = 'rest'; u.vy = 0; }
      }
      else if (u.state === 'ground') { u.t += dt; if (u.t >= 0.8) startReturn(it); }
      else if (u.state === 'rest') { u.restT = (u.restT || 0) + dt; if (u.restT >= REST_RETURN_SEC) { u.restT = 0; startReturn(it); } } // v0.3 第 6 項：沒貼到的飾品停在台座／桌面／地板上 2.2 秒後自己飛回桌上
      else if (u.state === 'return') {
        const r = u.ret; r.t += dt; const k = Math.min(1, r.t / r.dur), e = k * k * (3 - 2 * k);
        table.userData.slotLocal(u.home, u.slot, u.up, _w); table.localToWorld(_w);
        it.position.lerpVectors(r.from, _w, e); it.position.y += Math.sin(Math.PI * e) * 0.3;
        restQuat(it, _q); table.getWorldQuaternion(_q2).multiply(_q); it.quaternion.slerpQuaternions(r.q0, _q2, e);
        if (k >= 1) { table.add(it); table.userData.slotLocal(u.home, u.slot, u.up, it.position); restQuat(it, it.quaternion); u.state = 'tray'; u.ret = null; }
      }
      // 縮放：hover 放大 1.1、生成彈出、貼上彈跳
      if (u.hs === undefined) u.hs = 1; u.hs += ((u.hover ? 1.1 : 1) - u.hs) * Math.min(1, dt * 12);
      let f = 1; const a = u.anim;
      if (a) { a.t += dt; const r = Math.min(1, a.t / a.dur); f = a.kind === 'spawn' ? Math.max(0.01, easeOutBack(r)) : 1 + 0.35 * Math.exp(-5 * a.t) * Math.sin(16 * a.t); if (r >= 1) u.anim = null; }
      it.scale.setScalar(u.bs * f * u.hs); u.outline.visible = u.hover;
    }
    for (let i = 0; i < NP; i++) { // 粒子：慢慢飄起、淡出
      if (pLife[i] <= 0) continue; pLife[i] -= dt; const o = i * 3, f = Math.max(0, pLife[i] / 0.9);
      if (pLife[i] <= 0) { pPos[o + 1] = -100; continue; }
      pVel[o + 1] -= 0.5 * dt; pPos[o] += pVel[o] * dt; pPos[o + 1] += pVel[o + 1] * dt; pPos[o + 2] += pVel[o + 2] * dt;
      pCol[o] = 1 * f; pCol[o + 1] = 0.85 * f; pCol[o + 2] = 0.45 * f;
    }
    pg.attributes.position.needsUpdate = pg.attributes.color.needsUpdate = true;
  }
  const shift = (dy) => { for (const it of items) { const u = it.userData; if ((u.state === 'rest' || u.state === 'fall') && u.onPlay) { it.position.y += dy; if (u.state === 'fall') u.dropY += dy; } } };
  function stats() { let placed = 0; for (const it of items) if (it.userData.state === 'placed') placed++; return { decorPlaced: placed, decorTotal: items.size }; }
  function grabType(hand, type) { // 從桌上的托盤拿一個指定種類（demo / 測試用，走真正的抓取路徑）
    const tr = trays[types.indexOf(type)]; if (!tr) return false;
    for (const it of tr) if (it && it.userData.state === 'tray') return grab(hand, it);
    return false;
  }
  // 桌上托盤裡第一個指定種類的飾品（導引的發光星星用）；沒有就回傳 null
  function trayItem(type) { const tr = trays[types.indexOf(type)]; if (tr) for (const it of tr) if (it && it.userData.state === 'tray') return it; return null; }
  // 桌上／手上／掉在地上還沒貼的飾品全部移除（幾何與材質是共用的，不用 dispose）；all = 連已貼的也清掉
  function clearLoose(all = false) {
    for (const h of hands) { h.held = null; h.hovered = null; h.snapValid = false; } ghost.visible = false; pending.length = 0;
    for (const it of [...items]) if (all || it.userData.state !== 'placed') kill(it);
    for (const tr of trays) tr.fill(null);
    if (all) placedCount = 0;
  }
  // 再玩一次：全部清掉、托盤重新補滿
  function reset() { clearLoose(true); warnedFull = false; fillTrays(false); }
  return { kit, table, items, hands, trays, types, clearLoose, reset, refill: () => fillTrays(false), updateHand, update, grab, scaleHeld, grabType, trayItem, placed: () => placedCount, addPlaced, spawnFree, detach, placement, release, releaseAll, burst, shift, stats, ghost, setEnabled(v) { enabled = v; if (!v) releaseAll(); }, MAX_ITEMS };
}
