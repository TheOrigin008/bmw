// js/util.js — общие помощники для всех модулей «Моё баварское лето»
//
// ЕДИНИЦЫ: метры, секунды. Y — вверх. Пол гаража y=0.
// МАШИНА стоит в мировом нуле носом в +X. Система координат машины:
//   origin на земле между осями, +X вперёд, +Y вверх, +Z вправо (пассажир), водитель слева (z<0).
// Цвет краски: PAINT.color (Graphite Metallic).
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

export const DEG = Math.PI / 180;
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
export const easeInOut = (k) => (k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2);
export const easeOut = (k) => 1 - Math.pow(1 - k, 3);

export const PAINT = { color: '#707177', name: 'Graphite Metallic' };

/** Детерминированный ГПСЧ — для миров/лесов, чтобы картинка не менялась между запусками */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const rnd = (a = 1, b) => (b === undefined ? Math.random() * a : a + Math.random() * (b - a));

/** Материал. Если переданы «физические» опции (clearcoat и т.п.) — MeshPhysicalMaterial, иначе Standard. */
export function mat(color, o = {}) {
  const params = { color: new THREE.Color(color), roughness: 0.5, metalness: 0, ...o };
  const physical = ['clearcoat', 'clearcoatRoughness', 'transmission', 'sheen', 'iridescence', 'reflectivity', 'specularIntensity', 'thickness'].some(k => k in o);
  return physical ? new THREE.MeshPhysicalMaterial(params) : new THREE.MeshStandardMaterial(params);
}
/** Краска кузова — всем деталям кузова брать ОТСЮДА (подсветка в игре клонирует материал сама). */
export function paintMat() { return mat(PAINT.color, { roughness: 0.34, metalness: 0.49, clearcoat: .54, clearcoatRoughness: 0.05 }); }

export function mesh(geo, material, x = 0, y = 0, z = 0, parent = null, shadows = true) {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  m.castShadow = shadows; m.receiveShadow = shadows;
  if (parent) parent.add(m);
  return m;
}
export function group(x = 0, y = 0, z = 0, parent = null) {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  if (parent) parent.add(g);
  return g;
}
export function place(o, x, y, z, rx = 0, ry = 0, rz = 0) { o.position.set(x, y, z); o.rotation.set(rx, ry, rz); return o; }

export function box(w, h, d, material, x, y, z, parent) { return mesh(new THREE.BoxGeometry(w, h, d), material, x, y, z, parent); }
/** Скруглённый бокс — вместо острого BoxGeometry везде, где важна «не-кубическая» форма */
export function rbox(w, h, d, r, material, x, y, z, parent) {
  return mesh(new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2, h / 2, d / 2)), material, x, y, z, parent);
}
/** Цилиндр, ось Y */
export function cyl(rTop, rBot, h, seg, material, x, y, z, parent) {
  return mesh(new THREE.CylinderGeometry(rTop, rBot, h, seg), material, x, y, z, parent);
}
/** Цилиндр, ось X */
export function cylX(rTop, rBot, h, seg, material, x, y, z, parent) { return place(cyl(rTop, rBot, h, seg, material, x, y, z, parent), x, y, z, 0, 0, -Math.PI / 2); }
/** Цилиндр, ось Z */
export function cylZ(rTop, rBot, h, seg, material, x, y, z, parent) { return place(cyl(rTop, rBot, h, seg, material, x, y, z, parent), x, y, z, Math.PI / 2, 0, 0); }
/** Кольцо/шайба в плоскости XZ */
export function torus(r, tube, material, x, y, z, parent, rx = Math.PI / 2) {
  return mesh(new THREE.TorusGeometry(r, tube, 12, 32), material, x, y, z, parent, true).rotateX(rx);
}

/** Труба по точкам [[x,y,z],...] (Catmull-Rom) */
export function tube(points, radius, material, o = {}) {
  const curve = new THREE.CatmullRomCurve3(points.map(p => (p.isVector3 ? p.clone() : new THREE.Vector3(...p))));
  const geo = new THREE.TubeGeometry(curve, o.seg || Math.max(12, points.length * 8), radius, o.radial || 12, false);
  return mesh(geo, material, 0, 0, 0, o.parent);
}
/** Тело вращения: profile = [[радиус, y],...] */
export function lathe(profile, seg, material, x, y, z, parent) {
  return mesh(new THREE.LatheGeometry(profile.map(p => new THREE.Vector2(p[0], p[1])), seg), material, x, y, z, parent);
}
/** Тонкий «ручеёк» жидкости/тросик с провисанием между двумя точками */
export function droopTube(a, b, sag, radius, material, o = {}) {
  const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5); mid.y -= sag;
  return tube([a, mid, b], radius, material, o);
}

/** Замкнутый полигон из [[x,y],...] */
export function polygon(points, holes = []) {
  const s = new THREE.Shape();
  s.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) s.lineTo(points[i][0], points[i][1]);
  s.closePath();
  for (const h of holes) s.holes.push(h);
  return s;
}
/** Круглое отверстие в Shape (арка колеса) */
export function arcHole(cx, cy, r, start = 0, end = Math.PI * 2) {
  const p = new THREE.Path(); p.absarc(cx, cy, r, start, end, true); return p;
}
/** Скруглённый прямоугольник как Shape, центр в (0,0) */
export function roundedRectShape(w, h, r) {
  const s = new THREE.Shape(); const x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  return s;
}
/**
 * Выдавливание Shape (профиль в плоскости XY) вдоль Z. По умолчанию центрировано по z=0.
 * bevel>0 даёт скруглённые рёбра — основа «не-кубического» стиля игры.
 */
export function extrudeZ(shape, depth, o = {}) {
  const b = o.bevel || 0;
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: b > 0, bevelThickness: b, bevelSize: b, bevelSegments: o.bevelSegments || 4, curveSegments: o.curveSegments || 24,
  });
  if (o.centered !== false) geo.translate(0, 0, -depth / 2);
  return geo;
}
export function extrudeMeshZ(shape, depth, material, o = {}) { return mesh(extrudeZ(shape, depth, o), material, o.x || 0, o.y || 0, o.z || 0, o.parent); }

/** Canvas-текстура: draw(g, W, H) */
export function canvasTex(w, h, draw, o = {}) {
  if (typeof document === 'undefined') { // node: заглушка вместо текстуры
    return new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
  }
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'); draw(g, w, h);
  const t = new THREE.CanvasTexture(c);
  if (o.srgb !== false) t.colorSpace = THREE.SRGBColorSpace;
  if (o.repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(o.repeat[0], o.repeat[1]); }
  t.anisotropy = o.aniso || 8;
  return t;
}
/** Плоскость с текстом (шильдик, надпись на крышке, табличка). size — px шрифта. */
export function labelMesh(text, w, h, o = {}) {
  const tw = o.tw || 512, th = o.th || Math.max(32, Math.round(512 * h / w));
  const tex = canvasTex(tw, th, (g, W, H) => {
    if (o.bg) { g.fillStyle = o.bg; g.fillRect(0, 0, W, H); }
    g.fillStyle = o.color || '#fff';
    g.font = `${o.weight || 'bold'} ${o.size || Math.round(H * 0.62)}px ${o.font || 'Arial, Helvetica, sans-serif'}`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, W / 2, H / 2);
  });
  const m = mesh(new THREE.PlaneGeometry(w, h), mat('#ffffff', { map: tex, transparent: !o.bg, roughness: o.rough ?? 0.6, metalness: o.metal ?? 0, side: o.side || THREE.FrontSide }), 0, 0, 0, o.parent, false);
  return m;
}

export function setShadows(root, cast = true, receive = true) {
  root.traverse(o => { if (o.isMesh) { o.castShadow = cast; o.receiveShadow = receive; } });
  return root;
}
export function triCount(root) {
  let n = 0;
  root.traverse(o => { if (o.isMesh) { const g = o.geometry; n += (g.index ? g.index.count : g.attributes.position.count) / 3 * (o.isInstancedMesh ? o.count : 1); } });
  return Math.round(n);
}
export function bbox(root) { return new THREE.Box3().setFromObject(root); }
