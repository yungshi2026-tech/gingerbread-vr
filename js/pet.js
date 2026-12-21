// 小企鵝陪玩：圓圓胖胖的小企鵝，跟在玩家右後方，玩家做得好時會跳起來拍翅膀（cheer）。
// 全部程式產生：一個合併的 BufferGeometry（頂點色、不用貼圖）＋ MeshLambertMaterial → 只有 1 個 draw call、約 844 個三角形。
// 動畫全部在頂點 shader（onBeforeCompile）：aPart 分部位（0 身體頭、1 左翅、2 右翅、3 左腳、4 右腳、5 眼睛＝身體的一部分但會眨眼），
// uniform：uWob 走路左右搖、uClap 拍翅（0 放下～1 在身體前面合起來）、uSquash 壓扁／拉長、uBlink 眨眼、uStep／uWalk 腳交替抬。
// CPU 每幀只改幾個 uniform 與 group 位置，不配置新物件；不新增任何燈光；不快速閃爍（呼吸週期 3 秒、眨眼 3～5 秒一次）。
// 座標：企鵝區域座標 +z = 正面、+y = 上、+x = 企鵝自己的左邊；腳底 y = 0。高約 0.34 m、寬約 0.26 m。
import * as THREE from 'three';

// ---------- 顏色（NeutralToneMapping 下白色不超過 #f2eee6，避免肚子爆亮） ----------
const C_BACK = new THREE.Color(0x2f3e63);   // 深藍灰背
const C_BELLY = new THREE.Color(0xf2eee6);  // 白肚子／臉
const C_WING_TIP = new THREE.Color(0x26324f);
const C_ORANGE = new THREE.Color(0xf29a3a); // 嘴
const C_FOOT = new THREE.Color(0xf08a2e);   // 腳
const C_EYE = new THREE.Color(0x14141c);
const C_SHINE = new THREE.Color(0xffffff);  // 眼睛高光（很小一點，不會爆亮）
const C_CHEEK = new THREE.Color(0xff9eb0);  // 粉紅腮紅

// ---------- 尺寸（公尺） ----------
const BODY = { c: new THREE.Vector3(0, 0.118, 0), r: new THREE.Vector3(0.115, 0.115, 0.112) };
const HEAD = { c: new THREE.Vector3(0, 0.236, 0.006), r: new THREE.Vector3(0.102, 0.094, 0.096) };
const SHOULDER = new THREE.Vector3(0.098, 0.172, 0.012);   // 左肩（右肩 x 取負）：翅膀繞這裡轉
const EYE_DIR = new THREE.Vector3(0.40, 0.16, 0.90).normalize(); // 頭中心往左眼的方向（右眼 x 取負）
const EYE_R = 0.024, SHINE_R = 0.0075, CHEEK_R = 0.017;

const P_BODY = 0, P_WING_L = 1, P_WING_R = 2, P_FOOT_L = 3, P_FOOT_R = 4, P_EYE = 5;
const noRay = () => {};
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// ---------- 幾何組裝（只在建立時執行，配置物件沒關係） ----------
function makeBuilder() {
  const pos = [], nor = [], col = [], part = [], idx = [];
  let tris = 0;
  // 把一個 three 的 geometry（已經在區域座標）連同頂點色函式與部位編號加進來
  function addGeo(g, partId, colorFn) {
    const base = pos.length / 3, p = g.attributes.position, n = g.attributes.normal;
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      nor.push(n.getX(i), n.getY(i), n.getZ(i));
      const c = colorFn(i, p, n);
      col.push(c.r, c.g, c.b); part.push(partId);
    }
    const gi = g.index.array;
    for (let i = 0; i < gi.length; i++) idx.push(gi[i] + base);
    tris += gi.length / 3;
    g.dispose();
  }
  // 橢球（可選：上小下大的蛋形 taper、繞自身中心的旋轉 euler）。法線用橢球解析法線，沒有接縫。
  // colorFn(nx, ny, nz) 用「單位球方向」決定顏色（分區邊緣用 smoothstep，柔和）
  function ellipsoid(center, radii, ws, hs, partId, colorFn, { taper = 0, euler = null } = {}) {
    const g = new THREE.SphereGeometry(1, ws, hs);
    g.rotateY(-Math.PI / 2); // 把 UV 接縫轉到背面（-z）
    const p = g.attributes.position, n = g.attributes.normal;
    const q = euler ? new THREE.Quaternion().setFromEuler(euler) : null;
    const v = new THREE.Vector3(), m = new THREE.Vector3();
    const dirs = [];
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i); dirs.push(v.clone());
      const k = 1 - taper * v.y;                       // y 越高 x/z 越窄 → 蛋形
      const sx = radii.x * k, sz = radii.z * k;
      m.set(v.x / sx, v.y / radii.y + taper * 0.35 * (v.x * v.x + v.z * v.z), v.z / sz).normalize(); // 近似的蛋形法線
      v.set(v.x * sx, v.y * radii.y, v.z * sz);
      if (q) { v.applyQuaternion(q); m.applyQuaternion(q); }
      p.setXYZ(i, v.x + center.x, v.y + center.y, v.z + center.z); n.setXYZ(i, m.x, m.y, m.z);
    }
    addGeo(g, partId, (i) => colorFn(dirs[i].x, dirs[i].y, dirs[i].z));
  }
  // 平貼在表面的圓片（眼睛、高光、腮紅）：中心 center、朝向 normal；rimColor 給了就讓邊緣漸層（柔和邊緣）
  function disc(center, normal, r, seg, partId, color, rimColor = null, sy = 1) {
    const g = new THREE.CircleGeometry(r, seg);
    if (sy !== 1) g.scale(1, sy, 1);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal));
    g.translate(center.x, center.y, center.z);
    addGeo(g, partId, (i) => (rimColor && i > 0 ? rimColor : color));
  }
  function build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1));
    g.setIndex(idx);
    g.computeBoundingSphere();
    return { geometry: g, triangles: tris };
  }
  return { ellipsoid, disc, build };
}

// 頭（橢球）表面上 dir 方向的點與法線
function headSurface(dir, outPos, outNor) {
  outPos.set(dir.x * HEAD.r.x, dir.y * HEAD.r.y, dir.z * HEAD.r.z).add(HEAD.c);
  outNor.set(dir.x / HEAD.r.x, dir.y / HEAD.r.y, dir.z / HEAD.r.z).normalize();
}

function buildPenguinGeometry() {
  const B = makeBuilder();
  const tmpC = new THREE.Color();
  // 身體：上小下大的蛋形；白肚子＝前面那一塊（nz 大、略偏下），smoothstep 柔和邊緣
  B.ellipsoid(BODY.c, BODY.r, 12, 9, P_BODY, (x, y, z) => {
    const w = smooth(0.15, 0.62, z) * (1 - smooth(0.5, 0.85, y));
    return tmpC.copy(C_BACK).lerp(C_BELLY, w);
  }, { taper: 0.14 });
  // 大圓頭：和身體重疊連成一體；臉部白色面罩（前面、眼睛高度以下）
  B.ellipsoid(HEAD.c, HEAD.r, 12, 9, P_BODY, (x, y, z) => {
    const w = smooth(0.45, 0.80, z) * (1 - smooth(0.32, 0.58, y)) * (1 - smooth(-0.55, -0.9, y) * 0.5);
    return tmpC.copy(C_BACK).lerp(C_BELLY, w);
  });
  const sp = new THREE.Vector3(), sn = new THREE.Vector3(), d = new THREE.Vector3();
  for (const s of [1, -1]) {
    // 眼睛：黑色圓＋白色高光小圓點（眼距寬、朝前）
    d.copy(EYE_DIR); d.x *= s; headSurface(d, sp, sn);
    sp.addScaledVector(sn, 0.004);
    B.disc(sp, sn, EYE_R, 12, P_EYE, C_EYE, null, 1.12);
    const up = new THREE.Vector3(0, 1, 0).addScaledVector(sn, -sn.y).normalize();
    const side = new THREE.Vector3().crossVectors(up, sn).normalize();      // 臉上的「右」方向
    const hp = sp.clone().addScaledVector(up, 0.0095).addScaledVector(side, 0.007).addScaledVector(sn, 0.0015);
    B.disc(hp, sn, SHINE_R, 8, P_EYE, C_SHINE);
    // 腮紅：在眼睛外下方，邊緣淡成臉色
    d.set(0.62 * s, -0.10, 0.78).normalize(); headSurface(d, sp, sn);
    sp.addScaledVector(sn, 0.0035);
    B.disc(sp, sn, CHEEK_R, 8, P_BODY, C_CHEEK, C_CHEEK.clone().lerp(C_BELLY, 0.55), 0.8);
    // 翅膀：壓扁的橢球，掛在肩膀下方、身體兩側，尖端稍微往外
    const wc = new THREE.Vector3(SHOULDER.x * s + 0.016 * s, SHOULDER.y - 0.058, SHOULDER.z);
    B.ellipsoid(wc, new THREE.Vector3(0.019, 0.062, 0.036), 8, 6, s > 0 ? P_WING_L : P_WING_R,
      (x, y) => tmpC.copy(C_BACK).lerp(C_WING_TIP, smooth(0, -0.9, y)), { euler: new THREE.Euler(0, 0, s * 0.2) });
    // 腳：橘色圓扁，稍微外八
    B.ellipsoid(new THREE.Vector3(0.047 * s, 0.011, 0.07), new THREE.Vector3(0.034, 0.012, 0.046), 8, 5,
      s > 0 ? P_FOOT_L : P_FOOT_R, () => C_FOOT, { euler: new THREE.Euler(0, s * 0.3, 0) });
  }
  // 嘴：橘色扁圓
  d.set(0, -0.14, 1).normalize(); headSurface(d, sp, sn);
  sp.addScaledVector(sn, 0.009);
  B.ellipsoid(sp, new THREE.Vector3(0.024, 0.013, 0.02), 8, 6, P_BODY, (x, y) => tmpC.copy(C_ORANGE).multiplyScalar(y < -0.3 ? 0.88 : 1));
  // 頭頂一小撮：往前翹的小橢球
  B.ellipsoid(new THREE.Vector3(0, HEAD.c.y + HEAD.r.y + 0.006, 0.012), new THREE.Vector3(0.011, 0.026, 0.011), 6, 4, P_BODY,
    () => C_BACK, { euler: new THREE.Euler(0.55, 0, 0) });
  return { ...B.build(), eyeY: EYE_DIR.y * HEAD.r.y + HEAD.c.y };
}

// ---------- shader（插入 MeshLambertMaterial；法線與位置用同一組旋轉） ----------
const f = (x) => x.toFixed(4);
const VERT_HEAD = /* glsl */`
uniform float uWob, uClap, uSquash, uBlink, uStep, uWalk;
attribute float aPart;
mat3 petRotX(float a) { float c = cos(a), s = sin(a); return mat3(1., 0., 0., 0., c, s, 0., -s, c); }
mat3 petRotY(float a) { float c = cos(a), s = sin(a); return mat3(c, 0., -s, 0., 1., 0., s, 0., c); }
mat3 petRotZ(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0., -s, c, 0., 0., 0., 1.); }
`;
// 部位動作：翅膀繞肩膀「先往前抬（x 軸）再往內合（y 軸）」＝在身體前面對拍；走路時翅膀微微往外拍；腳交替抬起往前
const VERT_NORMAL = /* glsl */`
float petSd = mod(aPart, 2.0) > 0.5 ? 1.0 : -1.0;   // 1、3 左（+x）；2、4 右（-x）
mat3 petR = mat3(1.0); vec3 petP = vec3(0.0); vec3 petT = vec3(0.0);
if (aPart > 0.5 && aPart < 2.5) {
  petP = vec3(petSd * ${f(SHOULDER.x)}, ${f(SHOULDER.y)}, ${f(SHOULDER.z)});
  float flutter = 0.28 * uWalk * (0.5 + 0.5 * sin(uStep * 2.0)) * (1.0 - uClap);
  petR = petRotY(-petSd * 0.9 * uClap) * petRotX(-1.45 * uClap) * petRotZ(petSd * (flutter - 0.12 * uClap));
  petT = vec3(-petSd * 0.02, 0.01, 0.05) * uClap;   // 拍翅時翅膀根部往前挪，翅尖才能在肚子前面碰到
} else if (aPart > 2.5 && aPart < 4.5) {
  float lift = max(0.0, petSd * sin(uStep));
  petT = vec3(0.0, 0.028 * uWalk * lift, 0.012 * uWalk * lift);
}
mat3 petW = (aPart > 2.5 && aPart < 4.5) ? mat3(1.0) : petRotZ(uWob);   // 走路搖擺：以腳底為軸左右搖（腳不跟著搖）
objectNormal = petW * petR * objectNormal;
`;
const vertPos = (eyeY) => /* glsl */`
vec3 petQ = petR * (transformed - petP) + petP + petT;
if (aPart > 4.5) petQ.y = ${f(eyeY)} + (petQ.y - ${f(eyeY)}) * uBlink;   // 眨眼：眼睛在 y 方向壓扁
transformed = petW * petQ;
transformed.y *= uSquash;                                               // 壓扁／拉長（腳底 y=0 不動），體積大致守恆
transformed.xz *= inversesqrt(max(uSquash, 0.3));
`;
// 假環境光：頂點色 × 0.22 ＋ 很淡的 #1a1822（屋內只有壁爐火光時也不會黑成一團；白肚子不會爆亮）
const FRAG_EMISSIVE = '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vColor.rgb * 0.22 + vec3(0.010, 0.0094, 0.0157);';

function makeMaterial(uniforms, eyeY) {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = VERT_HEAD + sh.vertexShader
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\n' + VERT_NORMAL)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + vertPos(eyeY));
    sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', FRAG_EMISSIVE);
  };
  mat.customProgramCacheKey = () => 'pet-penguin';
  return mat;
}

// ---------- 行為 ----------
const FOLLOW_RIGHT = 0.9, FOLLOW_BACK = -1.5;  // 目標：頭朝向的右前方（原本是右後方，桌機與 VR 轉頭才看得到；改成視野邊緣）
const TELEPORT_DIST = 4, START_DIST = 0.35, STOP_DIST = 0.06, PERSONAL = 0.5;
const OMEGA = 3.2, MAX_SPEED = 1.5;             // 彈簧趨近（臨界阻尼）
const JUMP_H = 0.28, JUMP_T = 0.55, PRE_T = 0.07, LAND_T = 0.45;
const CLAP_ONE = 0.12, CLAP_N = 3;              // 0.12 秒拍一下，一輪 3 下
const POP_T = 0.5;
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const easeOutBack = (x) => { const c1 = 1.70158, c3 = c1 + 1, u = x - 1; return 1 + c3 * u * u * u + c1 * u * u; };

/**
 * @param {{ scene?: THREE.Scene, camera: THREE.Camera, groundY?: () => number, bounds?: (p: THREE.Vector3) => void, fast?: boolean }} opts
 *   scene 只是保留（group 由呼叫端自己 scene.add）；camera 用世界座標位置／朝向當玩家頭部。
 */
export function createPet({ scene = null, camera, groundY = null, bounds = null, fast = false } = {}) {
  void scene; void fast;
  const { geometry, triangles, eyeY } = buildPenguinGeometry();
  const U = {
    uWob: { value: 0 }, uClap: { value: 0 }, uSquash: { value: 1 },
    uBlink: { value: 1 }, uStep: { value: 0 }, uWalk: { value: 0 },
  };
  const mesh = new THREE.Mesh(geometry, makeMaterial(U, eyeY));
  mesh.name = 'pet-penguin';
  mesh.frustumCulled = false;
  mesh.raycast = noRay; mesh.userData.noRaycast = true;
  const group = new THREE.Group(); group.name = 'pet';
  group.userData.noRaycast = true;
  group.add(mesh);

  let getGround = groundY, clampFn = bounds;
  // 預先配置的暫存
  const _head = new THREE.Vector3(), _fwd = new THREE.Vector3(), _tgt = new THREE.Vector3(), _d = new THREE.Vector3();
  const pos = new THREE.Vector3(), vel = new THREE.Vector3();
  let yaw = 0, needSnap = true, moving = false, walkAmt = 0, step = 0, clock = 0;
  let jumpPhase = 0, jumpT = 0, jumpY = 0, vy = 0, vy0 = 0, grav = 1, jumpStr = 1;   // jumpPhase：0 無、1 起跳壓扁、2 空中、3 落地彈
  let clapT = -1, clapRounds = 0, popT = POP_T, nextBlink = 2 + Math.random() * 2, blinkStart = -1;
  let jumps = 0, claps = 0;

  const ground = () => { const g = getGround ? +getGround() : 0; return Number.isFinite(g) ? g : 0; };

  // 玩家頭部（水平朝向）與跟隨目標
  function computeTarget() {
    camera.getWorldPosition(_head);
    camera.getWorldDirection(_d); _d.y = 0;
    if (_d.lengthSq() > 1e-6) _fwd.copy(_d).normalize(); else if (_fwd.lengthSq() < 0.5) _fwd.set(0, 0, -1);
    // 右 = (-fz, 0, fx)
    _tgt.set(_head.x - _fwd.z * FOLLOW_RIGHT - _fwd.x * FOLLOW_BACK, 0, _head.z + _fwd.x * FOLLOW_RIGHT - _fwd.z * FOLLOW_BACK);
    if (clampFn) clampFn(_tgt);
    _tgt.y = ground();
  }
  function faceYawToPlayer() { return Math.atan2(_head.x - pos.x, _head.z - pos.z); }

  function snap() {
    pos.copy(_tgt); vel.set(0, 0, 0); moving = false; needSnap = false;
    yaw = faceYawToPlayer();
  }

  function startClap() {
    if (clapT < 0) { clapT = 0; clapRounds = 1; } else clapRounds = Math.min(clapRounds + 1, 3);
    claps += CLAP_N;
  }

  function cheer(strength = 1) {
    const s = Math.min(2, Math.max(0.2, +strength || 1));
    if (jumpPhase === 1) { jumpStr = Math.max(jumpStr, s); return; }       // 已經要起跳：只取較大力道
    if (jumpPhase === 2) { vy = Math.max(vy, vy0 * 0.75); startClap(); return; } // 空中：把這跳延長並再拍一輪
    jumpStr = s; jumpPhase = 1; jumpT = 0; jumps++;
  }

  function clapPose(dt) {
    if (clapT < 0) return 0;
    clapT += dt;
    const dur = clapRounds * CLAP_N * CLAP_ONE;
    if (clapT > dur + 0.14) { clapT = -1; return 0; }
    const env = smooth(0, 0.06, clapT) * (1 - smooth(dur, dur + 0.14, clapT));
    const osc = 0.5 - 0.5 * Math.cos(Math.PI * 2 * clapT / CLAP_ONE);       // 每 0.12 秒合起來一次
    return env * (0.55 + 0.45 * osc);
  }

  // 跳躍：回傳形變（1 = 原樣），並更新 jumpY
  function jumpSquash(dt) {
    if (!jumpPhase) return 1;
    jumpT += dt;
    if (jumpPhase === 1) {
      if (jumpT < PRE_T) return 1 - 0.2 * Math.sin(Math.PI / 2 * jumpT / PRE_T);
      // 起跳：拋物線高 JUMP_H×strength、空中 JUMP_T 秒
      const h = JUMP_H * jumpStr; grav = 8 * h / (JUMP_T * JUMP_T); vy0 = vy = Math.sqrt(2 * grav * h);
      jumpPhase = 2; jumpT = 0; jumpY = 0; startClap();
    }
    if (jumpPhase === 2) {
      vy -= grav * dt; jumpY += vy * dt;
      if (jumpY <= 0 && vy < 0) { jumpY = 0; jumpPhase = 3; jumpT = 0; return 0.78; }
      return 1 + 0.07 * Math.min(1, Math.abs(vy) / vy0);                    // 空中稍微拉長
    }
    if (jumpT >= LAND_T) { jumpPhase = 0; return 1; }
    return 1 - 0.22 * Math.exp(-jumpT * 8) * Math.cos(jumpT * 20);          // 落地壓扁再彈一下
  }

  function update(dt, t) {
    void t;
    dt = Math.min(Math.max(+dt || 0, 0), 0.1);
    clock += dt;
    computeTarget();
    if (!group.visible) { snap(); group.position.copy(pos); return; }      // 隱藏時一直待在目標，出現時就在玩家旁
    _d.set(_tgt.x - pos.x, 0, _tgt.z - pos.z);
    const dist = _d.length();
    if (needSnap || dist > TELEPORT_DIST) snap();

    // 跟隨：遲滯（離目標 > 0.35 m 才開始走，< 6 cm 且慢下來才停）＋臨界阻尼彈簧
    let speed = Math.hypot(vel.x, vel.z);
    if (!moving && dist > START_DIST) moving = true;
    else if (moving && dist < STOP_DIST && speed < 0.2) moving = false;
    if (moving) {
      vel.x += (OMEGA * OMEGA * (_tgt.x - pos.x) - 2 * OMEGA * vel.x) * dt;
      vel.z += (OMEGA * OMEGA * (_tgt.z - pos.z) - 2 * OMEGA * vel.z) * dt;
    } else { const k = Math.exp(-8 * dt); vel.x *= k; vel.z *= k; }
    speed = Math.hypot(vel.x, vel.z);
    if (speed > MAX_SPEED) { vel.x *= MAX_SPEED / speed; vel.z *= MAX_SPEED / speed; speed = MAX_SPEED; }
    pos.x += vel.x * dt; pos.z += vel.z * dt;
    // 不要貼臉：離玩家水平 < 0.5 m 往外退開
    _d.set(pos.x - _head.x, 0, pos.z - _head.z);
    const hd = _d.length();
    if (hd < PERSONAL) {
      if (hd < 1e-4) _d.set(-_fwd.x, 0, -_fwd.z); else _d.multiplyScalar(1 / hd);
      const push = (PERSONAL - hd) * Math.min(1, dt * 5);
      pos.x += _d.x * push; pos.z += _d.z * push;
    }
    if (clampFn) clampFn(pos);
    pos.y = ground();

    // 走路動畫：依速度
    const walking = speed > 0.12 && jumpPhase === 0;
    walkAmt += ((walking ? 1 : 0) - walkAmt) * Math.min(1, dt * 8);
    step += dt * (11 + speed * 6) * Math.max(walkAmt, 0.05);
    // 轉向：走路時面向前進方向，停下／跳躍時面向玩家（平滑）
    const wantYaw = walking && speed > 0.25 ? Math.atan2(vel.x, vel.z) : faceYawToPlayer();
    yaw = wrapAngle(yaw + wrapAngle(wantYaw - yaw) * Math.min(1, dt * (walking ? 8 : 5)));

    // 形變：跳躍 × 待機呼吸（週期 3 秒）
    const js = jumpSquash(dt);
    const breath = 1 + 0.018 * Math.sin(Math.PI * 2 * clock / 3.0) * (1 - walkAmt);
    U.uSquash.value = js * breath;
    U.uWob.value = Math.sin(step) * 0.13 * walkAmt;
    U.uStep.value = step % (Math.PI * 2000);
    U.uWalk.value = walkAmt;
    U.uClap.value = clapPose(dt);
    // 眨眼：每 3～5 秒一次、0.15 秒
    if (clock >= nextBlink) { blinkStart = clock; nextBlink = clock + 3 + Math.random() * 2; }
    const bt = clock - blinkStart;
    U.uBlink.value = blinkStart >= 0 && bt < 0.15 ? 1 - 0.88 * Math.sin(Math.PI * bt / 0.15) : 1;

    // 出現彈出
    if (popT < POP_T) { popT = Math.min(POP_T, popT + dt); group.scale.setScalar(Math.max(0.01, easeOutBack(popT / POP_T))); }

    group.position.copy(pos);
    group.rotation.y = yaw;
    mesh.position.y = jumpY + 0.01 * Math.abs(Math.sin(step)) * walkAmt;   // 走路小彈跳
  }

  function setVisible(v) {
    v = !!v;
    if (v && !group.visible) { popT = 0; group.scale.setScalar(0.01); needSnap = true; }
    group.visible = v;
  }

  function reset() {
    jumpPhase = 0; jumpY = 0; vy = 0; clapT = -1; clapRounds = 0; walkAmt = 0; moving = false;
    U.uWob.value = 0; U.uClap.value = 0; U.uSquash.value = 1; U.uBlink.value = 1; U.uWalk.value = 0;
    mesh.position.y = 0;
    computeTarget(); snap(); group.position.copy(pos); group.rotation.y = yaw;
  }

  return {
    group, update, cheer, setVisible, reset,
    setGround(fn) { getGround = fn || null; },
    setBounds(fn) { clampFn = fn || null; },
    get state() { return !group.visible ? 'hidden' : jumpPhase ? 'jump' : walkAmt > 0.5 ? 'walk' : 'idle'; },
    stats: () => ({ triangles, drawCalls: 1, jumps, claps, x: pos.x, y: pos.y, z: pos.z, visible: group.visible }),
  };
}
