// js/city/roadindex.js — индекс дорог: что лежит под точкой (подъём полотна, тротуары, покрытие),
// ближайшая проезжая часть (перезапуск, название улицы), полотна мостов.
//
// ЕДИНИЦЫ: метры. Дорога — «кусочек» (piece) ломаной из тайла: pts (плоский x,z), полуширина w,
// класс c, покрытие s, флаги f, продольные координаты cum. Высота полотна = рельеф + liftOf():
// одну и ту же функцию зовут и физика (ground.js), и меши (tilebuild.js) — так колёса и асфальт совпадают.
import { ROAD, RF, ROAD_LIFT, ROAD_SHOULDER, CURB_H } from './defs.js';
import { smoothstep } from '../util.js';

const CELL = 24, XCELL = 32;
/** Ширина «своего» тротуара у дороги (флаги RF.SIDEWALK_*), м */
const sidewalkWidth = (p) => (p.c === ROAD.PRIMARY || p.c === ROAD.SECONDARY ? 3.0 : 2.5);

/**
 * Подъём опорной поверхности над рельефом на расстоянии d от оси дороги p (side: + справа, − слева,
 * s — путь вдоль дороги). Возвращает −1, если дорога тут ничего не поднимает (точка за обочиной).
 * crossF — 0 у пешеходного перехода (бордюр срезан) … 1 вдали от переходов.
 */
export function liftOf(p, d, side, s, crossF) {
  const w = p.w;
  let lift = -1;
  if (d <= w) lift = ROAD_LIFT;
  else if (d <= w + ROAD_SHOULDER) lift = ROAD_LIFT * (1 - smoothstep((d - w) / ROAD_SHOULDER));
  if (p.f & RF.RAISED) {
    // сама дорожка — тротуар: приподнята, у перехода и у перекрёстка сливается с проезжей частью
    const open = crossF < 1 || nearJunction(p, s);
    const k = 1 - smoothstep((d - w) / 0.4);
    const l = (ROAD_LIFT + (open ? 0 : CURB_H) * crossF) * k;
    if (l > lift) lift = l;
    return lift;
  }
  if (!(p.f & (RF.SIDEWALK_L | RF.SIDEWALK_R)) || !(d > w) || (side < 0 && !(p.f & RF.SIDEWALK_L)) || (side > 0 && !(p.f & RF.SIDEWALK_R))) return lift;
  if (nearJunction(p, s)) return lift;                     // у примыкания тротуар разрывается
  const a = w + 0.2, b = a + sidewalkWidth(p);
  if (d > b + 1.0) return lift;
  const curb = smoothstep((d - w) / 0.2);                  // бордюрный камень
  const fade = 1 - smoothstep((d - b) / 1.0);              // съезд к грунту
  const l = (ROAD_LIFT + CURB_H * curb * crossF) * fade;
  return l > lift ? l : lift;
}
function nearJunction(p, s) {
  const j = p.junc;
  for (let i = 0; i < j.length; i += 2) if (Math.abs(s - j[i]) < j[i + 1] + 1.0) return true;
  return false;
}

/** высота полотна моста кусочка p на пути s (интерполяция между вершинами с явной высотой) */
export function deckY(p, s) {
  const y = p.y, cum = p.cum, n = p.n;
  if (s <= 0) return y[0];
  if (s >= p.len) return y[n - 1];
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= s) lo = m; else hi = m; }
  const t = (s - cum[lo]) / Math.max(1e-6, cum[hi] - cum[lo]);
  return y[lo] + (y[hi] - y[lo]) * t;
}

export function createRoadIndex() {
  const cells = new Map(), tiles = new Map(), crossCells = new Map();
  let stamp = 1;
  const segsOut = [];
  const key = (cx, cz) => (cx + 32768) * 65536 + (cz + 32768);

  function makePiece(r, owner) {
    const n = r.p.length >> 1;
    const pts = new Float32Array(n * 2), cum = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      pts[2 * i] = r.p[2 * i]; pts[2 * i + 1] = r.p[2 * i + 1];
      if (i) cum[i] = cum[i - 1] + Math.hypot(pts[2 * i] - pts[2 * i - 2], pts[2 * i + 1] - pts[2 * i - 1]);
    }
    const p = { pts, n, w: r.w || 2, c: r.c ?? ROAD.OTHER, s: r.s ?? 0, f: r.f || 0, l: r.l || 1, name: r.n ?? -1,
      y: r.y ? Float32Array.from(r.y) : null, cum, len: cum[n - 1] || 0, junc: [], owner,
      bb: [Infinity, Infinity, -Infinity, -Infinity] };
    for (let i = 0; i < n; i++) {
      const x = pts[2 * i], z = pts[2 * i + 1];
      if (x < p.bb[0]) p.bb[0] = x; if (z < p.bb[1]) p.bb[1] = z;
      if (x > p.bb[2]) p.bb[2] = x; if (z > p.bb[3]) p.bb[3] = z;
    }
    if (r.j) for (let i = 0; i < n; i++) if (r.j[i] > 0) p.junc.push(cum[i], r.j[i]);
    return p;
  }

  function addTile(k, data) {
    const t = { pieces: [], cross: [], cellKeys: new Set(), crossKeys: new Set() };
    for (const r of data.roads || []) {
      if (r.p.length < 4) continue;
      const p = makePiece(r, t);
      t.pieces.push(p);
      const m = p.w + 7;
      for (let i = 0; i + 1 < p.n; i++) {
        const ax = p.pts[2 * i], az = p.pts[2 * i + 1], bx = p.pts[2 * i + 2], bz = p.pts[2 * i + 3];
        const rec = { p, ax, az, bx, bz, s0: p.cum[i], len: p.cum[i + 1] - p.cum[i], owner: t };
        for (let cx = Math.floor((Math.min(ax, bx) - m) / CELL); cx <= Math.floor((Math.max(ax, bx) + m) / CELL); cx++)
          for (let cz = Math.floor((Math.min(az, bz) - m) / CELL); cz <= Math.floor((Math.max(az, bz) + m) / CELL); cz++) {
            const ck = key(cx, cz);
            let a = cells.get(ck);
            if (!a) cells.set(ck, a = []);
            a.push(rec); t.cellKeys.add(ck);
          }
      }
    }
    for (const c of data.cross || []) {
      t.cross.push(c);
      const ck = key(Math.floor(c[0] / XCELL), Math.floor(c[1] / XCELL));
      let a = crossCells.get(ck);
      if (!a) crossCells.set(ck, a = []);
      a.push(c); t.crossKeys.add(ck);
    }
    tiles.set(k, t);
    return t;
  }
  function removeTile(k) {
    const t = tiles.get(k);
    if (!t) return;
    for (const ck of t.cellKeys) { const a = cells.get(ck); if (!a) continue; const b = a.filter((r) => r.owner !== t); if (b.length) cells.set(ck, b); else cells.delete(ck); }
    for (const ck of t.crossKeys) { const a = crossCells.get(ck); if (!a) continue; const b = a.filter((c) => !t.cross.includes(c)); if (b.length) crossCells.set(ck, b); else crossCells.delete(ck); }
    tiles.delete(k);
  }

  /** отрезки дорог в квадрате [x−r, x+r]² → переиспользуемый массив */
  function segments(x, z, r) {
    segsOut.length = 0;
    const st = ++stamp;
    for (let cx = Math.floor((x - r) / CELL); cx <= Math.floor((x + r) / CELL); cx++)
      for (let cz = Math.floor((z - r) / CELL); cz <= Math.floor((z + r) / CELL); cz++) {
        const a = cells.get(key(cx, cz));
        if (!a) continue;
        for (let i = 0; i < a.length; i++) { const s = a[i]; if (s._q !== st) { s._q = st; segsOut.push(s); } }
      }
    return segsOut;
  }

  /** 0 у перехода … 1 дальше 4.5 м от любого перехода */
  function crossFactor(x, z) {
    let best = 5;
    const st = ++stamp;
    for (let cx = Math.floor((x - 6) / XCELL); cx <= Math.floor((x + 6) / XCELL); cx++)
      for (let cz = Math.floor((z - 6) / XCELL); cz <= Math.floor((z + 6) / XCELL); cz++) {
        const a = crossCells.get(key(cx, cz));
        if (!a) continue;
        for (const c of a) { if (c._q === st) continue; c._q = st; const d = Math.hypot(c[0] - x, c[1] - z); if (d < best) best = d; }
      }
    return smoothstep(best / 4.5);
  }

  /** ближайшая по (d − w) дорога под точкой и её параметры; null, если ни одна не накрывает точку */
  const hit = { p: null, d: 0, side: 0, s: 0, lift: -1, x: 0, z: 0 };
  function under(x, z, margin, wantLift) {
    const list = segments(x, z, margin + 14);
    let best = null, bestScore = Infinity, bestLift = -1;
    let cf = 1, cfDone = false;
    for (let i = 0; i < list.length; i++) {
      const g = list[i], p = g.p;
      const dx = g.bx - g.ax, dz = g.bz - g.az;
      const L2 = dx * dx + dz * dz || 1e-9;
      let t = ((x - g.ax) * dx + (z - g.az) * dz) / L2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const px = g.ax + dx * t, pz = g.az + dz * t;
      const d = Math.hypot(x - px, z - pz);
      if (d > p.w + margin) continue;
      const side = (x - g.ax) * -dz + (z - g.az) * dx;      // > 0 — точка справа от направления дороги
      const s = g.s0 + g.len * t;
      const score = d - p.w;
      if (wantLift) {
        if (!cfDone) { cf = crossFactor(x, z); cfDone = true; }
        if (p.f & RF.BRIDGE) continue;                       // мосты — отдельно (deck())
        const l = liftOf(p, d, side, s, cf);
        if (l > bestLift) bestLift = l;
      }
      if (score < bestScore) { bestScore = score; best = g; hit.p = p; hit.d = d; hit.side = side; hit.s = s; hit.x = px; hit.z = pz; }
    }
    if (!best) return null;
    hit.lift = bestLift;
    return hit;
  }

  const R = {
    addTile, removeTile, segments, deckY, crossFactor,
    get tileCount() { return tiles.size; },
    pieces(k) { return tiles.get(k)?.pieces || null; },
    crossings(k) { return tiles.get(k)?.cross || null; },
    /** суммарный подъём дороги над рельефом в точке, 0 если дороги нет */
    lift(x, z) { const h = under(x, z, ROAD_SHOULDER + 4.5, true); return h && h.lift > 0 ? h.lift : 0; },
    /** покрытие под точкой (SURF) или −1 */
    surface(x, z) { const h = under(x, z, 0, false); return h ? h.p.s : -1; },
    /** дорога под точкой вместе с расстоянием до оси (для подписи улицы и перезапуска) */
    under(x, z, margin) { const h = under(x, z, margin, false); return h ? { piece: h.p, d: h.d, x: h.x, z: h.z, s: h.s } : null; },
    /** высшая поверхность моста в точке не выше yMax (верх полотна), или null */
    deck(x, z, yMax) {
      const list = segments(x, z, 14);
      let best = null;
      for (let i = 0; i < list.length; i++) {
        const g = list[i], p = g.p;
        if (!(p.f & RF.BRIDGE)) continue;
        const dx = g.bx - g.ax, dz = g.bz - g.az;
        const L2 = dx * dx + dz * dz || 1e-9;
        let t = ((x - g.ax) * dx + (z - g.az) * dz) / L2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const d = Math.hypot(x - (g.ax + dx * t), z - (g.az + dz * t));
        if (d > p.w + ROAD_SHOULDER) continue;
        const y = deckY(p, g.s0 + g.len * t);
        if (y <= yMax + 0.05 && (best === null || y > best)) best = y;
      }
      return best;
    },
    /** ближайшая проезжая часть (классы 1–8) в радиусе maxR: { x, z, dx, dz, w, name, piece } или null */
    nearestDrivable(x, z, maxR = 300) {
      const list = segments(x, z, maxR);
      let best = null, bestD = Infinity;
      for (let i = 0; i < list.length; i++) {
        const g = list[i], p = g.p;
        if (p.c < 1 || p.c > 8 || (p.f & RF.BRIDGE)) continue;
        const dx = g.bx - g.ax, dz = g.bz - g.az;
        const L2 = dx * dx + dz * dz || 1e-9;
        let t = ((x - g.ax) * dx + (z - g.az) * dz) / L2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const px = g.ax + dx * t, pz = g.az + dz * t;
        const d = Math.hypot(x - px, z - pz);
        if (d < bestD) { bestD = d; const L = Math.sqrt(L2); best = { x: px, z: pz, dx: dx / L, dz: dz / L, w: p.w, name: p.name, piece: p, d }; }
      }
      return best;
    },
  };
  return R;
}
