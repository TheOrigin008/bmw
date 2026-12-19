// tools/lib/geom.mjs — плоская геометрия для выпечки города: упрощение линий,
// клип в прямоугольник/тайл, полигоны с дырками, растеризация, хэши и ПСЧ.
// Точки — пары [x, z] в метрах (мировая рамка игры). Без зависимостей.

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };

/** Округление до 0.1 м без «-0» — формат тайлов хранит десятые доли метра */
export function r1(v) {
  const r = Math.round(v * 10) / 10;
  return r === 0 ? 0 : r;
}

/** FNV-1a: детерминированный хэш строки → uint32 (вид зданий, сиды рассадки) */
export function hash32(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32 — быстрый детерминированный ПСЧ (рассадка деревьев по тайлам) */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Ключ вершины по координатам: у Overpass общие узлы разных линий приходят
 *  с побитово одинаковыми координатами, поэтому округление до 1e-7° (~1 см)
 *  надёжно склеивает их без настоящих id узлов (их при out geom не отдают). */
export const vkey = (lat, lon) => lat.toFixed(7) + ',' + lon.toFixed(7);
export const pkey = (p) => p[0].toFixed(3) + ',' + p[1].toFixed(3);

export function dist2(ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  return dx * dx + dz * dz;
}

/** Расстояние от точки до отрезка + параметр проекции */
export function distPointSeg(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const l2 = dx * dx + dz * dz;
  let t = l2 > 0 ? ((px - ax) * dx + (pz - az) * dz) / l2 : 0;
  t = clamp(t, 0, 1);
  const qx = ax + dx * t, qz = az + dz * t;
  const ex = px - qx, ez = pz - qz;
  return { d: Math.sqrt(ex * ex + ez * ez), t, qx, qz };
}

/** Ближайшая точка на ломаной; возвращает расстояние, s (длина по линии до проекции) и индекс сегмента */
export function nearestOnLine(px, pz, pts, cum = null) {
  let best = null;
  let s = 0;
  for (let i = 0; i + 1 < pts.length; i++) {
    const r = distPointSeg(px, pz, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
    if (!best || r.d < best.d) {
      const segLen = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
      best = { d: r.d, qx: r.qx, qz: r.qz, seg: i };
      best.s = s + segLen * r.t;
    }
    if (cum) s = cum[i + 1];
    else s += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
  }
  return best;
}

/** Накопленные длины по ломаной: cum[i] = длина от начала до точки i */
export function cumLen(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  }
  return cum;
}

/**
 * Дуглас–Пюкер с защитой вершин: prot[i] !== 0 — вершину не удалять никогда
 * (общие узлы нескольких линий: на них стоят перекрёстки).
 * Возвращает ИНДЕКСЫ сохранённых вершин по порядку.
 */
export function dpKeepIdx(pts, tol, prot = null) {
  const n = pts.length;
  if (n <= 2) { const all = []; for (let i = 0; i < n; i++) all.push(i); return all; }
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack = [[0, n - 1]];
  const t2 = tol * tol;
  while (stack.length) {
    const [a, b] = stack.pop();
    if (b - a < 2) continue;
    const ax = pts[a][0], az = pts[a][1];
    const dx = pts[b][0] - ax, dz = pts[b][1] - az;
    const l2 = dx * dx + dz * dz;
    let mi = -1, md = t2;
    for (let i = a + 1; i < b; i++) {
      let t = l2 > 0 ? ((pts[i][0] - ax) * dx + (pts[i][1] - az) * dz) / l2 : 0;
      t = clamp(t, 0, 1);
      const qx = ax + dx * t, qz = az + dz * t;
      const d2 = dist2(pts[i][0], pts[i][1], qx, qz);
      if (d2 > md) { md = d2; mi = i; }
    }
    if (mi >= 0) {
      keep[mi] = 1;
      stack.push([a, mi], [mi, b]);
    }
  }
  if (prot) for (let i = 0; i < n; i++) if (prot[i]) keep[i] = 1;
  const out = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(i);
  return out;
}

/** Дуглас–Пюкер: сразу точки */
export function dpSimplify(pts, tol, prot = null) {
  return dpKeepIdx(pts, tol, prot).map((i) => pts[i]);
}

/** Чётно-нечётный тест точки в кольце */
export function pointInRing(x, z, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], zi = ring[i][1], xj = ring[j][0], zj = ring[j][1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** Точка внутри полигона (внешнее кольцо + дырки), чётно-нечётно по всем кольцам */
export function pointInPolygon(x, z, rings) {
  let c = 0;
  for (const r of rings) if (pointInRing(x, z, r)) c++;
  return (c & 1) === 1;
}

/** Кратчайшее расстояние до границ колец */
export function distToRings(x, z, rings) {
  let d = Infinity;
  for (const r of rings) {
    const n = nearestOnLine(x, z, r);
    if (n && n.d < d) d = n.d;
  }
  return d;
}

/** Знаковое расстояние до полигона: <0 внутри */
export function signedDistPolygon(x, z, rings) {
  const inside = pointInPolygon(x, z, rings);
  const d = distToRings(x, z, rings);
  return inside ? -d : d;
}

/** Площадь кольца (знак = ориентация) */
export function ringArea(ring) {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    a += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  }
  return a / 2;
}

/** Центроид внешних колец (взвешенный по площади), точки-запаска для вырожденных */
export function ringsCentroid(outers) {
  let ax = 0, az = 0, at = 0;
  for (const r of outers) {
    const a = ringArea(r);
    let cx = 0, cz = 0;
    for (const p of r) { cx += p[0]; cz += p[1]; }
    const n = r.length || 1;
    cx /= n; cz /= n;
    ax += cx * Math.abs(a);
    az += cz * Math.abs(a);
    at += Math.abs(a);
  }
  if (at <= 0) {
    let cx = 0, cz = 0, n = 0;
    for (const r of outers) for (const p of r) { cx += p[0]; cz += p[1]; n++; }
    return n ? [cx / n, cz / n] : [0, 0];
  }
  return [ax / at, az / at];
}

/** Габариты (bbox) списка точек */
export function bboxOf(pts) {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const p of pts) {
    if (p[0] < x0) x0 = p[0];
    if (p[0] > x1) x1 = p[0];
    if (p[1] < z0) z0 = p[1];
    if (p[1] > z1) z1 = p[1];
  }
  return [x0, z0, x1, z1];
}

/**
 * Сазерленд–Ходжман: клип кольца выпуклым прямоугольником.
 * Возвращает массив колец (обычно 0 или 1).
 */
export function clipPolyRect(ring, rx0, rz0, rx1, rz1) {
  let poly = ring;
  // val(p) = sx*x + sz*z − c >= 0 — точка внутри полуплоскости
  // (для верхних границ константа заведомо отрицательная: −x + rx1 ≥ 0)
  const planes = [
    [1, 0, rx0],   // x >= rx0
    [-1, 0, -rx1], // x <= rx1
    [0, 1, rz0],   // z >= rz0
    [0, -1, -rz1], // z <= rz1
  ];
  for (const [sx, sz, c] of planes) {
    if (poly.length === 0) break;
    const out = [];
    const val = (p) => sx * p[0] + sz * p[1] - c;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const pj = poly[j], pi = poly[i];
      const vj = val(pj), vi = val(pi);
      if (vi >= 0) {
        if (vj < 0) out.push(isect(pj, pi, vj, vi));
        out.push(pi);
      } else if (vj >= 0) {
        out.push(isect(pj, pi, vj, vi));
      }
    }
    poly = out;
  }
  function isect(a, b, va, vb) {
    const t = va / (va - vb);
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  }
  return poly.length >= 3 ? [poly] : [];
}

/** Клип полигона с дырками: каждое кольцо независимо (для выпуклого тайла корректно) */
export function clipPolysRect(rings, rx0, rz0, rx1, rz1) {
  const out = [];
  for (const r of rings) out.push(...clipPolyRect(r, rx0, rz0, rx1, rz1));
  return out;
}

/** Лианг–Барски: клип ломаной в прямоугольник → список кусков по ≥2 точки */
export function clipLineRect(pts, rx0, rz0, rx1, rz1) {
  const lines = [];
  let cur = null;
  const eps = 1e-9;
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
    cut(-dx, ax - rx0);
    cut(dx, rx1 - ax);
    cut(-dz, az - rz0);
    cut(dz, rz1 - az);
    if (!ok) { cur = null; continue; }
    if (t1 - t0 < eps) { continue; }
    const sx = ax + dx * t0, sz = az + dz * t0, ex = ax + dx * t1, ez = az + dz * t1;
    if (cur && Math.abs(cur[cur.length - 1][0] - sx) < 1e-6 && Math.abs(cur[cur.length - 1][1] - sz) < 1e-6) {
      if (Math.abs(ex - sx) > eps || Math.abs(ez - sz) > eps) cur.push([ex, ez]);
    } else {
      if (cur && cur.length >= 2) lines.push(cur);
      cur = [[sx, sz]];
      if (Math.abs(ex - sx) > eps || Math.abs(ez - sz) > eps) cur.push([ex, ez]);
    }
  }
  if (cur && cur.length >= 2) lines.push(cur);
  return lines;
}

/**
 * Растеризация полигона (внешние кольца + дырки, чётно-нечётно) по ячейкам сетки.
 * emit(i, j) для каждой ячейки, чей ЦЕНТР попал внутрь. Тяжёлые полигоны
 * заранее ограничены своим bbox снаружи.
 */
export function rasterizeRings(rings, gx0, gz0, step, nx, nz, emit) {
  const edges = [];
  let ymin = Infinity, ymax = -Infinity;
  for (const r of rings) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const az = r[j][1], bz = r[i][1];
      if (az === bz) continue;
      edges.push([r[j][0], az, r[i][0], bz]);
      if (Math.min(az, bz) < ymin) ymin = Math.min(az, bz);
      if (Math.max(az, bz) > ymax) ymax = Math.max(az, bz);
    }
  }
  if (!edges.length) return;
  let j0 = Math.ceil((ymin - gz0) / step - 0.5), j1 = Math.floor((ymax - gz0) / step - 0.5);
  j0 = clamp(j0, 0, nz - 1);
  j1 = clamp(j1, 0, nz - 1);
  const xs = [];
  for (let j = j0; j <= j1; j++) {
    const zc = gz0 + (j + 0.5) * step;
    xs.length = 0;
    for (const [ax, az, bx, bz] of edges) {
      if ((az > zc) !== (bz > zc)) xs.push(ax + ((zc - az) * (bx - ax)) / (bz - az));
    }
    if (xs.length < 2) continue;
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      let i0 = Math.ceil((xs[k] - gx0) / step - 0.5);
      let i1 = Math.floor((xs[k + 1] - gx0) / step - 0.5);
      i0 = clamp(i0, 0, nx - 1);
      i1 = clamp(i1, 0, nx - 1);
      for (let i = i0; i <= i1; i++) emit(i, j);
    }
  }
}

/**
 * Сшивка открытых линий в кольца для мультиполигонов. Overpass при out geom
 * не отдаёт id узлов, поэтому кольца клеим по совпадению концов (округление
 * до 1e-6°). members: [{role:'outer'|'inner', pts:[[lat,lon]...]}]
 */
export function stitchRings(members) {
  const key = (p) => p[0].toFixed(6) + ',' + p[1].toFixed(6);
  const rings = [];
  const open = [];
  for (const m of members) {
    if (!m.pts || m.pts.length < 2) continue;
    const pts = [];
    for (const p of m.pts) {
      const n = pts.length;
      if (n && pts[n - 1][0] === p[0] && pts[n - 1][1] === p[1]) continue;
      pts.push(p);
    }
    if (pts.length < 2) continue;
    if (key(pts[0]) === key(pts[pts.length - 1])) {
      if (pts.length >= 4) rings.push({ role: m.role, pts: pts.slice(0, -1) });
    } else {
      open.push({ role: m.role, pts });
    }
  }
  // Жадная сшивка: прицепляем линии к цепочке с обоих концов, пока не замкнётся
  while (open.length) {
    const seed = open.pop();
    let chain = seed.pts.slice();
    let role = seed.role;
    let stuck = false;
    while (key(chain[0]) !== key(chain[chain.length - 1]) && !stuck) {
      stuck = true;
      const endK = key(chain[chain.length - 1]);
      const startK = key(chain[0]);
      for (let i = 0; i < open.length; i++) {
        const o = open[i];
        const k0 = key(o.pts[0]), k1 = key(o.pts[o.pts.length - 1]);
        if (k0 === endK) {
          chain = chain.concat(o.pts.slice(1));
          open.splice(i, 1);
          stuck = false;
          break;
        }
        if (k1 === endK) {
          chain = chain.concat(o.pts.slice().reverse().slice(1));
          open.splice(i, 1);
          stuck = false;
          break;
        }
        if (k1 === startK) {
          chain = o.pts.slice(0, -1).concat(chain);
          open.splice(i, 1);
          stuck = false;
          break;
        }
        if (k0 === startK) {
          chain = o.pts.slice().reverse().slice(0, -1).concat(chain);
          open.splice(i, 1);
          stuck = false;
          break;
        }
      }
    }
    if (key(chain[0]) === key(chain[chain.length - 1]) && chain.length >= 4) {
      rings.push({ role, pts: chain.slice(0, -1) });
    }
    // незакрытые обрывки выбрасываем (кривые данные), их считает вызывающий
  }
  return rings;
}

/** Точка внутри прямоугольника */
export const inRect = (x, z, r) => x >= r[0] && z >= r[1] && x <= r[2] && z <= r[3];

/** Пересекается ли прямоугольник с полигоном (вершина в Rect, ребро пересекает сторону, угол в полигоне) */
export function rectIntersectsPolygon(rect, rings) {
  const [x0, z0, x1, z1] = rect;
  const corners = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
  for (const ring of rings) {
    for (const p of ring) if (inRect(p[0], p[1], rect)) return true;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      if (segIntersectsRect(ring[j], ring[i], rect)) return true;
    }
  }
  for (const c of corners) if (pointInPolygon(c[0], c[1], rings)) return true;
  return false;
}

/** Пересекает ли отрезок сторону прямоугольника (или лежит целиком внутри) */
function segIntersectsRect(a, b, rect) {
  const [x0, z0, x1, z1] = rect;
  // если оба конца по одну сторону — быстро выходим
  if ((a[0] < x0 && b[0] < x0) || (a[0] > x1 && b[0] > x1)) return false;
  if ((a[1] < z0 && b[1] < z0) || (a[1] > z1 && b[1] > z1)) return false;
  // пересечение с 4 сторонами
  const segs = [
    [x0, z0, x1, z0], [x1, z0, x1, z1], [x1, z1, x0, z1], [x0, z1, x0, z0],
  ];
  for (const [cx0, cz0, cx1, cz1] of segs) {
    const d = (bx - a[0]) * (cz1 - cz0) - (bz - a[1]) * (cx1 - cx0);
    const e = (cx1 - cx0) * (a[1] - cz0) - (cz1 - cz0) * (a[0] - cx0);
    const f = (cx1 - cx0) * (b[1] - cz0) - (cz1 - cz0) * (b[0] - cx0);
    if (d === 0) continue;
    const tA = e / d, tB = -f / d;
    const eps = -1e-9;
    if (tA >= eps && tA <= 1 + 1e-9 && tB >= eps && tB <= 1 + 1e-9) return true;
  }
  // целиком внутри
  return inRect(a[0], a[1], rect) || inRect(b[0], b[1], rect);
}
