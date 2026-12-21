// 簡單的拋物線瞬移（VR 右搖桿往前推瞄準、放開移動）。
// floorAt(x, z) → { y, ok }：那個位置的地板高度，以及能不能落地（只有屋內地板和門口區域可以）。
// onLand(point) 由 main 決定怎麼搬玩家（例如從屋外落到屋內 = 走進屋子）。
import * as THREE from 'three';

const N = 28, SPEED = 5.5, G = 9.8, DT = 0.05;
const _p = new THREE.Vector3(), _q = new THREE.Vector3(), _v = new THREE.Vector3();

export function createTeleport({ scene, floorAt, onLand }) {
  const pos = new Float32Array((N + 1) * 3);
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  const lineMat = new THREE.LineBasicMaterial({ color: 0x8fffc0, transparent: true, opacity: 0.85, depthWrite: false, fog: false });
  const line = new THREE.Line(geo, lineMat); line.frustumCulled = false; line.visible = false; line.name = 'teleport-arc'; scene.add(line);
  const ringMat = new THREE.MeshBasicMaterial({ color: 0x8fffc0, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false, fog: false });
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.22, 0.3, 32).rotateX(-Math.PI / 2), ringMat); ring.visible = false; ring.name = 'teleport-ring'; scene.add(ring);
  const target = new THREE.Vector3();
  let on = false, ok = false, has = false;

  function hide() { line.visible = ring.visible = false; has = false; ok = false; }
  return {
    target,
    enabled: () => on,
    setEnabled(v) { on = !!v; if (!on) hide(); },
    get valid() { return has && ok; },
    // 從手把位置沿著指的方向丟出一條拋物線，找出落地點
    aim(from, dir) {
      if (!on) return false;
      _p.copy(from); _v.copy(dir).multiplyScalar(SPEED); has = false; ok = false;
      let n = 0; pos[0] = _p.x; pos[1] = _p.y; pos[2] = _p.z;
      for (let i = 1; i <= N; i++) {
        _q.copy(_p).addScaledVector(_v, DT); _v.y -= G * DT;
        const f = floorAt(_q.x, _q.z);
        if (_q.y <= f.y) { // 這一段穿過地板：內插出落地點
          const k = _p.y - _q.y > 1e-6 ? Math.min(1, Math.max(0, (_p.y - f.y) / (_p.y - _q.y))) : 1;
          _q.lerpVectors(_p, _q, k); const f2 = floorAt(_q.x, _q.z);
          _q.y = f2.y; has = true; ok = !!f2.ok; target.copy(_q);
        }
        n = i; pos[i * 3] = _q.x; pos[i * 3 + 1] = _q.y; pos[i * 3 + 2] = _q.z;
        if (has) break;
        _p.copy(_q);
      }
      geo.setDrawRange(0, n + 1); geo.attributes.position.needsUpdate = true; line.visible = true;
      const col = ok ? 0x8fffc0 : 0xff9a8a; lineMat.color.setHex(col); ringMat.color.setHex(col);
      ring.visible = has; if (has) ring.position.set(target.x, target.y + 0.03, target.z);
      return ok;
    },
    // 放開搖桿：落地點有效就移動
    commit() {
      const go = on && has && ok; if (go) _p.copy(target);
      hide(); if (go) onLand(_p); return go;
    },
    cancel: hide,
    update(t) { if (ring.visible) ring.scale.setScalar(1 + 0.08 * Math.sin(t * 2.6)); },
  };
}
