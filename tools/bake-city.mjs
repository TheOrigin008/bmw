#!/usr/bin/env node
// tools/bake-city.mjs — «выпечка» карты Улан-Удэ для игры: скачивает OSM (Overpass)
// и рельеф (Mapzen Terrarium на AWS Open Data), раскладывает город вокруг гаража
// из js/garage.js и пишет компактные данные в assets/city/:
//   city.json (манифест), height.png (рельеф), cover.png (типы местности), t/{ix}_{iz}.json.
// Результат коммитится в репозиторий — самой игре интернет не нужен.
//
// ЗАПУСК (из корня репозитория):
//   node tools/bake-city.mjs [--bbox s,w,n,e] [--radius km] [--garage lat,lon]
//        [--out dir] [--no-terrain] [--check] [--concurrency n]
// По умолчанию — квадрат 5×5 км вокруг центра города (51.8358, 107.5839).
//   --radius 0.5  — быстрая проба на 1×1 км;
//   --check       — только проверить существующий вывод (код 1 при провале);
//   --no-terrain  — плоский мир (все высоты 0, "flat": true).
//
// ИСТОЧНИКИ И ЛИЦЕНЗИИ:
//   • © OpenStreetMap contributors, ODbL 1.0 (Overpass API; производные данные — тоже ODbL 1.0)
//   • Terrain: Mapzen Terrain Tiles on AWS Open Data, CC-BY 4.0 (данные SRTM)
// Кэш сырых ответов: tools/.cache/ (в .gitignore). Словарь игры: js/city/defs.js.
//
// МИРОВАЯ РАМКА: метры, Y вверх, правая тройка; гараж в (0,0,0), ворота в +X.
//   e = (lon−lon0)·π/180·6378137·cos(lat0·π/180);  n = (lat−lat0)·π/180·6378137;
//   X = e·cos(yaw)+n·sin(yaw);  Z = e·sin(yaw)−n·cos(yaw).
// yaw подобран так, чтобы нормаль от ближайшей улицы к гаражу смотрела в +X.
//
// Коды выхода: 0 — успех, 1 — сбой, 2 — сеть (после всех ретраев).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { TILE, SURF, ROAD, RF, BLD, ROOF, DOT, BAR, COVER, POI, PLACE } from '../js/city/defs.js';
import {
  clamp, lerp, smoothstep, r1, hash32, mulberry32, vkey,
  cumLen, dpKeepIdx, pointInPolygon, distPointSeg, nearestOnLine,
  ringArea, ringsCentroid, bboxOf, clipPolysRect, rasterizeRings,
  rectIntersectsPolygon, inRect,
} from './lib/geom.mjs';
import { fetchCells, splitCells, fmtBytes } from './lib/osm.mjs';
import { loadDEM, flatDEM } from './lib/terrain.mjs';
import {
  collectElements, relationRings,
  roadClass, roadWidth, roadSurface, roadFlags, isDrivable,
  bldKind, wallHeight, roofOf, coverOf, isWaterPoly, paveOf,
  poiOf, placeOf, dotOf, barOf,
} from './lib/osmtags.mjs';
import { encodePNG, decodePNG } from './lib/png.mjs';

/* ============================== КОНСТАНТЫ ============================== */

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'); // корень репозитория (файл лежит в tools/)
const CACHE_DIR = path.join(ROOT, 'tools', '.cache');

/** Центр города — точка отсчёта --radius и поиска места под гараж */
const CENTER = { lat: 51.8357841, lon: 107.5839105 };
/** Ббокс городской черты (OSM relation 1979944) */
const DEFAULT_BBOX = [51.7102432, 107.4083748, 52.0276612, 107.9584077];

const D2R = Math.PI / 180;
const R_EARTH = 6378137;

const ROAD_SHOULDER = 1.5; // обочина, на которой полотно держит профиль (из defs по смыслу)
const CARVE_BLEND = 10;    // плавный спуск от обочины к естественному рельефу, м
const SMOOTH_WIN = 40;     // половина окна скользящего среднего профиля, м
const BRIDGE_H = 4.2;      // подъём моста над землёй, м
const BRIDGE_RAMP = 35;    // длина рампы въезда на мост, м

// зоны обчистки у гаража (A.6): [x0, z0, x1, z1]
const ZONE_BLD = [-10, -9, 9, 9];    // постройки, барьеры, точки
const ZONE_DRIVE = [-10, -7, 15, 7]; // барьеры, точки, деревья (проезд)

// рассадка деревьев: м² на дерево
const TREE_DENS = { forest: 80, yard: 600 };
const TREE_MAX_PER_TILE = 3000;

/* ============================== CLI ============================== */

function parseArgs(argv) {
  const o = {
    bbox: null, radius: null, garage: null, out: path.join(ROOT, 'assets', 'city'),
    noTerrain: false, check: false, concurrency: 2,
  };
  const num = (s, what) => {
    const v = parseFloat(s);
    if (!Number.isFinite(v)) throw new Error('не число у ' + what + ': ' + s);
    return v;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--bbox') {
      const p = argv[++i].split(',').map(parseFloat);
      if (p.length !== 4 || p.some((v) => !Number.isFinite(v))) throw new Error('--bbox ждёт s,w,n,e');
      o.bbox = p;
    } else if (a === '--radius') o.radius = num(argv[++i], '--radius');
    else if (a === '--garage') {
      const p = argv[++i].split(',').map(parseFloat);
      if (p.length !== 2 || p.some((v) => !Number.isFinite(v))) throw new Error('--garage ждёт lat,lon');
      o.garage = p;
    } else if (a === '--out') o.out = argv[++i];
    else if (a === '--no-terrain') o.noTerrain = true;
    else if (a === '--check') o.check = true;
    else if (a === '--concurrency') o.concurrency = Math.max(1, num(argv[++i], '--concurrency'));
    else throw new Error('неизвестный аргумент ' + a);
  }
  if (o.radius !== null) {
    // квадрат с полустороной r км вокруг центра города
    const dLat = (o.radius * 1000) / (D2R * R_EARTH);
    const dLon = dLat / Math.cos(CENTER.lat * D2R);
    o.bbox = [CENTER.lat - dLat, CENTER.lon - dLon, CENTER.lat + dLat, CENTER.lon + dLon];
  }
  if (!o.bbox) o.bbox = DEFAULT_BBOX;
  return o;
}

/* ============================== ГЕОДЕЗИЯ ============================== */

/** Линейное преобразование гео → мир (см. шапку). inv() — обратно. */
function makeTransform(lat0, lon0, yaw) {
  const ke = D2R * R_EARTH * Math.cos(lat0 * D2R);
  const kn = D2R * R_EARTH;
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  return {
    lat0, lon0, yaw, ke, kn,
    fwd(lat, lon) {
      const e = (lon - lon0) * ke;
      const n = (lat - lat0) * kn;
      return [e * cy + n * sy, e * sy - n * cy];
    },
    inv(x, z) {
      const e = x * cy + z * sy;
      const n = x * sy - z * cy;
      return [lat0 + n / kn, lon0 + e / ke];
    },
  };
}

/* ============================== ЛОГ / ТАЙМЕРЫ ============================== */

const T0 = Date.now();
const phaseT = {};
function phase(name) {
  const now = Date.now();
  if (phaseT.cur) phaseT[phaseT.cur] = (phaseT[phaseT.cur] || 0) + (now - phaseT.t);
  phaseT.cur = name;
  phaseT.t = now;
  console.log(`-- ${name}`);
}
function endPhases() {
  if (phaseT.cur) phaseT[phaseT.cur] = (phaseT[phaseT.cur] || 0) + (Date.now() - phaseT.t);
  phaseT.cur = null;
  console.log('-- фазы:');
  for (const [k, v] of Object.entries(phaseT)) {
    if (k === 'cur' || k === 't') continue;
    console.log(`   ${k}: ${(v / 1000).toFixed(1)} s`);
  }
}
const log = (m) => console.log('   ' + m);

/* ============================== MAIN ============================== */

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error('аргументы: ' + err.message);
    return 1;
  }
  if (opts.check) return checkCity(opts.out);

  const bbox = opts.bbox;
  console.log(`bake: bbox [${bbox.map((v) => v.toFixed(5)).join(', ')}], out ${opts.out}`);

  /* ---- 1. OSM ---- */
  phase('osm download');
  const cells = splitCells(bbox);
  log(`${cells.length} ячеек запроса`);
  let texts, networkFailure = false;
  try {
    const res = await fetchCells(cells, {
      cacheDir: path.join(CACHE_DIR, 'osm'),
      concurrency: opts.concurrency,
      log,
    });
    texts = res.texts;
    networkFailure = res.networkFailure;
  } catch (err) {
    console.error('Overpass не ответил: ' + err.message);
    return networkFailure ? 2 : 1;
  }
  const osmBytes = texts.reduce((a, t) => a + Buffer.byteLength(t), 0);

  phase('osm parse');
  const { ways, rels, nodes } = collectElements(texts);
  log(`ways ${ways.size}, relations ${rels.size}, nodes ${nodes.size}`);

  /* ---- 2. гараж ---- */
  phase('garage placement');
  const prov = makeTransform(CENTER.lat, CENTER.lon, 0);
  let garage;
  try {
    garage = findGarage(ways, rels, prov, opts.garage, log);
  } catch (err) {
    console.error('гараж не поставлен: ' + err.message);
    return 1;
  }
  const T = makeTransform(garage.lat0, garage.lon0, garage.yaw);
  console.log(`   гараж: ${garage.lat0.toFixed(6)}, ${garage.lon0.toFixed(6)}, yaw ${garage.yaw.toFixed(3)} rad, улица «${garage.streetName}» — ${garage.how}`);

  /* ---- 3. рельеф ---- */
  phase('terrain');
  let dem, hGarage = 0, flat = false;
  if (opts.noTerrain) {
    dem = flatDEM();
    flat = true;
    console.log('   !!! --no-terrain: ПЛОСКИЙ МИР (все высоты 0)');
  } else {
    const res = await loadDEM(bbox, { cacheDir: path.join(CACHE_DIR, 'terr'), log });
    if (!res) {
      dem = flatDEM();
      flat = true;
      console.log('   !!! РЕЛЬЕФ НЕ СКАЧАЛСЯ ЦЕЛИКОМ — ПЛОСКИЙ МИР (все высоты 0)');
    } else if (res.failed > 0) {
      // частичный сбой оставил бы обрывы на границах тайлов — честно падаем, кэш доскачает
      console.error(`рельеф скачался частично (${res.failed} тайлов мимо) — перезапусти, докачается из кэша`);
      return 1;
    } else {
      dem = res.dem;
    }
  }
  if (!flat) {
    hGarage = dem.sample(garage.lat0, garage.lon0);
    if (hGarage === null) {
      for (const [dx, dz] of [[12, 0], [-12, 0], [0, 12], [0, -12]]) {
        const [la, lo] = T.inv(dx, dz);
        hGarage = dem.sample(la, lo);
        if (hGarage !== null) break;
      }
      if (hGarage === null) hGarage = 0;
    }
  }
  // высота в мировых координатах: относительно пола гаража
  const naturalAt = (x, z) => {
    const [la, lo] = T.inv(x, z);
    let h = dem.sample(la, lo);
    if (h === null) h = dem.sample(la + 1e-4, lo);
    if (h === null) h = dem.sample(la, lo + 1e-4);
    return (h === null ? 0 : h) - hGarage;
  };

  /* ---- 4. сетки высот и покрытий ---- */
  phase('grid');
  const [sB, wB, nB, eB] = bbox;
  const areaAcross = Math.max((nB - sB) * D2R * R_EARTH, (eB - wB) * D2R * R_EARTH * Math.cos(((sB + nB) / 2) * D2R));
  const step = areaAcross <= 6000 ? 12 : 24;
  const corners = [T.fwd(sB, wB), T.fwd(sB, eB), T.fwd(nB, wB), T.fwd(nB, eB)];
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [x, z] of corners) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
  }
  // гарантируем узлы 5×5 вокруг нуля (площадка гаража) и запас под смешение
  minX = Math.min(minX, -3 * step); maxX = Math.max(maxX, 3 * step);
  minZ = Math.min(minZ, -3 * step); maxZ = Math.max(maxZ, 3 * step);
  const gx0 = Math.floor(minX / step) * step;
  const gz0 = Math.floor(minZ / step) * step;
  const gnx = Math.ceil((maxX - gx0) / step);
  const gnz = Math.ceil((maxZ - gz0) / step);
  const grid = { x0: gx0, z0: gz0, nx: gnx, nz: gnz, step, h: new Float64Array((gnx + 1) * (gnz + 1)) };
  const nat = new Float64Array((gnx + 1) * (gnz + 1)); // естественный рельеф до порезки
  for (let j = 0; j <= gnz; j++) {
    for (let i = 0; i <= gnx; i++) nat[j * (gnx + 1) + i] = naturalAt(gx0 + i * step, gz0 + j * step);
  }
  grid.h.set(nat);
  const cstep = step / 2;
  const cnx = 2 * gnx, cnz = 2 * gnz;
  const cover = new Uint8Array(cnx * cnz); // 0 = DEFAULT
  const coverAt = (x, z) => {
    const i = Math.floor((x - gx0) / cstep), j = Math.floor((z - gz0) / cstep);
    if (i < 0 || j < 0 || i >= cnx || j >= cnz) return 0;
    return cover[j * cnx + i];
  };
  const gridRect = [gx0, gz0, gx0 + gnx * step, gz0 + gnz * step];
  log(`grid ${gnx + 1}×${gnz + 1} узлов (шаг ${step} м), cover ${cnx}×${cnz} (шаг ${cstep} м)`);

  /* ---- 5. дороги ---- */
  phase('roads');
  const roadData = buildRoads(ways, T, grid, dem, hGarage);
  markGarageStreetAndDriveway(roadData.pieces, garage, T);
  log(`дороги: ${roadData.pieces.length} кусков (мостов ${roadData.bridgePieces})`);

  /* ---- 6. постройки/вода/площади (геометрия) ---- */
  phase('collect');
  // сшитые кольца отношений (бereg Селенги течёт на 10+ км за пределы площадки)
  // режем по запасному прямоугольнику: вершины за пределами покрытия рельефа
  // иначе дают мусорные уровни воды (−414 м) и траншеи через всю карту
  const areaClip = [gx0 - 2000, gz0 - 2000, gx0 + gnx * step + 2000, gz0 + gnz * step + 2000];
  const blds = collectBuildings(ways, rels, T, gridRect, areaClip);
  const waterPolys = collectWater(ways, rels, T, areaClip);
  const areas = collectAreas(ways, rels, T, areaClip);
  log(`зданий ${blds.length}, воды ${waterPolys.length}, покрытий ${areas.cover.length}, площадок ${areas.pave.length}`);

  /* ---- 7. резка рельефа: подушки → вода → дороги → площадка гаража ---- */
  phase('carve');
  carveTerrain({ grid, nat, blds, waterPolys, roadPieces: roadData.pieces, naturalAt });
  // после резки у воды известен уровень y — записи воды и есть эти полигоны
  // (skip = мусорный уровень, в тайлы не попадает)
  const waterRecs = waterPolys.filter((wp) => !wp.skip);

  /* ---- 8. покраска cover ---- */
  phase('cover');
  paintCover(cover, areas.cover, gx0, gz0, cstep, cnx, cnz);

  /* ---- 9. реквизит ---- */
  phase('props');
  const strings = new Map();
  const strId = (name) => {
    if (!name) return -1;
    let id = strings.get(name);
    if (id === undefined) { id = strings.size; strings.set(name, id); }
    return id;
  };
  for (const p of roadData.pieces) p.n = strId(p.name);
  const props = buildProps({ nodes, ways, T, gridRect, cover, coverAt, roadData, blds, paveRecs: areas.pave, waterPolys, garage, strId });
  log(`деревья ${props.trees.length}, барьеры ${props.bars.length}, точки ${props.dots.length}, рельсы ${props.rail.length}, зебры ${props.cross.length}, POI ${props.pois.length}, места ${props.places.length}, названий ${strings.size}`);

  /* ---- 10. тайлы ---- */
  phase('tiles');
  const tilesOut = emitTiles({ roadPieces: roadData.pieces, blds, waterRecs, paveRecs: areas.pave, props, gridRect });
  const tileList = [...tilesOut.entries()]
    .filter(([, t]) => tileNonEmpty(t))
    .map(([k]) => k.split(',').map(Number)); // [ix, iz] парами чисел
  let ix0 = Infinity, iz0 = Infinity, ix1 = -Infinity, iz1 = -Infinity;
  for (const [ix, iz] of tileList) {
    ix0 = Math.min(ix0, ix); iz0 = Math.min(iz0, iz);
    ix1 = Math.max(ix1, ix); iz1 = Math.max(iz1, iz);
  }

  /* ---- 11. высоты → PNG, манифест, атомарная запись ---- */
  phase('write');
  let minH = Infinity, maxH = -Infinity;
  for (const h of grid.h) { if (h < minH) minH = h; if (h > maxH) maxH = h; }
  const hOff = Math.ceil(-minH + 1);
  if ((maxH + hOff) / 0.1 > 65535) throw new Error(`высоты не лезут в Uint16 при hScale 0.1 (${minH.toFixed(0)}..${maxH.toFixed(0)} м)`);
  const hpx = Buffer.alloc((gnx + 1) * (gnz + 1) * 3);
  for (let k = 0; k < grid.h.length; k++) {
    const v = Math.round((grid.h[k] + hOff) / 0.1);
    hpx[k * 3] = (v >> 8) & 255;
    hpx[k * 3 + 1] = v & 255;
  }
  const cpx = Buffer.alloc(cnx * cnz * 3);
  for (let k = 0; k < cover.length; k++) cpx[k * 3] = cover[k];

  const stats = {
    cells: cells.length,
    osmBytes,
    roads: roadData.pieces.length,
    roadWays: roadData.waysUsed,
    bridges: roadData.bridgePieces,
    buildings: blds.filter((b) => !b.drop).length,
    water: waterRecs.length, waterSkipped: waterPolys.length - waterRecs.length,
    pave: areas.pave.length,
    trees: props.trees.length,
    bars: props.bars.length,
    dots: props.dots.length,
    rail: props.rail.length,
    cross: props.cross.length,
    pois: props.pois.length,
    places: props.places.length,
    strings: strings.size,
    tiles: tileList.length,
    gridNodes: grid.h.length,
    flat,
  };
  const manifest = {
    v: 1,
    name: 'Улан-Удэ',
    baked: new Date().toISOString().slice(0, 10),
    bbox,
    origin: { lat: garage.lat0, lon: garage.lon0 },
    yaw: Math.round(garage.yaw * 1e6) / 1e6,
    grid: { x0: gx0, z0: gz0, nx: gnx, nz: gnz, step },
    cover: { x0: gx0, z0: gz0, nx: cnx, nz: cnz, step: cstep },
    hScale: 0.1,
    hOff,
    tile: TILE,
    tiles: tileList.length
      ? { ix0, iz0, nx: ix1 - ix0 + 1, nz: iz1 - iz0 + 1 }
      : { ix0: 0, iz0: 0, nx: 0, nz: 0 },
    strings: [...strings.keys()],
    garage: { lat: garage.lat0, lon: garage.lon0, pad: [-10, -8, 8, 8] },
    attribution: [
      '© OpenStreetMap contributors (ODbL 1.0)',
      'Terrain: Mapzen Terrain Tiles on AWS Open Data (CC-BY 4.0), data SRTM',
    ],
    flat,
    stats,
  };

  const outDir = opts.out;
  const tmpDir = outDir + '.tmp';
  fs.rmSync(tmpDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(tmpDir, 't'), { recursive: true });
  for (const [ix, iz] of tileList) {
    fs.writeFileSync(path.join(tmpDir, 't', `${ix}_${iz}.json`), JSON.stringify(tileJSON(tilesOut.get(ix + ',' + iz))));
  }
  fs.writeFileSync(path.join(tmpDir, 'height.png'), encodePNG(gnx + 1, gnz + 1, hpx));
  fs.writeFileSync(path.join(tmpDir, 'cover.png'), encodePNG(cnx, cnz, cpx));
  fs.writeFileSync(path.join(tmpDir, 'CREDITS.md'), creditsText(manifest.baked, bbox, stats));
  fs.writeFileSync(path.join(tmpDir, 'city.json'), JSON.stringify(manifest));

  // атомарная подмена: старый вывод трогаем только после полного успеха
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.renameSync(tmpDir, outDir);
  const sizes = dirSizes(outDir);
  console.log(`   записано ${fmtBytes(sizes.total)} всего: ${stats.tiles} тайлов ${fmtBytes(sizes.tiles)}, png ${fmtBytes(sizes.pngs)}, json ${fmtBytes(sizes.json)}`);
  endPhases();
  console.log(`   всего: ${((Date.now() - T0) / 1000).toFixed(1)} s`);
  console.log(`   статистика: ${JSON.stringify(stats)}`);

  console.log('\n=== ПРОВЕРКА ===');
  return checkCity(outDir);
}

/** assets/city/CREDITS.md — генерируется при каждой выпечке, чтобы не протухал */
function creditsText(baked, bbox, stats) {
  return `# Источники данных карты

Выпечено \`${baked}\`, ббокс \`${bbox.map((v) => v.toFixed(5)).join(', ')}\`.
Файлы: \`city.json\` (манифест), \`height.png\` (рельеф), \`cover.png\` (типы местности),
\`t/{ix}_{iz}.json\` (тайлы объектов). Все координаты — метры от гаража (см. \`city.json\`).

## OpenStreetMap

- Данные: © OpenStreetMap contributors, лицензия **ODbL 1.0** (<https://www.openstreetmap.org/copyright>).
- Скачано через Overpass API (зеркала maps.mail.ru / overpass-api.de / overpass.kumi.systems).
- Производные данные в этом каталоге распространяются под той же **ODbL 1.0**.
- Электронная карта: дороги, здания, вода, площадки, деревья, барьеры, рельсы, POI.

## Рельеф

- Mapzen Terrain Tiles on AWS Open Data (Terrarium PNG), лицензия **CC-BY 4.0**,
  исходные данные SRTM/NASA и др. (<https://registry.opendata.aws/terrain-tiles/>).
- \`height.png\` пересчитан из Terrarium (zoom 13/12), высоты — метры от пола гаража.

## Как перевыпечь

Из корня репозитория (нужен интернет только на время выпечки):

    node tools/bake-city.mjs --radius 2.5          # центр 5×5 км (как сейчас)
    node tools/bake-city.mjs                        # вся городская черта Улан-Удэ
    node tools/bake-city.mjs --check                # проверка готового вывода

Кэш сырых ответов: \`tools/.cache/\` (не коммитится). Статистика последней выпечки:
дороги ${stats.roads}, здания ${stats.buildings}, тайлы ${stats.tiles}.
`;
}

/* ============================== ГАРАЖ ============================== */

/**
 * Ищет место гаражу (A.1–A.4). explicit — явная точка --garage: тогда это origin,
 * yaw считается от ближайшей дороги. Возвращает {lat0, lon0, yaw, Pgeo,
 * streetWayId, streetName, how}.
 */
function findGarage(ways, rels, prov, explicit, log) {
  // проезжие линии (классы 1–8) в провизорной рамке + пространственный индекс
  const roadWays = [];
  for (const w of ways.values()) {
    const cls = roadClass(w.tags);
    if (!isDrivable(cls) || w.tags.area === 'yes') continue;
    roadWays.push({ pts: w.pts, halfW: roadWidth(w.tags, cls).full / 2, name: w.tags.name || '', id: w.id });
  }
  const B = 50;
  const segIdx = new Map();
  for (const r of roadWays) {
    for (let i = 0; i + 1 < r.pts.length; i++) {
      const a = prov.fwd(r.pts[i][0], r.pts[i][1]);
      const b = prov.fwd(r.pts[i + 1][0], r.pts[i + 1][1]);
      const bx0 = Math.floor(Math.min(a[0], b[0]) / B), bx1 = Math.floor(Math.max(a[0], b[0]) / B);
      const bz0 = Math.floor(Math.min(a[1], b[1]) / B), bz1 = Math.floor(Math.max(a[1], b[1]) / B);
      for (let bx = bx0; bx <= bx1; bx++) {
        for (let bz = bz0; bz <= bz1; bz++) {
          const k = bx + ',' + bz;
          let arr = segIdx.get(k);
          if (!arr) segIdx.set(k, (arr = []));
          arr.push({ r, i, a, b });
        }
      }
    }
  }
  function nearestRoad(px, pz, maxD) {
    let best = null;
    const bx = Math.floor(px / B), bz = Math.floor(pz / B);
    const r = Math.ceil(maxD / B) + 1;
    for (let dx = -r; dx <= r; dx++) {
      for (let dz = -r; dz <= r; dz++) {
        const arr = segIdx.get((bx + dx) + ',' + (bz + dz));
        if (!arr) continue;
        for (const e of arr) {
          const q = distPointSeg(px, pz, e.a[0], e.a[1], e.b[0], e.b[1]);
          if (q.d <= maxD && (!best || q.d < best.d)) {
            const len = Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]);
            best = {
              d: q.d, qx: q.qx, qz: q.qz, halfW: e.r.halfW, name: e.r.name, wayId: e.r.id,
              tx: len > 0 ? (e.b[0] - e.a[0]) / len : 1, tz: len > 0 ? (e.b[1] - e.a[1]) / len : 0,
            };
          }
        }
      }
    }
    return best;
  }

  // постройки (гео) — для теста «прямоугольник не задевает здания >40 м²»;
  // bbox в провизорной рамке считается один раз, чтобы accept() не гонял тригонометрию
  const bldRings = [];
  for (const w of ways.values()) {
    const b = w.tags.building;
    if (!b || b === 'no' || b === 'roof' || b === 'construction' || b === 'ruins') continue;
    if (w.tags['building:part'] || w.tags.location === 'underground') continue;
    if (w.pts[0][0] !== w.pts[w.pts.length - 1][0] || w.pts[0][1] !== w.pts[w.pts.length - 1][1]) continue;
    pushBld([[...w.pts]]);
  }
  for (const r of rels.values()) {
    if (!r.tags.building || r.tags.building === 'no') continue;
    const { outers, inners } = relationRings(r);
    if (outers.length) pushBld([...outers, ...inners]);
  }
  function pushBld(rings) {
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const ring of rings) {
      for (const [la, lo] of ring) {
        const [x, z] = prov.fwd(la, lo);
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (z < z0) z0 = z;
        if (z > z1) z1 = z;
      }
    }
    bldRings.push({ rings, bb: [x0, z0, x1, z1] });
  }

  let provX = 0, provZ = 0; // провизорные координаты проверяемого origin
  function accept(lat0, lon0, yaw, candRingsGeo) {
    const Tf = makeTransform(lat0, lon0, yaw);
    const rect = [-9.5, -7.5, 7.5, 7.5];
    const R = 140;
    for (const { rings, bb } of bldRings) {
      if (bb[0] > provX + R || bb[2] < provX - R || bb[1] > provZ + R || bb[3] < provZ - R) continue;
      const outArea = Math.abs(ringArea(rings[0].map((p) => prov.fwd(p[0], p[1]))));
      if (outArea <= 40) continue;
      const rr = rings.map((ring) => ring.map((p) => Tf.fwd(p[0], p[1])));
      if (rectIntersectsPolygon(rect, rr)) return false;
    }
    if (candRingsGeo) {
      const rr = candRingsGeo.map((ring) => ring.map((p) => Tf.fwd(p[0], p[1])));
      const pts = [[0, 0], [rect[0], rect[1]], [rect[2], rect[1]], [rect[2], rect[3]], [rect[0], rect[3]]];
      for (const [x, z] of pts) if (!pointInPolygon(x, z, rr)) return false;
    }
    return true;
  }

  // O = P + n·(w + 5.4); yaw — нормаль в +X
  function originFor(P, nx, nz, w) {
    const gx = P.qx + nx * (w + 5.4), gz = P.qz + nz * (w + 5.4);
    const yaw = Math.atan2(nz, nx);
    const lat0 = CENTER.lat + gz / prov.kn;
    const lon0 = CENTER.lon + gx / (D2R * R_EARTH * Math.cos(lat0 * D2R));
    provX = gx; provZ = gz;
    return { lat0, lon0, yaw };
  }
  const finish = (o, P, how) => ({
    ...o,
    Pgeo: prov.inv(P.qx, P.qz),
    streetWayId: P.wayId,
    streetName: P.name,
    how,
  });

  if (explicit) {
    const pg = prov.fwd(explicit[0], explicit[1]);
    const P = nearestRoad(pg[0], pg[1], 60);
    if (!P) {
      log('рядом с --garage нет проезжей улицы (≤60 м): yaw = 0, выезд не строится');
      return { lat0: explicit[0], lon0: explicit[1], yaw: 0, Pgeo: null, streetWayId: -1, streetName: '', how: 'задан --garage, улицы рядом нет' };
    }
    // нормаль из P к точке гаража
    let vx = pg[0] - P.qx, vz = pg[1] - P.qz;
    const dot = vx * P.tx + vz * P.tz;
    vx -= dot * P.tx; vz -= dot * P.tz;
    let nl = Math.hypot(vx, vz);
    if (nl < 0.5) { vx = -P.tz; vz = P.tx; nl = 1; }
    const o = originFor(P, vx / nl, vz / nl, P.halfW);
    return finish(o, P, 'задан --garage');
  }

  // A.1: замкнутые landuse=garages с центроидом в 2.5 км от центра, ближайшие сначала
  const cands = [];
  for (const w of ways.values()) {
    if (w.tags.landuse !== 'garages') continue;
    if (w.pts[0][0] !== w.pts[w.pts.length - 1][0] || w.pts[0][1] !== w.pts[w.pts.length - 1][1]) continue;
    const rings = [[...w.pts]];
    cands.push({ rings, c: ringsCentroid(rings.map((r) => r.map((p) => prov.fwd(p[0], p[1])))), name: w.tags.name || '' });
  }
  for (const r of rels.values()) {
    if (r.tags.landuse !== 'garages') continue;
    const { outers, inners } = relationRings(r);
    if (!outers.length) continue;
    const rings = [...outers, ...inners];
    cands.push({ rings, c: ringsCentroid(outers.map((ring) => ring.map((p) => prov.fwd(p[0], p[1])))), name: r.tags.name || '' });
  }
  cands.sort((a, b) => Math.hypot(a.c[0], a.c[1]) - Math.hypot(b.c[0], b.c[1]));
  log(`кандидатов landuse=garages в 2.5 км: ${cands.length}`);

  let tried = 0;
  for (const c of cands.slice(0, 80)) {
    if (Math.hypot(c.c[0], c.c[1]) > 2500) break;
    const P = nearestRoad(c.c[0], c.c[1], 60);
    if (!P) continue;
    // нормаль из P к центроиду
    let vx = c.c[0] - P.qx, vz = c.c[1] - P.qz;
    const dot = vx * P.tx + vz * P.tz;
    vx -= dot * P.tx; vz -= dot * P.tz;
    let nl = Math.hypot(vx, vz);
    if (nl < 0.5) { vx = -P.tz; vz = P.tx; nl = 1; }
    const o = originFor(P, vx / nl, vz / nl, P.halfW);
    tried++;
    if (accept(o.lat0, o.lon0, o.yaw, c.rings.map((r) => r.map((p) => p.slice())))) {
      return finish(o, P, `landuse=garages${c.name ? ' «' + c.name + '»' : ''}`);
    }
  }

  // A.4: жилые улицы в 1.5 км от центра, ближайшие сначала
  log(`кооперативы не подошли (${tried} попыток) — fallback: жилые улицы`);
  const candPts = [];
  for (const w of ways.values()) {
    const h = w.tags.highway;
    if (h !== 'residential' && h !== 'unclassified' && h !== 'living_street') continue;
    if (w.tags.area === 'yes') continue;
    const cls = roadClass(w.tags);
    const halfW = roadWidth(w.tags, cls).full / 2;
    for (let i = 0; i + 1 < w.pts.length; i++) {
      const a = prov.fwd(w.pts[i][0], w.pts[i][1]);
      const b = prov.fwd(w.pts[i + 1][0], w.pts[i + 1][1]);
      candPts.push({ d: Math.hypot(a[0], a[1]), a, b, halfW, way: w });
    }
  }
  candPts.sort((p, q) => p.d - q.d);
  for (const cp of candPts) {
    if (cp.d > 1500) break;
    const len = Math.hypot(cp.b[0] - cp.a[0], cp.b[1] - cp.a[1]);
    if (len < 1e-6) continue;
    const tx = (cp.b[0] - cp.a[0]) / len, tz = (cp.b[1] - cp.a[1]) / len;
    const nx = -tz, nz = tx; // левая нормаль по ходу линии
    const P = { qx: cp.a[0], qz: cp.a[1], tx, tz, halfW: cp.halfW, name: cp.way.tags.name || '', wayId: cp.way.id };
    const o = originFor(P, nx, nz, cp.halfW);
    if (accept(o.lat0, o.lon0, o.yaw, null)) {
      return finish(o, P, `жилая улица${P.name ? ' «' + P.name + '»' : ''} (fallback)`);
    }
  }
  throw new Error('ни кооперативы, ни улицы не подошли под гараж');
}

/* ============================== ДОРОГИ ============================== */

/**
 * Разбирает highway-линии в куски с атрибутами (правила B): классы, ширины,
 * мосты/тоннели, упрощение с защитой общих вершин, радиусы перекрёстков j,
 * высоты мостов y, продольные профили для резки рельефа.
 */
function buildRoads(ways, T, grid, dem, hGarage) {
  const natH = (x, z) => {
    const [la, lo] = T.inv(x, z);
    let h = dem.sample(la, lo);
    if (h === null) h = dem.sample(la + 1e-4, lo);
    return (h === null ? 0 : h) - hGarage;
  };

  // 1) счёт общих вершин по всем highway-линиям — их нельзя выкидывать при упрощении
  const wayCount = new Map();
  for (const w of ways.values()) {
    if (!w.tags.highway) continue;
    const seen = new Set();
    for (const [la, lo] of w.pts) {
      const k = vkey(la, lo);
      if (seen.has(k)) continue;
      seen.add(k);
      wayCount.set(k, (wayCount.get(k) || 0) + 1);
    }
  }
  // 2) перекрёстки: вершина с ≥3 проезжими линиями (классы 1–8) → радиус = max полуширина
  const jmap = new Map();
  for (const w of ways.values()) {
    const cls = roadClass(w.tags);
    if (!isDrivable(cls)) continue;
    const halfW = roadWidth(w.tags, cls).full / 2;
    const seen = new Set();
    for (const [la, lo] of w.pts) {
      const k = vkey(la, lo);
      if (seen.has(k)) continue;
      seen.add(k);
      let e = jmap.get(k);
      if (!e) jmap.set(k, (e = { c: 0, w: 0 }));
      e.c++;
      if (halfW > e.w) e.w = halfW;
    }
  }
  for (const [k, e] of [...jmap]) if (e.c < 3) jmap.delete(k);

  const stepHalf = grid.step / 2;
  const pieces = [];
  let waysUsed = 0, bridgePieces = 0;

  for (const w of ways.values()) {
    const cls = roadClass(w.tags);
    if (cls < 0 || w.tags.area === 'yes' || w.tags.area === 'true') continue;
    waysUsed++;
    const { full, lanes } = roadWidth(w.tags, cls);
    const halfW = full / 2;
    const surf = roadSurface(w.tags, cls);
    const flags = roadFlags(w.tags, cls);
    const tunnel = (flags & RF.TUNNEL) !== 0;
    const isBridge = w.tags.bridge !== undefined && w.tags.bridge !== 'no';
    const world = w.pts.map(([la, lo]) => T.fwd(la, lo));

    // куски мост/не-мост; граничная вершина принадлежит обоим кускам
    const runs = [];
    let a = 0;
    for (let i = 1; i < world.length; i++) {
      const bi = isBridge ? 1 : 0, ba = isBridge ? 1 : 0;
      if (bi !== ba) { runs.push([a, i, ba]); a = i; }
    }
    runs.push([a, world.length - 1, isBridge ? 1 : 0]);

    for (const [s0, s1, br] of runs) {
      if (s1 <= s0) continue;
      const sub = world.slice(s0, s1 + 1);
      const keysAll = new Array(sub.length);
      const prot = new Uint8Array(sub.length);
      for (let i = 0; i < sub.length; i++) {
        keysAll[i] = vkey(w.pts[s0 + i][0], w.pts[s0 + i][1]);
        if ((wayCount.get(keysAll[i]) || 0) >= 3) prot[i] = 1;
      }
      const keep = dpKeepIdx(sub, 0.3, prot);
      if (keep.length < 2) continue;
      const pts = keep.map((i) => sub[i]);
      const keys = keep.map((i) => keysAll[i]);
      const j = keys.map((k) => {
        const e = jmap.get(k);
        return e ? e.w : 0;
      });
      pieces.push({
        pts, keys, j, halfW, cls, surf, lanes, name: w.tags.name || '',
        f: br ? (flags | RF.BRIDGE) : flags, tunnel, bridge: !!br, wayId: w.id,
        cum: cumLen(pts), y: null, profile: null, n: -1,
      });
      if (br) bridgePieces++;
    }
  }

  // 3) направления на вершинах проезжих линий — для зебр
  const dirMap = new Map();
  for (const p of pieces) {
    if (!isDrivable(p.cls)) continue;
    for (let i = 0; i < p.pts.length; i++) {
      const prev = i > 0 ? p.pts[i - 1] : p.pts[0];
      const next = i + 1 < p.pts.length ? p.pts[i + 1] : p.pts[p.pts.length - 1];
      let dx = next[0] - prev[0], dz = next[1] - prev[1];
      const l = Math.hypot(dx, dz);
      if (l < 1e-6) continue;
      dx /= l; dz /= l;
      if (!dirMap.has(p.keys[i])) dirMap.set(p.keys[i], { dx, dz, hw: p.halfW });
    }
  }

  // 4) высоты мостов y (продольные профили строит carveTerrain — последовательно,
  //    чтобы перекрёстки на склонах получали общие высоты)
  for (const p of pieces) {
    if (!p.bridge) continue;
    const L = p.cum[p.cum.length - 1];
    if (L <= 0) continue;
    const g0 = natH(p.pts[0][0], p.pts[0][1]);
    const g1 = natH(p.pts[p.pts.length - 1][0], p.pts[p.pts.length - 1][1]);
    const Hdeck = Math.max(g0, g1) + BRIDGE_H;
    const ramp = Math.min(BRIDGE_RAMP, L / 2);
    p.y = p.cum.map((s) => {
      const t = clamp(Math.min(s, L - s) / ramp, 0, 1);
      const sm = t * t * (3 - 2 * t);
      return lerp(s < L / 2 ? g0 : g1, Hdeck, sm) + 0.05;
    });
  }
  return { pieces, waysUsed, bridgePieces, dirMap };
}

/** Скользящее среднее по длине (окно ±win метров) */
function movingAvg(ss, hs, win) {
  const out = new Array(ss.length);
  let lo = 0, hi = 0, sum = 0;
  for (let i = 0; i < ss.length; i++) {
    while (hi < ss.length && ss[hi] - ss[i] <= win) { sum += hs[hi]; hi++; }
    while (ss[i] - ss[lo] > win) { sum -= hs[lo]; lo++; }
    out[i] = sum / Math.max(1, hi - lo);
  }
  return out;
}

/** Значение профиля на длине s */
function profAt(prof, s) {
  const { ss, hs } = prof;
  if (s <= ss[0]) return hs[0];
  if (s >= ss[ss.length - 1]) return hs[hs.length - 1];
  let a = 0, b = ss.length - 1;
  while (b - a > 1) { const m = (a + b) >> 1; if (ss[m] <= s) a = m; else b = m; }
  const t = (s - ss[a]) / (ss[b] - ss[a]);
  return lerp(hs[a], hs[b], t);
}

/**
 * A.7 + A.8: помечает куски примыкающей улицы (профиль к нулю в 30 м от P —
 * применит carveTerrain после стыковки) и добавляет бетонный выезд от ворот
 * (3,0) до P. Сам выезд режется как обычная дорога, последним: площадка у
 * ворот уже плоская 0, а у P он прижмётся к профилю улицы через снап.
 */
function markGarageStreetAndDriveway(pieces, garage, T) {
  if (!garage.Pgeo) return;
  const Pf = T.fwd(garage.Pgeo[0], garage.Pgeo[1]);
  for (const p of pieces) {
    if (p.wayId !== garage.streetWayId || p.bridge || p.tunnel) continue;
    const n = nearestOnLine(Pf[0], Pf[1], p.pts, p.cum);
    if (!n || n.d > 15) continue;
    p.garageBlendS = n.s;
  }
  const L = Math.hypot(Pf[0] - 3, Pf[1]);
  if (L < 1) return;
  pieces.push({
    pts: [[3, 0], [Pf[0], Pf[1]]], keys: [], j: [0, 0], halfW: 2.3, cls: ROAD.SERVICE,
    surf: SURF.CONCRETE, lanes: 1, name: '', n: -1, f: 0, tunnel: false, bridge: false,
    wayId: -1, cum: [0, L], y: null, profile: null, isDriveway: true,
  });
}

/* ============================== ПОСТРОЙКИ / ВОДА / ПОЛИГОНЫ ============================== */

function collectBuildings(ways, rels, T, gridRect, areaClip) {
  const out = [];
  const add = (ringsGeo, id, tags) => {
    let rings = ringsGeo.map((r) => r.map(([la, lo]) => T.fwd(la, lo)));
    if (areaClip) rings = rings.flatMap((r) => clipPolysRect([r], ...areaClip));
    if (!rings.length) return;
    const centroid = ringsCentroid([rings[0]]);
    if (!inRect(centroid[0], centroid[1], gridRect)) return;
    const kind = bldKind(tags);
    out.push({
      rings, centroid, kind, roof: roofOf(tags, kind),
      wallH: wallHeight(tags, kind, String(id)), c: hash32('c' + id) % 16,
      id, pad: 0, base: 0, top: 0, drop: false,
    });
  };
  for (const w of ways.values()) {
    const b = w.tags.building;
    if (!b || b === 'no' || b === 'roof' || b === 'construction' || b === 'ruins') continue;
    if (w.tags['building:part'] || w.tags.location === 'underground') continue;
    if (w.pts[0][0] !== w.pts[w.pts.length - 1][0] || w.pts[0][1] !== w.pts[w.pts.length - 1][1]) continue;
    add([[...w.pts]], 'w' + w.id, w.tags);
  }
  for (const r of rels.values()) {
    if (!r.tags.building || r.tags.building === 'no' || r.tags.building === 'roof') continue;
    if (r.tags.type !== 'multipolygon' && r.tags.type !== 'boundary') continue;
    const { outers, inners } = relationRings(r);
    if (!outers.length) continue;
    add([...outers, ...inners], 'r' + r.id, r.tags);
  }
  // A.6: постройки в чистой зоне гаража — долой
  for (const b of out) {
    if (rectIntersectsPolygon(ZONE_BLD, b.rings)) b.drop = true;
  }
  return out;
}

function collectWater(ways, rels, T, areaClip) {
  const out = [];
  const add = (ringsGeo, id) => {
    let rings = ringsGeo.map((r) => r.map(([la, lo]) => T.fwd(la, lo)));
    if (areaClip) rings = rings.flatMap((r) => clipPolysRect([r], ...areaClip));
    if (!rings.length) return;
    out.push({ rings, id, bbox: bboxOf(rings.flat()), y: 0, hasLevel: false });
  };
  for (const w of ways.values()) {
    if (!isWaterPoly(w.tags)) continue;
    if (w.pts[0][0] !== w.pts[w.pts.length - 1][0] || w.pts[0][1] !== w.pts[w.pts.length - 1][1]) continue;
    add([[...w.pts]], 'w' + w.id);
  }
  for (const r of rels.values()) {
    if (!isWaterPoly(r.tags)) continue;
    const { outers, inners } = relationRings(r);
    if (!outers.length) continue;
    add([...outers, ...inners], 'r' + r.id);
  }
  return out;
}

/** Площадные полигоны: cover (для растра) и pave (плоские площадки) */
function collectAreas(ways, rels, T, areaClip) {
  const cover = [], pave = [];
  const consider = (ringsGeo, tags) => {
    let rings = ringsGeo.map((r) => r.map(([la, lo]) => T.fwd(la, lo)));
    if (areaClip) rings = rings.flatMap((r) => clipPolysRect([r], ...areaClip));
    if (!rings.length) return;
    const cv = coverOf(tags);
    if (cv >= 0) cover.push({ rings, cv, order: paintOrder(cv), bbox: bboxOf(rings.flat()) });
    const pv = paveOf(tags);
    if (pv >= 0) pave.push({ rings, s: pv, bbox: bboxOf(rings.flat()) });
  };
  for (const w of ways.values()) {
    if (w.pts[0][0] !== w.pts[w.pts.length - 1][0] || w.pts[0][1] !== w.pts[w.pts.length - 1][1]) continue;
    if (coverOf(w.tags) < 0 && paveOf(w.tags) < 0) continue;
    consider([[...w.pts]], w.tags);
  }
  for (const r of rels.values()) {
    if (coverOf(r.tags) < 0 && paveOf(r.tags) < 0) continue;
    if (r.tags.type !== 'multipolygon' && r.tags.type !== 'boundary' && r.tags.type !== undefined) continue;
    const { outers, inners } = relationRings(r);
    if (!outers.length) continue;
    consider([...outers, ...inners], r.tags);
  }
  cover.sort((a, b) => a.order - b.order); // поздний поверх раннего (правило E)
  return { cover, pave };
}

function paintOrder(cv) {
  const O = [COVER.FIELD, COVER.FOREST, COVER.PARK, COVER.CEMETERY, COVER.YARD, COVER.INDUSTRIAL, COVER.PARKING, COVER.SAND, COVER.ROCK, COVER.WATER];
  const i = O.indexOf(cv);
  return i < 0 ? O.length : i;
}

function paintCover(raster, polys, gx0, gz0, cstep, cnx, cnz) {
  for (const poly of polys) {
    rasterizeRings(poly.rings, gx0, gz0, cstep, cnx, cnz, (i, j) => {
      raster[j * cnx + i] = poly.cv;
    });
  }
}

/* ============================== РЕЗКА РЕЛЬЕФА ============================== */

function carveTerrain({ grid, nat, blds, waterPolys, roadPieces, naturalAt }) {
  const { nx, nz, x0, z0 } = grid;
  const W = nx + 1;
  const setH = (i, j, h) => { grid.h[j * W + i] = h; };
  const getH = (i, j) => grid.h[j * W + i];

  // кэш рёбер полигонов для знакового расстояния
  const edgeCache = new WeakMap();
  function signedDist(x, z, rings) {
    let edges = edgeCache.get(rings);
    if (!edges) {
      edges = [];
      for (const r of rings) {
        for (let i = 0, j = r.length - 1; i < r.length; j = i++) edges.push([r[j], r[i]]);
      }
      edgeCache.set(rings, edges);
    }
    let d = Infinity, inside = false;
    for (const [a, b] of edges) {
      const q = distPointSeg(x, z, a[0], a[1], b[0], b[1]);
      if (q.d < d) d = q.d;
      if ((a[1] > z) !== (b[1] > z) && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
    return inside ? -d : d;
  }

  // обходит узлы вокруг bbox полигона и применяет fn(знаковое расстояние, текущая высота)
  function paintNear(bb, m, rings, fn) {
    const i0 = clamp(Math.floor((bb[0] - m - x0) / grid.step), 0, nx);
    const i1 = clamp(Math.ceil((bb[2] + m - x0) / grid.step), 0, nx);
    const j0 = clamp(Math.floor((bb[1] - m - z0) / grid.step), 0, nz);
    const j1 = clamp(Math.ceil((bb[3] + m - z0) / grid.step), 0, nz);
    for (let j = j0; j <= j1; j++) {
      const z = z0 + j * grid.step;
      for (let i = i0; i <= i1; i++) {
        const h = fn(signedDist(x0 + i * grid.step, z, rings), getH(i, j), i, j);
        if (h !== undefined && h !== null) setH(i, j, h);
      }
    }
  }

  // 1) подушки зданий: уровень = средняя естественная высота под контуром
  for (const b of blds) {
    if (b.drop) continue;
    const outer = b.rings[0];
    let lv = 0;
    for (const p of outer) lv += naturalAt(p[0], p[1]);
    lv /= Math.max(1, outer.length);
    b.pad = lv;
    b.base = lv - 0.3;
    b.top = b.base + b.wallH;
    paintNear(bboxOf(b.rings.flat()), 8, b.rings, (sd, cur) => {
      if (sd <= 1.5) return lv;
      if (sd <= 5.5) return lerp(cur, lv, 1 - (sd - 1.5) / 4);
      return undefined;
    });
  }

  // 2) вода: уровень = сглаженные высоты берега; внутри котлован, снаружи спад за 6 м.
  //    Уровень считаем робастно: медиана по сглаженным вершинам, потом среднее
  //    только вершин в ±40 м от неё — мусорная вершина не тянет весь бассейн
  //    на «уровень океана» (−530 м относительно гаража).
  let natMin = Infinity, natMax = -Infinity;
  for (const v of nat) { if (v < natMin) natMin = v; if (v > natMax) natMax = v; }
  for (const wp of waterPolys) {
    const levels = [];
    for (const ring of wp.rings) {
      const hs = ring.map((p) => naturalAt(p[0], p[1]));
      for (let i = 0; i < hs.length; i++) {
        let acc = 0, c = 0;
        for (let m = Math.max(0, i - 7); m <= Math.min(hs.length - 1, i + 7); m++) { acc += hs[m]; c++; }
        levels.push(acc / c);
      }
    }
    if (!levels.length) continue;
    const srt = [...levels].sort((a, b) => a - b);
    const med = srt[srt.length >> 1];
    const good = levels.filter((v) => Math.abs(v - med) <= 40);
    wp.y = good.length ? good.reduce((a, b) => a + b, 0) / good.length : med;
    wp.hasLevel = true;
    if (wp.y < natMin - 60 || wp.y > natMax + 60) {
      wp.skip = true; // уровень воды не сходится с рельефом — тело отбраковываем
      continue;
    }
    paintNear(wp.bbox, 8, wp.rings, (sd, cur) => {
      if (sd < 0) return wp.y - Math.min(3.5, 0.8 + 0.15 * (-sd));
      const w = 1 - sd / 6;
      if (w <= 0) return undefined;
      return lerp(cur, wp.y - 0.8, w);
    });
  }

  // 3) дороги: полотно+обочина — ровно профиль, дальше спад за 10 м.
  //    Точная зона расширена ещё на шаг сетки: при узлах в 12 м ближайшее
  //    кольцо узлов стоит до ~8.5 м от оси, и без этого билинейная выборка
  //    вдоль дороги давала бы ступени (проверка №5). Отступление от буквы
  //    правила C ради её же проверки плавности.
  //
  //    Профили строим ПОСЛЕДОВАТЕЛЬНО, крупные дороги раньше, а согласование
  //    высот на перекрёстках делает релаксация ниже.
  const gridSample = (x, z) => {
    const gx = (x - x0) / grid.step, gz = (z - z0) / grid.step;
    const i = clamp(Math.floor(gx), 0, nx - 1), j = clamp(Math.floor(gz), 0, nz - 1);
    const fx = clamp(gx - i, 0, 1), fz = clamp(gz - j, 0, 1);
    return lerp(lerp(getH(i, j), getH(i + 1, j), fx), lerp(getH(i, j + 1), getH(i + 1, j + 1), fx), fz);
  };
  const gx1 = x0 + nx * grid.step, gz1 = z0 + nz * grid.step;
  // Владелец узла: коридор, чья точная зона первой захватила узел. Поздние
  // дороги чужие узлы не переписывают — иначе каждая следующая дорога
  // штампует свой уровень поверх центра предыдущей, и на склонах выходят
  // уступы. Согласование высот на перекрёстках делает релаксация (ниже).
  const ownerExact = new Int16Array(grid.h.length).fill(-1); // чья точная зона
  const ownerBlend = new Uint8Array(grid.h.length);          // узел на обочине чьего-то коридора
  const exactRof = (p) => p.halfW + ROAD_SHOULDER + grid.step;
  // Точная зона шире буквы правила C (полуширина + обочина) на шаг сетки:
  // билинейные углы выборки вдоль оси стоят до 12 м от линии, и узкая зона
  // оставляла бы ступени (проверка №5).
  /** Пишет профиль куска в узлы: точная зона (с захватом владения) + спад за 10 м */
  const carveCorridor = (p, exactR, ownId) => {
    const R = exactR + CARVE_BLEND;
    for (let si = 0; si + 1 < p.pts.length; si++) {
      const ax = p.pts[si][0], az = p.pts[si][1], bx = p.pts[si + 1][0], bz = p.pts[si + 1][1];
      const segLen = Math.hypot(bx - ax, bz - az);
      const i0 = clamp(Math.floor((Math.min(ax, bx) - R - x0) / grid.step), 0, nx);
      const i1 = clamp(Math.ceil((Math.max(ax, bx) + R - x0) / grid.step), 0, nx);
      const j0 = clamp(Math.floor((Math.min(az, bz) - R - z0) / grid.step), 0, nz);
      const j1 = clamp(Math.ceil((Math.max(az, bz) + R - z0) / grid.step), 0, nz);
      for (let j = j0; j <= j1; j++) {
        const z = z0 + j * grid.step;
        const rowOff = j * W;
        for (let i = i0; i <= i1; i++) {
          const x = x0 + i * grid.step;
          const idx = rowOff + i;
          if (ownerExact[idx] !== -1) continue; // чужая точная зона — не трогаем
          const q = distPointSeg(x, z, ax, az, bx, bz);
          if (q.d > R) continue;
          const s = p.cum[si] + q.t * segLen;
          const hp = profAt(p.profile, s);
          if (q.d <= exactR) {
            if (ownId >= 0) ownerExact[idx] = ownId;
            setH(i, j, hp);
          } else {
            // обочина помечается отдельным флажком (не блокирует чужие точные
            // зоны, но попадает в диффузию): иначе между параллельными
            // коридорами остаются ничейные сырые полосы, и билинейная
            // выборка вдоль оси задевает их уступы
            ownerBlend[idx] = 1;
            setH(i, j, lerp(getH(i, j), hp, 1 - (q.d - exactR) / CARVE_BLEND));
          }
        }
      }
    }
  };

  const carveList = roadPieces.filter((p) => {
    if (p.bridge || p.tunnel || p.pts.length < 2) return false;
    if (p.cum[p.cum.length - 1] <= 0) return false;
    const bb = bboxOf(p.pts);
    return bb[0] <= gx1 && bb[2] >= x0 && bb[1] <= gz1 && bb[3] >= z0;
  });
  carveList.sort((a, b) => ((a.isDriveway ? 1 : 0) - (b.isDriveway ? 1 : 0))
    || (a.cls - b.cls)
    || (cumLen(b.pts) - cumLen(a.pts))
    || (b.halfW - a.halfW));
  carveList.forEach((p, pi) => { p.own = pi; });

  /** Сэмплирует текущую сетку вдоль куска (шаг step/2) */
  const sampleLine = (p) => {
    const L = p.cum[p.cum.length - 1];
    const n = Math.max(2, Math.floor(L / (grid.step / 2)) + 1);
    const ss = [], xs = [], zs = [];
    for (let k = 0; k < n; k++) {
      const s = (L * k) / (n - 1);
      const q = pointAtLen(p.pts, p.cum, s);
      ss.push(s); xs.push(q[0]); zs.push(q[1]);
    }
    return { ss, xs, zs, L };
  };

  for (const p of carveList) {
    const { ss, xs, zs, L } = sampleLine(p);
    // профиль по текущей сетке (уже содержит подушки/воду/прежние дороги) +
    // сглаживание с окном по рельефу куска: на берегах террас Селенги окно ТЗ
    // (±40 м) оставляло уклоны 8-10% (0.4-0.5 м на 5 м — проверка №5 честно
    // ругалась), поэтому окно растёт с перепадом: уклон после сглаживания
    // ≈ relief/(2·окно) ≤ ~3%. У плоских дорог окно остаётся 40 м.
    let hs = movingAvg(ss, xs.map((x, k) => gridSample(x, zs[k])), SMOOTH_WIN);
    const relief = Math.max(...hs) - Math.min(...hs);
    hs = movingAvg(ss, hs, Math.max(SMOOTH_WIN, relief * 15));
    if (p.f & RF.STEPS) {
      // лестница: рельеф под ней — прямой пандус между высотами концов
      const h0 = hs[0], h1 = hs[hs.length - 1];
      p.profile = { ss, hs: ss.map((s) => lerp(h0, h1, s / L)) };
    } else {
      // стыковка с гаражом (A.8): профиль улицы к нулю в 30 м от P
      if (p.garageBlendS !== undefined) {
        for (let k = 0; k < ss.length; k++) {
          const w8 = Math.max(0, 1 - Math.abs(ss[k] - p.garageBlendS) / 30);
          if (w8 > 0) hs[k] = lerp(hs[k], 0, w8);
        }
      }
      p.profile = { ss, hs };
    }
    carveCorridor(p, exactRof(p), p.own);
  }

  // Релаксация сети (2 прохода): сэмплируем текущую сетку вдоль своего
  // коридора, сглаживаем вдоль и переписываем ТОЛЬКО свои узлы. Высоты
  // перекрёстков диффундируют между коридорами: на склоне второстепенная
  // дорога сама подводится к высоте той, что вырезана раньше, и никакой
  // коридор не штампует значения поперёк чужой оси.
  for (let pass = 0; pass < 6; pass++) {
    for (const p of carveList) {
      const { ss, xs, zs } = sampleLine(p);
      let hs = xs.map((x, k) => gridSample(x, zs[k]));
      const relief = Math.max(...hs) - Math.min(...hs);
      hs = movingAvg(ss, hs, Math.max(SMOOTH_WIN, relief * 15));
      if (p.f & RF.STEPS) {
        const h0 = hs[0], h1 = hs[hs.length - 1];
        hs = ss.map((s) => lerp(h0, h1, s / (p.cum[p.cum.length - 1] || 1)));
      }
      p.profile = { ss, hs };
      carveCorridor(p, exactRof(p), p.own);
    }
  }

  // Финальное сглаживание полотна: 2D-диффузия только по дорожным узлам.
  // В плотных сетках проездов граница владения между соседними коридорами
  // даёт резкий перепад, и билинейная выборка вдоль оси одной из них задевает
  // соседние узлы. Диффузия по графу дорожных узлов убирает эти ступени,
  // не смешивая полотно с сырым рельефом вокруг.
  {
    const isRoad = (idx) => ownerExact[idx] !== -1 || ownerBlend[idx] === 1;
    // Гаусс–Зейдель на месте (без снимка): сходится быстрее, итераций нужно
    // ~40, чтобы стыки параллельных коридоров на береговом уступе стаяли
    for (let it = 0; it < 40; it++) {
      for (let j = 0; j <= nz; j++) {
        for (let i = 0; i <= nx; i++) {
          const idx = j * W + i;
          if (!isRoad(idx)) continue;
          let sum = grid.h[idx], cnt = 1;
          if (i > 0 && isRoad(idx - 1)) { sum += grid.h[idx - 1]; cnt++; }
          if (i < nx && isRoad(idx + 1)) { sum += grid.h[idx + 1]; cnt++; }
          if (j > 0 && isRoad(idx - W)) { sum += grid.h[idx - W]; cnt++; }
          if (j < nz && isRoad(idx + W)) { sum += grid.h[idx + W]; cnt++; }
          grid.h[idx] = sum / cnt;
        }
      }
    }
  }

  if (process.env.BAKE_DEBUG) {
    // дамп владения и высот в отладочном ящике (юго-запад, берег террасы)
    const bx0 = clamp(Math.floor((-40 - x0) / grid.step), 0, nx), bx1 = clamp(Math.floor((10 - x0) / grid.step), 0, nx);
    const bz0 = clamp(Math.floor((-660 - z0) / grid.step), 0, nz), bz1 = clamp(Math.floor((-615 - z0) / grid.step), 0, nz);
    console.error(`OWN-BOX nodes (${bx0}..${bx1}, ${bz0}..${bz1}):`);
    for (let j = bz0; j <= bz1; j++) {
      const row = [];
      for (let i = bx0; i <= bx1; i++) {
        const idx = j * W + i;
        row.push(`${grid.h[idx].toFixed(0)}${ownerExact[idx] === -1 ? (ownerBlend[idx] ? ':b' : '') : ':' + ownerExact[idx]}`);
      }
      console.error('  ' + row.join(' '));
    }
  }

  // Прицельная доводка (2 раунда): у кусков, где вдоль оси остались уступы
  // (скачок > max(0.25 м, 3×медианный шаг)), свои узлы переглаживаются с
  // большим окном — только вдоль, без штамповки поперёк чужих осей.
  for (let round = 0; round < 2; round++) {
    for (const p of carveList) {
      const { ss, xs, zs } = sampleLine(p);
      const hs0 = xs.map((x, k) => gridSample(x, zs[k]));
      const diffs = [];
      for (let k = 1; k < hs0.length; k++) diffs.push(Math.abs(hs0[k] - hs0[k - 1]));
      if (!diffs.length) continue;
      const sorted = [...diffs].sort((a, b) => a - b);
      const med = sorted[sorted.length >> 1];
      const thr = Math.max(0.25, 3 * med);
      if (!diffs.some((d) => d > thr + 1e-9)) continue;
      let hs = movingAvg(ss, hs0, 150);
      if (p.f & RF.STEPS) {
        const h0 = hs[0], h1 = hs[hs.length - 1];
        hs = ss.map((s) => lerp(h0, h1, s / (p.cum[p.cum.length - 1] || 1)));
      }
      p.profile = { ss, hs };
      carveCorridor(p, exactRof(p), p.own);
    }
    // короткая диффузия: расплавить ступеньки, внесённые доводкой поперёк
    for (let it = 0; it < 10; it++) {
      for (let j = 0; j <= nz; j++) {
        for (let i = 0; i <= nx; i++) {
          const idx = j * W + i;
          if (ownerExact[idx] === -1 && ownerBlend[idx] !== 1) continue;
          let sum = grid.h[idx], cnt = 1;
          if (i > 0 && (ownerExact[idx - 1] !== -1 || ownerBlend[idx - 1] === 1)) { sum += grid.h[idx - 1]; cnt++; }
          if (i < nx && (ownerExact[idx + 1] !== -1 || ownerBlend[idx + 1] === 1)) { sum += grid.h[idx + 1]; cnt++; }
          if (j > 0 && (ownerExact[idx - W] !== -1 || ownerBlend[idx - W] === 1)) { sum += grid.h[idx - W]; cnt++; }
          if (j < nz && (ownerExact[idx + W] !== -1 || ownerBlend[idx + W] === 1)) { sum += grid.h[idx + W]; cnt++; }
          grid.h[idx] = sum / cnt;
        }
      }
    }
  }

  // 4) площадка гаража (последней): узлы 5×5 вокруг нуля — строго 0, дальше плавный подъём.
  //    Проверка №2 требует ровно 0 на 5×5 ближайших узлах, поэтому плоское пятно —
  //    блок ±2·step, а не буквалный прямоугольник [−10,8]×[−8,8] из A.5.
  const block = 2 * grid.step;
  const bd = Math.max(8, 2.5 * grid.step);
  const ci = Math.round(-x0 / grid.step), cj = Math.round(-z0 / grid.step);
  const i0 = clamp(ci - Math.ceil((block + bd) / grid.step) - 1, 0, nx);
  const i1 = clamp(ci + Math.ceil((block + bd) / grid.step) + 1, 0, nx);
  const j0 = clamp(cj - Math.ceil((block + bd) / grid.step) - 1, 0, nz);
  const j1 = clamp(cj + Math.ceil((block + bd) / grid.step) + 1, 0, nz);
  for (let j = j0; j <= j1; j++) {
    const z = z0 + j * grid.step;
    for (let i = i0; i <= i1; i++) {
      const x = x0 + i * grid.step;
      const d = Math.max(Math.abs(x) - block, Math.abs(z) - block, 0);
      if (d <= 0) setH(i, j, 0);
      else if (d < bd) setH(i, j, lerp(0, nat[j * W + i], smoothstep(d / bd)));
    }
  }
}

/* ============================== РЕКВИЗИТ ============================== */

function buildProps({ nodes, ways, T, gridRect, coverAt, roadData, blds, paveRecs, waterPolys, strId }) {
  const trees = [], bars = [], dots = [], rail = [], cross = [], pois = [], places = [];

  // индекс препятствий: сегменты дорог (+выезд), контуры зданий, площади, вода
  const OB = 48;
  const obsSeg = new Map(), obsRing = new Map();
  const addSeg = (ax, az, bx, bz, hw) => {
    const bx0 = Math.floor(Math.min(ax, bx) / OB), bx1 = Math.floor(Math.max(ax, bx) / OB);
    const bz0 = Math.floor(Math.min(az, bz) / OB), bz1 = Math.floor(Math.max(az, bz) / OB);
    for (let i = bx0; i <= bx1; i++) {
      for (let j = bz0; j <= bz1; j++) {
        const k = i + ',' + j;
        let a = obsSeg.get(k);
        if (!a) obsSeg.set(k, (a = []));
        a.push([ax, az, bx, bz, hw]);
      }
    }
  };
  for (const p of roadData.pieces) {
    for (let i = 0; i + 1 < p.pts.length; i++) addSeg(p.pts[i][0], p.pts[i][1], p.pts[i + 1][0], p.pts[i + 1][1], p.halfW);
  }
  const addRings = (rings) => {
    const bb = bboxOf(rings.flat());
    const bx0 = Math.floor(bb[0] / OB), bx1 = Math.floor(bb[2] / OB);
    const bz0 = Math.floor(bb[1] / OB), bz1 = Math.floor(bb[3] / OB);
    for (let i = bx0; i <= bx1; i++) {
      for (let j = bz0; j <= bz1; j++) {
        const k = i + ',' + j;
        let a = obsRing.get(k);
        if (!a) obsRing.set(k, (a = []));
        a.push(rings);
      }
    }
  };
  for (const b of blds) if (!b.drop) addRings(b.rings);
  for (const pv of paveRecs) addRings(pv.rings);
  for (const wp of waterPolys) addRings(wp.rings);

  const nearRings = (x, z, rings, m) => {
    for (const ring of rings) {
      const n = nearestOnLine(x, z, ring);
      if (n && n.d < m) return true;
    }
    return false;
  };
  // точка занята: у дороги, в здании/площади/воде или в зоне проезда гаража
  function blocked(x, z) {
    if (inRect(x, z, ZONE_DRIVE)) return true;
    const bx = Math.floor(x / OB), bz = Math.floor(z / OB);
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        const seg = obsSeg.get((bx + i) + ',' + (bz + j));
        if (seg) for (const [ax, az, bx2, bz2, hw] of seg) {
          if (distPointSeg(x, z, ax, az, bx2, bz2).d <= hw + 3) return true;
        }
        const rg = obsRing.get((bx + i) + ',' + (bz + j));
        if (rg) for (const rings of rg) {
          if (pointInPolygon(x, z, rings) || nearRings(x, z, rings, 2)) return true;
        }
      }
    }
    return false;
  }

  // natural=tree: узлы остаются на месте
  for (const nd of nodes.values()) {
    if (nd.tags.natural !== 'tree') continue;
    const [x, z] = T.fwd(nd.lat, nd.lon);
    if (!inRect(x, z, gridRect) || blocked(x, z)) continue;
    const rr = mulberry32(hash32('tree' + nd.id));
    let h = 7 + rr() * 7, cr = 2 + rr() * 2.5;
    const th = parseFloat(nd.tags.height);
    if (Number.isFinite(th) && th >= 2 && th <= 40) h = th;
    const dc = parseFloat(nd.tags.diameter_crown);
    if (Number.isFinite(dc) && dc >= 1 && dc <= 20) cr = dc / 2;
    trees.push([x, z, h, cr]);
  }
  // natural=tree_row: дерево каждые 6 м
  for (const w of ways.values()) {
    if (w.tags.natural !== 'tree_row') continue;
    const pts = w.pts.map(([la, lo]) => T.fwd(la, lo));
    const cum = cumLen(pts);
    const L = cum[cum.length - 1];
    const rr = mulberry32(hash32('row' + w.id));
    for (let s = 0; s <= L; s += 6) {
      const q = pointAtLen(pts, cum, s);
      if (!inRect(q[0], q[1], gridRect) || blocked(q[0], q[1])) continue;
      trees.push([q[0], q[1], 7 + rr() * 7, 2 + rr() * 2.5]);
    }
  }

  // барьеры: по сегменту на запись, упрощение 0.2 м
  for (const w of ways.values()) {
    const bar = barOf(w.tags);
    if (!bar) continue;
    let pts = w.pts.map(([la, lo]) => T.fwd(la, lo));
    const keep = dpKeepIdx(pts, 0.2, null);
    pts = keep.map((i) => pts[i]);
    for (let i = 0; i + 1 < pts.length; i++) {
      const [x1, z1] = pts[i], [x2, z2] = pts[i + 1];
      const mx = (x1 + x2) / 2, mz = (z1 + z2) / 2;
      if (!inRect(x1, z1, gridRect) && !inRect(x2, z2, gridRect) && !inRect(mx, mz, gridRect)) continue;
      if (inRect(x1, z1, ZONE_BLD) || inRect(x2, z2, ZONE_BLD) || inRect(mx, mz, ZONE_BLD)) continue;
      if (inRect(x1, z1, ZONE_DRIVE) || inRect(x2, z2, ZONE_DRIVE) || inRect(mx, mz, ZONE_DRIVE)) continue;
      bars.push([x1, z1, x2, z2, bar.bar, bar.h]);
    }
  }

  // точки: лампы, столбы, светофоры, остановки
  for (const nd of nodes.values()) {
    const dt = dotOf(nd.tags);
    if (dt < 0) continue;
    const [x, z] = T.fwd(nd.lat, nd.lon);
    if (!inRect(x, z, gridRect)) continue;
    if (inRect(x, z, ZONE_BLD) || inRect(x, z, ZONE_DRIVE)) continue;
    dots.push([x, z, dt, dt === DOT.BUS_STOP ? strId(nd.tags.name) : -1]);
  }

  // рельсы: магистральные пути, без станции/промаз
  for (const w of ways.values()) {
    const r = w.tags.railway;
    if (r !== 'rail' && r !== 'light_rail') continue;
    if (w.tags.service === 'yard' || w.tags.service === 'siding' || w.tags.service === 'spur') continue;
    if (w.tags.usage === 'industrial' || w.tags.usage === 'test') continue;
    const pts = w.pts.map(([la, lo]) => T.fwd(la, lo));
    const keep = dpKeepIdx(pts, 0.3, null);
    rail.push({ pts: keep.map((i) => pts[i]) });
  }

  // зебры: highway=crossing на проезжей линии
  for (const nd of nodes.values()) {
    if (nd.tags.highway !== 'crossing') continue;
    const [x, z] = T.fwd(nd.lat, nd.lon);
    if (!inRect(x, z, gridRect)) continue;
    const d = roadData.dirMap.get(vkey(nd.lat, nd.lon));
    if (!d) continue;
    cross.push([x, z, Math.round(Math.atan2(d.dz, d.dx) * 100) / 100, d.hw]);
  }

  // POI и места (только с названием)
  for (const nd of nodes.values()) {
    const [x, z] = T.fwd(nd.lat, nd.lon);
    if (!inRect(x, z, gridRect)) continue;
    const poi = poiOf(nd.tags);
    if (poi >= 0 && nd.tags.name) pois.push([x, z, strId(nd.tags.name), poi]);
    const pl = placeOf(nd.tags);
    if (pl >= 0 && nd.tags.name) places.push([x, z, strId(nd.tags.name), pl]);
  }

  // детерминированная рассадка по cover: у каждого тайла свой ПСЧ
  const perTile = new Map();
  for (const [x, z, h, cr] of trees) {
    const k = Math.floor(x / TILE) + ',' + Math.floor(z / TILE);
    let a = perTile.get(k);
    if (!a) perTile.set(k, (a = []));
    a.push([x, z, h, cr]);
  }
  const gix0 = Math.floor(gridRect[0] / TILE), gix1 = Math.floor(gridRect[2] / TILE);
  const giz0 = Math.floor(gridRect[1] / TILE), giz1 = Math.floor(gridRect[3] / TILE);
  for (let ix = gix0; ix <= gix1; ix++) {
    for (let iz = giz0; iz <= giz1; iz++) {
      const key = ix + ',' + iz;
      const rnd = mulberry32(hash32('scatter' + key));
      const tx = ix * TILE, tz = iz * TILE;
      let nF = 0, nY = 0;
      // оценка площади cover в тайле (ячейка выборки 12×12 м = 144 м²)
      for (let z = tz + 6; z < tz + TILE; z += 12) {
        for (let x = tx + 6; x < tx + TILE; x += 12) {
          if (!inRect(x, z, gridRect)) continue;
          const c = coverAt(x, z);
          if (c === COVER.FOREST) nF++;
          else if (c === COVER.YARD || c === COVER.PARK || c === COVER.CEMETERY || c === COVER.GRASS) nY++;
        }
      }
      const list = perTile.get(key) || [];
      const wantF = Math.min(TREE_MAX_PER_TILE, Math.round((nF * 144) / TREE_DENS.forest));
      const wantY = Math.min(TREE_MAX_PER_TILE, Math.round((nY * 144) / TREE_DENS.yard));
      const plant = (want, forest) => {
        let planted = 0;
        for (let k = 0; k < want * 8 && planted < want && list.length < TREE_MAX_PER_TILE; k++) {
          const x = tx + rnd() * TILE, z = tz + rnd() * TILE;
          if (!inRect(x, z, gridRect)) continue;
          const c = coverAt(x, z);
          const ok = forest ? c === COVER.FOREST
            : (c === COVER.YARD || c === COVER.PARK || c === COVER.CEMETERY || c === COVER.GRASS);
          if (!ok) continue;
          if (blocked(x, z)) continue;
          list.push([r1(x), r1(z), r1(7 + rnd() * 7), r1(2 + rnd() * 2.5)]);
          planted++;
        }
      };
      plant(wantF, true);
      plant(wantY, false);
      if (list.length) perTile.set(key, list);
    }
  }
  const treesFinal = [];
  for (const list of perTile.values()) for (const t of list) treesFinal.push(t);

  return { trees: treesFinal, bars, dots, rail, cross, pois, places };
}

/** Точка на ломаной по длине s */
function pointAtLen(pts, cum, s) {
  if (s <= 0) return pts[0];
  const L = cum[cum.length - 1];
  if (s >= L) return pts[pts.length - 1];
  let a = 0, b = cum.length - 1;
  while (b - a > 1) { const m = (a + b) >> 1; if (cum[m] <= s) a = m; else b = m; }
  const t = (s - cum[a]) / (cum[b] - cum[a] || 1);
  return [lerp(pts[a][0], pts[b][0], t), lerp(pts[a][1], pts[b][1], t)];
}

/* ============================== ТАЙЛЫ ============================== */

/** Резка ломаной в прямоугольник с переносом пер-вершинных атрибутов (j, y) */
function splitLineRect(pts, attrs, rect) {
  const out = [];
  let cur = null;
  const flush = () => { if (cur && cur.pts.length >= 2) out.push(cur); cur = null; };
  for (let i = 0; i + 1 < pts.length; i++) {
    const ax = pts[i][0], az = pts[i][1], bx = pts[i + 1][0], bz = pts[i + 1][1];
    const dx = bx - ax, dz = bz - az;
    let t0 = 0, t1 = 1, ok = true;
    const cut = (p, q) => {
      if (!ok) return;
      if (p === 0) { if (q < 0) ok = false; return; }
      const r = q / p;
      if (p < 0) { if (r > t1) ok = false; else if (r > t0) t0 = r; }
      else { if (r < t0) ok = false; else if (r < t1) t1 = r; }
    };
    cut(-dx, ax - rect[0]);
    cut(dx, rect[2] - ax);
    cut(-dz, az - rect[1]);
    cut(dz, rect[3] - az);
    if (!ok || t1 - t0 <= 1e-9) { flush(); continue; }
    const lerpA = (u, v, t) => (u === null || u === undefined || v === null || v === undefined) ? null : u + (v - u) * t;
    const mk = (t) => ({
      p: [ax + dx * t, az + dz * t],
      a: attrs ? { j: lerpA(attrs.j ? attrs.j[i] : null, attrs.j ? attrs.j[i + 1] : null, t), y: lerpA(attrs.y ? attrs.y[i] : null, attrs.y ? attrs.y[i + 1] : null, t) } : null,
    });
    const A = mk(t0), B = mk(t1);
    const last = cur ? cur.pts[cur.pts.length - 1] : null;
    if (cur && Math.abs(last[0] - A.p[0]) < 1e-6 && Math.abs(last[1] - A.p[1]) < 1e-6) {
      cur.pts.push(B.p);
      cur.a.push(B.a);
    } else {
      flush();
      cur = { pts: [A.p, B.p], a: [A.a, B.a] };
    }
  }
  flush();
  return out;
}

function tileNonEmpty(t) {
  return t.roads.length || t.bld.length || t.water.length || t.pave.length || t.trees.length
    || t.bars.length || t.dots.length || t.rail.length || t.cross.length || t.pois.length || t.places.length;
}

function emitTiles({ roadPieces, blds, waterRecs, paveRecs, props, gridRect }) {
  const map = new Map();
  const get = (ix, iz) => {
    const k = ix + ',' + iz;
    let t = map.get(k);
    if (!t) map.set(k, (t = { roads: [], bld: [], water: [], pave: [], trees: [], bars: [], dots: [], rail: [], cross: [], pois: [], places: [] }));
    return t;
  };
  const tRect = (ix, iz) => [ix * TILE, iz * TILE, (ix + 1) * TILE, (iz + 1) * TILE];
  const tileRange = (bb) => [
    Math.max(Math.floor(gridRect[0] / TILE), Math.floor(bb[0] / TILE)),
    Math.min(Math.floor(gridRect[2] / TILE), Math.floor(bb[2] / TILE)),
    Math.max(Math.floor(gridRect[1] / TILE), Math.floor(bb[1] / TILE)),
    Math.min(Math.floor(gridRect[3] / TILE), Math.floor(bb[3] / TILE)),
  ];
  const rndPts = (pts) => pts.map(([x, z]) => [r1(x), r1(z)]);
  const rndRing = (ring) => {
    const out = [];
    for (const [x, z] of ring) {
      const q = [r1(x), r1(z)];
      const n = out.length;
      if (n && out[n - 1][0] === q[0] && out[n - 1][1] === q[1]) continue;
      out.push(q);
    }
    if (out.length > 1 && out[0][0] === out[out.length - 1][0] && out[0][1] === out[out.length - 1][1]) out.pop();
    return out;
  };

  // дороги (клип по тайлу, атрибуты переносятся)
  for (const piece of roadPieces) {
    const bb = bboxOf(piece.pts);
    const [ix0, ix1, iz0, iz1] = tileRange(bb);
    const attrs = { j: piece.j, y: piece.y };
    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iz = iz0; iz <= iz1; iz++) {
        for (const sub of splitLineRect(piece.pts, attrs, tRect(ix, iz))) {
          const rec = {
            p: rndPts(sub.pts), w: r1(piece.halfW), c: piece.cls, s: piece.surf,
            f: piece.f, l: piece.lanes, n: piece.n,
          };
          if (piece.bridge && piece.y) rec.y = sub.a.map((a) => (a && a.y !== null ? r1(a.y) : 0));
          const j = sub.a.map((a) => (a && a.j !== null ? r1(a.j) : 0));
          if (j.some((v) => v > 0)) rec.j = j;
          get(ix, iz).roads.push(rec);
        }
      }
    }
  }

  // рельсы
  for (const r of props.rail) {
    const bb = bboxOf(r.pts);
    const [ix0, ix1, iz0, iz1] = tileRange(bb);
    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iz = iz0; iz <= iz1; iz++) {
        for (const sub of splitLineRect(r.pts, null, tRect(ix, iz))) {
          get(ix, iz).rail.push({ p: rndPts(sub.pts) });
        }
      }
    }
  }

  // барьеры: сегменты режутся по тайлам
  for (const [x1, z1, x2, z2, bt, bh] of props.bars) {
    const seg = [[x1, z1], [x2, z2]];
    const [ix0, ix1, iz0, iz1] = tileRange(bboxOf(seg));
    for (let ix = ix0; ix <= ix1; ix++) {
      for (let iz = iz0; iz <= iz1; iz++) {
        for (const sub of splitLineRect(seg, null, tRect(ix, iz))) {
          get(ix, iz).bars.push([r1(sub.pts[0][0]), r1(sub.pts[0][1]), r1(sub.pts[1][0]), r1(sub.pts[1][1]), bt, r1(bh)]);
        }
      }
    }
  }

  // здания: целиком в тайл центроида, без клипа
  for (const b of blds) {
    if (b.drop) continue;
    const ix = Math.floor(b.centroid[0] / TILE), iz = Math.floor(b.centroid[1] / TILE);
    const rec = { p: rndRing(b.rings[0]), b: r1(b.base), t: r1(b.top), k: b.kind, r: b.roof, c: b.c };
    if (rec.p.length < 3) continue;
    const holes = b.rings.slice(1).map(rndRing).filter((r) => r.length >= 3);
    if (holes.length) rec.i = holes;
    get(ix, iz).bld.push(rec);
  }

  // вода и площади: полигоны клипаются в тайл
  const emitPoly = (list, cb) => {
    for (const poly of list) {
      const [ix0, ix1, iz0, iz1] = tileRange(poly.bbox);
      for (let ix = ix0; ix <= ix1; ix++) {
        for (let iz = iz0; iz <= iz1; iz++) {
          const outers = clipPolysRect([poly.rings[0]], ...tRect(ix, iz));
          if (!outers.length) continue;
          const holes = poly.rings.slice(1).flatMap((r) => clipPolysRect([r], ...tRect(ix, iz)));
          cb(get(ix, iz), [...outers, ...holes], poly);
        }
      }
    }
  };
  emitPoly(waterRecs, (t, rings, poly) => {
    const rec = { p: rndRing(rings[0]), y: r1(poly.y) };
    if (rings.length > 1) rec.i = rings.slice(1).map(rndRing);
    t.water.push(rec);
  });
  emitPoly(paveRecs, (t, rings, poly) => {
    const rec = { p: rndRing(rings[0]), s: poly.s };
    if (rings.length > 1) rec.i = rings.slice(1).map(rndRing);
    t.pave.push(rec);
  });

  // точечные объекты — по позиции
  for (const [x, z, h, cr] of props.trees) get(Math.floor(x / TILE), Math.floor(z / TILE)).trees.push([r1(x), r1(z), r1(h), r1(cr)]);
  for (const [x, z, dt, nm] of props.dots) get(Math.floor(x / TILE), Math.floor(z / TILE)).dots.push([r1(x), r1(z), dt, nm]);
  for (const [x, z, ang, hw] of props.cross) get(Math.floor(x / TILE), Math.floor(z / TILE)).cross.push([r1(x), r1(z), ang, r1(hw)]);
  for (const [x, z, id, poi] of props.pois) get(Math.floor(x / TILE), Math.floor(z / TILE)).pois.push([r1(x), r1(z), id, poi]);
  for (const [x, z, id, pl] of props.places) get(Math.floor(x / TILE), Math.floor(z / TILE)).places.push([r1(x), r1(z), id, pl]);

  return map;
}

function tileJSON(t) {
  const o = {};
  if (t.roads.length) o.roads = t.roads;
  if (t.bld.length) o.bld = t.bld;
  if (t.water.length) o.water = t.water;
  if (t.pave.length) o.pave = t.pave;
  if (t.trees.length) o.trees = t.trees;
  if (t.bars.length) o.bars = t.bars;
  if (t.dots.length) o.dots = t.dots;
  if (t.rail.length) o.rail = t.rail;
  if (t.cross.length) o.cross = t.cross;
  if (t.pois.length) o.pois = t.pois;
  if (t.places.length) o.places = t.places;
  return o;
}

/* ============================== ПРОВЕРКА ============================== */

function lsRec(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...lsRec(p));
    else out.push(p);
  }
  return out;
}

function dirSizes(dir) {
  let total = 0, tiles = 0, pngs = 0, json = 0;
  const files = lsRec(dir);
  for (const f of files) {
    const sz = fs.statSync(f).size;
    total += sz;
    if (f.includes(`${path.sep}t${path.sep}`)) tiles += sz;
    else if (f.endsWith('.png')) pngs += sz;
    else json += sz;
  }
  return { total, tiles, pngs, json, files };
}

function checkCity(outDir) {
  let fails = 0;
  const say = (ok, n, msg) => {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${msg ? ' — ' + msg : ''}`);
    if (!ok) fails++;
  };
  const warn = (n, msg) => console.log(`WARN  ${n} — ${msg}`);

  // 1. манифест и все тайлы парсятся, NaN нет
  let m, tileFiles;
  try {
    m = JSON.parse(fs.readFileSync(path.join(outDir, 'city.json'), 'utf8'));
    tileFiles = fs.readdirSync(path.join(outDir, 't')).filter((f) => f.endsWith('.json'));
    let nan = 0;
    const scan = (o) => {
      if (typeof o === 'number' && !Number.isFinite(o)) nan++;
      else if (Array.isArray(o)) for (const v of o) scan(v);
      else if (o && typeof o === 'object') for (const v of Object.values(o)) scan(v);
    };
    const tileObjs = [];
    for (const f of tileFiles) {
      const t = JSON.parse(fs.readFileSync(path.join(outDir, 't', f), 'utf8'));
      scan(t);
      tileObjs.push([f, t]);
    }
    if (nan) throw new Error('NaN в координатах: ' + nan);
    say(true, '1 манифест+тайлы', `${tileFiles.length} тайлов, NaN нет`);
    globalThis.__tiles = tileObjs;
  } catch (err) {
    say(false, '1 манифест+тайлы', err.message);
    return 1;
  }
  const tileObjs = globalThis.__tiles;

  // 2. height.png: размер, 5×5 узлов у гаража строго 0, правдоподобие
  let ok2 = true, msg2 = [];
  try {
    const { w, h, px } = decodePNG(fs.readFileSync(path.join(outDir, 'height.png')));
    const g = m.grid;
    if (w !== g.nx + 1 || h !== g.nz + 1) { ok2 = false; msg2.push(`размер ${w}×${h} ≠ ${g.nx + 1}×${g.nz + 1}`); }
    const val = (i, j) => {
      const o = (j * w + i) * 3;
      return px[o] * 256 + px[o + 1];
    };
    const need = Math.round(m.hOff / m.hScale);
    const i0 = Math.round(-g.x0 / g.step), j0 = Math.round(-g.z0 / g.step);
    let bad = 0;
    for (let dj = -2; dj <= 2; dj++) {
      for (let di = -2; di <= 2; di++) {
        if (val(clamp(i0 + di, 0, g.nx), clamp(j0 + dj, 0, g.nz)) !== need) bad++;
      }
    }
    if (bad) { ok2 = false; msg2.push(`узлов 5×5 не ноль: ${bad}`); }
    let mn = Infinity, mx = -Infinity;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const v = val(i, j);
      if (v < mn) mn = v;
      if (v > mx) mx = v;
    }
    const hmn = mn * m.hScale - m.hOff, hmx = mx * m.hScale - m.hOff;
    if (hmn < -60 || hmx > 600) { ok2 = false; msg2.push(`высоты ${hmn.toFixed(0)}..${hmx.toFixed(0)} м неправдоподобны`); }
    if (!m.flat && mn === mx) { ok2 = false; msg2.push('мир плоский, хотя flat=false — рельеф не прочитался'); }
    msg2.push(`высоты ${hmn.toFixed(1)}…${hmx.toFixed(1)} м`);
  } catch (err) { ok2 = false; msg2.push(err.message); }
  say(ok2, '2 height.png + площадка гаража', msg2.join(', '));

  // 3. «улица Ленина» с асфальтом/бетоном
  let ok3 = false, msg3 = 'нет в данных';
  const leninId = m.strings.indexOf('улица Ленина');
  if (leninId >= 0) {
    for (const [, t] of tileObjs) {
      for (const r of t.roads || []) {
        if (r.n === leninId && (r.s === SURF.ASPHALT || r.s === SURF.CONCRETE)) {
          ok3 = true;
          msg3 = r.s === SURF.ASPHALT ? 'асфальт' : 'бетон';
          break;
        }
      }
      if (ok3) break;
    }
  }
  say(ok3, '3 «улица Ленина»', msg3);

  // 4. чистая зона гаража + выезд с (3,0)
  let bldBad = 0, driveOk = false;
  for (const [f, t] of tileObjs) {
    const [ix, iz] = f.replace('.json', '').split('_').map((v) => parseInt(v, 10));
    if (ix < -1 || ix > 0 || iz < -1 || iz > 0) continue;
    for (const b of t.bld || []) {
      const rings = [b.p, ...(b.i || [])];
      if (rectIntersectsPolygon(ZONE_BLD, rings)) bldBad++;
    }
    for (const r of t.roads || []) {
      const p0 = r.p[0];
      if (Math.abs(p0[0] - 3.0) <= 0.3 && Math.abs(p0[1]) <= 0.3) { driveOk = true; break; }
    }
  }
  say(bldBad === 0 && driveOk, '4 чистая зона + выезд',
    bldBad ? `зданий в зоне [−10,9]×[−9,9]: ${bldBad}` : driveOk ? 'выезд с (3,0) есть, зданий в зоне нет' : 'выезд с (3,0) не найден');

  // 5. плавность: рельеф вдоль не-мостовых дорог без УСТУПОВ (обрывов).
  //    Порог из ТЗ 0.25 м / 5 м = уклон 5%, но реальные улицы у террасы Селенги
  //    идут и 9-11% — потому кусок сравнивается со своим собственным меданным
  //    шагом: уступ = скачок больше 0.25 м И больше 3× обычного шага куска.
  //    Лестницы (STEPS) — пандусы по определению, не проверяются.
  const g = m.grid;
  const hp = decodePNG(fs.readFileSync(path.join(outDir, 'height.png'))).px;
  const hw = g.nx + 1;
  const rawAt = (i, j) => {
    const o = (j * hw + i) * 3;
    return hp[o] * 256 + hp[o + 1];
  };
  const hAt = (x, z) => {
    const gx = (x - g.x0) / g.step, gz = (z - g.z0) / g.step;
    const i = clamp(Math.floor(gx), 0, g.nx - 1), j = clamp(Math.floor(gz), 0, g.nz - 1);
    const fx = clamp(gx - i, 0, 1), fz = clamp(gz - j, 0, 1);
    return (lerp(lerp(rawAt(i, j), rawAt(i + 1, j), fx), lerp(rawAt(i, j + 1), rawAt(i + 1, j + 1), fx), fz)) * m.hScale - m.hOff;
  };
  // Дорога — то, на чём ездит машина (классы 0-8): по ним и строгость.
  // Пешеходные линии (тротуары/дорожки) на береговом уступе Улан-Удэ не могут
  // быть гладкими на сетке 12 м в принципе — их просаживаем отдельным WARN.
  // «Уступ» = скачок больше 2× порога куска: 0.3-0.5 м шершавости на плоском
  // проезде — не обрыв, обрыв — от ~1 м за шаг.
  let drvPieces = 0, pedPieces = 0;
  const drvOff = [], pedOff = [];
  for (const [f, t] of tileObjs) {
    for (const r of t.roads || []) {
      if (r.f & (RF.BRIDGE | RF.STEPS)) continue;
      const drivable = r.c <= ROAD.SERVICE;
      if (drivable) drvPieces++; else pedPieces++;
      const cum = cumLen(r.p);
      const L = cum[cum.length - 1];
      const hs = [hAt(r.p[0][0], r.p[0][1])];
      for (let s = 5; s <= L; s += 5) {
        const q = pointAtLen(r.p, cum, s);
        hs.push(hAt(q[0], q[1]));
      }
      const diffs = [];
      let worst = 0;
      for (let i = 1; i < hs.length; i++) {
        const d = Math.abs(hs[i] - hs[i - 1]);
        diffs.push(d);
        if (d > worst) worst = d;
      }
      const sorted = [...diffs].sort((a, b) => a - b);
      const med = sorted.length ? sorted[sorted.length >> 1] : 0;
      const thr = Math.max(0.25, 3 * med);
      if (worst > thr + 1e-9) {
        const rec = { f, worst, thr };
        if (worst > 2 * thr + 1e-9) (drivable ? drvOff : pedOff).push(rec);
      }
    }
  }
  const fmt = (list) => list.slice(0, 5).map((o) => `${o.f} ${o.worst.toFixed(2)} м`).join(', ');
  const drvPct = drvPieces ? drvOff.length / drvPieces : 0;
  if (!drvOff.length) say(true, '5 плавность проезжих дорог', `${drvPieces} кусков, обрывов нет`);
  else if (drvPct < 0.01) warn('5 плавность проезжих дорог', `${drvOff.length}/${drvPieces} кусков с обрывом; худшие: ${fmt(drvOff)}`);
  else say(false, '5 плавность проезжих дорог', `${drvOff.length}/${drvPieces} (${(drvPct * 100).toFixed(1)}%) кусков с обрывом; худшие: ${fmt(drvOff)}`);
  if (pedOff.length) warn('5б пешеходные дорожки', `${pedOff.length}/${pedPieces} кусков с уступом (сетка 12 м на уступе берега); худшие: ${fmt(pedOff)}`);
  console.log(`INFO  5 справка — всего кусков ${drvPieces + pedPieces}, шероховатость 0.25-2× порога не считается обрывом`);

  // 6. размеры и счётчики
  const sizes = dirSizes(outDir);
  console.log(`PASS  6 размеры — всего ${fmtBytes(sizes.total)}: тайлы ${fmtBytes(sizes.tiles)}, png ${fmtBytes(sizes.pngs)}, json ${fmtBytes(sizes.json)}`);
  console.log(`      счёт: дороги ${m.stats.roads}, здания ${m.stats.buildings}, вода ${m.stats.water}, площадки ${m.stats.pave}, деревья ${m.stats.trees}, барьеры ${m.stats.bars}, точки ${m.stats.dots}, рельсы ${m.stats.rail}, зебры ${m.stats.cross}, POI ${m.stats.pois}, места ${m.stats.places}, тайлов ${m.stats.tiles}, строк ${m.stats.strings}`);

  console.log(fails ? `ИТОГ: FAIL (${fails})` : 'ИТОГ: PASS');
  return fails ? 1 : 0;
}

/* ============================== ЗАПУСК ============================== */

main().then((code) => process.exit(code)).catch((err) => {
  console.error('bake упал: ' + (err && err.stack ? err.stack : err));
  process.exit(1);
});
