// js/city/tilebuild.js — геометрия тайла города 500×500 м: земля, дороги с разметкой и тротуарами,
// мосты, рельсы, воду, площадки, деревья, столбы и заборы. Данные — из js/city/tile.js.
//
// Высота полотна везде считается через liftOf() из roadindex.js — ту же, что и физика в ground.js.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { TILE, ROAD, RF, SURF, ROAD_LIFT, ROAD_SHOULDER, BAR, DOT } from './defs.js';
import { GeoBuilder, densify, triangulate, pointInPoly, bboxOf, hash01 } from './geo.js';
import { liftOf, deckY } from './roadindex.js';
import { smoothstep } from '../util.js';

const WHITE = [1, 1, 1];

/* ============================== ЗЕМЛЯ ============================== */

/** Сетка (TILE/step)² со «юбкой» по краям — юбка прячет щели между тайлами разной детализации */
export function terrainGeometry(H, ix, iz, step) {
  const n = Math.max(2, Math.round(TILE / step)), s = TILE / n, vn = n + 1;
  const x0 = ix * TILE, z0 = iz * TILE;
  const pos = [], uv = [], idx = [];
  for (let j = 0; j < vn; j++) for (let i = 0; i < vn; i++) {
    const x = x0 + i * s, z = z0 + j * s;
    pos.push(x, H.at(x, z), z); uv.push(x / 9, z / 9);
  }
  const at = (i, j) => j * vn + i;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++)
    idx.push(at(i, j), at(i + 1, j + 1), at(i + 1, j), at(i, j), at(i, j + 1), at(i + 1, j + 1));
  // юбка: копия кромки, опущенная на 4 м
  const skirt = (ia, ja, ib, jb, flip) => {
    const a = at(ia, ja), b = at(ib, jb);
    const aB = pos.length / 3; pos.push(pos[a * 3], pos[a * 3 + 1] - 4, pos[a * 3 + 2]); uv.push(0, 0);
    const bB = pos.length / 3; pos.push(pos[b * 3], pos[b * 3 + 1] - 4, pos[b * 3 + 2]); uv.push(0, 0);
    if (flip) idx.push(b, a, aB, b, aB, bB); else idx.push(a, b, bB, a, bB, aB);
  };
  for (let i = 0; i < n; i++) { skirt(i, 0, i + 1, 0, false); skirt(i, n, i + 1, n, true); }
  for (let j = 0; j < n; j++) { skirt(0, j, 0, j + 1, true); skirt(n, j, n, j + 1, false); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.computeBoundingBox(); g.computeBoundingSphere();
  return g;
}

/* ============================== ДОРОГИ ============================== */

/** строки ленты: точка, путь s, касательная и правая нормаль */
export function makeRows(flat, s0, maxStep) {
  const d = densify(flat, maxStep), rows = [];
  for (let i = 0; i < d.length; i++) {
    const a = d[Math.max(0, i - 1)], b = d[Math.min(d.length - 1, i + 1)];
    let tx = b[0] - a[0], tz = b[1] - a[1];
    const L = Math.hypot(tx, tz) || 1; tx /= L; tz /= L;
    rows.push({ x: d[i][0], z: d[i][1], s: s0 + d[i][2], tx, tz, rx: -tz, rz: tx });
  }
  return rows;
}
export function rowAt(rows, s, out) {
  let lo = 0, hi = rows.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (rows[m].s <= s) lo = m; else hi = m; }
  const a = rows[lo], b = rows[hi], t = b.s > a.s ? (s - a.s) / (b.s - a.s) : 0;
  out.x = a.x + (b.x - a.x) * t; out.z = a.z + (b.z - a.z) * t; out.s = s;
  out.tx = a.tx + (b.tx - a.tx) * t; out.tz = a.tz + (b.tz - a.tz) * t;
  const L = Math.hypot(out.tx, out.tz) || 1; out.tx /= L; out.tz /= L; out.rx = -out.tz; out.rz = out.tx;
  return out;
}

/** лента вдоль строк: offs — поперечные смещения слева направо (− лево, + право), uvScale > 0 — мировые UV */
function strip(B, rows, offs, yFn, uvScale, color = WHITE) {
  const K = offs.length, cols = [];
  for (const r of rows) {
    const row = [];
    for (const d of offs) { const x = r.x + r.rx * d, z = r.z + r.rz * d; row.push(x, yFn(x, z, r.s, d), z); }
    cols.push(row);
  }
  for (let i = 0; i + 1 < rows.length; i++) {
    const a = cols[i], b = cols[i + 1];
    for (let k = 0; k + 1 < K; k++) {
      const o0 = k * 3, o1 = o0 + 3;
      const uv = uvScale > 0 ? [a[o0] / uvScale, a[o0 + 2] / uvScale, a[o1] / uvScale, a[o1 + 2] / uvScale, b[o1] / uvScale, b[o1 + 2] / uvScale, b[o0] / uvScale, b[o0 + 2] / uvScale] : null;
      B.quad([a[o0], a[o0 + 1], a[o0 + 2]], [a[o1], a[o1 + 1], a[o1 + 2]], [b[o1], b[o1 + 1], b[o1 + 2]], [b[o0], b[o0 + 1], b[o0 + 2]], uv, color);
    }
  }
}
/** прерывистая линия на поперечном смещении d */
const _ra = {}, _rb = {};
function dashes(B, rows, d, width, yFn, dash, gap) {
  const sEnd = rows[rows.length - 1].s, hw = width / 2;
  for (let s = rows[0].s + gap * 0.4; s + dash < sEnd; s += dash + gap) {
    rowAt(rows, s, _ra); rowAt(rows, s + dash, _rb);
    const ya = yFn(_ra.x, _ra.z, s, d) + 0.012, yb = yFn(_rb.x, _rb.z, s + dash, d) + 0.012;
    B.quad(
      [_ra.x + _ra.rx * (d - hw), ya, _ra.z + _ra.rz * (d - hw)], [_ra.x + _ra.rx * (d + hw), ya, _ra.z + _ra.rz * (d + hw)],
      [_rb.x + _rb.rx * (d + hw), yb, _rb.z + _rb.rz * (d + hw)], [_rb.x + _rb.rx * (d - hw), yb, _rb.z + _rb.rz * (d - hw)], null, WHITE);
  }
}

/** высота опорной поверхности дороги p в точке ленты */
function roadY(p, H, roads, lod) {
  const bridge = (p.f & RF.BRIDGE) !== 0;
  return (x, z, s, d) => {
    const ad = Math.abs(d), side = d < 0 ? -1 : 1;
    if (bridge) {
      const dy = deckY(p, s);
      if (ad > p.w) { const t = smoothstep((ad - p.w) / ROAD_SHOULDER); return dy * (1 - t) + H.at(x, z) * t; }
      return dy + ROAD_LIFT;
    }
    const l = liftOf(p, ad, side, s, lod === 0 ? roads.crossFactor(x, z) : 1);
    return H.at(x, z) + (l > 0 ? l : 0);
  };
}

/** радиус перекрёстка в вершине i (0 — не перекрёсток) */
function juncAt(p, i) {
  const j = p.junc, s = p.cum[i];
  for (let k = 0; k < j.length; k += 2) if (Math.abs(j[k] - s) < 0.05) return j[k + 1];
  return 0;
}
/** прогон между перекрёстками, укороченный на радиус перекрёстка с каждой стороны */
function pushRun(out, p, a, b, ra, rb) {
  if (b - a < 1) return;
  const flat = [];
  for (let i = a; i <= b; i++) flat.push(p.pts[2 * i], p.pts[2 * i + 1]);
  const n = flat.length;
  const d0x = flat[2] - flat[0], d0z = flat[3] - flat[1], L0 = Math.hypot(d0x, d0z) || 1;
  const d1x = flat[n - 4] - flat[n - 2], d1z = flat[n - 3] - flat[n - 1], L1 = Math.hypot(d1x, d1z) || 1;
  if (ra > 0) { if (ra >= L0) return; flat[0] += d0x / L0 * ra; flat[1] += d0z / L0 * ra; }
  if (rb > 0) { if (rb >= L1) return; flat[n - 2] += d1x / L1 * rb; flat[n - 1] += d1z / L1 * rb; }
  if (n === 4 && Math.hypot(flat[2] - flat[0], flat[3] - flat[1]) < 0.3) return;
  out.push({ flat, s0: p.cum[a] + ra });
}
function roadRuns(p) {
  const out = [];
  let a = 0;
  for (let i = 1; i < p.n; i++) {
    const r = i < p.n - 1 ? juncAt(p, i) : 0;
    if (r <= 0 && i < p.n - 1) continue;
    pushRun(out, p, a, i, juncAt(p, a), r);
    a = i;
  }
  return out;
}

/** разметка: краевые, осевая, полосы */
function markings(Bm, rows, p, yFn) {
  const w = p.w, L = Math.max(1, p.l | 0), one = (p.f & RF.ONEWAY) !== 0;
  if (w < 2.6) return;
  const line = (d, hw) => strip(Bm, rows, [d - hw, d + hw], (x, z, s, dd) => yFn(x, z, s, dd) + 0.012, 0);
  if (w >= 3.2) for (const d of [-(w - 0.2), w - 0.2]) line(d, 0.06);
  const laneW = (2 * w) / L;
  if (one) { for (let k = 1; k < L; k++) dashes(Bm, rows, -w + laneW * k, 0.12, yFn, 1.5, 3); return; }
  if (L >= 4 || L === 3) {
    line(-0.12, 0.05); line(0.12, 0.05);                       // двойная сплошная
    for (let k = 1; k < L / 2; k++) for (const sg of [-1, 1]) dashes(Bm, rows, sg * laneW * k, 0.12, yFn, 1.5, 3);
  } else dashes(Bm, rows, 0, 0.12, yFn, 3, 9);
}

/** «зебра»: полосы вдоль дороги, полоса поперёк */
function zebra(B, x, z, ang, hw, H) {
  const ux = Math.cos(ang), uz = Math.sin(ang), vx = -uz, vz = ux;
  const half = Math.max(0.5, hw - 0.7);
  for (let v = -half + 0.5; v + 0.5 <= half + 1e-6; v += 1.0) {
    const cx = x + vx * v, cz = z + vz * v;
    const pt = (su, sv) => { const px = cx + ux * su + vx * sv, pz = cz + uz * su + vz * sv; return [px, H.at(px, pz) + ROAD_LIFT + 0.012, pz]; };
    B.quad(pt(-2, -0.25), pt(-2, 0.25), pt(2, 0.25), pt(2, -0.25), null, WHITE);
  }
}

/** мост: плита с толщиной, парапеты, опоры */
function bridge(p, H, lod, Bdeck, Bwall) {
  const grey = [0.6, 0.6, 0.58], light = [0.7, 0.7, 0.68], w = p.w;
  for (const run of roadRuns(p)) {
    const rows = makeRows(run.flat, run.s0, 6);
    if (rows.length < 2) continue;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i], y = deckY(p, r.s) + ROAD_LIFT - 0.4;            // низ плиты
      r.lowL = [r.x + r.rx * w, y, r.z + r.rz * w]; r.lowR = [r.x - r.rx * w, y, r.z - r.rz * w];
    }
    for (let i = 0; i + 1 < rows.length; i++) {
      const a = rows[i], b = rows[i + 1];
      const aT = [a.lowL[0], a.lowL[1] + 0.4, a.lowL[2]], bT = [b.lowL[0], b.lowL[1] + 0.4, b.lowL[2]];
      const aTr = [a.lowR[0], a.lowR[1] + 0.4, a.lowR[2]], bTr = [b.lowR[0], b.lowR[1] + 0.4, b.lowR[2]];
      // низ — лицом вниз (обратный порядок относительно «вверх»), боковые грани — двусторонний материал
      Bdeck.quad(a.lowL, b.lowL, b.lowR, a.lowR, null, grey);
      Bwall.quad(a.lowL, b.lowL, bT, aT, null, grey);
      Bwall.quad(a.lowR, b.lowR, bTr, aTr, null, grey);
      const len = Math.hypot(b.x - a.x, b.z - a.z) + 0.06, ang = Math.atan2(-(b.z - a.z), b.x - a.x);
      for (const sg of [1, -1]) {                                          // парапет вдоль кромки
        const cx = (a.x + b.x) / 2 + a.rx * sg * (w + 0.14), cz = (a.z + b.z) / 2 + a.rz * sg * (w + 0.14);
        box(Bwall, cx, aT[1] + 0.5, cz, len, 1.0, 0.26, ang, light);
      }
    }
    for (let s = 15; s < rows[rows.length - 1].s - 12; s += 30) {         // опоры
      rowAt(rows, s, _ra);
      const g = H.at(_ra.x, _ra.z), top = deckY(p, s) + ROAD_LIFT - 0.4;
      if (top - g < 1.2) continue;
      for (const d of [-w * 0.55, w * 0.55]) box(Bwall, _ra.x + _ra.rx * d, (g - 1 + top) / 2, _ra.z + _ra.rz * d, 0.9, top - g + 1, 0.9, Math.atan2(-_ra.tz, _ra.tx), grey);
    }
  }
}
/** коробка в накопителе: длина по локальной X (поворот вокруг Y на ang), грани наружу */
function box(B, cx, cy, cz, len, h, thick, ang, color) {
  const c = Math.cos(ang), s = Math.sin(ang), hl = len / 2, ht = thick / 2, hh = h / 2;
  const P = (lx, ly, lz) => [cx + lx * c + lz * s, cy + ly, cz - lx * s + lz * c];
  const N = (nx, ny, nz) => [nx * c + nz * s, ny, -nx * s + nz * c];
  const A = P(-hl, -hh, -ht), Bv = P(hl, -hh, -ht), C = P(hl, hh, -ht), D = P(-hl, hh, -ht);
  const E = P(-hl, -hh, ht), F = P(hl, -hh, ht), G = P(hl, hh, ht), Hh = P(-hl, hh, ht);
  B.quad(A, E, Hh, D, null, color, N(-1, 0, 0));    // x−
  B.quad(Bv, C, G, F, null, color, N(1, 0, 0));     // x+
  B.quad(A, D, C, Bv, null, color, N(0, 0, -1));    // z−
  B.quad(E, F, G, Hh, null, color, N(0, 0, 1));     // z+
  B.quad(D, Hh, G, C, null, color, N(0, 1, 0));     // верх
  B.quad(A, Bv, F, E, null, color, N(0, -1, 0));    // низ
}

/**
 * Дороги тайла. add(geometry, material, opts) забирает готовую геометрию.
 * lod 0 — всё (разметка, зебры, бордюры, переходы), lod ≥ 1 — полотно, тротуары и мосты без мелочей.
 */
export function buildRoads(pieces, crossings, H, roads, M, lod, add) {
  const B = { asphalt: GeoBuilder(), paving: GeoBuilder(), dirt: GeoBuilder(), gravel: GeoBuilder(), mark: GeoBuilder(), deck: GeoBuilder(), wall: GeoBuilder() };
  const pick = (p) => (p.s === SURF.PAVING ? B.paving : p.s === SURF.GRAVEL ? B.gravel : p.s === SURF.ASPHALT || p.s === SURF.CONCRETE ? B.asphalt : B.dirt);
  const discs = new Map();
  for (const p of pieces) {
    for (let i = 0; i < p.n; i++) {
      const r = juncAt(p, i);
      if (r > 0) { const k = p.pts[2 * i].toFixed(1) + ',' + p.pts[2 * i + 1].toFixed(1); if (!discs.has(k)) discs.set(k, [p.pts[2 * i], p.pts[2 * i + 1], r, p]); }
    }
    if (p.f & RF.BRIDGE) { bridge(p, H, lod, B.deck, B.wall); continue; }
    const yFn = roadY(p, H, roads, lod), w = p.w, sh = ROAD_SHOULDER, car = p.c >= ROAD.TRUNK && p.c <= ROAD.SERVICE;
    for (const run of roadRuns(p)) {
      const rows = makeRows(run.flat, run.s0, lod === 0 ? 4 : 12);
      if (rows.length < 2) continue;
      strip(pick(p), rows, lod === 0 ? [-w - sh, -w, 0, w, w + sh] : [-w - sh, 0, w + sh], yFn, 5);
      if (p.f & RF.RAISED) continue;
      const sw = p.c === ROAD.PRIMARY || p.c === ROAD.SECONDARY ? 3.0 : 2.5, a = w + 0.2;
      for (const side of [-1, 1]) {
        if (!(p.f & (side < 0 ? RF.SIDEWALK_L : RF.SIDEWALK_R))) continue;
        strip(B.wall, rows, side > 0 ? [w, a] : [-a, -w], yFn, 0, [0.5, 0.5, 0.48]);               // бордюрный камень
        strip(B.paving, rows, side > 0 ? [a, a + sw, a + sw + 1.0] : [-(a + sw + 1.0), -(a + sw), -a], yFn, 3);
      }
      if (lod === 0 && car && (p.s === SURF.ASPHALT || p.s === SURF.CONCRETE)) markings(B.mark, rows, p, yFn);
    }
  }
  // перекрёстки: диск радиусом с наибольшую полуширь примыкающих
  for (const [x, z, r, p] of discs.values()) {
    const Bd = pick(p), N = 20, c = [x, H.at(x, z) + ROAD_LIFT, z];
    let prev = null;
    for (let k = 0; k <= N; k++) {
      const a = k / N * Math.PI * 2, px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r;
      const pt = [px, H.at(px, pz) + ROAD_LIFT, pz];
      if (prev) Bd.tri(c, pt, prev, [x / 5, z / 5, px / 5, pz / 5, prev[0] / 5, prev[2] / 5], WHITE);
      prev = pt;
    }
  }
  if (lod === 0) for (const cz of crossings) zebra(B.mark, cz[0], cz[1], cz[2], cz[3], H);
  add(B.asphalt, M.asphalt); add(B.paving, M.paving); add(B.dirt, M.dirt); add(B.gravel, M.gravel);
  add(B.mark, M.mark); add(B.deck, M.concrete); add(B.wall, M.vc);
}

/* ============================== РЕЛЬСЫ, ВОДА, ПЛОЩАДКИ ============================== */

export function buildRail(rails, H, M, lod, add) {
  const ballast = GeoBuilder(), railB = GeoBuilder(), sleepers = GeoBuilder();
  const brown = [0.20, 0.14, 0.09];
  for (const r of rails || []) {
    const rows = makeRows(r.p, 0, 6);
    if (rows.length < 2) continue;
    strip(ballast, rows, [-2.6, -1.9, 1.9, 2.6], (x, z, s, d) => H.at(x, z) + 0.06 + (Math.abs(d) > 2 ? -0.12 : 0), 4);
    for (const d of [-0.7175, 0.7175]) strip(railB, rows, [d - 0.04, d + 0.04], (x, z) => H.at(x, z) + 0.2, 0);
    if (lod === 0) for (let s = 0.3; s < rows[rows.length - 1].s; s += 0.65) {
      rowAt(rows, s, _ra);
      box(sleepers, _ra.x, H.at(_ra.x, _ra.z) + 0.09, _ra.z, 2.7, 0.14, 0.24, Math.atan2(-_ra.tz, _ra.tx), brown);
    }
  }
  add(ballast, M.gravel); add(railB, M.rail); add(sleepers, M.vc);
}

/** плоский полигон (внешний контур + дыры) на высоте yFn(x, z) */
export function buildPave(polys, H, M, lod, add) {
  const Bs = new Map();
  const get = (s) => { if (!Bs.has(s)) Bs.set(s, GeoBuilder()); return Bs.get(s); };
  for (const pv of polys || []) {
    const B = get(pv.s), tris = triangulate(pv.p);
    for (let t = 0; t < tris.length; t += 3) {
      const a = pv.p[tris[t]], b = pv.p[tris[t + 1]], c = pv.p[tris[t + 2]];
      // дыра? — пропускаем треугольник, если его центр внутри одной из дыр
      const mx = (a[0] + b[0] + c[0]) / 3, mz = (a[1] + b[1] + c[1]) / 3;
      if ((pv.i || []).some((h) => pointInPoly(mx, mz, h))) continue;
      const P = (p) => [p[0], H.at(p[0], p[1]) + 0.03, p[1]];
      const pa = P(a), pb = P(b), pc = P(c);
      B.tri(pa, pc, pb, [a[0] / 5, a[1] / 5, c[0] / 5, c[1] / 5, b[0] / 5, b[1] / 5], WHITE);
    }
  }
  for (const [s, B] of Bs) add(B, s === SURF.ASPHALT || s === SURF.CONCRETE ? M.asphalt : s === SURF.GRAVEL ? M.gravel : M.paving);
}

export function buildWater(polys, M, add) {
  const B = GeoBuilder();
  for (const w of polys || []) {
    const tris = triangulate(w.p);
    for (let t = 0; t < tris.length; t += 3) {
      const a = w.p[tris[t]], b = w.p[tris[t + 1]], c = w.p[tris[t + 2]];
      B.tri([a[0], w.y, a[1]], [c[0], w.y, c[1]], [b[0], w.y, b[1]], null, WHITE, [0, 1, 0]);
    }
  }
  add(B, M.water, { receive: false });
}

/* ============================== ДЕРЕВЬЯ ============================== */

function colored(geo, r, g, b) {
  const n = geo.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = r; a[i * 3 + 1] = g; a[i * 3 + 2] = b; }
  geo.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return geo;
}
/** лиственное и хвойное дерево единичной высоты (масштаб инстансом: (2r, h, 2r)) */
export function treeGeometries(lod) {
  // икосаэдр неиндексирован — стволы тоже делаем неиндексированными, иначе mergeGeometries откажется
  const trunk = colored(new THREE.CylinderGeometry(0.028, 0.05, 0.45, lod === 0 ? 6 : 4, 1, true).translate(0, 0.225, 0).toNonIndexed(), 0.33, 0.22, 0.13);
  const crown = colored(new THREE.IcosahedronGeometry(0.5, lod === 0 ? 1 : 0).scale(1, 1.15, 1).translate(0, 0.7, 0), 1, 1, 1);
  const broad = mergeGeometries([trunk, crown]);
  const t2 = colored(new THREE.CylinderGeometry(0.03, 0.06, 0.3, 4, 1, true).translate(0, 0.15, 0).toNonIndexed(), 0.3, 0.2, 0.12);
  const seg = lod === 0 ? 7 : 5;
  const cones = [
    colored(new THREE.ConeGeometry(0.46, 0.55, seg).translate(0, 0.42, 0).toNonIndexed(), 1, 1, 1),
    colored(new THREE.ConeGeometry(0.33, 0.45, seg).translate(0, 0.68, 0).toNonIndexed(), 1, 1, 1),
    colored(new THREE.ConeGeometry(0.18, 0.34, seg).translate(0, 0.9, 0).toNonIndexed(), 1, 1, 1),
  ];
  return { broad, conifer: mergeGeometries([t2, ...cones]) };
}
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _c = new THREE.Color(), _y = new THREE.Vector3(0, 1, 0);
/** деревья тайла двумя InstancedMesh (лиственные / хвойные); на lod 1 — каждое третье */
export function buildTrees(trees, H, geo, M, lod) {
  const stride = lod === 0 ? 1 : 3, out = [], groups = { broad: [], conifer: [] };
  for (let i = 0; i < trees.length; i += stride) {
    const t = trees[i];
    const conifer = hash01((i * 2654435761) ^ (Math.round(t[0]) * 7 + Math.round(t[1]) * 13)) < 0.38;
    groups[conifer ? 'conifer' : 'broad'].push(t);
  }
  for (const kind of ['broad', 'conifer']) {
    const list = groups[kind];
    if (!list.length) continue;
    const im = new THREE.InstancedMesh(geo[kind], M.tree, list.length);
    for (let i = 0; i < list.length; i++) {
      const [x, z, h, r] = list[i], k = kind === 'broad' ? 1 : 0.78;
      const v = hash01(i * 104729 + Math.round(z) * 3);
      _p.set(x, H.at(x, z) - 0.08, z); _q.setFromAxisAngle(_y, v * 6.283); _s.set(2 * r * k, h, 2 * r * k);
      im.setMatrixAt(i, _m.compose(_p, _q, _s));
      if (kind === 'broad') _c.setHSL(0.23 + v * 0.07, 0.5, 0.2 + v * 0.09); else _c.setHSL(0.36 + v * 0.03, 0.42, 0.12 + v * 0.06);
      im.setColorAt(i, _c);
    }
    im.castShadow = lod === 0; im.receiveShadow = lod === 0;
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.computeBoundingSphere();
    out.push(im);
  }
  return out;
}

/* ============================== СТОЛБЫ, ЗАБОРЫ ============================== */

const _g = new THREE.BoxGeometry(1, 1, 1), _cy = new THREE.CylinderGeometry(1, 1, 1, 6);
function part(list, geo, x, y, z, sx, sy, sz, ang, hex) {
  const g = geo.clone();
  g.scale(sx, sy, sz); g.rotateY(ang); g.translate(x, y, z);
  _c.set(hex); colored(g, _c.r, _c.g, _c.b);
  list.push(g);
}
/** фонари, опоры, светофоры, остановки — одним мешем с цветами вершин */
export function buildDots(dots, H, lod) {
  const list = [], grey = '#7e848a', dark = '#3c4045', wood = '#6b5238', yellow = '#e2c24a';
  for (const d of dots) {
    const x = d[0], z = d[1], y = H.at(x, z), t = d[2];
    if (t === DOT.LAMP) { part(list, _cy, x, y + 4.5, z, lod === 0 ? 0.08 : 0.12, 9, lod === 0 ? 0.08 : 0.12, 0, grey); if (lod === 0) part(list, _g, x + 0.8, y + 8.9, z, 1.8, 0.1, 0.1, 0, grey), part(list, _g, x + 1.6, y + 8.82, z, 0.6, 0.14, 0.26, 0, '#b9bfc4'); }
    else if (t === DOT.POLE) { part(list, _cy, x, y + 4.75, z, lod === 0 ? 0.14 : 0.18, 9.5, lod === 0 ? 0.14 : 0.18, 0, wood); if (lod === 0) part(list, _g, x, y + 9.1, z, 2.2, 0.1, 0.1, 0.5, wood); }
    else if (t === DOT.TRAFFIC_LIGHT) { part(list, _cy, x, y + 1.8, z, 0.06, 3.6, 0.06, 0, dark); part(list, _g, x + 0.3, y + 3.3, z, 0.28, 0.92, 0.26, 0, dark); }
    else if (t === DOT.BUS_STOP && lod === 0) { part(list, _cy, x, y + 1.4, z, 0.04, 2.8, 0.04, 0, grey); part(list, _g, x, y + 2.65, z, 0.7, 0.5, 0.05, 0, yellow); }
  }
  if (!list.length) return null;
  const g = mergeGeometries(list);
  list.forEach((x) => x.dispose());
  return g;
}

/** заборы, стены, отбойники, живые изгороди */
export function buildBars(bars, H, lod) {
  const B = GeoBuilder();
  for (const b of bars) {
    const [x1, z1, x2, z2, type, h] = b, len = Math.hypot(x2 - x1, z2 - z1);
    if (len < 0.3) continue;
    const ang = Math.atan2(-(z2 - z1), x2 - x1), mx = (x1 + x2) / 2, mz = (z1 + z2) / 2, y = H.at(mx, mz) - 0.15;
    if (type === BAR.FENCE) {
      if (lod === 0) {
        const n = Math.max(1, Math.round(len / 2.5)), grey = hash01(x1 * 3 + z2) < 0.5;
        const col = grey ? [0.42, 0.47, 0.42] : [0.36, 0.27, 0.17];
        for (let k = 0; k <= n; k++) { const t = k / n; box(B, x1 + (x2 - x1) * t, y + h / 2, z1 + (z2 - z1) * t, 0.08, h, 0.08, ang, col); }
        for (const fy of [0.22, 0.5, 0.84]) box(B, mx, y + h * fy, mz, len, 0.04, 0.03, ang, col);
      } else box(B, mx, y + h / 2, mz, len, h, 0.05, ang, [0.4, 0.42, 0.4]);
    } else if (type === BAR.WALL) box(B, mx, y + h / 2, mz, len, h, 0.25, ang, hash01(x2 * 7 + z1) < 0.5 ? [0.6, 0.56, 0.48] : [0.46, 0.25, 0.18]);
    else if (type === BAR.HEDGE) box(B, mx, y + h / 2, mz, len, h, 1.0, ang, [0.2, 0.36, 0.14]);
    else if (type === BAR.RETAINING) box(B, mx, y + h / 2, mz, len, h, 0.4, ang, [0.56, 0.55, 0.5]);
    else { // отбойник
      box(B, mx, y + 0.7, mz, len, 0.3, 0.08, ang, [0.6, 0.62, 0.64]);
      if (lod === 0) { const n = Math.max(1, Math.round(len / 4)); for (let k = 0; k <= n; k++) { const t = k / n; box(B, x1 + (x2 - x1) * t, y + 0.4, z1 + (z2 - z1) * t, 0.12, 0.8, 0.12, ang, [0.5, 0.52, 0.54]); } }
    }
  }
  return B.empty ? null : B.build();
}
