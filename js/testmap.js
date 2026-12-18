// js/testmap.js — временная тестовая карта 1×1 км: наш гараж в деревне, главная улица с разметкой
// и тротуарами, боковые улицы, дома с дворами и заборами, лес, пруд, а за краем — луга и холмы с лесом.
//
// Всё генерируется кодом при старте (без сети и файлов) в том же формате, что и тайлы карты из
// js/city/defs.js, поэтому рисуется и «физичит» городским рантаймом: те же дороги, дома, деревья,
// столкновения и миникарта. Terrain — аналитическая функция hills(x, z): дорога просто следует рельефу.
//
// ЕДИНИЦЫ: метры. Гараж в (0, 0, 0), ворота смотрят в +X, главная улица идёт вдоль Z в 16 м от гаража.
import { TILE, ROAD, RF, SURF, BLD, ROOF, BAR, DOT, COVER } from './city/defs.js';
import { createHeightfield } from './city/heightfield.js';
import { cityFromData } from './city/index.js';
import { mulberry32, smoothstep } from './util.js';

export const MAP = {
  half: 500,        // играбельный квадрат: x, z ∈ [−500, 500]
  gridHalf: 1500,   // сетка рельефа: ±1500 м (холмы-кулисы вокруг)
  step: 12,
  mainX: 16,        // ось главной улицы
};
/** пруд: центр и полуоси эллипса */
const POND = { x: 130, z: 300, rx: 46, rz: 34 };

/** пологие холмы; первые 40 м от гаража — плоская поляна, дальше рельеф набирает высоту плавно */
function hills(x, z) {
  const r = Math.hypot(x, z);
  return (4.0 * Math.sin(x * 0.0042 + 1.3) * Math.cos(z * 0.0037)
    + 1.5 * Math.sin(x * 0.0091 + z * 0.0063 + 0.7)
    + 0.6 * Math.sin(z * 0.017 - x * 0.011)) * smoothstep((r - 40) / 300);
}
/** уровень берегов пруда: холмы в центре пруда (без чаши) */
const POND_LEVEL = hills(POND.x, POND.z);

/** рельеф: пологие холмы + плоский берег и чаша пруда + крутые холмы за краем карты */
function natural(x, z) {
  let h = hills(x, z);
  const pd = ((x - POND.x) / POND.rx) ** 2 + ((z - POND.z) / POND.rz) ** 2;
  if (pd < 2.6) {
    // берег выравниваем под один уровень, внутри — чаша глубиной до 2.6 м
    h = h + (POND_LEVEL - h) * smoothstep((2.4 - pd) / 1.4);
    if (pd < 1) h -= 2.6 * (1 - pd);
  }
  const e = Math.max(Math.abs(x), Math.abs(z));
  if (e > 520) {
    const k = smoothstep(Math.min(1, (e - 520) / 800));
    h += k * k * (70 + 28 * Math.sin(x * 0.0034 + 0.4) * Math.cos(z * 0.0031) + 14 * Math.sin(x * 0.009 + z * 0.012));
  }
  return h;
}

/** Высота земли в точке (та же функция, что в сетке) — для тестов */
export const terrainAt = natural;

const distSeg = (px, pz, ax, az, bx, bz) => {
  const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1e-9;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / L2));
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
};

/**
 * Собрать карту. o: { scene, renderer, sky, garage } — как cityFromData.
 * Возвращает объект города (см. js/city/index.js) с полем roadsList — описания улиц для тестов.
 */
export function createTestMap(o = {}) {
  const rnd = mulberry32(20261218);
  const strings = [];
  const S = (s) => { strings.push(s); return strings.length - 1; };
  const NAME = {
    main: S('Главная улица'), school: S('Школьная улица'), field: S('Полевая улица'), forest: S('Лесная улица'),
    river: S('Заречная улица'), drive: S('Гаражный проезд'), track: S('Грунтовка в лес'), lake: S('Озёрная дорога'),
  };

  /* ---------------- рельеф и покрытие ---------------- */
  const G = { x0: -MAP.gridHalf, z0: -MAP.gridHalf, nx: (2 * MAP.gridHalf) / MAP.step, nz: (2 * MAP.gridHalf) / MAP.step, step: MAP.step };
  const C = { x0: -MAP.gridHalf, z0: -MAP.gridHalf, nx: (2 * MAP.gridHalf) / 6, nz: (2 * MAP.gridHalf) / 6, step: 6 };
  const manifest = {
    v: 1, name: 'Тестовая карта', baked: 'codegen', grid: G, cover: C, hScale: 0.1, hOff: 0, tile: TILE,
    tiles: { ix0: -3, iz0: -3, nx: 6, nz: 6 }, strings, attribution: [], flat: false, garage: { pad: [-12, -10, 10, 10] },
  };
  const H = createHeightfield();
  H.setup(manifest);
  for (let j = 0; j <= G.nz; j++) for (let i = 0; i <= G.nx; i++) H.h[j * (G.nx + 1) + i] = natural(G.x0 + i * G.step, G.z0 + j * G.step);
  const pondY = POND_LEVEL - 0.4;   // уровень воды: на 40 см ниже берега

  /* ---------------- улицы ---------------- */
  const X = MAP.mainX;
  const R = [];   // кусочки дорог: { p, w, c, s, f, l, n, j }
  const junctions = [];   // [x, z, r]
  function road(name, cls, w, lanes, surf, flags, pts) {
    const r = { p: pts.map((q) => [q[0], q[1]]), w, c: cls, s: surf, f: flags, l: lanes, n: name, j: pts.map(() => 0) };
    R.push(r);
    return r;
  }
  function junction(x, z, rad) {
    junctions.push([x, z, rad]);
    for (const r of R) {
      const i = r.p.findIndex((q) => Math.abs(q[0] - x) < 0.01 && Math.abs(q[1] - z) < 0.01);
      if (i >= 0) r.j[i] = Math.max(r.j[i], rad);
    }
  }
  // на перекрёстках у улиц общие вершины — по ним рвутся полотно и тротуары, а дыру закрывает диск перекрёстка
  const SW = RF.SIDEWALK_L | RF.SIDEWALK_R;
  road(NAME.main, ROAD.SECONDARY, 4.5, 2, SURF.ASPHALT, SW, [[X, -500], [X, -260], [X, 0], [X, 140], [X, 500]]);
  road(NAME.school, ROAD.RESIDENTIAL, 3.5, 2, SURF.ASPHALT, SW, [[-470, 140], [-200, 140], [X, 140], [230, 140], [470, 140]]);
  road(NAME.field, ROAD.RESIDENTIAL, 3.0, 2, SURF.ASPHALT, 0, [[-470, -260], [-200, -260], [X, -260], [230, -260], [470, -260]]);
  road(NAME.forest, ROAD.RESIDENTIAL, 3.0, 2, SURF.ASPHALT, 0, [[-200, -260], [-200, 140]]);
  road(NAME.river, ROAD.RESIDENTIAL, 3.0, 2, SURF.ASPHALT, 0, [[230, -260], [230, 140]]);
  road(NAME.drive, ROAD.SERVICE, 2.8, 1, SURF.ASPHALT, RF.ONEWAY, [[4, 0], [X, 0]]);        // выезд из гаража
  road(NAME.track, ROAD.TRACK, 2.0, 1, SURF.DIRT, 0, [[-200, -260], [-300, -300], [-380, -380], [-470, -440]]);
  road(NAME.lake, ROAD.RESIDENTIAL, 3.0, 2, SURF.ASPHALT, 0, [[230, 140], [330, 220], [300, 330], [380, 420], [470, 400]]);
  junction(X, 0, 6); junction(X, 140, 8); junction(X, -260, 8);
  junction(-200, 140, 7); junction(230, 140, 7); junction(-200, -260, 7); junction(230, -260, 7);

  /** расстояние от точки до края ближайшей дороги (отрицательное — на дороге) */
  function roadDist(x, z) {
    let best = Infinity;
    for (const r of R) for (let i = 0; i + 1 < r.p.length; i++) best = Math.min(best, distSeg(x, z, r.p[i][0], r.p[i][1], r.p[i + 1][0], r.p[i + 1][1]) - r.w);
    return best;
  }

  /* ---------------- тайлы ---------------- */
  const tiles = new Map();
  function T(x, z) {
    const ix = Math.floor(x / TILE), iz = Math.floor(z / TILE);
    if (ix < -3 || ix > 2 || iz < -3 || iz > 2) return null;
    const key = ix + '_' + iz;
    let t = tiles.get(key);
    if (!t) tiles.set(key, t = { roads: [], bld: [], trees: [], bars: [], dots: [], cross: [], pois: [], rail: [] });
    return t;
  }

  /* ---------------- дома ---------------- */
  const rects = [];   // занятые прямоугольники с отступом (для проверки пересечений)
  const overlaps = (x0, z0, x1, z1, pad) => rects.some((q) => x0 - pad < q.x1 && x1 + pad > q.x0 && z0 - pad < q.z1 && z1 + pad > q.z0);
  const nearJunction = (x, z, r) => junctions.some((j) => Math.hypot(j[0] - x, j[1] - z) < j[2] + r);
  const inPond = (x, z, pad) => ((x - POND.x) / (POND.rx + pad)) ** 2 + ((z - POND.z) / (POND.rz + pad)) ** 2 < 1;
  const inGarageYard = (x, z) => Math.abs(x) < 30 && Math.abs(z) < 26;

  /** дом len×dep (по локальным осям), центр (x, z), поворот yaw */
  function building(x, z, len, dep, yaw, k, levels, color, gable) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const P = (lx, lz) => [x + lx * c + lz * s, z - lx * s + lz * c];
    const ring = [P(-len / 2, -dep / 2), P(len / 2, -dep / 2), P(len / 2, dep / 2), P(-len / 2, dep / 2)];
    let base = Infinity;
    for (const q of ring) base = Math.min(base, H.at(q[0], q[1]));
    base -= 0.6;
    const t = T(x, z);
    if (!t) return false;
    t.bld.push({ p: ring, b: base, t: base + 0.6 + levels * 2.9, k, r: gable ? ROOF.GABLE : ROOF.FLAT, c: color });
    rects.push({ x0: Math.min(...ring.map((q) => q[0])), z0: Math.min(...ring.map((q) => q[1])), x1: Math.max(...ring.map((q) => q[0])), z1: Math.max(...ring.map((q) => q[1])) });
    return true;
  }
  /** штакетник у дома: только рисунок, машина проезжает насквозь (7-е поле 0 — без столкновений) */
  function fence(x1, z1, x2, z2, h = 1.1) {
    const t = T((x1 + x2) / 2, (z1 + z2) / 2);
    if (t) t.bars.push([x1, z1, x2, z2, BAR.FENCE, h, 0]);
  }

  /**
   * Ряд домов вдоль улицы. axis 'z': улица идёт вдоль Z на x = at; side +1 — дома справа (+X), −1 — слева.
   * edge — полуширина улицы вместе с тротуаром (до линии забора +1.5 м).
   */
  function houses(axis, at, from, to, side, edge, o = {}) {
    let s = from + rnd() * 8;
    while (s < to - 14) {
      const len = 10 + rnd() * 6, dep = 9 + rnd() * 4, gap = 7 + rnd() * 9;
      const off = edge + 1.5 + 3 + rnd() * 5 + dep / 2;
      const c = at + side * off, mid = s + len / 2;
      const x = axis === 'z' ? c : mid, z = axis === 'z' ? mid : c;
      const L = axis === 'z' ? dep : len, D = axis === 'z' ? len : dep;   // размеры по X и Z
      const x0 = x - L / 2, x1 = x + L / 2, z0 = z - D / 2, z1 = z + D / 2;
      s += len + gap;
      const skip = nearJunction(x0, z0, 12) || nearJunction(x1, z0, 12) || nearJunction(x0, z1, 12) || nearJunction(x1, z1, 12)
        || inGarageYard(x0, z0) || inGarageYard(x1, z1) || inGarageYard(x, z)
        || inPond(x, z, 16) || overlaps(x0, z0, x1, z1, 5);
      if (skip) continue;
      const town = o.levels ? o.levels() : 1 + (rnd() < 0.25 ? 1 : 0);
      const block = o.block && o.block(mid) && rnd() < 0.35;
      const ok = building(x, z, L, D, 0, block ? BLD.BLOCK : BLD.HOUSE, block ? 3 + Math.floor(rnd() * 2) : town, Math.floor(rnd() * 16), !block);
      if (!ok) continue;
      if (o.fence && !block) {
        // забор по улице с калиткой посередине
        const f = at + side * (edge + 1.5);
        const a = s - len - gap + 1, b = s - gap - 1;           // вдоль улицы
        const g0 = mid - 2, g1 = mid + 2;
        if (axis === 'z') { fence(f, a, f, g0); fence(f, g1, f, b); }
        else { fence(a, f, g0, f); fence(g1, f, b, f); }
      }
    }
  }
  const E_MAIN = 4.5 + 3.2, E_SCHOOL = 3.5 + 3.2, E_SIDE = 3.0;
  const lv = () => (rnd() < 0.3 ? 1 : 2);
  houses('z', X, -470, 470, 1, E_MAIN, { fence: true, levels: lv, block: (m) => Math.abs(m) > 130 });           // восточная сторона: и многоэтажки
  houses('z', X, -470, 470, -1, E_MAIN + 12, { fence: true, levels: lv });                  // западная: отступ под двор гаража
  for (const side of [1, -1]) {
    houses('x', 140, -450, 450, side, E_SCHOOL, { fence: true, levels: lv });
    houses('x', -260, -450, 450, side, E_SIDE, { levels: lv });
  }
  houses('z', -200, -240, 120, 1, E_SIDE, {});
  houses('z', -200, -240, 120, -1, E_SIDE, {});
  houses('z', 230, -240, 120, -1, E_SIDE, {});
  // гаражный кооператив: ряд металлических боксов вдоль нашего гаража (со стороны +Z)
  for (let i = 0; i < 6; i++) {
    const z = 12 + i * 7.5;
    building(-1, z, 6, 6, 0, BLD.GARAGE, 1, Math.floor(rnd() * 16), false);
  }

  /* ---------------- покрытие земли ---------------- */
  const forestAt = (x, z) => (x < -212 && z < 128) || (x > 242 && z < 128);
  for (let j = 0; j < C.nz; j++) for (let i = 0; i < C.nx; i++) {
    const x = C.x0 + (i + 0.5) * 6, z = C.z0 + (j + 0.5) * 6;
    let k = COVER.GRASS;
    const outer = Math.max(Math.abs(x), Math.abs(z)) > 520;
    if (inPond(x, z, -1.5)) k = COVER.WATER;
    else if (forestAt(x, z) || (outer && Math.sin(x * 0.013 + 1) * Math.cos(z * 0.011) > -0.35)) k = COVER.FOREST;
    else if (Math.sin(x * 0.011) * Math.cos(z * 0.013) > 0.42) k = COVER.FIELD;   // сенокосы
    H.cover[j * C.nx + i] = k;
  }

  /* ---------------- деревья ---------------- */
  function tree(x, z, h, r) {
    const t = T(x, z);
    if (t) t.trees.push([+x.toFixed(1), +z.toFixed(1), +h.toFixed(1), +r.toFixed(1)]);
  }
  for (let gx = -MAP.half; gx < MAP.half; gx += 26) for (let gz = -MAP.half; gz < MAP.half; gz += 26) {
    const x = gx + rnd() * 26, z = gz + rnd() * 26;
    const inVillage = x > -212 && x < 242 && z > -276 && z < 170;
    const p = forestAt(x, z) ? 0.84 : inVillage ? 0.1 : 0.3;
    if (rnd() > p) continue;
    if (Math.hypot(x, z) < 44 || roadDist(x, z) < 4.5 || overlaps(x, z, x, z, 5) || inPond(x, z, 5)) continue;
    tree(x, z, 7 + rnd() * 8, 2.4 + rnd() * 1.8);
  }
  // холмы вокруг карты — сплошной лес (гуще в ложбинах)
  for (let gx = -1480; gx < 1480; gx += 34) for (let gz = -1480; gz < 1480; gz += 34) {
    if (Math.abs(gx) < 520 && Math.abs(gz) < 520) continue;
    const x = gx + rnd() * 34, z = gz + rnd() * 34;
    if (rnd() > 0.55 + 0.3 * Math.sin(x * 0.0034 + 0.4) * Math.cos(z * 0.0031)) continue;
    tree(x, z, 8 + rnd() * 9, 2.6 + rnd() * 2.0);
  }

  /* ---------------- столбы, переходы, пруд ---------------- */
  for (let z = -480; z <= 480; z += 40) {
    if (Math.abs(z) < 10 || Math.abs(z - 140) < 12) continue;
    const t = T(X + 4.5 + 3.7, z);
    if (t) t.dots.push([+(X + 4.5 + 3.7).toFixed(1), z, DOT.POLE, -1]);
  }
  for (let z = -110; z <= 110; z += 55) {                     // фонари у центра, западная сторона
    if (Math.abs(z) < 12) continue;
    const t = T(X - 4.5 - 3.7, z);
    if (t) t.dots.push([+(X - 4.5 - 3.7).toFixed(1), z, DOT.LAMP, -1]);
  }
  {
    const t = T(X, -12);
    if (t) t.cross.push([X, -12, 0, 4.5]);                    // «зебра» напротив выезда из гаража
    const t2 = T(30, 140);
    if (t2) t2.cross.push([30, 140, Math.PI / 2, 3.5]);
    const w = T(POND.x, POND.z);
    const ring = [];
    for (let k = 0; k < 28; k++) { const a = (k / 28) * Math.PI * 2; ring.push([+(POND.x + Math.cos(a) * (POND.rx - 2.5)).toFixed(1), +(POND.z + Math.sin(a) * (POND.rz - 2.5)).toFixed(1)]); }
    if (w) w.water = [{ p: ring, y: +pondY.toFixed(2) }];
  }

  /* ---------------- разложить дороги по тайлам ---------------- */
  for (const r of R) { const t = T(r.p[0][0], r.p[0][1]); if (t) t.roads.push(r); }

  const city = cityFromData({ base: null, manifest, H }, { ...o, loadTile: (key) => tiles.get(key) || null });
  city.roadsList = R.map((r) => ({ name: strings[r.n], w: r.w, p: r.p }));
  city.pond = { ...POND, y: pondY };
  return city;
}
