// js/city/tile.js — один тайл 500×500 м: из данных выпечки собирает группу мешей и статические
// препятствия. Данные — t/{ix}_{iz}.json из tools/bake-city.mjs (см. defs.js).
import * as THREE from 'three';
import { TILE, RF, BAR, DOT, ROAD_LIFT } from './defs.js';
import { bboxOf, pointInPoly } from './geo.js';
import { deckY } from './roadindex.js';
import { terrainGeometry, buildRoads, buildRail, buildPave, buildWater, treeGeometries, buildTrees, buildDots, buildBars } from './tilebuild.js';
import { buildBuildings } from './buildings.js';

export const tileKey = (ix, iz) => ix + '_' + iz;
/** индекс тайла, в котором лежит точка */
export const tileOf = (x, z) => ({ ix: Math.floor(x / TILE), iz: Math.floor(z / TILE) });

/** JSON выпечки → внутренний формат: ломаные дорог и рельс разворачиваются в плоские массивы */
export function normalizeTile(data) {
  const flat = (pairs) => { const out = new Array(pairs.length * 2); for (let i = 0; i < pairs.length; i++) { out[2 * i] = pairs[i][0]; out[2 * i + 1] = pairs[i][1]; } return out; };
  for (const r of data.roads || []) r.p = flat(r.p);
  for (const r of data.rail || []) r.p = flat(r.p);
  return data;
}

/** Плоские площадки (стоянки, пешеходные зоны) загруженных тайлов — покрытие под точкой */
export function createPaveIndex() {
  const byTile = new Map();
  return {
    add(key, list) {
      const own = [];
      for (const pv of list || []) own.push({ p: pv.p, i: pv.i || [], s: pv.s, bb: bboxOf(pv.p) });
      byTile.set(key, own);
    },
    remove(key) { byTile.delete(key); },
    /** SURF площадки в точке или −1 */
    at(x, z) {
      for (const own of byTile.values()) for (let i = own.length - 1; i >= 0; i--) {
        const q = own[i], b = q.bb;
        if (x < b[0] || x > b[2] || z < b[1] || z > b[3]) continue;
        if (!pointInPoly(x, z, q.p)) continue;
        if (q.i.some((h) => pointInPoly(x, z, h))) continue;
        return q.s;
      }
      return -1;
    },
  };
}

/** точка и касательная кусочка дороги на пути s (интерполяция по вершинам ломаной) */
function pieceAt(p, s, out) {
  const cum = p.cum;
  let lo = 0, hi = p.n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= s) lo = m; else hi = m; }
  const t = (s - cum[lo]) / Math.max(1e-6, cum[hi] - cum[lo]);
  const ax = p.pts[2 * lo], az = p.pts[2 * lo + 1], dx = p.pts[2 * hi] - ax, dz = p.pts[2 * hi + 1] - az;
  const L = Math.hypot(dx, dz) || 1;
  out.x = ax + dx * t; out.z = az + dz * t; out.tx = dx / L; out.tz = dz / L;
  return out;
}

/**
 * Статические препятствия тайла в общем индексе: стены зданий (по контурам, с дырами),
 * заборы/стены/отбойники/изгороди, столбы и деревья, опоры мостов. Возвращает фигуры для снятия.
 */
export function registerStatics(data, statics, H) {
  const shapes = [], at = {};
  for (const b of data.bld || []) {
    const y1 = Number.isFinite(b.t) ? b.t : H.at(b.p[0][0], b.p[0][1]) + 3;
    for (const ring of [b.p, ...(b.i || [])]) {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], c = ring[(i + 1) % ring.length];
        if (Math.hypot(c[0] - a[0], c[1] - a[1]) < 0.05) continue;
        shapes.push(statics.add({ kind: 'seg', ax: a[0], az: a[1], bx: c[0], bz: c[1], y0: y1 - 60, y1, t: 0.12 }));
      }
    }
  }
  for (const b of data.bars || []) {
    const [x1, z1, x2, z2, type, h] = b;
    if (b[6] === 0) continue;                                  // седьмое поле 0 — только рисунок, без столкновений
    if (Math.hypot(x2 - x1, z2 - z1) < 0.3) continue;
    const y = H.at((x1 + x2) / 2, (z1 + z2) / 2) - 0.15;
    const thick = type === BAR.HEDGE ? 0.5 : type === BAR.FENCE ? 0.06 : type === BAR.GUARDRAIL ? 0.08 : 0.16;
    shapes.push(statics.add({ kind: 'seg', ax: x1, az: z1, bx: x2, bz: z2, y0: y - 0.5, y1: y + (type === BAR.GUARDRAIL ? 0.9 : h), t: thick }));
  }
  for (const d of data.dots || []) {
    const t = d[2], r = t === DOT.LAMP ? 0.1 : t === DOT.POLE ? 0.16 : t === DOT.TRAFFIC_LIGHT ? 0.07 : 0;
    if (!r) continue;
    const y = H.at(d[0], d[1]);
    shapes.push(statics.add({ kind: 'cyl', x: d[0], z: d[1], y0: y - 0.5, y1: y + 7, r }));
  }
  for (const t of data.trees || []) {
    const y = H.at(t[0], t[1]);
    shapes.push(statics.add({ kind: 'cyl', x: t[0], z: t[1], y0: y - 0.5, y1: y + (t[2] || 6), r: Math.max(0.14, 0.22 * (t[3] || 2)) }));
  }
  for (const p of data.roads || []) {
    if (!(p.f & RF.BRIDGE) || !p.y) continue;
    // опоры — там же, где их рисует bridge() в tilebuild.js: каждые 30 м с пути 15
    const n = p.p.length >> 1, cum = new Float64Array(n);
    for (let i = 1; i < n; i++) cum[i] = cum[i - 1] + Math.hypot(p.p[2 * i] - p.p[2 * i - 2], p.p[2 * i + 1] - p.p[2 * i - 1]);
    const piece = { pts: p.p, n, cum }, yv = Float32Array.from(p.y), len = cum[n - 1] || 0;
    const w = p.w || 2;
    for (let s = 15; s < len - 12; s += 30) {
      pieceAt(piece, s, at);
      const g = H.at(at.x, at.z), top = deckY({ y: yv, cum, n, len }, s) + ROAD_LIFT - 0.4;
      if (top - g < 1.2) continue;
      for (const d of [-w * 0.55, w * 0.55]) {
        const cx = at.x - at.tz * d, cz = at.z + at.tx * d;
        shapes.push(statics.add({ kind: 'box', min: [cx - 0.45, g - 1, cz - 0.45], max: [cx + 0.45, top, cz + 0.45] }));
      }
    }
  }
  return shapes;
}

/**
 * Группа мешей тайла. C: { H, roads, M, treeGeo: { 0, 1 }, lod }.
 * lod 0 — всё (тени, разметка, окна), lod 1/2 — упрощённо.
 */
export function buildTileGroup(ix, iz, data, C) {
  const g = new THREE.Group();
  g.name = 'tile:' + tileKey(ix, iz);
  const lod = C.lod, fine = lod === 0;
  const add = (geo, material, o = {}) => {
    if (geo && geo.build) geo = geo.empty ? null : geo.build();          // накопитель GeoBuilder
    if (!geo || !geo.attributes.position || geo.attributes.position.count === 0) { geo?.dispose?.(); return null; }
    const m = new THREE.Mesh(geo, material);
    m.castShadow = o.cast ?? fine; m.receiveShadow = o.receive ?? fine;
    m.matrixAutoUpdate = false;
    g.add(m);
    return m;
  };
  const key = tileKey(ix, iz);
  // земля: сетка 5 / 12.5 / 25 м с «юбкой» по краям
  const terr = new THREE.Mesh(terrainGeometry(C.H, ix, iz, fine ? 5 : lod === 1 ? 12.5 : 25), C.M.terrain);
  terr.receiveShadow = fine; terr.matrixAutoUpdate = false;
  g.add(terr);
  buildRoads(C.roads.pieces(key) || [], C.roads.crossings(key) || [], C.H, C.roads, C.M, lod, add);
  buildRail(data.rail, C.H, C.M, lod, add);
  buildPave(data.pave, C.H, C.M, lod, add);
  if (data.water) buildWater(data.water, C.M, add);
  for (const part of buildBuildings(data.bld || [], C.M, lod)) add(part.geometry, part.material);
  if (data.trees && data.trees.length) for (const im of buildTrees(data.trees, C.H, C.treeGeo[lod > 0 ? 1 : 0], C.M, lod)) g.add(im);
  const dots = buildDots(data.dots || [], C.H, lod);
  if (dots) add(dots, C.M.prop);
  const bars = buildBars(data.bars || [], C.H, lod);
  if (bars) add(bars, C.M.vc);
  return g;
}
