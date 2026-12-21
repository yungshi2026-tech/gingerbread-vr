// 第 3 段：薑餅屋放大（'grow'）＋開門與門口的發光瞬移圈（'enter'）。
// 屋子本體（house.root，含 decorLayer 裡玩家貼的飾品和糖霜）整個等比放大，不重建任何東西。
import * as THREE from 'three';
import { softDotTexture } from './textures.js';
import { HOUSE } from './house.js';

const easeOutBack = (t) => { const c = 1.3; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); };
const smooth = (t) => t * t * (3 - 2 * t), clamp01 = (t) => Math.max(0, Math.min(1, t));
const TAU = Math.PI * 2;

export function createGrow({ scene, house, scale }) {
  const root = house.root;
  let k = 0, anim = null, doorTarget = 0;

  // k = 0：台座上的小屋子；k = 1：站在雪地上的大屋子。先降到地面，再用 easeOutBack 放大
  function apply(v) {
    k = clamp01(v);
    root.position.y = HOUSE.PEDESTAL_TOP * (1 - smooth(clamp01(k / 0.3)));
    root.scale.setScalar(1 + (scale - 1) * (k >= 1 ? 1 : k <= 0.12 ? 0 : easeOutBack((k - 0.12) / 0.88)));
    root.updateMatrixWorld(true); // 表面 raycast／最近點查詢馬上用新的矩陣
  }

  // ---- 柔和的雪花／星星粒子（單一 Points、加法混合；慢慢飄起、慢慢淡出）----
  const NP = 160, pPos = new Float32Array(NP * 3).fill(-100), pCol = new Float32Array(NP * 3), pVel = new Float32Array(NP * 3), pLife = new Float32Array(NP), pTint = new Float32Array(NP);
  const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.BufferAttribute(pPos, 3)); pg.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
  const pts = new THREE.Points(pg, new THREE.PointsMaterial({ size: 0.16, map: softDotTexture(), vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
  pts.frustumCulled = false; pts.visible = false; pts.name = 'grow-sparkles'; scene.add(pts);
  const LIFE = 2.2, _c = new THREE.Vector3();
  let pNext = 0, emitAcc = 0, alive = 0;
  function emit() {
    root.getWorldPosition(_c); const s = root.scale.x, a = Math.random() * TAU, rx = (HOUSE.W / 2 + 0.12) * s, rz = (HOUSE.D / 2 + 0.12) * s;
    const i = pNext = (pNext + 1) % NP, o = i * 3;
    pPos[o] = _c.x + Math.cos(a) * rx * (0.9 + Math.random() * 0.3); pPos[o + 1] = _c.y + Math.random() * HOUSE.RIDGE * s; pPos[o + 2] = _c.z + Math.sin(a) * rz * (0.9 + Math.random() * 0.3);
    pVel[o] = Math.cos(a) * 0.25; pVel[o + 1] = 0.25 + Math.random() * 0.35; pVel[o + 2] = Math.sin(a) * 0.25;
    pLife[i] = LIFE; pTint[i] = Math.random();
  }
  function updateParticles(dt) {
    if (anim) { emitAcc += dt * 40; while (emitAcc >= 1) { emitAcc -= 1; emit(); } }
    alive = 0;
    for (let i = 0; i < NP; i++) {
      if (pLife[i] <= 0) continue; pLife[i] -= dt; const o = i * 3;
      if (pLife[i] <= 0) { pPos[o + 1] = -100; continue; }
      alive++; pPos[o] += pVel[o] * dt; pPos[o + 1] += pVel[o + 1] * dt; pPos[o + 2] += pVel[o + 2] * dt;
      const f = Math.sin(Math.PI * pLife[i] / LIFE) * 0.8, w = pTint[i] < 0.5; // 一半金色星星、一半白色雪花；sin 包絡 = 柔和淡入淡出
      pCol[o] = f; pCol[o + 1] = f * (w ? 0.95 : 0.82); pCol[o + 2] = f * (w ? 1 : 0.4);
    }
    pts.visible = alive > 0 || !!anim;
    if (pts.visible) pg.attributes.position.needsUpdate = pg.attributes.color.needsUpdate = true;
  }

  // ---- 門口的發光瞬移圈（柔和呼吸，週期約 2.4 秒）＋看不見的點擊範圍（圈＋整個門口）----
  const marker = new THREE.Group(); marker.name = 'enter-marker'; marker.visible = false; scene.add(marker);
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xffd86a, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false, fog: false });
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.64, 48).rotateX(-Math.PI / 2), ringMat); ring.position.y = 0.04; marker.add(ring);
  const discMat = new THREE.MeshBasicMaterial({ map: softDotTexture(), color: 0xffc94a, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false, fog: false });
  const disc = new THREE.Mesh(new THREE.CircleGeometry(0.75, 40).rotateX(-Math.PI / 2), discMat); disc.position.y = 0.03; marker.add(disc);
  const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.34, 14).rotateX(Math.PI), new THREE.MeshBasicMaterial({ color: 0xffd23a, transparent: true, opacity: 0.95, fog: false })); marker.add(arrow);
  const hit = new THREE.Mesh(new THREE.BoxGeometry(1.9, 2.3, 2.2), new THREE.MeshBasicMaterial({ visible: false })); hit.position.set(0, 1.15, -0.3); hit.name = 'enter-hit'; marker.add(hit);

  return {
    get k() { return k; }, get busy() { return !!anim; }, marker, hit,
    set(v) { anim = null; apply(v); },
    // 播放放大動畫（dur 秒），結束時呼叫 done
    start(dur, done) { apply(0); anim = { t: 0, dur, done }; pts.visible = true; },
    // 門：target 1 = 打開 80°、0 = 關上；instant = 不播動畫
    door(target, instant = false) { doorTarget = target ? 1 : 0; if (instant) house.setDoor(doorTarget); },
    // 發光圈放在世界座標 (x, z) 的地上
    showMarker(v, x = 0, z = 0) { marker.visible = !!v; if (v) { marker.position.set(x, 0, z); marker.updateMatrixWorld(true); } },
    update(dt, t) {
      if (anim) {
        anim.t += dt; apply(anim.t / anim.dur);
        if (anim.t >= anim.dur) { const d = anim.done; anim = null; apply(1); if (d) d(); }
      }
      if (alive > 0 || anim) updateParticles(dt);
      const dk = house.doorK;
      if (dk !== doorTarget) house.setDoor(dk + Math.sign(doorTarget - dk) * Math.min(Math.abs(doorTarget - dk), dt / 1.6)); // 門慢慢轉（1.6 秒）
      if (marker.visible) {
        const br = 0.5 + 0.5 * Math.sin(t * TAU / 2.4);
        ringMat.opacity = 0.5 + 0.4 * br; discMat.opacity = 0.3 + 0.3 * br; ring.scale.setScalar(1 + 0.06 * br);
        arrow.position.y = 1.1 + 0.08 * Math.sin(t * TAU / 2.0);
      }
    },
  };
}
