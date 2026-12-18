// js/city/buildings.js — дома из контуров OSM: стены с фасадами, плоские и двускатные крыши.
//
// Ориентация контура — как в geo.js (area2 > 0 — обход против часовой в XZ). Наружная нормаль
// ребра при положительном обходе — справа по ходу, при отрицательном — слева.
// Двускатная крыша — «шатёр» над контуром: высота растёт к коньку (линия посередине поперёк
// главной оси), треугольники контура режутся по коньку, а стены наращиваются вверх до крыши —
// так щипцы получаются сами, и для вогнутых домов тоже.
import * as THREE from 'three';
import { BLD, ROOF } from './defs.js';
import { GeoBuilder, triangulate, area2, pointInPoly } from './geo.js';
import { clamp } from '../util.js';

const lin = (hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
const H = (arr) => arr.map(lin);
/** палитры стен по типу (16 цветов, выбор — поле c здания) */
const PAL = {
  [BLD.HOUSE]: H(['#e8e2d2', '#ffffff', '#d9c27a', '#9fc0dc', '#86b08a', '#b9c9d6', '#c98f6a', '#a68a68', '#8a6a48', '#d8c0a0', '#b5654a', '#c9c2b4', '#e0d0b0', '#7fa3c0', '#b3c9a6', '#d6b98c']),
  [BLD.BLOCK]: H(['#d9cfb8', '#c9c2b0', '#e2ddd0', '#b9b2a2', '#cfb9a0', '#a8b0b4', '#d6c6a6', '#c0c8cc', '#bfb39a', '#d2c4b0', '#c8bda6', '#e5e0d4', '#b0aa9a', '#cbbfae', '#d8d0c0', '#c4b8a8']),
  [BLD.PUBLIC]: H(['#efece4', '#dcd8cc', '#e6dfd0', '#cfd6da', '#e9e3d6', '#d5cfc2', '#dad2c0', '#c8c4b8', '#e2dccf', '#d0cbc0', '#e5e0d6', '#cfc9bb', '#ded9ce', '#c4c8c8', '#e8e4da', '#d8d2c6']),
  [BLD.INDUSTRIAL]: H(['#9aa0a4', '#8a9298', '#b0b4b6', '#7f8a92', '#a7b0b6', '#6f7d86', '#b8bcc0', '#95a0a8', '#8e969c', '#a0a6aa', '#88949c', '#b4b8ba', '#7c868c', '#9da4a8', '#aab2b8', '#939a9e']),
  [BLD.GARAGE]: H(['#8a9a7a', '#9aa0a4', '#b0a898', '#7f8a80', '#a89a80', '#8c8c88', '#b8b0a0', '#6f8a70', '#98a08c', '#a8b0a4', '#8a8478', '#9c9484', '#b0b8a8', '#889890', '#a09a8c', '#b8bcb0']),
  [BLD.SHED]: H(['#8a9a7a', '#9aa0a4', '#b0a898', '#7f8a80', '#a89a80', '#8c8c88', '#b8b0a0', '#6f8a70', '#98a08c', '#a8b0a4', '#8a8478', '#9c9484', '#b0b8a8', '#889890', '#a09a8c', '#b8bcb0']),
  [BLD.CHURCH]: H(['#f4f1e8', '#ffffff', '#efe9dc', '#f6f3ec', '#ece6d8', '#f1ede4', '#f8f6f0', '#e9e2d4', '#f2eee6', '#fdfbf6', '#e6e0d2', '#f0ebdf', '#f5f2ea', '#eae4d6', '#f3efe6', '#ece8de']),
  [BLD.COMMERCIAL]: H(['#d8cfc0', '#b9c4cc', '#e0d8c8', '#a8b4bc', '#cfc6b4', '#c4ccd0', '#dcd4c4', '#b0bcc4', '#d2cabc', '#bcc8d0', '#e4dccd', '#c8d0d4', '#d4ccbe', '#b4c0c8', '#dcd5c8', '#c0ccd2']),
};
PAL[BLD.INDUSTRIAL][4] = lin('#8fa3b4'); PAL[BLD.INDUSTRIAL][9] = lin('#a89a80');
const ROOFS = H(['#7c3b2e', '#5d6266', '#8a4a3a', '#3f5f7a', '#4f6b48', '#6b6b66', '#9a5a40', '#55504a', '#8c3a2e', '#46505a']);
const FLAT_ROOF = lin('#4d5052');
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** стена a→c от нижних высот (y0a, y0c) до верхних (y1a, y1c); pos — контур положительной площади */
function wallQuad(B, a, c, y0a, y0c, y1a, y1c, pos, ua, uc, v0, v1a, v1c, color) {
  const aB = [a[0], y0a, a[1]], cB = [c[0], y0c, c[1]], aT = [a[0], y1a, a[1]], cT = [c[0], y1c, c[1]];
  // щипец крыши: одна из сторон вырождена (верх совпал с низом) — остаётся треугольник
  const flatA = Math.abs(y1a - y0a) < 1e-6, flatC = Math.abs(y1c - y0c) < 1e-6;
  if (pos) {
    if (flatA) B.tri(cB, aB, cT, [uc, v0, ua, v0, uc, v1c], color);
    else if (flatC) B.tri(cB, aB, aT, [uc, v0, ua, v0, ua, v1a], color);
    else B.quad(cB, aB, aT, cT, [uc, v0, ua, v0, ua, v1a, uc, v1c], color);
  } else {
    if (flatA) B.tri(aB, cB, cT, [ua, v0, uc, v0, uc, v1c], color);
    else if (flatC) B.tri(aB, cB, aT, [ua, v0, uc, v0, ua, v1a], color);
    else B.quad(aB, cB, cT, aT, [ua, v0, uc, v0, uc, v1c, ua, v1a], color);
  }
}
/** веер треугольников крышей лицом вверх (порядок точек любой) */
function fanUp(B, pts, color) {
  const a = pts[0], b = pts[1], c = pts[2];
  const pos = (b[0] - a[0]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[0] - a[0]) > 0;   // положительная площадь → лицом вниз
  for (let i = 1; i + 1 < pts.length; i++) {
    if (pos) B.tri(pts[0], pts[i + 1], pts[i], null, color); else B.tri(pts[0], pts[i], pts[i + 1], null, color);
  }
}
/** треугольник лицом вверх */
function triUp(B, a, b, c, color) {
  const pos = (b[0] - a[0]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[0] - a[0]) > 0;
  if (pos) B.tri(a, c, b, null, color); else B.tri(a, b, c, null, color);
}
/** плоская крыша/площадка: контур с дырами */
function cap(B, ring, holes, y, color) {
  const tris = triangulate(ring);
  for (let t = 0; t < tris.length; t += 3) {
    const i0 = tris[t], i1 = tris[t + 1], i2 = tris[t + 2];
    const mx = (ring[i0][0] + ring[i1][0] + ring[i2][0]) / 3, mz = (ring[i0][1] + ring[i1][1] + ring[i2][1]) / 3;
    if (holes && holes.some((h) => pointInPoly(mx, mz, h))) continue;
    B.tri([ring[i0][0], y, ring[i0][1]], [ring[i2][0], y, ring[i2][1]], [ring[i1][0], y, ring[i1][1]], null, color, [0, 1, 0]);
  }
}
function centroid(ring) { let x = 0, z = 0; for (const p of ring) { x += p[0]; z += p[1]; } return [x / ring.length, z / ring.length]; }
/** угол главной оси контура (метод компонент) */
function principalAngle(ring, c) {
  let sxx = 0, szz = 0, sxz = 0;
  for (const p of ring) { const x = p[0] - c[0], z = p[1] - c[1]; sxx += x * x; szz += z * z; sxz += x * z; }
  return 0.5 * Math.atan2(2 * sxz, sxx - szz);
}
/** отрезок вдоль контура: длины от первой вершины */
function ringLen(ring) {
  const u = [0];
  for (let i = 1; i <= ring.length; i++) u.push(u[i - 1] + Math.hypot(ring[i % ring.length][0] - ring[i - 1][0], ring[i % ring.length][1] - ring[i - 1][1]));
  return u;
}
/** резать многоугольник [x, z, q] полуплоскостью sign·(q − qm) ≥ 0 */
function clipHalf(pts, qm, sign) {
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length], da = (a[2] - qm) * sign, db = (b[2] - qm) * sign;
    if (da >= -1e-9) out.push(a);
    if ((da >= -1e-9) !== (db >= -1e-9)) { const t = da / (da - db); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]); }
  }
  return out;
}
/** параметры конька: ось, середина, полупролёт */
function ridge(ring, c, ang) {
  const dx = Math.cos(ang), dz = Math.sin(ang), nx = -dz, nz = dx, q = new Float64Array(ring.length);
  let qmin = Infinity, qmax = -Infinity;
  for (let i = 0; i < ring.length; i++) { q[i] = (ring[i][0] - c[0]) * nx + (ring[i][1] - c[1]) * nz; if (q[i] < qmin) qmin = q[i]; if (q[i] > qmax) qmax = q[i]; }
  return { dx, dz, nx, nz, q, qm: (qmin + qmax) / 2, hs: Math.max(0.6, (qmax - qmin) / 2) };
}

/** двускатная крыша над произвольным простым контуром + щипцы */
function tent(Broof, Bwall, ring, c, ang, eave, rise, pos, rc, mh, colorWall) {
  const R = ridge(ring, c, ang), k = rise / R.hs, n = ring.length;
  const fy = (qq) => eave + Math.max(0, k * (R.hs - Math.abs(qq - R.qm)));
  const tris = triangulate(ring);
  for (let t = 0; t < tris.length; t += 3) {
    const i0 = tris[t], i1 = tris[t + 1], i2 = tris[t + 2], q = R.q;
    const lo = Math.min(q[i0], q[i1], q[i2]) - R.qm, hi = Math.max(q[i0], q[i1], q[i2]) - R.qm;
    const pts = [i0, i1, i2].map((i) => [ring[i][0], ring[i][1], q[i]]);
    if (lo >= -1e-6 || hi <= 1e-6) fanUp(Broof, pts.map((p) => [p[0], fy(p[2]), p[1]]), rc);
    else for (const sg of [1, -1]) { const cut = clipHalf(pts, R.qm, sg); if (cut.length >= 3) fanUp(Broof, cut.map((p) => [p[0], fy(p[2]), p[1]]), rc); }
  }
  const u = ringLen(ring);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, a = ring[i], b = ring[j], qa = R.q[i], qb = R.q[j];
    if (Math.abs(qa - R.qm) < 0.05 && Math.abs(qb - R.qm) < 0.05) continue;
    if ((qa - R.qm) * (qb - R.qm) >= 0) {
      const ha = fy(qa), hb = fy(qb);
      if (Math.max(ha, hb) > eave + 0.02) wallQuad(Bwall, a, b, eave, eave, ha, hb, pos, u[i], u[j], 0, (ha - eave) / mh, (hb - eave) / mh, colorWall);
    } else {
      const t = (R.qm - qa) / (qb - qa), m = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], um = u[i] + (u[j] - u[i]) * t, hm = eave + rise;
      wallQuad(Bwall, a, m, eave, eave, fy(qa), hm, pos, u[i], um, 0, (fy(qa) - eave) / mh, rise / mh, colorWall);
      wallQuad(Bwall, m, b, eave, eave, hm, fy(qb), pos, um, u[j], 0, rise / mh, (fy(qb) - eave) / mh, colorWall);
    }
  }
}
/** упрощённая двускатная крыша (далёкие тайлы): призма над прямоугольником главной оси */
function prism(Broof, ring, c, ang, eave, rise, rc) {
  const R = ridge(ring, c, ang), u = ring.map((p) => (p[0] - c[0]) * R.dx + (p[1] - c[1]) * R.dz);
  const umin = Math.min(...u), umax = Math.max(...u);
  const P = (uu, qq, y) => [c[0] + R.dx * uu + R.nx * qq, y, c[1] + R.dz * uu + R.nz * qq];
  const A = P(umin, R.qm - R.hs, eave), Bv = P(umax, R.qm - R.hs, eave), C = P(umax, R.qm + R.hs, eave), D = P(umin, R.qm + R.hs, eave);
  const R0 = P(umin, R.qm, eave + rise), R1 = P(umax, R.qm, eave + rise);
  triUp(Broof, A, Bv, R1, rc); triUp(Broof, A, R1, R0, rc); triUp(Broof, D, R0, R1, rc); triUp(Broof, D, R1, C, rc);
}

/**
 * Дома тайла → [{ geometry, material }]. lod 0 — фасады с окнами и полные крыши,
 * lod ≥ 1 — чистый цвет вершин и простые крыши.
 */
export function buildBuildings(list, M, lod) {
  const B = { house: GeoBuilder(), block: GeoBuilder(), sheet: GeoBuilder(), vc: GeoBuilder(), roof: GeoBuilder() };
  const MOD = { house: [3.0, 2.8], block: [3.6, 3.0], sheet: [4, 4], vc: [1, 1] };
  for (const b of list) {
    if (!b.p || b.p.length < 3) continue;
    const k = b.k, pal = PAL[k] || PAL[BLD.HOUSE], color = pal[b.c & 15];
    const style = lod !== 0 ? 'vc' : k === BLD.HOUSE || k === BLD.CHURCH ? 'house' : k === BLD.INDUSTRIAL || k === BLD.GARAGE || k === BLD.SHED ? 'sheet' : 'block';
    const Bw = B[style], [mw, mh] = MOD[style], holes = b.i || [], v0 = (b.b - b.t) / mh;
    for (const ring of [b.p, ...holes]) {
      const n = ring.length;
      if (n < 3) continue;
      const pos = area2(ring) > 0, u = ringLen(ring);
      for (let i = 0; i < n; i++) {
        const a = ring[i], c = ring[(i + 1) % n];
        if (u[i + 1] - u[i] < 0.05) continue;
        wallQuad(Bw, a, c, b.b, b.b, b.t, b.t, pos, u[i] / mw, u[i + 1] / mw, v0, 0, 0, color);
      }
    }
    const rc = ROOFS[(b.c + k * 3) % ROOFS.length];
    if (b.r === ROOF.GABLE && b.p.length >= 3) {
      const c = centroid(b.p), ang = principalAngle(b.p, c), R = ridge(b.p, c, ang), pos = area2(b.p) > 0;
      const rise = clamp(R.hs * 0.42, 0.8, 3.4) + (k === BLD.CHURCH ? 1.5 : 0);
      if (lod === 0) tent(B.roof, Bw, b.p, c, ang, b.t, rise, pos, rc, mh, color);
      else prism(B.roof, b.p, c, ang, b.t, rise, rc);
    } else {
      cap(B.roof, b.p, holes, b.t + 0.02, k === BLD.INDUSTRIAL || k === BLD.GARAGE || k === BLD.SHED ? mix(FLAT_ROOF, color, 0.3) : FLAT_ROOF);
    }
  }
  const out = [];
  for (const [name, mat] of [['house', M.house], ['block', M.block], ['sheet', M.sheet], ['vc', M.vc], ['roof', M.roof]])
    if (!B[name].empty) out.push({ geometry: B[name].build(), material: mat });
  return out;
}
