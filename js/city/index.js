// js/city/index.js — карта из тайлов 500×500 м: загрузка данных и поток тайлов вокруг машины.
// Данные приходят либо из выпечки (assets/city: city.json + height.png + cover.png + t/*.json),
// либо из кода (js/testmap.js — генератор в том же формате, через опцию loadTile).
//
// Тайлы 500×500 м подгружаются по мере езды: lod 0 (всё) ближе 600 м, lod 1 — 1100 м, lod 2 — 1650 м.
// Геометрия, индекс дорог и статические препятствия тайла живут и умирают вместе.
import * as THREE from 'three';
import { createSky } from '../sky.js';
import { TILE } from './defs.js';
import { createHeightfield, loadPixels } from './heightfield.js';
import { createRoadIndex } from './roadindex.js';
import { createStaticIndex, garageShapes } from './static.js';
import { GARAGE } from '../garage.js';
import { createGround } from './ground.js';
import { createMaterials, makeCoverTexture, makeCoverPalette, patchTerrainCover, COVER_COLORS } from './materials.js';
import { treeGeometries } from './tilebuild.js';
import { tileKey, tileOf, normalizeTile, createPaveIndex, registerStatics, buildTileGroup } from './tile.js';

/** радиусы колец детализации, м */
export const LOD_R = [600, 1100, 1650];

/** Прочитать манифест и растры: → { base, manifest, H } */
export async function loadCityData(base = 'assets/city') {
  const res = await fetch(base + '/city.json');
  if (!res.ok) throw new Error(`Не удалось загрузить ${base}/city.json (HTTP ${res.status})`);
  const manifest = await res.json();
  const H = createHeightfield();
  H.setup(manifest);
  const [hpx, cpx] = await Promise.all([loadPixels(base + '/height.png'), loadPixels(base + '/cover.png')]);
  H.decodeHeights(hpx.data, hpx.width, hpx.height, manifest.hScale, manifest.hOff);
  H.decodeCover(cpx.data, cpx.width, cpx.height);
  return { base, manifest, H };
}

/**
 * Собрать город из данных. Возвращает:
 *   { group, H, roads, statics, ground, sky, manifest, name(i), api, attribution }
 * api: update(x, z, eye) — поток тайлов и небо; setQuality(low); loadAround(x, z) → Promise;
 *      setGate(open) — коллайдер ворот гаража; dispose().
 */
export function cityFromData(data, { scene, renderer, sky: skyIn, garage, loadTile } = {}) {
  const { base, manifest, H } = data;
  const strings = manifest.strings || [];
  const name = (i) => (i >= 0 && strings[i]) || '';
  const roads = createRoadIndex(), statics = createStaticIndex(16), pave = createPaveIndex();
  const ground = createGround(H, roads, { paveAt: pave.at });
  const M = createMaterials(renderer);
  patchTerrainCover(M.terrain, makeCoverTexture(H), makeCoverPalette(), H);

  const group = new THREE.Group();
  group.name = 'city';
  if (scene) scene.add(group);

  // туман съедает край выпеченного района; дальше — только небо и подложка
  const half = Math.min(manifest.grid.nx, manifest.grid.nz) * manifest.grid.step / 2;
  const fogFar = Math.max(900, Math.min(2500, half * 0.98));
  const sky = skyIn || createSky(scene, { radius: 2000, fog: [260, fogFar] });
  if (skyIn && scene?.fog) scene.fog.far = fogFar;
  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(9000, 48).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(COVER_COLORS[1]).multiplyScalar(0.9), fog: true }));
  let yMin = Infinity;
  const g = manifest.grid, nx1 = g.nx + 1;
  for (let i = 0; i <= g.nx; i++) { yMin = Math.min(yMin, H.h[i], H.h[g.nz * nx1 + i]); }
  for (let j = 0; j <= g.nz; j++) { yMin = Math.min(yMin, H.h[j * nx1], H.h[j * nx1 + g.nx]); }
  floor.position.y = yMin - 0.6;
  floor.matrixAutoUpdate = false;
  group.add(floor);

  const treeGeo = { 0: treeGeometries(0), 1: treeGeometries(1) };
  // стены гаража — всегда в индексе; ворота — пока секция не поднялась выше крыши машины
  const GAR = { minX: GARAGE.minX, maxX: GARAGE.maxX, minZ: -GARAGE.halfW, maxZ: GARAGE.halfW, gateHalf: GARAGE.doorHalfW, gateH: GARAGE.doorH, wall: 0.4 };
  const gs = garageShapes(GAR);
  for (const b of gs.boxes) statics.add(b);
  statics.add(gs.gate);
  let gateOn = true;
  const T = manifest.tiles;
  const inGrid = (ix, iz) => ix >= T.ix0 && ix < T.ix0 + T.nx && iz >= T.iz0 && iz < T.iz0 + T.nz;

  const cache = new Map();      // key → данные тайла
  const live = new Map();       // key → { group, shapes, lod }
  const flying = new Map();     // key → Promise запроса
  const queue = [];             // [{ key, lod, d }] — ждать сборки
  let lastTile = { ix: NaN, iz: NaN }, quality = false;

  function fetchTile(key) {
    let p = flying.get(key);
    if (p) return p;
    // источник тайлов: генератор из кода (loadTile → данные или null) либо файл выпечки
    const req = loadTile
      ? Promise.resolve().then(() => loadTile(key)).then((j) => ({ ok: j != null, status: j != null ? 200 : 404, json: () => j }))
      : fetch(`${base}/t/${key}.json`);
    p = req.then((r) => {
      if (r.status === 404) return {};                       // пустой тайл
      if (!r.ok) throw new Error(`тайл ${key}: HTTP ${r.status}`);
      return r.json();
    }).then((j) => { cache.set(key, normalizeTile(j)); flying.delete(key); return cache.get(key); })
      .catch((e) => { flying.delete(key); console.warn('Город:', e.message); return null; });
    flying.set(key, p);
    return p;
  }
  function unload(key) {
    const t = live.get(key);
    if (!t) return;
    group.remove(t.group);
    t.group.traverse((o) => { if (o.isMesh && o.geometry && o.geometry !== floor.geometry) o.geometry.dispose(); });
    for (const s of t.shapes) statics.remove(s);
    roads.removeTile(key);
    pave.remove(key);
    live.delete(key);
  }
  function build(key, data2, lod) {
    if (live.has(key)) unload(key);
    roads.addTile(key, data2);
    pave.add(key, data2.pave);
    const shapes = registerStatics(data2, statics, H);
    const tg = buildTileGroup(key.split('_')[0] | 0, key.split('_')[1] | 0, data2, { H, roads, M, treeGeo, lod });
    live.set(key, { group: tg, shapes, lod });
    group.add(tg);
  }

  /** какие тайлы нужны вокруг (x, z) и с какой детализацией */
  function plan(x, z) {
    const f = tileOf(x, z), want = new Map();
    const reach = LOD_R[LOD_R.length - 1] + TILE * 0.75, r = Math.ceil(reach / TILE);
    for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
      const tix = f.ix + dx, tiz = f.iz + dz;
      if (!inGrid(tix, tiz)) continue;
      const d = Math.hypot((tix + 0.5) * TILE - x, (tiz + 0.5) * TILE - z);
      const lod = d <= LOD_R[0] ? 0 : d <= LOD_R[1] ? 1 : d <= LOD_R[2] ? 2 : -1;
      if (lod < 0) continue;
      want.set(tileKey(tix, tiz), { lod, d });
    }
    for (const key of live.keys()) if (!want.has(key)) unload(key);
    queue.length = 0;
    for (const [key, w] of want) {
      const t = live.get(key);
      if (t && t.lod === w.lod) continue;
      if (cache.has(key)) queue.push({ key, lod: w.lod, d: w.d });
      else fetchTile(key).then((dd) => { if (dd && !cache.has(key)) cache.set(key, dd); });
    }
    queue.sort((a, b) => a.d - b.d);
  }

  function update(x, z, eye) {
    const f = tileOf(x, z);
    if (f.ix !== lastTile.ix || f.iz !== lastTile.z) { lastTile = f; plan(x, z); }
    // бюджет: не больше 7 мс на кадр, но хотя бы один тайл, чтобы не копить долг
    const t0 = performance.now();
    let built = 0;
    while (queue.length && (built === 0 || performance.now() - t0 < 7)) {
      const q = queue.shift();
      const dd = cache.get(q.key);
      if (dd) { build(q.key, dd, q.lod); built++; }
    }
    sky.update({ x, z }, eye);
    const needGate = (garage?.api?.clearance ?? 0) < 1.46;
    if (needGate !== gateOn) { gateOn = needGate; if (needGate) statics.add(gs.gate); else statics.remove(gs.gate); }
  }

  /** дождаться тайлов вокруг точки (для тестов и старта) */
  async function loadAround(x, z) {
    plan(x, z);
    await Promise.all([...flying.values()]);
    plan(x, z);
    for (const q of [...queue]) { const dd = cache.get(q.key); if (dd) build(q.key, dd, q.lod); }
    queue.length = 0;
    lastTile = { ix: NaN, iz: NaN };
    return live.size;
  }

  const api = {
    update,
    loadAround,
    setQuality(low) { quality = !!low; sky.setQuality(quality); },
    get tiles() { return live.size; },
    get queued() { return queue.length + flying.size; },
    dispose() { for (const key of [...live.keys()]) unload(key); scene?.remove(group); scene?.remove(sky.sky); },
  };
  return { group, H, roads, statics, ground, sky, manifest, M, name, api, tileGeo: treeGeo, attribution: manifest.attribution || [] };
}

/** Удобный вход: загрузить и собрать */
export async function createCity(o = {}) {
  const data = await loadCityData(o.base || 'assets/city');
  const city = cityFromData(data, { ...o, scene: o.scene, renderer: o.renderer, sky: o.sky, garage: o.garage });
  city.data = data;
  return city;
}
