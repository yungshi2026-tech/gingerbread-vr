// 畫面淡入淡出：一個包住頭部的小球殼（桌機和 VR 都適用），掛在 camera 底下。
//  黑色：換場景（淡出 0.5 秒 → 做事 → 淡入 0.5 秒）；白色：拍照的柔和閃光（最大透明度 0.5，不刺眼）。
import * as THREE from 'three';

export function createFade(camera) {
  const mat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0, side: THREE.BackSide, depthTest: false, depthWrite: false, fog: false });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.3, 16, 10), mat);
  mesh.name = 'fade'; mesh.renderOrder = 1000; mesh.frustumCulled = false; mesh.visible = false; camera.add(mesh);
  // 目前的動畫：{ from, to, dur, t, then }
  let anim = null, queue = [];
  function next() {
    anim = queue.shift() || null;
    if (anim) { anim.from = mat.opacity; anim.t = 0; if (anim.color !== undefined) mat.color.set(anim.color); }
  }
  function push(to, dur, then, color) { queue.push({ to, dur, then, color }); if (!anim) next(); }

  return {
    mesh,
    get busy() { return !!anim; },
    get opacity() { return mat.opacity; },
    // 黑色淡出 → mid()（畫面全黑時執行：搬玩家、換場景）→ 淡入 → done()
    run(mid, done, dur = 0.5) {
      push(1, dur, mid, 0x000000); push(0, dur, done);
    },
    // 柔和的白色閃一下（拍照）：0.15 秒淡入到 0.5、0.15 秒淡出
    flash(max = 0.5, dur = 0.3) {
      if (anim) return; // 正在換場景就不閃
      push(max, dur / 2, null, 0xffffff); push(0, dur / 2);
    },
    // 立刻清掉（debug 直接跳狀態時用）；還沒執行的 mid/done 不會再執行
    clear() { anim = null; queue = []; mat.opacity = 0; mesh.visible = false; },
    update(dt) {
      if (!anim) return;
      anim.t += dt; const k = anim.dur > 0 ? Math.min(1, anim.t / anim.dur) : 1, e = k * k * (3 - 2 * k);
      mat.opacity = anim.from + (anim.to - anim.from) * e; mesh.visible = mat.opacity > 0.002;
      if (k >= 1) { const then = anim.then; next(); if (!anim) mesh.visible = mat.opacity > 0.002; if (then) then(); }
    },
  };
}
