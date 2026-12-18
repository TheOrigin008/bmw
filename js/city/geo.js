// js/city/geo.js — накопитель геометрии, триангуляция и 2D-помощники для сборки тайлов города.
//
// Ориентация: полигоны считаются в плоскости XZ как в обычной математике (x вправо, z «вверх»):
// area2 > 0 — обход против часовой. Наружная нормаль ребра (a→b) при таком обходе — справа: (dz, −dx).
import * as THREE from 'three';

/** Накопитель: треугольники/четырёхугольники → BufferGeometry (плоские нормали, uv, цвет вершин). */
export function GeoBuilder() {
  const pos = [], nrm = [], uv = [], col = [], idx = [];
  let n = 0;
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), nn = new THREE.Vector3();
  function push(p, u, v, c) {
    pos.push(p[0], p[1], p[2]); nrm.push(nn.x, nn.y, nn.z); uv.push(u, v);
    col.push(c[0], c[1], c[2]);
    return n++;
  }
  function face(a, b, c) {
    e1.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]); e2.set(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
    nn.crossVectors(e1, e2);
    return nn.lengthSq() > 1e-14 ? (nn.normalize(), true) : false;
  }
  const B = {
    get empty() { return n === 0; },
    get verts() { return n; },
    /** треугольник; нормаль по точкам (a,b,c — против часовой, если смотреть с лицевой стороны) или явная */
    tri(a, b, c, uvs, color, normal) {
      if (normal) nn.set(normal[0], normal[1], normal[2]);
      else if (!face(a, b, c)) return;
      const i0 = push(a, uvs ? uvs[0] : 0, uvs ? uvs[1] : 0, color);
      push(b, uvs ? uvs[2] : 0, uvs ? uvs[3] : 0, color);
      push(c, uvs ? uvs[4] : 0, uvs ? uvs[5] : 0, color);
      idx.push(i0, i0 + 1, i0 + 2);
    },
    /** четырёхугольник a-b-c-d по кругу; нормаль по (a,b,c) */
    quad(a, b, c, d, uvs, color, normal) {
      if (normal) nn.set(normal[0], normal[1], normal[2]);
      else if (!face(a, b, c)) return;
      const i0 = push(a, uvs ? uvs[0] : 0, uvs ? uvs[1] : 0, color);
      push(b, uvs ? uvs[2] : 0, uvs ? uvs[3] : 0, color);
      push(c, uvs ? uvs[4] : 0, uvs ? uvs[5] : 0, color);
      push(d, uvs ? uvs[6] : 0, uvs ? uvs[7] : 0, color);
      idx.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3);
    },
    build() {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      g.setIndex(n > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
      g.computeBoundingBox(); g.computeBoundingSphere();
      return g;
    },
  };
  return B;
}

/** Площадь с знаком в XZ (×1): > 0 — обход против часовой */
export function area2(pts) {
  let a = 0;
  for (let i = 0, n = pts.length; i < n; i++) { const p = pts[i], q = pts[(i + 1) % n]; a += p[0] * q[1] - q[0] * p[1]; }
  return a / 2;
}
/** «крест» в XZ: > 0 — точка b слева от луча o→a */
const cross2 = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[0] - o[1]) * (b[0] - o[0]);

/** Триангуляция простого полигона отсечением ушей. Точки — [x, z, …]; возвращает индексы тройками. */
export function triangulate(pts) {
  const n = pts.length;
  if (n < 3) return [];
  const idx = [];
  for (let i = 0; i < n; i++) idx.push(i);
  if (area2(pts) < 0) idx.reverse();                       // положительный обход
  const out = [];
  let guard = 0;
  while (idx.length > 3 && guard++ < 20000) {
    let ear = -1, lax = -1;
    const m = idx.length;
    for (let i = 0; i < m; i++) {
      const i0 = idx[(i + m - 1) % m], i1 = idx[i], i2 = idx[(i + 1) % m];
      const a = pts[i0], b = pts[i1], c = pts[i2];
      const cr = cross2(a, b, c);
      if (cr <= 1e-7) continue;                            // вогнутый или коллинеарный — не ухо
      lax = lax < 0 ? i : lax;
      let ok = true;
      for (let j = 0; j < m; j++) {
        const k = idx[j];
        if (k === i0 || k === i1 || k === i2) continue;
        const p = pts[k];
        if (cross2(a, b, p) >= -1e-9 && cross2(b, c, p) >= -1e-9 && cross2(c, a, p) >= -1e-9) { ok = false; break; }
      }
      if (ok) { ear = i; break; }
    }
    if (ear < 0) ear = lax;                                // грязный контур: режем первый выпуклый
    if (ear < 0) break;
    out.push(idx[(ear + m - 1) % m], idx[ear], idx[(ear + 1) % m]);
    idx.splice(ear, 1);
  }
  if (idx.length === 3) out.push(idx[0], idx[1], idx[2]);
  return out;
}

/** Точка внутри простого полигона (лучевым методом; границы не считаются) */
export function pointInPoly(x, z, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if ((a[1] > z) !== (b[1] > z) && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

/** [minX, minZ, maxX, maxZ] */
export function bboxOf(pts, out = [Infinity, Infinity, -Infinity, -Infinity]) {
  for (const p of pts) {
    if (p[0] < out[0]) out[0] = p[0];
    if (p[1] < out[1]) out[1] = p[1];
    if (p[0] > out[2]) out[2] = p[0];
    if (p[1] > out[3]) out[3] = p[1];
  }
  return out;
}

/**
 * Сгустить ломаную: точки не реже чем каждые maxStep метров. Возвращает [[x, z, s], …], s — путь от начала.
 * Точки входа — плоский массив [x0, z0, x1, z1, …].
 */
export function densify(flat, maxStep) {
  const out = [];
  let s = 0;
  for (let i = 0; i + 1 < flat.length; i += 2) {
    const ax = flat[i], az = flat[i + 1];
    if (i === 0) out.push([ax, az, 0]);
    if (i + 3 >= flat.length) break;
    const bx = flat[i + 2], bz = flat[i + 3];
    const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz);
    const n = Math.max(1, Math.ceil(len / maxStep));
    for (let k = 1; k <= n; k++) { const t = k / n; out.push([ax + dx * t, az + dz * t, s + len * t]); }
    s += len;
  }
  return out;
}

/** Детерминированный хеш числа → 0..1 */
export function hash01(n) {
  let x = (n | 0) + 0x9e3779b9;
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b); x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}
