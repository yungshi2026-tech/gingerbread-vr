// 桌機控制：滑鼠看（點畫面後 pointer lock；沒鎖定時按住左鍵拖曳）、WASD 小範圍移動（半徑 2.5 m）、
// 拿著飾品時滑鼠滾輪或 +/- 縮放（每格 ×1.15，0.5～4 倍）。
// 1/2/3/4 換工具（✋拿、🖌畫、🎯射〔只有第二關〕、🧽擦），Q/E 循環、C 換色、Z 復原、PageUp/PageDown 或 R/F 調高度、←/→ 按住轉屋子（第一關）。M 靜音（在 main.js）。
// 準心（畫面正中央）就是瞄準點。左鍵＝主要動作：這裡只把「按下／放開」交給 js/input.js 的 desktop 來源，
// 抓取／畫線／射擊／點 3D 按鈕／跳過介紹都由 input.js 的工具處理（和 VR 手把、追蹤手同一套）。
import * as THREE from 'three';
import { makeHand } from './decor.js';

const TOOLS = ['grab', 'pen', 'shoot', 'eraser'];
const LIMIT = 2.5, HOME = [0, 1.35, 0.55], HOME_LOOK = [0, 0.85, -1.1]; // 桌機預設：看得到整棟屋子、台座和右邊的桌子
const _f = new THREE.Vector3(), _d = new THREE.Vector3(), _p = new THREE.Vector3(), _n = new THREE.Vector3();

export function createDesktop(G) {
  const { renderer, camera, rig, house } = G; // 飾品系統用 G.decor（第一關／第二關會換）
  const canvas = renderer.domElement, keys = new Set(), ray = new THREE.Raycaster();
  const st = { yaw: 0, pitch: -0.12, pos: new THREE.Vector3(HOME[0], HOME[1], HOME[2]), fast: false, area: null, holdDist: 0.45, holdDrop: 0.11 };
  const hand = makeHand({ snapMode: 'ray', nearR: 0, maxRay: 2.5 });
  const src = G.input.addSource({ id: 'desktop', kind: 'desktop', handed: 'right', hand });
  const crosshair = document.getElementById('crosshair');
  st.reach = 3; ray.far = st.reach;

  const locked = () => document.pointerLockElement === canvas;
  canvas.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || renderer.xr.isPresenting) return;
    if (!locked() && G.state() !== 'title') { try { const r = canvas.requestPointerLock(); if (r && r.catch) r.catch(() => {}); } catch (_) { /* 沒有鎖定也能玩 */ } }
    G.input.press(src);
  });
  window.addEventListener('mouseup', (e) => { if (e.button === 0) G.input.release(src); });
  window.addEventListener('mousemove', (e) => {
    if (renderer.xr.isPresenting || !(locked() || (e.buttons & 1))) return;
    st.yaw -= e.movementX * 0.0025; st.pitch = Math.max(-1.45, Math.min(1.45, st.pitch - e.movementY * 0.0025));
  });
  // 拿著飾品時縮放：滾輪往上／+ 變大、往下／- 變小（和 VR 搖桿同一條路徑 decor.scaleHeld）
  const scaleHeld = (up) => !renderer.xr.isPresenting && G.playing() && hand.held && G.decor.scaleHeld(hand, up ? 1.15 : 1 / 1.15);
  canvas.addEventListener('wheel', (e) => { if (e.deltaY && scaleHeld(e.deltaY < 0)) e.preventDefault(); }, { passive: false });
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Equal' || e.code === 'NumpadAdd') scaleHeld(true); else if (e.code === 'Minus' || e.code === 'NumpadSubtract') scaleHeld(false);
    if (e.repeat && e.code !== 'PageUp' && e.code !== 'PageDown') { keys.add(e.code); return; }
    keys.add(e.code);
    if (!G.playing()) return;
    switch (e.code) {
      case 'Digit1': G.setTool('grab'); break;
      case 'Digit2': G.setTool('pen'); break;
      case 'Digit3': G.setTool('shoot'); break; // 只有第二關有（其他時候 G.setTool 會拒絕）
      case 'Digit4': G.setTool('eraser'); break;
      case 'KeyQ': case 'KeyE': { // 循環：跳過現在不能用的工具
        const d = e.code === 'KeyE' ? 1 : TOOLS.length - 1; let i = TOOLS.indexOf(G.tool());
        for (let n = 0; n < TOOLS.length; n++) { i = (i + d) % TOOLS.length; if (G.setTool(TOOLS[i])) break; }
        break;
      }
      case 'KeyC': G.cycleColor(); break;
      case 'KeyZ': G.undo(); break;
      case 'PageUp': case 'KeyR': G.adjustHeight(1); break;
      case 'PageDown': case 'KeyF': G.adjustHeight(-1); break;
    }
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  window.addEventListener('blur', () => keys.clear());

  // 相機姿勢：rig 放在眼睛位置，camera 只負責旋轉
  function applyCamera() {
    rig.position.copy(st.pos); rig.quaternion.identity(); camera.position.set(0, 0, 0); camera.rotation.set(st.pitch, st.yaw, 0, 'YXZ'); rig.updateMatrixWorld(true);
  }
  // 虛擬的「手」：位置在眼睛、方向是準心；拿著的飾品浮在準心前方 0.45 m、畫面中下方
  function syncHand() {
    camera.getWorldPosition(hand.pos); camera.getWorldQuaternion(hand.quat); hand.dir.set(0, 0, -1).applyQuaternion(hand.quat);
    hand.holdQuat.copy(hand.quat); hand.hold.copy(hand.pos).addScaledVector(hand.dir, st.holdDist).addScaledVector(_p.set(0, -1, 0).applyQuaternion(hand.quat), st.holdDrop);
  }
  function setCamera(pos, target) {
    st.pos.set(pos[0], pos[1], pos[2]); _d.set(target[0] - pos[0], target[1] - pos[1], target[2] - pos[2]).normalize();
    st.yaw = Math.atan2(-_d.x, -_d.z); st.pitch = Math.asin(Math.max(-1, Math.min(1, _d.y))); applyCamera(); syncHand();
  }
  setCamera(HOME, HOME_LOOK);

  return {
    hand, src, state: st, setCamera, syncHand, home() { setCamera(HOME, HOME_LOOK); },
    // 第 3 段：可走動範圍（fn(pos) 把位置夾進範圍；null = 預設的半徑 2.5 m）、手上飾品離眼睛的距離、準心射線長度
    setArea(fn) { st.area = fn || null; },
    setReach({ hold = 0.45, drop = 0.11, reach = 3, pick = 2.5 } = {}) { st.holdDist = hold; st.holdDrop = drop; st.reach = reach; ray.far = reach; hand.maxRay = pick; },
    // 直接指定眼睛位置與水平朝向（yaw = 0 朝 -Z、π 朝 +Z）
    setPose(x, y, z, yaw, pitch = 0) { st.pos.set(x, y, z); st.yaw = yaw; st.pitch = pitch; applyCamera(); syncHand(); },
    // 以螢幕中央準心打出的射線，回傳 { point, normal } 或 null
    aim() {
      ray.set(hand.pos, hand.dir); const h = ray.intersectObjects(house.surfaces, false)[0]; if (!h) return null;
      _n.copy(h.face.normal).transformDirection(h.object.matrixWorld); if (_n.dot(hand.dir) > 0) _n.negate(); return { point: h.point, normal: _n };
    },
    update(dt) {
      if (renderer.xr.isPresenting) { crosshair.style.display = 'none'; return; }
      // v0.4 第 3 項：←／→ 按住轉屋子（轉盤沒開時 key() 自己忽略）
      if (G.turntable) G.turntable.key((keys.has('ArrowRight') ? 1 : 0) - (keys.has('ArrowLeft') ? 1 : 0));
      crosshair.style.display = G.playing() ? '' : 'none';
      if (G.state() !== 'title') {
        _f.set(-Math.sin(st.yaw), 0, -Math.cos(st.yaw)); // 前方；_d = 右方向
        _d.set(Math.cos(st.yaw), 0, -Math.sin(st.yaw));
        const sp = 1.6 * dt; let mx = 0, mz = 0;
        if (keys.has('KeyW')) { mx += _f.x; mz += _f.z; } if (keys.has('KeyS')) { mx -= _f.x; mz -= _f.z; }
        if (keys.has('KeyD')) { mx += _d.x; mz += _d.z; } if (keys.has('KeyA')) { mx -= _d.x; mz -= _d.z; }
        if (mx || mz) {
          st.pos.x += mx * sp; st.pos.z += mz * sp;
          if (st.area) st.area(st.pos); else { const l = Math.hypot(st.pos.x, st.pos.z); if (l > LIMIT) { st.pos.x *= LIMIT / l; st.pos.z *= LIMIT / l; } }
        }
      }
      applyCamera();
      syncHand();
      // 飾品 hover、畫線、射擊預覽都在 input.update（main.js 在這之後呼叫）
    },
  };
}
