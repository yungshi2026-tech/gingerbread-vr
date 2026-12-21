// 薑餅屋的「內面」與屋內佈置。
//  shell：屋子區域座標（跟牆一起放大）— 暖木板內牆（下緣護牆板）、屋頂內側木板斜面＋樑柱斜撐、深色長條木地板、窗戶內側白色木窗框。
//  room ：公尺座標（縮 1/SCALE 後掛在 house.root 底下，屋子放大 6 倍後剛好 1:1）— 家具（furniture.js）、吊燈、第二關的圓桌。
// 屋內的真實燈光只有 2 盞：壁爐的火光（fireLight，在 furniture.js）＋ main.js 原本那盞暖色點光（進屋後搬到吊燈位置）。
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { HOUSE, EAVE, WIN, FLOOR_Y, wallShape } from './house.js';
import { wallPlankTexture, floorPlankTexture, FLOOR_TILE } from './textures.js';
import { createFurniture } from './furniture.js';

export const SCALE = 6; // 屋子放大倍數：寬約 5.1 m、牆高 3 m
const { W, D, WALL_H, RIDGE, T } = HOUSE;
// 屋內可站立範圍（公尺，原點在屋內地板中央）
export const ROOM = { halfW: (W / 2 - T) * SCALE, halfD: (D / 2 - T) * SCALE, floorY: FLOOR_Y * SCALE, frontZ: (D / 2) * SCALE, wallH: (WALL_H - FLOOR_Y) * SCALE };
const _o = new THREE.Object3D(), _m = new THREE.Matrix4();

function prep(g) {
  if (g.index) g = g.toNonIndexed();
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
  return g;
}
function put(geo, x, y, z, ry = 0, rx = 0, rz = 0) {
  const g = prep(geo.clone()); _o.position.set(x, y, z); _o.rotation.set(rx, ry, rz); _o.scale.set(1, 1, 1); _o.updateMatrix(); g.applyMatrix4(_o.matrix); return g;
}

export function createInterior(house) {
  const shell = new THREE.Group(); shell.name = 'interior-shell'; house.root.add(shell);
  const room = new THREE.Group(); room.name = 'interior-room'; room.position.set(0, FLOOR_Y, 0); room.scale.setScalar(1 / SCALE); room.visible = false; house.root.add(room);
  const E = 0.0008; // 內面離牆一點點，避免 z-fighting

  // ---- 內牆：暖色橫向木板＋下緣深色護牆板 ----
  // 貼圖 V 涵蓋地板→屋脊（VSPAN），U 每 1.2 m 重複；橫板約 17 cm、護牆板高約 0.9 m（放大 6 倍後的公尺）。
  const VSPAN = RIDGE - FLOOR_Y, VM = VSPAN * SCALE, WS_M = 0.9, WS = WS_M / VM, KU = SCALE / 1.2;
  const wallTex = wallPlankTexture({ wainscot: WS, planks: Math.round((VM - WS_M) / 0.17) });
  const plankUV = (g, axis) => { // 依屋子座標重算 UV：u 沿牆面水平方向、v 從地板往上
    const p = g.attributes.position, uv = g.attributes.uv;
    for (let i = 0; i < p.count; i++) uv.setXY(i, (axis === 'x' ? p.getX(i) : p.getZ(i)) * KU, (p.getY(i) - FLOOR_Y) / VSPAN);
    return g;
  };
  const liner = [], zi = D / 2 - T - E, xi = W / 2 - T - E, S = (kind) => new THREE.ShapeGeometry(wallShape(kind), 20);
  liner.push(plankUV(put(S('front'), 0, 0, zi, Math.PI), 'x'), plankUV(put(S('back'), 0, 0, -zi, 0), 'x'));
  liner.push(plankUV(put(S('side'), xi, 0, 0, -Math.PI / 2), 'z'), plankUV(put(S('side'), -xi, 0, 0, Math.PI / 2), 'z'));
  const linerM = new THREE.Mesh(mergeGeometries(liner), new THREE.MeshLambertMaterial({ map: wallTex, color: '#b89c86', emissive: '#180c05' })); linerM.name = 'inner-walls'; shell.add(linerM);

  // ---- 屋頂內側：木板斜面（顏色稍淺）＋木樑 ----
  const ceil = [], beams = [], inD = D - 2 * T;
  for (const s of [1, -1]) {
    const dir = new THREE.Vector3(-s * EAVE.x, RIDGE - EAVE.y, 0).normalize(), yAx = new THREE.Vector3(0, 0, s), nrm = new THREE.Vector3().crossVectors(dir, yAx);
    const cen = new THREE.Vector3(s * EAVE.x / 2, (EAVE.y + RIDGE) / 2, 0);
    _m.makeBasis(dir, yAx, nrm);
    const pl = prep(new THREE.PlaneGeometry(0.7, inD)), pp = pl.attributes.position, puv = pl.attributes.uv;
    // 只用貼圖上方的橫板區（避開護牆板）：u 沿屋脊方向、v 沿斜面
    for (let i = 0; i < pp.count; i++) puv.setXY(i, pp.getY(i) * KU, WS + 0.02 + (pp.getX(i) / 0.7 + 0.5) * (0.97 - WS));
    _m.setPosition(cen.clone().addScaledVector(nrm, -(EAVE.thick + 0.0015))); pl.applyMatrix4(_m); ceil.push(pl);
    for (const z of [-0.2, 0, 0.2]) { // 椽木：沿著斜面
      const b = prep(new THREE.BoxGeometry(0.62, 0.024, 0.022)); _m.setPosition(cen.clone().addScaledVector(nrm, -(EAVE.thick + 0.012)).setZ(z)); b.applyMatrix4(_m); beams.push(b);
    }
  }
  const strut = (a, b, w) => { // 兩點之間的方木
    const d = new THREE.Vector3().subVectors(b, a), g = prep(new THREE.BoxGeometry(w, d.length(), w));
    _o.position.copy(a).addScaledVector(d, 0.5); _o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()); _o.scale.set(1, 1, 1); _o.updateMatrix();
    g.applyMatrix4(_o.matrix); return g;
  };
  const RY = RIDGE - 0.085, BY = WALL_H + 0.01, PS = 0.028;
  beams.push(put(new THREE.BoxGeometry(0.04, 0.04, inD), 0, RY, 0));                                           // 屋脊樑（加粗）
  for (const z of [-0.2, 0.2]) {
    beams.push(put(new THREE.BoxGeometry(W - 2 * T, 0.03, 0.03), 0, BY, z));                                    // 橫樑（加粗）
    for (const sx of [1, -1]) beams.push(strut(new THREE.Vector3(sx * 0.2, BY, z), new THREE.Vector3(0, RY - 0.012, z), 0.022)); // 斜撐：橫樑→屋脊（共 4 根）
  }
  const px0 = W / 2 - T - PS / 2, pz0 = D / 2 - T - PS / 2;
  for (const sx of [1, -1]) for (const sz of [1, -1]) beams.push(put(new THREE.BoxGeometry(PS, WALL_H - FLOOR_Y, PS), sx * px0, (WALL_H + FLOOR_Y) / 2, sz * pz0)); // 牆角直柱
  const ceilM = new THREE.Mesh(mergeGeometries(ceil), new THREE.MeshLambertMaterial({ map: wallTex, color: '#b0a49a', emissive: '#1e1208', side: THREE.DoubleSide })); ceilM.name = 'ceiling'; shell.add(ceilM);
  const beamM = new THREE.Mesh(mergeGeometries(beams), new THREE.MeshLambertMaterial({ color: '#6e3f1e', emissive: '#22130a' })); beamM.name = 'beams'; shell.add(beamM);

  // ---- 木地板（深暖棕長條板）----
  const floorTex = floorPlankTexture(); floorTex.repeat.set((W - 2 * T) * SCALE / FLOOR_TILE, inD * SCALE / FLOOR_TILE);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(W - 2 * T, inD), new THREE.MeshLambertMaterial({ map: floorTex, emissive: '#0e0703' }));
  floor.rotation.x = -Math.PI / 2; floor.position.y = FLOOR_Y + E; floor.name = 'floor'; shell.add(floor);

  // ---- 窗戶內側：白色木窗框（平面方角圓環）＋窗台＋十字窗格（第二關可以把花圈掛在窗格上）----
  // 圓環內緣 = 窗洞半徑，不擋開口；窗框上方與窗中心保持淨空（第二關提示框位置）。
  const RO = WIN.r + 0.012, ring = new THREE.Shape(); ring.absarc(0, 0, RO, 0, Math.PI * 2, false); // v0.2：框寬 13→7 cm（放大後），之前偏大
  const hole = new THREE.Path(); hole.absarc(0, 0, WIN.r - 0.002, 0, Math.PI * 2, true); ring.holes.push(hole);
  const frame = new THREE.ExtrudeGeometry(ring, { depth: 0.008, bevelEnabled: false, curveSegments: 32 });
  const sill = new THREE.BoxGeometry(0.13, 0.009, 0.02).translate(0, -RO + 0.002, 0.01);
  const white = [], bar = new THREE.CylinderGeometry(0.0045, 0.0045, WIN.r * 2, 6);
  const wins = [[-WIN.x, zi, Math.PI], [WIN.x, zi, Math.PI], [0, -zi, 0], [xi, 0, -Math.PI / 2], [-xi, 0, Math.PI / 2]]; // [x, z, ry]
  for (const [px, pz, ry] of wins) white.push(put(frame, px, WIN.y, pz, ry), put(sill, px, WIN.y, pz, ry), put(bar, px, WIN.y, pz, ry), put(bar, px, WIN.y, pz, ry, 0, Math.PI / 2));
  const whiteM = new THREE.Mesh(mergeGeometries(white), new THREE.MeshLambertMaterial({ color: '#e6d6c2', emissive: '#120e0b' })); whiteM.name = 'inner-frames'; shell.add(whiteM);

  // ---- 房間（公尺）：家具＋吊燈 ----
  const furniture = createFurniture({ halfW: ROOM.halfW, halfD: ROOM.halfD }); room.add(furniture.group);
  const LAMP_Y = 2.75;
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.15, 12, 8), new THREE.MeshBasicMaterial({ color: '#ffe6a8' })); lamp.position.set(0, LAMP_Y, 0); lamp.name = 'lamp'; room.add(lamp);
  const cordLen = (RIDGE - 0.1 - FLOOR_Y) * SCALE - LAMP_Y;
  const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, cordLen, 5), new THREE.MeshBasicMaterial({ color: '#3a2412' })); cord.position.set(0, LAMP_Y + cordLen / 2, 0); room.add(cord);

  return {
    shell, room, furniture, fireLight: furniture.fireLight,
    setVisible(v) { room.visible = !!v; },
    setLit(v) { furniture.setLit(v); },
    // 吊燈下方一點的世界座標（main 的暖色點光進屋後放這裡）
    lampWorld(out) { return room.localToWorld(out.set(0, LAMP_Y - 0.25, 0)); },
    // 房間公尺座標 → 世界
    toWorld(x, y, z, out) { return room.localToWorld(out.set(x, y, z)); },
    update(dt, t) { if (room.visible) furniture.update(dt, t); },
  };
}
