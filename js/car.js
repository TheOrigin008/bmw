// js/car.js — BMW E36 седан: кузов, салон, подкапотное пространство.
//
// ЕДИНИЦЫ: метры. Машина в мировом нуле, нос в +X, Y вверх, +Z вправо (пассажир),
// водитель слева (z ≈ -0.37). Origin на земле между осями (см. js/util.js).
// Экспорт: CAR (габариты/точки привязки) и createE36() -> RIG.
//
// КОНСТРУКЦИЯ (по рецепту, без «майнкрафт-куба»):
//  - боковые панели: extrudeZ бокового профиля (bevel 0.05 — мягкое «плечо»),
//    толщина 0.20, наружная плоскость z = ±0.855; в Shape — проёмы арок и дверей;
//  - центральная «ванна»: пол салона, щиток передка (x 0.845), задняя стенка,
//    носовой блок (лицо решётки/фар) и задний блок (полка/багажник/бампер);
//  - моторный отсек ОТКРЫТ снизу и пуст в зоне x 0.84..1.94, |z| < 0.56,
//    y 0.18..0.88 — туда ставится двигатель (rig.bay.mount);
//  - «теплица»: А/С-стойки и крыша — краска (один замкнутый силуэт),
//    лобовое/заднее/боковые стёкла — тонкие утопленные панели, за ними воздух;
//  - капот — отдельная пластина по линии капота в hoodPivot (шарнир у «жабр»).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  mat, paintMat, mesh, group, place, box, rbox, cyl, cylX, cylZ, torus, tube, lathe,
  polygon, roundedRectShape, extrudeZ, canvasTex, labelMesh, clamp, smoothstep,
} from './util.js';

const D2R = Math.PI / 180;

/** Габариты и точки привязки (используются главным кодом и другими модулями) */
export const CAR = {
  length: 4.43, width: 1.71, height: 1.385,
  wheelbase: 2.70, axleX: 1.35, trackZ: 0.74,
  tireR: 0.315, tireW: 0.205, rimR: 0.19,
  driverEye: new THREE.Vector3(0.02, 1.14, -0.37),            // глаза водителя (локально)
  bay: {
    firewallX: 0.82, noseX: 2.04, radiatorX: 1.98, halfWidth: 0.80,
    mount: new THREE.Vector3(1.36, 0.42, 0), floorY: 0.36,
  },
  liftPoints: [[0.72, -0.72], [0.72, 0.72], [-0.72, -0.72], [-0.72, 0.72]], // [x,z] точки подхвата
};

/* ====================== геометрия профилей ====================== */

const SILL = 0.22, ARCH_R = 0.42, ARCH_CY = 0.315;
const ARCH_DX = Math.sqrt(ARCH_R * ARCH_R - (ARCH_CY - SILL) * (ARCH_CY - SILL)); // ≈0.409
const A_R = -Math.asin((ARCH_CY - SILL) / ARCH_R);        // угол арки со стороны носа
const A_L = -Math.PI - A_R;                                // со стороны багажника

/** Прямоугольный проём со скруглёнными углами как Path (для holes) */
function roundedHole(x0, x1, y0, y1, r) {
  const p = new THREE.Path();
  p.moveTo(x0 + r, y0);
  p.lineTo(x1 - r, y0); p.quadraticCurveTo(x1, y0, x1, y0 + r);
  p.lineTo(x1, y1 - r); p.quadraticCurveTo(x1, y1, x1 - r, y1);
  p.lineTo(x0 + r, y1); p.quadraticCurveTo(x0, y1, x0, y1 - r);
  p.lineTo(x0, y0 + r); p.quadraticCurveTo(x0, y0, x0 + r, y0);
  p.closePath();
  return p;
}

/** Боковая панель кузова: силуэт с арками + проёмы дверей */
function sideShape() {
  const s = new THREE.Shape();
  s.moveTo(2.16, 0.30);
  s.lineTo(2.205, 0.44);
  s.quadraticCurveTo(2.215, 0.55, 2.185, 0.62);   // верх переднего бампера
  s.lineTo(2.10, 0.83);                           // лицо фар/решётки (наклонено назад)
  s.quadraticCurveTo(2.075, 0.868, 2.03, 0.87);   // кромка капота
  s.quadraticCurveTo(1.35, 0.965, 0.80, 0.998);   // капот
  s.lineTo(0.70, 1.005);
  s.quadraticCurveTo(-0.4, 1.03, -1.58, 1.01);    // линия пояса
  s.quadraticCurveTo(-1.98, 1.0, -2.09, 0.985);   // крышка багажника
  s.quadraticCurveTo(-2.185, 0.96, -2.20, 0.85);  // задняя панель
  s.lineTo(-2.205, 0.60);
  s.quadraticCurveTo(-2.20, 0.45, -2.16, 0.30);   // задний бампер
  s.lineTo(-1.86, 0.245);
  s.lineTo(-1.759, SILL);
  s.absarc(-1.35, ARCH_CY, ARCH_R, A_L, A_R, true); // арка заднего колеса
  s.lineTo(0.941, SILL);
  s.absarc(1.35, ARCH_CY, ARCH_R, A_L, A_R, true);  // арка переднего колеса
  s.lineTo(2.05, 0.255);
  s.closePath();
  // проёмы дверей (между ними — В-стойка)
  s.holes.push(roundedHole(0.66, -0.12, 0.28, 0.975, 0.06));  // передняя дверь
  s.holes.push(roundedHole(-0.26, -0.86, 0.28, 0.975, 0.06)); // задняя дверь
  return s;
}

/** Центральная «ванна»: щиток передка + пол салона + задняя стенка (П-образная) */
function tubShape() {
  const s = new THREE.Shape();
  s.moveTo(0.88, 0.205);                 // моторная сторона щитка, низ
  s.lineTo(0.88, 0.78);                  // щиток вверх
  s.quadraticCurveTo(0.84, 0.965, 0.755, 0.99); // «жабры» к основанию лобового
  s.lineTo(-1.17, 0.96);                 // полка под основание теплицы
  s.lineTo(-1.19, 0.36);                 // задняя стенка салона вниз
  s.lineTo(0.80, 0.36);                  // пол ванны (салон)
  s.lineTo(0.80, 0.205);                 // салонная сторона щитка вниз
  s.closePath();
  return s;
}

/** Носовой блок: лицо решётки/фар + бамперная часть, между крыльями */
function noseShape() {
  const s = new THREE.Shape();
  s.moveTo(2.03, 0.87);
  s.lineTo(1.96, 0.858);                 // кромка капота над проёмом
  s.lineTo(1.96, 0.205);                 // стенка проёма вниз
  s.lineTo(2.16, 0.28);                  // под носом к бамперу
  s.lineTo(2.205, 0.44);
  s.quadraticCurveTo(2.215, 0.55, 2.185, 0.62);
  s.lineTo(2.10, 0.83);
  s.closePath();
  return s;
}

/** Задний блок: полка, крышка багажника, задний бампер, днище */
function rearShape() {
  const s = new THREE.Shape();
  s.moveTo(-1.16, 0.245);
  s.lineTo(-1.16, 0.965);                // стык с задней стенкой ванны
  s.quadraticCurveTo(-1.40, 0.99, -1.58, 1.01);
  s.quadraticCurveTo(-1.98, 1.0, -2.09, 0.985);
  s.quadraticCurveTo(-2.185, 0.96, -2.20, 0.85);
  s.lineTo(-2.205, 0.60);
  s.quadraticCurveTo(-2.20, 0.45, -2.16, 0.30);
  s.lineTo(-1.86, 0.245);
  s.closePath();
  return s;
}

/** Мягкое изменение ширины по высоте: «бочка» на уровне пояса, поджатие порога */
function taperZ(geo, fn) {
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) * fn(p.getY(i)));
  p.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}
const bodyTaper = (y) =>
  (1 + 0.02 * Math.exp(-Math.pow((y - 0.62) / 0.18, 2))) *       // развал крыльев
  (1 - 0.05 * smoothstep(clamp((0.50 - y) / 0.30, 0, 1))) *      // поджатие порога
  (1 - 0.02 * smoothstep(clamp((y - 0.82) / 0.20, 0, 1)));       // сужение к поясу

/** Наклонная панель-стекло: Shape (x — поперёк, y — вдоль склона); третья ось = X×Y */
function rakedPane(pts, thickness, basis, material, parent) {
  const geo = extrudeZ(polygon(pts), thickness, { centered: true, curveSegments: 4, bevelEnabled: false });
  const m = mesh(geo, material, 0, 0, 0, parent, false);
  const zAxis = new THREE.Vector3().crossVectors(basis[0], basis[1]); // правая тройка, иначе det = -1
  m.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(basis[0], basis[1], zAxis));
  return m;
}

/* ====================== текстуры ====================== */

/** Эмблема BMW: чёрный обод, белое поле, синие/белые сектора */
function roundelTex(px = 128) {
  return canvasTex(px, px, (g, W) => {
    const c = W / 2;
    g.fillStyle = '#0b0d10'; g.beginPath(); g.arc(c, c, c, 0, 7); g.fill();
    g.fillStyle = '#f2f5f8'; g.beginPath(); g.arc(c, c, c * 0.84, 0, 7); g.fill();
    g.fillStyle = '#2f6fc2';
    for (const a0 of [-Math.PI / 2, Math.PI / 2]) {                 // верх-право и низ-лево синие
      g.beginPath(); g.moveTo(c, c); g.arc(c, c, c * 0.84, a0, a0 + Math.PI / 2); g.closePath(); g.fill();
    }
  });
}

/** Циферблат: 'speed' 0-240 км/ч | 'tach' 0-7 ×1000 с отсечкой | 'fuel' | 'temp' | 'clock' */
function dialTex(kind) {
  return canvasTex(256, 256, (g, W) => {
    const c = W / 2;
    g.fillStyle = '#0a0c0e'; g.beginPath(); g.arc(c, c, c, 0, 7); g.fill();
    if (kind === 'clock') { // часы в центре торпедо
      g.strokeStyle = '#c9ced3'; g.lineWidth = 5;
      g.beginPath(); g.arc(c, c, 108, 0, 7); g.stroke();
      g.strokeStyle = '#e8ecef'; g.lineWidth = 7; g.lineCap = 'round';
      g.beginPath(); g.moveTo(c, c); const aH = (10 / 12) * Math.PI * 2 - Math.PI / 2 + (10 / 60) * 0.5;
      g.lineTo(c + Math.cos(aH) * 55, c + Math.sin(aH) * 55);
      const aM = (10 / 60) * Math.PI * 2 - Math.PI / 2;
      g.moveTo(c, c); g.lineTo(c + Math.cos(aM) * 85, c + Math.sin(aM) * 85); g.stroke();
      return;
    }
    if (kind === 'fuel' || kind === 'temp') { // маленькие полукруглые приборы
      const a0 = 210 * D2R, a1 = 330 * D2R;
      g.strokeStyle = '#c9ced3'; g.lineWidth = 3;
      g.beginPath(); g.arc(c, c, 92, a0, a1); g.stroke();
      g.strokeStyle = '#5a6067'; g.lineWidth = 2;
      for (const a of [a0, 270 * D2R, a1]) {
        g.beginPath();
        g.moveTo(c + Math.cos(a) * 92, c - Math.sin(a) * 92);
        g.lineTo(c + Math.cos(a) * 104, c - Math.sin(a) * 104);
        g.stroke();
      }
      g.font = 'bold 30px Arial'; g.textAlign = 'center';
      if (kind === 'fuel') {
        g.fillStyle = '#d33'; g.fillText('E', c - 88, c - 40);
        g.fillStyle = '#e8ecef'; g.fillText('F', c + 88, c - 40);
        g.fillStyle = '#e8a33d'; g.font = '20px Arial'; g.fillText('FUEL', c, c - 64);
      } else {
        g.fillStyle = '#3d9adf'; g.fillText('C', c - 88, c - 40);
        g.fillStyle = '#d33'; g.fillText('H', c + 88, c - 40);
        g.fillStyle = '#e8a33d'; g.font = '20px Arial'; g.fillText('TEMP', c, c - 64);
      }
      return;
    }
    const max = kind === 'speed' ? 240 : 7, step = kind === 'speed' ? 10 : 0.5;
    const major = kind === 'speed' ? 20 : 1, labelEvery = kind === 'speed' ? 40 : 1;
    const aOf = (v) => (135 + 270 * (v / max)) * D2R;
    if (kind === 'tach') { // красная зона отсечки 6500-7000
      g.strokeStyle = '#c2372c'; g.lineWidth = 10;
      g.beginPath(); g.arc(c, c, 112, -aOf(6.5), -aOf(max), false); g.stroke();
    }
    for (let v = 0; v <= max + 1e-6; v += step) {
      const a = aOf(v), big = Math.abs(v / major - Math.round(v / major)) < 1e-6;
      const r1 = big ? 96 : 106, r2 = 112;
      g.strokeStyle = big ? '#e8ecef' : '#8a9096'; g.lineWidth = big ? 3.5 : 1.6;
      g.beginPath();
      g.moveTo(c + Math.cos(a) * r1, c - Math.sin(a) * r1);
      g.lineTo(c + Math.cos(a) * r2, c - Math.sin(a) * r2);
      g.stroke();
      if (big && Math.abs(v / labelEvery - Math.round(v / labelEvery)) < 1e-6) {
        g.fillStyle = '#e8ecef'; g.font = `bold ${kind === 'speed' ? 24 : 30}px Arial`;
        g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(String(Math.round(v)), c + Math.cos(a) * 74, c - Math.sin(a) * 74);
      }
    }
    g.fillStyle = '#e8a33d'; g.font = 'bold 19px Arial'; g.textAlign = 'center';
    g.fillText(kind === 'speed' ? 'km/h' : '1/min ×1000', c, c + 58);
  });
}

/* ====================== сборка колеса ====================== */

/** Геометрия литого диска 15" (семь широких спиц + 5 болтов), лицо в +Z, ось Z */
function rimGeometry() {
  const parts = [];
  const barrel = new THREE.LatheGeometry(
    [[0.180, -0.088], [0.190, -0.074], [0.190, 0.074], [0.180, 0.088]].map(p => new THREE.Vector2(p[0], p[1])), 24);
  barrel.rotateX(Math.PI / 2);
  parts.push(barrel);
  const hub = new THREE.CylinderGeometry(0.056, 0.056, 0.08, 16); hub.rotateX(Math.PI / 2); hub.translate(0, 0, 0.05);
  parts.push(hub);
  const lip = new THREE.TorusGeometry(0.183, 0.008, 8, 28); lip.translate(0, 0, 0.082);
  parts.push(lip);
  for (let k = 0; k < 7; k++) {                       // семь широких спиц
    const sp = new THREE.BoxGeometry(0.055, 0.150, 0.020);
    sp.translate(0, 0.115, 0.062);
    sp.rotateZ(k * Math.PI * 2 / 7);
    parts.push(sp);
  }
  for (let k = 0; k < 5; k++) {                       // пять болтов
    const a = k * Math.PI * 2 / 5 + 0.3;
    const lug = new THREE.CylinderGeometry(0.008, 0.008, 0.014, 8);
    lug.rotateX(Math.PI / 2);
    lug.translate(Math.cos(a) * 0.062, Math.sin(a) * 0.062, 0.086);
    parts.push(lug);
  }
  return mergeGeometries(parts, false);
}

/** Крыльчатка вентилятора: ступица + 7 лопастей одним Mesh (крутится с двигателем) */
function fanGeometry() {
  const parts = [];
  const hub = new THREE.CylinderGeometry(0.045, 0.045, 0.05, 12); hub.rotateX(Math.PI / 2);
  parts.push(hub);
  for (let k = 0; k < 7; k++) {
    const b = new THREE.BoxGeometry(0.055, 0.150, 0.010);
    b.translate(0, 0.105, 0);
    b.rotateX(0.55);                                  // наклон лопасти
    b.rotateZ(k * Math.PI * 2 / 7);
    parts.push(b);
  }
  return mergeGeometries(parts, false);
}

/* ====================== главное ====================== */

export function createE36() {
  const paint = paintMat();                                   // один материал кузова на всё
  const DS = THREE.DoubleSide;
  const glassM = mat('#18242e', { roughness: 0.06, metalness: 0.55, transparent: true, opacity: 0.42, depthWrite: false, side: DS });
  const trim = mat('#17191b', { roughness: 0.62 });
  const trimGloss = mat('#0e1012', { roughness: 0.22, metalness: 0.25 });
  const rubber = mat('#101113', { roughness: 0.92 });
  const dark = mat('#1b1d1f', { roughness: 0.85 });
  const chrome = mat('#e4e8ec', { roughness: 0.14, metalness: 1 });
  const silver = mat('#c9cdd2', { roughness: 0.32, metalness: 0.9 });
  const silverDark = mat('#7c8288', { roughness: 0.45, metalness: 0.85 });
  const tireM = mat('#141516', { roughness: 0.95 });
  const amberM = mat('#c9892a', { roughness: 0.3 });
  const lensM = mat('#dde6ec', { roughness: 0.12, metalness: 0.3, transparent: true, opacity: 0.35 });
  const headL = mat('#e6edf2', { roughness: 0.1, metalness: 0.2, emissive: '#ffeec2', emissiveIntensity: 0 });
  const headR = headL.clone();
  const tailL = mat('#8c1620', { roughness: 0.25, emissive: '#ff3a30', emissiveIntensity: 0.15 });
  const tailR = tailL.clone();
  const brakeM = mat('#a01018', { roughness: 0.22, emissive: '#ff2020', emissiveIntensity: 0.12 });
  const revM = mat('#d9dcd6', { roughness: 0.3, emissive: '#ffffff', emissiveIntensity: 0 });
  const calM = mat('#3a3f44', { roughness: 0.5, metalness: 0.4 });
  const ipDark = mat('#1c1f22', { roughness: 0.8, side: DS });
  const ipMid = mat('#26292d', { roughness: 0.75, side: DS });
  const carpetM = mat('#141618', { roughness: 0.95, side: DS });
  const seatM = mat('#2e3237', { roughness: 0.92, side: DS });
  const linerM = mat('#141619', { roughness: 0.9, side: DS });
  const creamM = mat('#e3ded0', { roughness: 0.45 });
  const roundelM = mat('#ffffff', { map: roundelTex(), roughness: 0.4, metalness: 0.1 });

  const car = group(0, 0, 0);
  const rig = { carName: 'BMW E36', driverEye: CAR.driverEye };

  /* ---------- кузов: боковые панели с проёмами + центральная «ванна» ---------- */
  const bevelSide = { bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.05, bevelSegments: 4, curveSegments: 22 };
  const sideGeo = taperZ(extrudeZ(sideShape(), 0.20, bevelSide), bodyTaper);
  for (const sz of [-0.705, 0.705]) mesh(sideGeo.clone(), paint, 0, 0, sz, car); // z = 0.555..0.855
  const bevelMid = { bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.03, bevelSegments: 3, curveSegments: 22 };
  mesh(taperZ(extrudeZ(tubShape(), 1.13, bevelMid), bodyTaper), paint, 0, 0, 0, car);
  mesh(taperZ(extrudeZ(noseShape(), 1.13, bevelMid), bodyTaper), paint, 0, 0, 0, car);
  mesh(taperZ(extrudeZ(rearShape(), 1.13, bevelMid), bodyTaper), paint, 0, 0, 0, car);

  /* ---------- «теплица»: стойки и крыша — краска, стёкла утоплены ---------- */
  // лобовое: трапеция на наклонной плоскости А-линии (за стеклом — воздух); панель центрируется на середине проёма
  const A0 = new THREE.Vector2(0.755, 0.99), A1 = new THREE.Vector2(-0.14, 1.348);
  const Adir = A1.clone().sub(A0).normalize();                       // вдоль лобового вверх
  const Anrm = new THREE.Vector2(Adir.y, -Adir.x);                   // наружная нормаль (вперёд-вверх)
  const wsC = new THREE.Vector2().addVectors(A0, A1).multiplyScalar(0.5).addScaledVector(Anrm, -0.012);
  const ws = rakedPane([[-0.635, -0.42], [0.635, -0.42], [0.55, 0.42], [-0.55, 0.42]], 0.014,
    [new THREE.Vector3(0, 0, 1), new THREE.Vector3(Adir.x, Adir.y, 0), new THREE.Vector3(Anrm.x, Anrm.y, 0)], glassM, car);
  ws.position.set(wsC.x, wsC.y, 0); ws.renderOrder = 2;
  // А-стойки: брусья краски по краям лобового
  const aAng = Math.atan2(0.895, 0.363);
  for (const sz of [-0.67, 0.67]) place(rbox(0.065, 1.00, 0.065, 0.02, paint, 0, 0, 0, car), 0.295, 1.1775, sz, 0, 0, aAng);
  // заднее стекло + С-стойки (Хофмайстер — наклон с «изломом» вниз)
  const C0 = new THREE.Vector2(-1.02, 1.335), C1 = new THREE.Vector2(-1.62, 1.005);
  const Cdir = C1.clone().sub(C0).normalize();
  const Cnrm = new THREE.Vector2(Cdir.y, -Cdir.x).negate();          // наружная нормаль (назад-вверх)
  const rsC = new THREE.Vector2().addVectors(C0, C1).multiplyScalar(0.5).addScaledVector(Cnrm, -0.012);
  const rs = rakedPane([[-0.58, -0.31], [0.58, -0.31], [0.63, 0.31], [-0.63, 0.31]], 0.014,
    [new THREE.Vector3(0, 0, 1), new THREE.Vector3(-Cdir.x, -Cdir.y, 0), new THREE.Vector3(Cnrm.x, Cnrm.y, 0)], glassM, car);
  rs.position.set(rsC.x, rsC.y, 0); rs.renderOrder = 2;
  const cAng = -Math.atan2(0.60, 0.33);
  for (const sz of [-0.67, 0.67]) place(rbox(0.075, 0.74, 0.07, 0.02, paint, 0, 0, 0, car), -1.32, 1.17, sz, 0, 0, cAng);
  // крыша — одна сплошная панель в цвет, встык к стойкам
  rbox(1.06, 0.028, 1.44, 0.012, paint, -0.575, 1.349, 0, car);
  rbox(0.09, 0.03, 1.30, 0.012, paint, -1.065, 1.326, 0, car);       // задняя поперечина крыши
  rbox(0.06, 0.03, 1.38, 0.012, paint, -0.11, 1.345, 0, car);        // передняя поперечина
  for (const sz of [-0.70, 0.70]) box(0.055, 0.40, 0.05, trimGloss, -0.19, 1.16, sz, car); // В-стойки чёрные
  // боковые стёкла: секции дверей (едут с дверью) + форточка за С-стойкой
  const sideGlass = mat('#18242e', { roughness: 0.06, metalness: 0.55, transparent: true, opacity: 0.42, depthWrite: false, side: DS });
  // форточка за задней дверью (до С-стойки) — статичная, в той же плоскости, что и стёкла дверей;
  // заднее ребро параллельно С-стойке, чтобы не оставлять щели у пояса
  const quarter = polygon([[-0.975, 1.03], [-0.975, 1.33], [-1.03, 1.335], [-1.575, 1.03]]);
  for (const sz of [-0.702, 0.702]) mesh(extrudeZ(quarter, 0.008, { centered: true, curveSegments: 4, bevelEnabled: false }), sideGlass, 0, 0, sz, car, false).renderOrder = 3;
  for (const sz of [-0.856, 0.856]) box(2.34, 0.016, 0.018, chrome, -0.45, 1.036, sz, car); // молдинг по поясу

  /* ---------- пороги, бамперы ---------- */
  for (const sz of [-0.853, 0.853]) box(1.72, 0.09, 0.025, trim, 0, 0.265, sz, car);         // накладки порогов
  rbox(0.26, 0.34, 1.745, 0.05, paint, 2.125, 0.48, 0, car);                                  // передний бампер
  rbox(0.28, 0.08, 1.755, 0.02, trim, 2.13, 0.505, 0, car);
  rbox(0.24, 0.10, 1.62, 0.03, rubber, 2.135, 0.345, 0, car);                                 // нижняя губа
  box(0.05, 0.12, 0.50, trimGloss, 2.245, 0.36, 0, car);                                      // чёрная решётка по центру
  const fPlate = labelMesh('M·E 3636', 0.44, 0.11, { bg: '#eef1f4', color: '#161a20', size: 120 });
  fPlate.rotation.y = Math.PI / 2; fPlate.position.set(2.262, 0.50, 0); car.add(fPlate);       // передний номер
  for (const sz of [-0.55, 0.55]) {                                                           // противотуманки
    rbox(0.03, 0.11, 0.175, 0.012, trim, 2.24, 0.425, sz, car);
    mesh(new THREE.PlaneGeometry(0.135, 0.07), lensM, 2.256, 0.425, sz, car).rotation.y = Math.PI / 2;
  }
  rbox(0.24, 0.34, 1.745, 0.05, paint, -2.125, 0.48, 0, car);                                 // задний бампер
  rbox(0.26, 0.08, 1.755, 0.02, trim, -2.13, 0.505, 0, car);
  rbox(0.22, 0.10, 1.50, 0.03, rubber, -2.135, 0.345, 0, car);
  for (const sz of [-0.55, 0.55]) box(0.015, 0.05, 0.10, tailL, -2.248, 0.44, sz, car);       // катафоты

  /* ---------- нос: «ноздри», фары, эмблема (наклонная группа) ---------- */
  const nose = group(2.115, 0.74, 0, car);
  nose.rotation.z = Math.atan2(0.115, 0.25);
  const kidney = (sz) => {
    const g = group(0.01, 0.015, sz, nose);
    mesh(extrudeZ(roundedRectShape(0.21, 0.16, 0.055), 0.03), chrome, 0, 0, 0, g).rotateY(Math.PI / 2);
    mesh(extrudeZ(roundedRectShape(0.185, 0.135, 0.05), 0.035), trimGloss, 0.004, 0, 0, g).rotateY(Math.PI / 2);
    for (let i = 0; i < 5; i++) box(0.012, 0.011, 0.165, trim, 0.022, -0.055 + i * 0.028, 0, g); // вертикальные планки
    return g;
  };
  kidney(-0.115); kidney(0.115);
  mesh(new THREE.CircleGeometry(0.045, 24), roundelM, 0.015, 0.135, 0, nose, false).rotation.y = Math.PI / 2;

  const headUnit = (sz, lensMat) => {                          // блок-фара: 2 круглые под колпаком
    const g = group(0.02, -0.01, sz, nose);
    rbox(0.11, 0.17, 0.40, 0.02, trimGloss, -0.03, 0, 0, g);
    rbox(0.02, 0.16, 0.415, 0.01, lensM, 0.045, 0, 0, g);
    for (const off of [-0.10, 0.085]) {
      cylZ(0.055, 0.055, 0.012, 20, chrome, 0.028, 0, off, g);
      cylZ(0.046, 0.046, 0.014, 20, lensMat, 0.03, 0, off, g);
    }
    rbox(0.02, 0.15, 0.062, 0.01, amberM, 0.03, 0, sz < 0 ? -0.165 : 0.165, g); // жёлтый поворотник снаружи
    return g;
  };
  headUnit(-0.52, headL); headUnit(0.52, headR);

  /* ---------- капот (pivot у «жабр») ---------- */
  const hoodPivot = group(0.80, 1.002, 0, car);
  const hoodTilt = group(0, 0, 0, hoodPivot);
  hoodTilt.rotation.z = -Math.atan2(0.135, 1.30);              // штатный наклон вниз к носу
  rbox(1.42, 0.032, 1.42, 0.014, paint, 0.70, 0.012, 0, hoodTilt);
  rbox(1.34, 0.016, 0.64, 0.008, paint, 0.70, 0.033, 0, hoodTilt);   // купол
  for (const sz of [-0.34, 0.34]) box(1.32, 0.012, 0.02, paint, 0.70, 0.03, sz, hoodTilt);
  box(1.30, 0.008, 1.24, dark, 0.70, -0.012, 0, hoodTilt);           // шумоизоляция снизу
  for (let i = 0; i < 3; i++) box(1.20, 0.006, 0.02, mat('#26282a', { roughness: 0.9 }), 0.70, -0.02, -0.4 + i * 0.4, hoodTilt); // рёбра изоляции
  for (const sz of [-0.30, 0.30]) cyl(0.008, 0.008, 0.018, 8, trim, 0.34, 0.042, sz, hoodTilt); // жиклёры
  for (const sz of [-0.55, 0.55]) place(rbox(0.11, 0.024, 0.04, 0.008, trimGloss, 0, 0, 0, hoodPivot), 0.045, 0.008, sz, 0, 0, sz < 0 ? -0.35 : 0.35); // петли

  /* ---------- подкапотное пространство (shell); зона ДВС пуста ---------- */
  const bay = { shell: group(0, 0, 0, car) };
  const bs = bay.shell;
  for (const sz of [-0.68, 0.68]) box(1.12, 0.62, 0.03, linerM, 1.43, 0.51, sz, bs);        // внутренние крылья
  box(0.02, 0.64, 1.33, linerM, 1.955, 0.53, 0, bs);                                        // стенка у носа
  box(0.02, 0.60, 1.33, linerM, 0.875, 0.52, 0, bs);                                        // щиток (моторная сторона)
  place(box(0.02, 0.30, 1.33, linerM, 0, 0, 0, bs), 0.79, 0.90, 0, 0, 0, 0.5);              // верх щитка к «жабрам»
  for (const sz of [-0.6175, 0.6175]) box(1.10, 0.02, 0.105, linerM, 1.42, 0.345, sz, bs);  // полки пола
  box(0.06, 0.10, 1.30, dark, 1.99, 0.29, 0, bs);                                           // передняя поперечина
  for (const sz of [-0.62, 0.62]) box(1.10, 0.06, 0.10, dark, 1.42, 0.30, sz, bs);          // лонжероны
  const tower = (sz) => {                            // стаканы стоек (x 1.30, z ±0.62, y 0.60..0.87)
    const g = group(1.30, 0, sz, bs);
    cyl(0.05, 0.16, 0.40, 12, silverDark, 0, 0.40, 0, g);
    cyl(0.115, 0.13, 0.20, 18, silverDark, 0, 0.70, 0, g);
    lathe([[0.001, 0.075], [0.055, 0.065], [0.098, 0.028], [0.115, 0.0]], 18, silverDark, 0, 0.80, 0, g);
    for (let k = 0; k < 3; k++) {
      const a = k * 120 * D2R + 0.5;
      cyl(0.008, 0.008, 0.035, 6, silver, Math.cos(a) * 0.07, 0.895, Math.sin(a) * 0.07, g);
    }
    cyl(0.02, 0.02, 0.03, 8, silver, 0, 0.865, 0, g);
    return g;
  };
  tower(-0.62); tower(0.62);
  const rad = group(1.985, 0.585, 0, bs);            // радиатор + кожух + крыльчатка
  box(0.05, 0.42, 1.10, trimGloss, 0, 0, 0, rad);
  const fins = canvasTex(128, 64, (g, W, H) => { g.fillStyle = '#232629'; g.fillRect(0, 0, W, H); g.strokeStyle = '#3d4145'; g.lineWidth = 3; for (let x = 4; x < W; x += 10) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); } }, { repeat: [4, 1] });
  mesh(new THREE.PlaneGeometry(1.06, 0.38), mat('#ffffff', { map: fins, roughness: 0.8 }), -0.032, 0, 0, rad, false).rotation.y = -Math.PI / 2;
  box(0.02, 0.44, 1.14, trim, -0.032, 0, 0, rad);                                            // кожух
  const fan = mesh(fanGeometry(), trimGloss, -0.03, -0.02, 0.05, rad);
  fan.castShadow = true;
  cyl(0.02, 0.02, 0.07, 8, trim, 0.0, 0.155, -0.30, rad);            // верхний порт (1.96, 0.74, -0.30)
  place(cylX(0.02, 0.02, 0.07, 8, trim, 0, 0, 0, rad), -0.02, -0.125, 0.22, 0, 0, 0); // нижний порт (1.96, 0.46, 0.22)
  bay.radiatorPorts = { top: new THREE.Vector3(1.96, 0.74, -0.30), bottom: new THREE.Vector3(1.96, 0.46, 0.22) };
  cyl(0.075, 0.075, 0.22, 14, mat(creamM.color, { transparent: true, opacity: 0.88 }), 0.98, 0.72, 0.64, bs); // бачок справа у щита
  cyl(0.046, 0.046, 0.035, 12, trim, 0.98, 0.845, 0.64, bs);
  rbox(0.25, 0.17, 0.18, 0.015, trimGloss, 0.98, 0.475, 0.65, bs);   // АКБ справа сзади
  cyl(0.016, 0.016, 0.03, 8, silver, 0.92, 0.575, 0.61, bs);
  cyl(0.016, 0.016, 0.03, 8, silver, 0.92, 0.575, 0.69, bs);
  rbox(0.18, 0.14, 0.14, 0.02, creamM, 1.15, 0.50, 0.63, bs);        // бачок омывайки
  rbox(0.26, 0.15, 0.22, 0.02, trimGloss, 1.50, 0.45, -0.67, bs);    // воздушный фильтр слева
  cylZ(0.045, 0.045, 0.16, 12, rubber, 1.36, 0.50, -0.64, bs);
  rbox(0.16, 0.10, 0.12, 0.015, trimGloss, 0.92, 0.78, -0.64, bs);   // блок предохранителей слева сзади
  cylX(0.10, 0.10, 0.08, 16, trim, 0.865, 0.92, -0.40, bs);          // вакуумный усилитель (над зоной)
  cylX(0.026, 0.026, 0.14, 8, silver, 0.885, 0.955, -0.40, bs);      // главный тормозной
  cylX(0.02, 0.02, 0.10, 8, silver, 0.885, 0.955, -0.32, bs);
  bay.mount = group(CAR.bay.mount.x, CAR.bay.mount.y, CAR.bay.mount.z, bs);  // ПУСТАЯ точка установки ДВС

  /* ---------- салон (DoubleSide — видно изнутри) ---------- */
  const interior = group(0, 0, 0, car);
  box(0.60, 0.02, 1.30, carpetM, 0.48, 0.368, 0, interior);
  box(1.90, 0.02, 1.34, carpetM, -0.35, 0.368, 0, interior);
  rbox(1.30, 0.20, 0.28, 0.03, carpetM, -0.30, 0.46, 0, interior);   // туннель
  for (const sz of [-0.552, 0.552]) box(1.93, 0.62, 0.015, ipDark, -0.15, 0.66, sz, interior); // внутр. панели
  box(0.02, 0.55, 1.30, ipDark, 0.79, 0.64, 0, interior);
  box(0.02, 0.58, 1.30, ipDark, -1.155, 0.65, 0, interior);
  const seat = (sz) => {                                             // передние сиденья с поддержкой
    const g = group(0, 0, sz, interior);
    rbox(0.50, 0.13, 0.48, 0.03, seatM, -0.25, 0.475, 0, g);
    for (const oz of [-0.20, 0.20]) rbox(0.50, 0.05, 0.06, 0.015, seatM, -0.25, 0.545, oz, g);
    place(rbox(0.15, 0.52, 0.46, 0.03, seatM, 0, 0, 0, g), -0.50, 0.72, 0, 0, 0, 0.22);
    for (const oz of [-0.19, 0.19]) place(rbox(0.13, 0.52, 0.06, 0.015, seatM, 0, 0, 0, g), -0.50, 0.72, oz, 0, 0, 0.22);
    place(rbox(0.11, 0.17, 0.24, 0.03, seatM, 0, 0, 0, g), -0.58, 1.03, 0, 0, 0, 0.22);
    return g;
  };
  seat(-0.37); seat(0.37);
  rbox(0.55, 0.14, 1.30, 0.03, seatM, -0.95, 0.485, 0, interior);    // задний диван
  place(rbox(0.14, 0.48, 1.30, 0.03, seatM, 0, 0, 0, interior), -1.12, 0.72, 0, 0, 0, 0.15);
  for (const sz of [-0.40, 0, 0.40]) place(rbox(0.10, 0.14, 0.20, 0.03, seatM, 0, 0, 0, interior), -1.22, 1.00, sz, 0, 0, 0.15);
  box(0.40, 0.02, 1.40, ipDark, -1.36, 0.965, 0, interior);          // полка
  box(1.45, 0.02, 1.30, mat('#3c4045', { roughness: 0.9, side: DS }), -0.825, 1.318, 0, interior).castShadow = false; // потолок
  for (const sz of [-0.31, 0.31]) place(rbox(0.016, 0.17, 0.29, 0.008, ipDark, 0, 0, 0, interior), -0.06, 1.29, sz, 0, 0, -0.6); // козырьки
  rbox(0.03, 0.06, 0.26, 0.01, ipDark, -0.11, 1.30, 0, interior);    // салонное зеркало

  /* ---------- панель приборов ---------- */
  const dash = group(0, 0, 0, interior);
  rbox(0.40, 0.06, 1.44, 0.02, ipDark, 0.52, 0.945, 0, dash);
  place(rbox(0.05, 0.30, 1.44, 0.015, ipMid, 0, 0, 0, dash), 0.705, 0.80, 0, 0, 0, -0.12);
  rbox(0.25, 0.30, 1.40, 0.02, ipDark, 0.60, 0.53, 0, dash);
  for (const sz of [-0.50, -0.22, 0.22, 0.50]) {                     // дефлекторы
    rbox(0.02, 0.075, 0.18, 0.008, trimGloss, 0.672, 0.865, sz, dash);
    box(0.012, 0.05, 0.14, trim, 0.662, 0.865, sz, dash);
  }
  const stack = group(0.70, 0.76, 0, dash);                          // центральная консоль
  rbox(0.04, 0.26, 0.40, 0.012, ipMid, 0, 0, 0, stack);
  const radio = canvasTex(256, 96, (g, W, H) => {
    g.fillStyle = '#14171a'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#2a2e33'; g.fillRect(10, 8, W - 20, 34);
    g.fillStyle = '#c9503c'; g.font = 'bold 22px Arial'; g.fillText('BMW Professional', 24, 34);
    for (let i = 0; i < 6; i++) { g.fillStyle = '#3a3f45'; g.beginPath(); g.arc(28 + i * 40, 72, 11, 0, 7); g.fill(); }
  });
  mesh(new THREE.PlaneGeometry(0.30, 0.11), mat('#ffffff', { map: radio, roughness: 0.5, side: DS }), -0.023, 0.06, 0, stack, false).rotation.y = -Math.PI / 2;
  for (const sz of [-0.10, 0.10]) cylX(0.017, 0.017, 0.02, 10, silver, -0.028, -0.06, sz, stack);
  mesh(new THREE.CircleGeometry(0.024, 20), mat('#ffffff', { map: dialTex('clock'), roughness: 0.5 }), -0.026, 0.165, 0, stack, false).rotation.y = -Math.PI / 2; // часы
  place(rbox(0.03, 0.15, 0.40, 0.01, ipMid, 0, 0, 0, dash), 0.70, 0.60, 0.46, 0, 0, -0.12); // перчаточный ящик
  const cluster = group(0.50, 0.975, -0.37, dash);                   // щиток: спидометр 240 + тахометр 7000
  rbox(0.026, 0.19, 0.50, 0.01, ipDark, 0.013, 0, 0, cluster);
  rbox(0.13, 0.028, 0.44, 0.01, ipDark, 0, 0.068, 0, cluster);       // козырёк
  const mkDial = (tex, z, r) => {
    mesh(new THREE.CircleGeometry(r, 28), mat('#ffffff', { map: tex, roughness: 0.6, side: DS }), 0.0, 0, z, cluster, false).rotation.y = -Math.PI / 2;
    const n = group(0.0, 0, z, cluster);
    const nd = mesh(new THREE.BoxGeometry(0.006, 0.085, 0.004), mat('#ff7a1a', { emissive: '#ff7a1a', emissiveIntensity: 0.5 }), 0, 0.038, 0, n, false);
    nd.scale.y = r / 0.08;
    cylX(0.011, 0.011, 0.006, 10, '#1a1d20', -0.004, 0, 0, n, false);
    return n;
  };
  const needleSpeed = mkDial(dialTex('speed'), -0.185, 0.080);
  const needleTach = mkDial(dialTex('tach'), 0.185, 0.080);
  const needleFuel = mkDial(dialTex('fuel'), -0.055, 0.034); place(needleFuel, -0.004, -0.035, -0.055);
  const needleTemp = mkDial(dialTex('temp'), 0.055, 0.034); place(needleTemp, -0.004, -0.035, 0.055);
  const odo = labelMesh('128 536', 0.09, 0.016, { color: '#dfe3e7', size: 44 });
  odo.rotation.y = -Math.PI / 2; odo.position.set(-0.004, -0.085, 0); cluster.add(odo);

  /* ---------- руль ---------- */
  const steeringWheel = group(0.40, 0.91, -0.37, interior);
  steeringWheel.rotation.z = 0.38;
  const wheelSpin = group(0, 0, 0, steeringWheel);
  mesh(new THREE.TorusGeometry(0.185, 0.021, 12, 32), trimGloss, 0, 0, 0, wheelSpin).rotateY(Math.PI / 2);
  box(0.03, 0.17, 0.025, trimGloss, 0, -0.085, 0, wheelSpin);
  for (const sz of [-0.09, 0.09]) box(0.03, 0.025, 0.17, trimGloss, 0, 0.02, sz, wheelSpin);
  cylX(0.052, 0.052, 0.045, 16, trimGloss, 0.01, 0, 0, wheelSpin);
  mesh(new THREE.CircleGeometry(0.02, 16), roundelM, -0.014, 0, 0, wheelSpin, false).rotation.y = -Math.PI / 2;
  cylX(0.036, 0.042, 0.22, 10, trimGloss, 0.13, -0.045, 0, steeringWheel); // колонка
  cyl(0.05, 0.06, 0.05, 10, trimGloss, 0.14, 0.64, 0, interior);     // КПП
  place(cyl(0.011, 0.013, 0.16, 8, silverDark, 0, 0, 0, interior), 0.12, 0.70, 0, 0, 0, 0.25);
  mesh(new THREE.SphereGeometry(0.033, 14, 12), trimGloss, 0.08, 0.78, 0, interior);
  place(rbox(0.16, 0.035, 0.05, 0.012, trimGloss, 0, 0, 0, interior), -0.18, 0.585, 0.10, 0, 0, -0.3); // ручник
  for (const pz of [-0.49, -0.36, -0.24]) place(rbox(0.02, 0.11, 0.05, 0.008, trimGloss, 0, 0, 0, interior), 0.56, 0.46, pz, 0, 0, 0.5); // педали

  /* ---------- двери (шарнир у передней кромки; стекло и рамка в одной плоскости) ---------- */
  const doors = {};
  const mkDoor = (name, hingeX, len, front) => {
    const side = name[1] === 'L' ? -1 : 1;
    const d = group(hingeX, 0, side * 0.855, car);
    d.userData = { side, front, cur: 0, tgt: 0 };
    rbox(len + 0.015, 0.725, 0.012, 0.006, trimGloss, -len / 2, 0.615, side * 0.001, d);  // контур щели
    rbox(len, 0.70, 0.02, 0.008, paint, -len / 2, 0.615, side * 0.012, d);                // полотно
    rbox(len - 0.06, 0.055, 0.016, 0.005, trim, -len / 2 + 0.02, 0.60, side * 0.026, d);  // молдинг
    rbox(0.15, 0.038, 0.028, 0.01, trimGloss, -len + 0.16, 0.875, side * 0.028, d);       // ручка
    const gz = -side * 0.153;                                   // стекло в плоскости боковых (z 0.702)
    if (front) {
      const gs = polygon([[-0.06, 1.03], [-0.58, 1.325], [-0.815, 1.33], [-0.815, 1.03]]);
      mesh(extrudeZ(gs, 0.008, { centered: true, curveSegments: 4, bevelEnabled: false }), sideGlass, 0, 0, gz, d, false).renderOrder = 3;
      place(rbox(0.02, 0.60, 0.018, 0.006, trimGloss, 0, 0, 0, d), -0.33, 1.175, gz - side * 0.004, 0, 0, 1.054); // рамка: наклонная
      rbox(0.25, 0.018, 0.018, 0.006, trimGloss, -0.70, 1.327, gz - side * 0.004, d);                            // верхняя
      rbox(0.018, 0.31, 0.018, 0.006, trimGloss, -0.815, 1.175, gz - side * 0.004, d);                           // задняя
    } else {
      const gs = polygon([[0.015, 1.03], [0.015, 1.33], [-0.625, 1.325], [-0.725, 1.03]]);
      mesh(extrudeZ(gs, 0.008, { centered: true, curveSegments: 4, bevelEnabled: false }), sideGlass, 0, 0, gz, d, false).renderOrder = 3;
      rbox(0.02, 0.31, 0.018, 0.006, trimGloss, 0.015, 1.175, gz - side * 0.004, d);        // рамка: передняя
      rbox(0.65, 0.018, 0.018, 0.006, trimGloss, -0.305, 1.327, gz - side * 0.004, d);      // верхняя
    }
    rbox(len - 0.05, 0.62, 0.016, 0.008, ipDark, -len / 2, 0.60, -side * 0.062, d);       // карта двери
    rbox(0.24, 0.05, 0.05, 0.012, ipMid, -len / 2 - 0.06, 0.75, -side * 0.075, d);        // подлокотник
    cylZ(0.05, 0.05, 0.01, 14, trimGloss, -len / 2 + 0.05, 0.36, -side * 0.072, d);       // динамик
    rbox(len, 0.02, 0.05, 0.008, trimGloss, -len / 2, 0.975, -side * 0.03, d);            // уплотнитель
    if (front) { // зеркало на передней двери
      const mg = group(-0.10, 1.00, side * 0.005, d);
      place(rbox(0.03, 0.07, 0.045, 0.01, paint, 0, 0, 0, mg), 0, 0.03, side * 0.02, 0, 0, side * 0.25);
      rbox(0.13, 0.085, 0.06, 0.02, paint, 0, 0.085, side * 0.07, mg);
      mesh(new THREE.PlaneGeometry(0.105, 0.065), mat('#9fb4c4', { roughness: 0.05, metalness: 0.9, side: DS }), -0.036, 0.085, side * 0.07, mg, false).rotation.y = -Math.PI / 2;
    }
    doors[name] = d;
    return d;
  };
  mkDoor('FL', 0.66, 0.80, true);
  mkDoor('FR', 0.66, 0.80, true);
  mkDoor('RL', -0.24, 0.64, false);
  mkDoor('RR', -0.24, 0.64, false);

  /* ---------- корма: L-фонари, шильдики, номер ---------- */
  const rear = group(-2.135, 0.755, 0, car);
  rear.rotation.z = -0.10;
  rig.lights = { headlights: [headL, headR], taillights: [tailL, tailR], brake: [brakeM], reverse: [revM] };
  const tl = (sz, tMat) => {
    const g = group(0, 0, sz, rear);
    rbox(0.06, 0.20, 0.44, 0.02, trimGloss, 0.01, 0, 0, g);
    rbox(0.035, 0.17, 0.42, 0.012, tMat, -0.02, 0, 0, g);                       // красная часть (L-форма с заходом)
    rbox(0.038, 0.16, 0.10, 0.012, amberM, -0.02, 0, sz < 0 ? 0.15 : -0.15, g); // оранжевый сектор
    rbox(0.032, 0.05, 0.30, 0.01, brakeM, -0.024, 0.05, 0, g);                  // стоп
    rbox(0.032, 0.06, 0.09, 0.01, revM, -0.024, -0.055, sz < 0 ? 0.13 : -0.13, g); // белый — задний ход
    const wrap = rbox(0.16, 0.15, 0.02, 0.008, tMat, 0.06, 0.01, sz * 0.20, g);
    wrap.rotation.y = -sz * 0.6;                                                // заход на крыло
    return g;
  };
  tl(-0.60, tailL); tl(0.60, tailR);
  const r328 = labelMesh('328i', 0.10, 0.032, { color: '#d8dcdf', size: 120 });
  r328.rotation.y = -Math.PI / 2; r328.position.set(-0.025, 0.02, 0.30); rear.add(r328);
  rbox(0.03, 0.13, 0.50, 0.01, trimGloss, -0.02, -0.10, 0, rear);
  const plate = labelMesh('M·E 3636', 0.46, 0.11, { bg: '#eef1f4', color: '#161a20', size: 120 });
  plate.rotation.y = -Math.PI / 2; plate.position.set(-0.03, -0.10, 0); rear.add(plate);
  mesh(new THREE.CircleGeometry(0.05, 24), roundelM, -0.02, 0.10, 0, rear, false).rotation.y = -Math.PI / 2;
  cylX(0.026, 0.026, 0.16, 12, chrome, -2.16, 0.315, 0.47, car);                      // насадка выхлопа

  /* ---------- днище, бак, антенна ---------- */
  box(2.00, 0.02, 1.26, dark, -0.16, 0.265, 0, car);       // под салоном (моторная зона открыта снизу)
  box(0.22, 0.02, 1.26, dark, 2.05, 0.265, 0, car);
  rbox(0.50, 0.15, 1.00, 0.03, dark, -0.80, 0.345, 0, car); // бак
  tube([[-0.95, 0.40, 0.45], [-1.30, 0.55, 0.62], [-1.44, 0.72, 0.79]], 0.024, trim, { parent: car });
  const filler = cylZ(0.055, 0.055, 0.012, 16, paint, 0, 0, 0, car); place(filler, -1.45, 0.82, 0.856, Math.PI / 2, 0, 0);
  tube([[0.82, 0.33, 0.30], [0.20, 0.315, 0.38], [-0.90, 0.31, 0.42], [-1.55, 0.31, 0.45]], 0.028, dark, { parent: car });
  rbox(0.35, 0.13, 0.24, 0.03, dark, -1.72, 0.31, 0.45, car);
  cylX(0.024, 0.024, 0.10, 10, dark, 0.60, 0.335, 0, car);  // кардан
  cyl(0.006, 0.006, 0.24, 6, trimGloss, 0.95, 1.10, 0.80, car); // антенна
  cyl(0.012, 0.012, 0.02, 8, trimGloss, 0.95, 0.99, 0.80, car);
  for (const [lx, lz] of CAR.liftPoints) rbox(0.18, 0.05, 0.12, 0.012, rubber, lx, 0.235, lz, car); // домкратные площадки
  rbox(0.30, 0.10, 1.00, 0.02, dark, -1.35, 0.295, 0, car);  // задний подрамник
  mesh(new THREE.SphereGeometry(0.11, 14, 10), silverDark, -1.30, 0.33, 0, car); // редуктор
  for (const sz of [-1, 1]) {
    rbox(0.05, 0.035, 0.22, 0.01, dark, 1.28, 0.26, sz * 0.64, car);   // передние рычаги
    rbox(0.28, 0.04, 0.045, 0.01, dark, -1.20, 0.27, sz * 0.50, car);
    cyl(0.05, 0.05, 0.16, 10, silverDark, 1.30, 0.60, sz * 0.60, car); // пружины
    cyl(0.018, 0.018, 0.30, 8, dark, 1.30, 0.52, sz * 0.60, car);
    place(cyl(0.04, 0.04, 0.22, 8, silverDark, 0, 0, 0, car), -1.36, 0.56, sz * 0.55, 0, 0, -0.25);
    cylZ(0.016, 0.016, 0.50, 8, dark, -1.35, 0.315, sz * 0.45, car);   // полуоси
  }

  /* ---------- стеклоочистители ---------- */
  box(0.075, 0.02, 1.42, trimGloss, 0.755, 1.005, 0, car);   // жабры
  for (const sz of [-0.22, 0.12]) {
    place(rbox(0.36, 0.012, 0.018, 0.005, trimGloss, 0, 0, 0, car), 0.77, 1.022, sz, 0, sz < 0 ? 0.14 : -0.10);
    rbox(0.32, 0.008, 0.026, 0.004, rubber, 0.74, 1.016, sz + (sz < 0 ? 0.05 : -0.04), car);
  }

  /* ---------- колёса ---------- */
  const rimGeo = rimGeometry();
  const capGeo = new THREE.CircleGeometry(0.028, 16);
  const wheels = [];
  const mkWheel = (x, z, side) => {
    const steer = group(x, CAR.tireR, z, car);
    const spin = group(0, 0, 0, steer);
    const tProfile = [[0.19, -0.10], [0.25, -0.106], [0.30, -0.098], [0.315, -0.06], [0.315, 0.06], [0.30, 0.098], [0.25, 0.106], [0.19, 0.10]];
    const tire = lathe(tProfile, 28, tireM, 0, 0, 0, spin);   // шина с округлыми плечами
    tire.rotateX(Math.PI / 2);
    const rim = mesh(rimGeo, silver, 0, 0, 0, spin);
    if (side < 0) rim.rotation.y = Math.PI;                   // лицом наружу
    const cap = mesh(capGeo, roundelM, 0, 0, 0, spin, false);
    cap.rotation.y = side < 0 ? -Math.PI / 2 : Math.PI / 2;
    cap.position.z = (side < 0 ? -1 : 1) * 0.088;
    cylZ(0.126, 0.126, 0.022, 24, silver, 0, 0, -side * 0.03, steer);       // тормозной диск
    rbox(0.10, 0.15, 0.075, 0.02, calM, -0.085, 0.03, -side * 0.03, steer); // суппорт
    cylZ(0.035, 0.035, 0.14, 10, silverDark, 0, 0, -side * 0.01, steer);
    cylZ(0.085, 0.085, 0.02, 16, silverDark, 0, 0, -side * 0.055, steer);
    wheels.push({ steer, spin, tire, rim });
  };
  mkWheel(CAR.axleX, -CAR.trackZ, -1);   // FL
  mkWheel(CAR.axleX, CAR.trackZ, 1);     // FR
  mkWheel(-CAR.axleX, -CAR.trackZ, -1);  // RL
  mkWheel(-CAR.axleX, CAR.trackZ, 1);    // RR

  /* ---------- API и анимация ---------- */
  rig.group = car;
  rig.hoodPivot = hoodPivot;
  rig.bay = bay;
  rig.doors = doors;
  rig.wheels = wheels;
  rig.steeringWheel = steeringWheel;
  rig.dash = dash;
  rig.interior = interior;
  rig.fan = fan;

  const st = {
    hood: { cur: 0, tgt: 0 }, steer: { cur: 0, tgt: 0 }, sw: { cur: 0, tgt: 0 },
    speed: { cur: 0, tgt: 0 }, rpm: { cur: 0, tgt: 0 }, fuel: { cur: 0.7, tgt: 0.7 }, temp: { cur: 0.35, tgt: 0.35 },
  };
  const DOOR_ANG = { F: 1.15, R: 1.10 };
  const dial = (v, max) => (135 + 270 * clamp(v / max, 0, 1)) * D2R;   // «часовой» угол стрелки
  const setEmissive = (arr, v) => arr.forEach(m => { m.emissiveIntensity = v; });

  rig.api = {
    setHood(t) { st.hood.tgt = clamp(t, 0, 1); },
    setDoor(name, t) { if (doors[name]) doors[name].userData.tgt = clamp(t, 0, 1); },
    setSteer(rad) { st.steer.tgt = rad; },
    setSteeringWheel(rad) { st.sw.tgt = rad; },
    spin(distM) { for (const w of wheels) w.spin.rotation.z -= distM / CAR.tireR; },
    setGauges(speedKmh, rpm, fuel01, temp01) {
      st.speed.tgt = speedKmh || 0; st.rpm.tgt = rpm || 0;
      if (fuel01 !== undefined) st.fuel.tgt = clamp(fuel01, 0, 1);
      if (temp01 !== undefined) st.temp.tgt = clamp(temp01, 0, 1);
    },
    setLights(on) {
      setEmissive(rig.lights.headlights, on ? 1.8 : 0);
      setEmissive(rig.lights.taillights, on ? 0.9 : 0.15);
    },
    setBrake(on) { setEmissive(rig.lights.brake, on ? 2.4 : 0.12); },
    setReverse(on) { setEmissive(rig.lights.reverse, on ? 2.0 : 0); },
    update(dt /* , time */) {
      const k = 1 - Math.exp(-(dt || 0.016) * 6);
      for (const key of ['hood', 'steer', 'sw', 'speed', 'rpm', 'fuel', 'temp']) st[key].cur += (st[key].tgt - st[key].cur) * k;
      hoodPivot.rotation.z = st.hood.cur * 0.95;
      for (const name of ['FL', 'FR', 'RL', 'RR']) {
        const d = doors[name]; d.userData.cur += (d.userData.tgt - d.userData.cur) * k;
        d.rotation.y = d.userData.side * d.userData.cur * DOOR_ANG[d.userData.front ? 'F' : 'R'];
      }
      wheels[0].steer.rotation.y = wheels[1].steer.rotation.y = st.steer.cur;
      wheelSpin.rotation.x = st.sw.cur;
      needleSpeed.rotation.z = -dial(st.speed.cur, 240);
      needleTach.rotation.z = -dial(st.rpm.cur / 1000, 7);
      needleFuel.rotation.z = -(210 + 120 * st.fuel.cur) * D2R;
      needleTemp.rotation.z = -(210 + 120 * st.temp.cur) * D2R;
    },
  };
  rig.api.update(0);

  return rig;
}
