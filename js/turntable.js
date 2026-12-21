// v0.4 第 3 項：第一關可以轉的薑餅屋。
//   house.root.rotation.y = angle（貼好的飾品、糖霜、畫好的物件都在 house.decorLayer 底下，會一起轉），台座頂面蛋糕盤（pedestal.userData.spin）也跟著轉。
//   轉動：目標角速度 = 方向 × 0.55 rad/s；實際角速度用指數趨近（加速時間常數 0.25 秒；放開後 0.1 秒，約 0.4 秒內停下）。
//   輸入（三種來源取和，夾在 -1～1）：① 箭頭按鈕（射線＋扳機／捏合／左鍵按住，或追蹤手食指尖碰按鈕）② 左搖桿左右（xr.js 呼叫 stick）③ 桌機 ←／→（desktop.js 呼叫 key）。
//   右 = 正方向（從玩家看，屋子正面往右邊轉過去）。
//   牌座：台座左前方的小木牌（細柱＋圓角木板＋一張畫布貼圖面板：「轉轉看」＋左右兩顆大圓按鈕），掛在 playArea。
//   draw call：木頭（頂點色合併成 1 個 mesh）＋畫布面板 1 個 = 2；按住／hover 改變時才重畫畫布（每幀不配置新物件）。
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const FONT = "'Noto Sans TC','PingFang TC','Microsoft JhengHei',sans-serif";
const SPEED = 0.55, TAU_V = 0.25, TAU_STOP = 0.1, HOME_SEC = 0.6;
// 畫布面板：PW 公尺寬；按鈕直徑 0.17 m
const CW = 768, CH = 500, PW = 0.46, PH = PW * CH / CW, PPM = CW / PW;
const BR = 0.085 * PPM, BY = 300, BX = [CW / 2 - 0.115 * PPM, CW / 2 + 0.115 * PPM]; // 按鈕半徑（px）、中心 y、左右中心 x
const BTN = [{ dir: -1, col: '#ff7aa8', lit: '#ffb3cc' }, { dir: 1, col: '#4cc9a0', lit: '#8eeac9' }];
const SIGN = { x: -0.78, z: -0.7, boardY: 0.95, tilt: -0.26 }; // 台座左前方；木板中心高度、往後仰 15°
const TOUCH = 0.02; // 追蹤手食指尖離面板 < 2 cm（真實公尺）
const _ray = new THREE.Raycaster(), _hits = [], _p = new THREE.Vector3();

function rrect(g, x, y, w, h, r) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}
// 把幾何體塗上單一頂點色（合併前用；只留 position/normal/color）
function tint(geo, color) {
  let g = geo.index ? geo.toNonIndexed() : geo; for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
  const c = new THREE.Color(color), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g;
}

export function createTurntable({ house, pedestal, playArea, rig }) {
  const spin = (pedestal && pedestal.userData.spin) || pedestal;
  let enabled = false, angle = 0, omega = 0, btnDir = 0, stickV = 0, keyDir = 0, homing = null;
  let drawKey = -1, hoverMask = 0; // hoverMask：bit0 = 左鈕被指著、bit1 = 右鈕

  // ---- 牌座（木頭部分：底座、細柱、圓角木板、板子上緣一條白糖霜）----
  const sign = new THREE.Group(); sign.name = 'turntable-sign'; sign.visible = false;
  sign.position.set(SIGN.x, 0, SIGN.z); sign.rotation.y = Math.atan2(-SIGN.x, -SIGN.z); // 正面（+Z）朝向玩家站位（原點）
  const board = new THREE.Group(); board.position.y = SIGN.boardY; board.rotation.x = SIGN.tilt; sign.add(board);
  const BW = PW + 0.05, BH = PH + 0.04, BD = 0.03;
  const bs = new THREE.Shape(); { const w = BW / 2, h = BH / 2, r = 0.05; bs.moveTo(-w + r, -h); bs.lineTo(w - r, -h); bs.quadraticCurveTo(w, -h, w, -h + r); bs.lineTo(w, h - r); bs.quadraticCurveTo(w, h, w - r, h); bs.lineTo(-w + r, h); bs.quadraticCurveTo(-w, h, -w, h - r); bs.lineTo(-w, -h + r); bs.quadraticCurveTo(-w, -h, -w + r, -h); }
  const boardGeo = new THREE.ExtrudeGeometry(bs, { depth: BD, bevelEnabled: false, curveSegments: 4 }); boardGeo.translate(0, 0, -BD / 2);
  // 木板轉成「牌座座標」（同樣的仰角與高度），和柱子合併成一個 mesh
  const bm = new THREE.Matrix4().makeRotationX(SIGN.tilt).setPosition(0, SIGN.boardY, 0);
  const cap = new THREE.CapsuleGeometry(0.014, BW - 0.08, 3, 8); cap.rotateZ(Math.PI / 2); cap.translate(0, BH / 2 + 0.004, 0.004);
  const postH = SIGN.boardY - 0.05;
  const wood = mergeGeometries([
    tint(new THREE.CylinderGeometry(0.1, 0.12, 0.04, 16).translate(0, 0.02, 0), '#7a4a2a'),
    tint(new THREE.CylinderGeometry(0.02, 0.026, postH, 10).translate(0, postH / 2, -0.03), '#8a5a34'),
    tint(boardGeo.applyMatrix4(bm), '#c98d55'),
    tint(cap.applyMatrix4(bm), '#fff8ee'),
  ]);
  const woodMesh = new THREE.Mesh(wood, new THREE.MeshLambertMaterial({ vertexColors: true, emissive: '#2a1a0e' })); woodMesh.name = 'turntable-wood'; sign.add(woodMesh);

  // ---- 畫布面板：「轉轉看」＋兩顆大圓按鈕（白邊、白色粗圓角箭頭；按住 = 變亮、縮小 8%、柔和光暈）----
  const canvas = document.createElement('canvas'); canvas.width = CW; canvas.height = CH;
  const g = canvas.getContext('2d'), tex = new THREE.CanvasTexture(canvas); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(PW, PH), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, fog: false, toneMapped: false }));
  panel.name = 'turntable-buttons'; panel.position.z = BD / 2 + 0.003; panel.renderOrder = 2; board.add(panel);
  playArea.add(sign);

  function arrow(cx, cy, s, dir) { // 粗圓角三角形箭頭（dir -1 = ◀、1 = ▶）
    const w = s * 0.5, h = s * 0.62; g.beginPath(); g.moveTo(cx + dir * w * 0.62, cy); g.lineTo(cx - dir * w * 0.45, cy - h / 2); g.lineTo(cx - dir * w * 0.45, cy + h / 2); g.closePath();
    g.lineJoin = 'round'; g.lineWidth = s * 0.16; g.fillStyle = g.strokeStyle = '#ffffff'; g.fill(); g.stroke();
  }
  function draw(held) {
    g.clearRect(0, 0, CW, CH);
    // 小字牌「轉轉看」
    g.font = `900 84px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
    const tw = g.measureText('轉轉看').width + 70; g.fillStyle = '#fff6e3'; rrect(g, CW / 2 - tw / 2, 18, tw, 110, 55); g.fill();
    g.lineWidth = 6; g.strokeStyle = '#f2c98a'; g.stroke(); g.fillStyle = '#7a3e1c'; g.fillText('轉轉看', CW / 2, 76);
    BTN.forEach((b, i) => {
      const on = held === b.dir, hv = !on && (hoverMask >> i) & 1, cx = BX[i], r = BR * (on ? 0.92 : 1);
      if (on) { // 按住中的柔和光暈
        const gr = g.createRadialGradient(cx, BY, r * 0.7, cx, BY, BR * 1.28); gr.addColorStop(0, 'rgba(255,250,210,0.85)'); gr.addColorStop(1, 'rgba(255,250,210,0)');
        g.fillStyle = gr; g.beginPath(); g.arc(cx, BY, BR * 1.28, 0, Math.PI * 2); g.fill();
      }
      g.fillStyle = 'rgba(60,30,10,0.28)'; g.beginPath(); g.arc(cx, BY + 8, r, 0, Math.PI * 2); g.fill(); // 陰影
      g.fillStyle = on ? b.lit : b.col; g.beginPath(); g.arc(cx, BY, r, 0, Math.PI * 2); g.fill();
      g.lineWidth = 16; g.strokeStyle = '#ffffff'; g.beginPath(); g.arc(cx, BY, r - 8, 0, Math.PI * 2); g.stroke();
      if (hv) { g.lineWidth = 8; g.strokeStyle = '#ffd77a'; g.beginPath(); g.arc(cx, BY, r + 6, 0, Math.PI * 2); g.stroke(); }
      arrow(cx, BY, r * 1.05, b.dir);
    });
    tex.needsUpdate = true;
  }
  draw(0);

  // 面板 uv → 按鈕方向（-1 左、1 右、0 沒打到按鈕）
  function dirAt(px, py) {
    for (let i = 0; i < 2; i++) { const dx = px - BX[i], dy = py - BY; if (dx * dx + dy * dy < BR * BR * 1.17) return BTN[i].dir; }
    return 0;
  }
  function apply() {
    house.root.rotation.y = angle; if (spin) spin.rotation.y = angle;
  }
  const norm = (a) => Math.atan2(Math.sin(a), Math.cos(a));

  const tt = {
    sign, panel,
    get enabled() { return enabled; }, get angle() { return angle; }, get omega() { return omega; },
    get held() { return btnDir < 0 ? 'left' : btnDir > 0 ? 'right' : null; },
    setEnabled(on) {
      on = !!on; if (on === enabled) return; enabled = on; sign.visible = on;
      if (on) homing = null; else { btnDir = 0; hoverMask = 0; }
    },
    // 立刻歸零（再玩一次／這關重來／屋子放大前全黑的時候）
    reset() { angle = 0; omega = 0; homing = null; btnDir = stickV = keyDir = 0; apply(); },
    // 平順轉回 0（dur 秒，smoothstep）；同時關閉
    home(dur = HOME_SEC) { tt.setEnabled(false); omega = 0; angle = norm(angle); homing = Math.abs(angle) > 1e-4 ? { from: angle, t: 0, dur } : null; if (!homing) tt.reset(); },
    stick(x) { stickV = enabled ? Math.max(-1, Math.min(1, +x || 0)) : 0; },
    key(d) { keyDir = enabled ? Math.sign(d) : 0; },
    // input.js 每幀、每個來源呼叫（3D 按鈕／快捷欄都沒指到時）：射線或食指尖打面板。打到 → s.hover（不啟動工具）、畫射線
    probe(s) {
      s.ttDir = 0; s.ttTouch = false; s.ttHover = false;
      if (!enabled || !sign.visible) return false;
      const h = s.hand, rs = rig ? rig.scale.x : 1;
      if (h.held || s.drawing) return false; // 抓著飾品或畫畫中：這隻手不會轉屋子
      panel.updateWorldMatrix(true, false);
      if (s.kind === 'hand') { // 食指尖碰按鈕
        panel.worldToLocal(_p.copy(s.tip));
        if (_p.z < TOUCH * rs && _p.z > -0.05 * rs && Math.abs(_p.x) < PW / 2 && Math.abs(_p.y) < PH / 2) {
          const d = dirAt((_p.x / PW + 0.5) * CW, (0.5 - _p.y / PH) * CH); if (d) { s.ttDir = d; s.ttTouch = true; s.ttHover = true; s.hover = true; return true; }
        }
      }
      _ray.set(h.pos, h.dir); _ray.far = 6 * rs; _hits.length = 0; _ray.intersectObject(panel, false, _hits);
      if (!_hits.length || !_hits[0].uv) return false;
      const uv = _hits[0].uv; s.ttDir = dirAt(uv.x * CW, (1 - uv.y) * CH);
      s.ttHover = true; s.hover = true; s.lineLen = _hits[0].distance; s.lineOp = s.ttDir ? 0.9 : 0.5; return true;
    },
    // 按下邊緣（input.js primaryStart）：指著牌座時這次按下屬於轉盤，不啟動工具
    press(s) { s.ttArmed = true; },
    // input.js 每幀最後呼叫：決定哪個方向被按住（sources = null → 選單開著，全部放開）
    handleInput(sources) {
      let d = 0, hv = 0;
      if (sources && enabled) for (const s of sources) {
        if (!s.active) { s.ttArmed = false; continue; }
        if (!s.primary) s.ttArmed = false;
        if (s.ttDir && ((s.primary && s.ttArmed) || s.ttTouch)) d = d || s.ttDir;
        if (s.ttDir) hv |= s.ttDir < 0 ? 1 : 2;
      }
      btnDir = d; hoverMask = hv;
    },
    update(dt) {
      if (homing) {
        homing.t += dt; const k = Math.min(1, homing.t / homing.dur), e = k * k * (3 - 2 * k);
        angle = homing.from * (1 - e); omega = 0; if (k >= 1) { homing = null; angle = 0; }
        apply();
      } else if (dt > 0) {
        const dir = enabled ? Math.max(-1, Math.min(1, btnDir + stickV + keyDir)) : 0;
        // 加速用時間常數 0.25 秒；放開後用 0.1 秒（0.4 秒內停下：0.55 × e^-4 ≈ 0.01）
        omega += (dir * SPEED - omega) * (1 - Math.exp(-dt / (dir ? TAU_V : TAU_STOP)));
        if (!dir && Math.abs(omega) < 0.015) omega = 0;
        if (omega) { angle += omega * dt; apply(); } // 不在這裡折回 ±π（測試看得到累積角度）；歸零動畫才取最短路徑
      }
      const key = sign.visible ? (btnDir + 1) * 4 + hoverMask : drawKey; // 只在看得到、狀態改變時重畫（數字當鍵，每幀不配置字串）
      if (key !== drawKey) { drawKey = key; draw(btnDir); }
    },
    // 測試用：按鈕中心的世界座標（side = 'left'|'right'）
    buttonWorld(side, out = new THREE.Vector3()) {
      const i = side === 'left' ? 0 : 1; panel.updateWorldMatrix(true, false);
      return panel.localToWorld(out.set((BX[i] / CW - 0.5) * PW, (0.5 - BY / CH) * PH, 0));
    },
  };
  return tt;
}
