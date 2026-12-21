// 釋放一棵物件樹的 GPU 資源（幾何、材質、貼圖）。
// 標了 userData.keepAlive 的物件（共用資源）會被跳過。
export function disposeTree(root) {
  if (!root) return { geometries: 0, materials: 0, textures: 0 };
  const geos = new Set(), mats = new Set(), texs = new Set();
  root.traverse((o) => {
    if (o.userData && o.userData.keepAlive) return;
    if (o.geometry) geos.add(o.geometry);
    if (o.material) for (const m of Array.isArray(o.material) ? o.material : [o.material]) if (!m.userData.keepAlive) mats.add(m);
    if (o.isInstancedMesh && o.dispose) o.dispose();
  });
  for (const m of mats) {
    for (const k of Object.keys(m)) { const v = m[k]; if (v && v.isTexture) texs.add(v); }
    m.dispose();
  }
  for (const g of geos) g.dispose();
  for (const t of texs) t.dispose();
  if (root.parent) root.parent.remove(root);
  return { geometries: geos.size, materials: mats.size, textures: texs.size };
}
