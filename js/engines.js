// js/engines.js — библиотека из 7 двигателей BMW для свапа в E36:
// M40B18, M42B18, M50B25, M52B28 (сток), M54B30, S50B30 (M3), M62B44 (V8).
//
// ЕДИНИЦЫ: метры. Y вверх. Рамка двигателя: origin — ось коленвала, центр по длине;
//   +X вперёд (шкивы, ремень, вентилятор), −X маховик и КПП,
//   впуск слева (−Z), выпуск справа (+Z), +Y вверх.
// Габариты (без патрубков радиатора): I6 x∈[−0.52,+0.55], y∈[−0.22,+0.40], |z|≤0.50;
//   I4 x∈[−0.45,+0.45], те же y, |z|≤0.42; V8 x∈[−0.52,+0.50], y∈[−0.22,+0.42], |z|≤0.44.
// Верх клапанной крышки не выше +0.40.
//
// API: ENGINES — игровые спеки; buildEngine(id, opts) → { group, spec, parts, dims, api }.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  mat, mesh, group, place, box, rbox, cyl, cylX, cylZ, torus, tube, lathe, droopTube,
  canvasTex, labelMesh, mulberry32,
} from './util.js?v=19a';

/* ============================ СПЕКИ ============================ */

export const ENGINES = [
  {
    id: 'm40b18', name: 'M40B18', layout: 'I4', disp: 1.8,
    powerHp: 113, hpRpm: 5500, torqueNm: 162, NmRpm: 4250, redline: 6200,
    oilLiters: 4.0, filterType: 'spin-on',
    gears: [3.55, 2.16, 1.37, 1.00, 0.81], finalDrive: 3.91, massKg: 127,
    idle: 800, cylinders: 4, year: 1987, zeroTo100: 11.2, topSpeedKmh: 190, price: 45000,
    desc: 'Железный трудяга из 318i: неторопливый, вечный и вечно чуть масляный.',
  },
  {
    id: 'm42b18', name: 'M42B18', layout: 'I4', disp: 1.8,
    powerHp: 140, hpRpm: 6000, torqueNm: 175, NmRpm: 4500, redline: 6800,
    oilLiters: 4.2, filterType: 'spin-on',
    gears: [3.55, 2.16, 1.37, 1.00, 0.81], finalDrive: 3.73, massKg: 134,
    idle: 800, cylinders: 4, year: 1989, zeroTo100: 9.9, topSpeedKmh: 205, price: 70000,
    desc: 'Тот же куб, но 16 клапанов — 318is внезапно едет, и это приятно.',
  },
  {
    id: 'm50b25', name: 'M50B25', layout: 'I6', disp: 2.5,
    powerHp: 192, hpRpm: 6000, torqueNm: 245, NmRpm: 4200, redline: 6500,
    oilLiters: 6.5, filterType: 'cartridge',
    gears: [3.55, 2.16, 1.37, 1.00, 0.81], finalDrive: 3.15, massKg: 168,
    idle: 800, cylinders: 6, year: 1990, zeroTo100: 7.9, topSpeedKmh: 225, price: 120000,
    desc: 'Честный цепной рядник: ровная тяга, органный звук и никаких сюрпризов.',
  },
  {
    id: 'm52b28', name: 'M52B28', layout: 'I6', disp: 2.8, stock: true,
    powerHp: 193, hpRpm: 5500, torqueNm: 280, NmRpm: 3950, redline: 6200,
    oilLiters: 6.5, filterType: 'cartridge',
    gears: [3.55, 2.16, 1.37, 1.00, 0.81], finalDrive: 2.93, massKg: 174,
    idle: 800, cylinders: 6, year: 1995, zeroTo100: 7.4, topSpeedKmh: 230, price: 150000,
    desc: 'Сток родного E36 — 2.8 VANOS. Его знают все, его любят все.',
  },
  {
    id: 'm54b30', name: 'M54B30', layout: 'I6', disp: 3.0,
    powerHp: 231, hpRpm: 5900, torqueNm: 300, NmRpm: 3500, redline: 6500,
    oilLiters: 6.5, filterType: 'cartridge',
    gears: [3.55, 2.16, 1.37, 1.00, 0.81], finalDrive: 3.07, massKg: 180,
    idle: 800, cylinders: 6, year: 2000, zeroTo100: 6.9, topSpeedKmh: 240, price: 210000,
    desc: 'Три литра из E46: тянет с холостых и звучит дороже, чем стоит.',
  },
  {
    id: 's50b30', name: 'S50B30', layout: 'I6', disp: 3.0,
    powerHp: 286, hpRpm: 7000, torqueNm: 320, NmRpm: 3600, redline: 7250,
    oilLiters: 6.5, filterType: 'cartridge',
    gears: [3.98, 2.52, 1.66, 1.24, 1.00], finalDrive: 3.15, massKg: 190,
    idle: 850, cylinders: 6, year: 1992, zeroTo100: 6.0, topSpeedKmh: 250, price: 450000,
    desc: 'Сердце E36 M3: 286 сил, отсечка 7250 и запах 98-го в гараже.',
  },
  {
    id: 'm62b44', name: 'M62B44', layout: 'V8', disp: 4.4,
    powerHp: 286, hpRpm: 5400, torqueNm: 420, NmRpm: 3600, redline: 6000,
    oilLiters: 7.5, filterType: 'cartridge',
    gears: [4.20, 2.49, 1.66, 1.24, 1.00], finalDrive: 2.93, massKg: 210,
    idle: 800, cylinders: 8, year: 1996, zeroTo100: 5.9, topSpeedKmh: 245, price: 380000,
    desc: 'V8 из «пятёрки»: тяга с холостых, как у тепловоза, и E36 вдруг стал Alpina.',
  },
];

/* ============================ МАТЕРИАЛЫ ============================ */

// BMW roundel — одна текстура на все моторы
const roundelTex = canvasTex(128, 128, (g) => {
  g.clearRect(0, 0, 128, 128);
  g.beginPath(); g.arc(64, 64, 62, 0, Math.PI * 2); g.fillStyle = '#101215'; g.fill();
  g.beginPath(); g.arc(64, 64, 57, 0, Math.PI * 2); g.fillStyle = '#e9ecef'; g.fill();
  g.beginPath(); g.arc(64, 64, 39, 0, Math.PI * 2); g.fillStyle = '#2a6cb5'; g.fill();
  for (const a of [[-Math.PI / 2, 0], [Math.PI / 2, Math.PI]]) {
    g.beginPath(); g.moveTo(64, 64); g.arc(64, 64, 39, a[0], a[1]); g.closePath();
    g.fillStyle = '#e9ecef'; g.fill();
  }
});
// фирменные полосы Motorsport (S50)
const stripesTex = canvasTex(192, 48, (g) => {
  g.clearRect(0, 0, 192, 48);
  const cols = ['#3aa0dc', '#1e3a8c', '#c8102e'];
  cols.forEach((c, i) => { g.fillStyle = c; g.fillRect(12 + i * 56, 6, 46, 36); });
});
// наклейка нового фильтра
const mannTex = canvasTex(256, 64, (g) => {
  g.fillStyle = '#f2f2ef'; g.fillRect(0, 0, 256, 64);
  g.fillStyle = '#0d3f7a'; g.font = 'bold 34px Arial, Helvetica, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('MANN-FILTER', 128, 33);
});

const MAT = {
  alu: mat('#9aa0a6', { roughness: .55, metalness: .6 }),        // литой алюминий
  aluDark: mat('#82878d', { roughness: .5, metalness: .7 }),
  aluBright: mat('#b7bdc4', { roughness: .32, metalness: .85 }),
  mag: mat('#a9adb0', { roughness: .45, metalness: .5 }),        // «магний» M50/M52
  head: mat('#a6acb3', { roughness: .5, metalness: .6 }),
  gearbox: mat('#878d94', { roughness: .5, metalness: .7 }),
  steel: mat('#9ba1a8', { roughness: .35, metalness: .9 }),
  steelDark: mat('#43474d', { roughness: .5, metalness: .75 }),
  black: mat('#15171a', { roughness: .7, metalness: .15 }),      // чёрный пластик
  blackSoft: mat('#1d2023', { roughness: .6, metalness: .2 }),
  rubber: mat('#1a1a1c', { roughness: .9 }),
  yellow: mat('#f2c214', { roughness: .5 }),
  exh: mat('#3b3632', { roughness: .8, metalness: .5 }),         // чугун выпуска
  exhHot: mat('#6e4a30', { roughness: .65, metalness: .55 }),    // жжёный металл пауков
  stain: mat('#39322b', { roughness: 1, metalness: .05 }),       // потёки масла
  dark: mat('#0b0c0e', { roughness: .9, metalness: .1 }),        // отверстия
  filterOld: mat('#54616d', { roughness: .85, metalness: .1 }),  // старая банка
  filterNew: mat('#2e6fb6', { roughness: .4, metalness: .15 }),
  capOld: mat('#3a332c', { roughness: .85 }),
  paperOld: mat('#6e5b44', { roughness: .9 }),
  paperNew: mat('#dfa53c', { roughness: .7 }),
  roundel: mat('#ffffff', { map: roundelTex, transparent: true, roughness: .45, metalness: .1 }),
  stripes: mat('#ffffff', { map: stripesTex, transparent: true, roughness: .6 }),
  mann: mat('#ffffff', { map: mannTex, roughness: .5 }),
};

/* ============================ МЕЛКИЕ ПОМОЩНИКИ ============================ */

const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

/** Болт под ключ: шестигранная шляпка, ось Y */
function hexBolt(r, h, m, x, y, z, parent) { return cyl(r, r, h, 6, m, x, y, z, parent); }

/** Круглая эмблема BMW (CircleGeometry + roundelTex), лицом вверх при rotX=-90° */
function roundel(r, x, y, z, parent, rotX = -Math.PI / 2) {
  const m = mesh(new THREE.CircleGeometry(r, 24), MAT.roundel, x, y, z, parent, false);
  m.rotation.x = rotX;
  return m;
}

/** Плоская надпись на крышке (лежит горизонтально, текст вдоль +X) */
function coverText(text, w, h, x, y, z, parent, color = '#2e3338') {
  const m = labelMesh(text, w, h, { color, size: Math.round(390*h/w), rough: .6 });
  m.rotation.x = -Math.PI / 2;
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}

/** Зубчатый венец маховика: диск + 24 зуба, слитые в одну геометрию */
function gearRing(r, h, m, x, y, z, parent) {
  const parts = [new THREE.CylinderGeometry(r + .004, r + .004, h, 40).rotateZ(Math.PI / 2)];
  for (let i = 0; i < 24; i++) {
    const t = new THREE.BoxGeometry(h * .8, .014, .016);
    t.translate(0, r + .006, 0);
    t.rotateX((i / 24) * Math.PI * 2);
    parts.push(t);
  }
  return mesh(mergeGeometries(parts), m, x, y, z, parent);
}

/** Шкив с канавкой (ось X): три диска слиты; mesh.rotation.x крутится */
function pulleyMesh(r, h, m, x, y, z, parent, ratio = 1, list = null) {
  const a = new THREE.CylinderGeometry(r, r, h * .3, 24); a.translate(0, -h * .35, 0);
  const b = new THREE.CylinderGeometry(r * .86, r * .86, h * .4, 24);
  const c = new THREE.CylinderGeometry(r, r, h * .3, 24); c.translate(0, h * .35, 0);
  const p = mesh(mergeGeometries([a, b, c].map(g => g.rotateZ(Math.PI / 2))), m, x, y, z, parent);
  if (list) list.push({ mesh: p, ratio });
  return p;
}

/** Демпферный шкив коленвала: диск + канавка + ступица + болт */
function damperMesh(r, h, x, y, z, parent, ratio = 1, list = null) {
  const disc = new THREE.CylinderGeometry(r, r, h, 28).rotateZ(Math.PI / 2);
  const groove = new THREE.CylinderGeometry(r * .9, r * .9, h * .45, 28).rotateZ(Math.PI / 2);
  const hub = new THREE.CylinderGeometry(r * .22, r * .22, h + .04, 16).rotateZ(Math.PI / 2);
  const bolt = new THREE.CylinderGeometry(.013, .013, .024, 6).rotateZ(Math.PI / 2);
  bolt.translate(h / 2 + .03, 0, 0);
  const p = mesh(mergeGeometries([disc, groove, hub, bolt]), MAT.steelDark, x, y, z, parent);
  if (list) list.push({ mesh: p, ratio });
  return p;
}

/** Крыльчатка с вязкостной муфтой — одна Mesh, вращение вокруг X */
function fanMesh(r, blades, x, y, z, parent, ratio = .95, list = null) {
  const parts = [];
  const clutch = new THREE.CylinderGeometry(.05, .05, .045, 20).rotateZ(Math.PI / 2); clutch.translate(-.018, 0, 0);
  const hub = new THREE.CylinderGeometry(.027, .027, .05, 16).rotateZ(Math.PI / 2); hub.translate(.02, 0, 0);
  parts.push(clutch, hub);
  for (let i = 0; i < blades; i++) {
    const b = new THREE.BoxGeometry(.013, r - .05, .068);
    b.rotateY(.55);                       // шаг лопатки
    b.translate(0, .05 + (r - .05) / 2, 0);
    b.rotateX((i / blades) * Math.PI * 2);
    parts.push(b);
  }
  const f = mesh(mergeGeometries(parts), MAT.blackSoft, x, y, z, parent);
  if (list) list.push({ mesh: f, ratio });
  return f;
}

/** Плоская петля ремня по точкам [y,z] в передней плоскости x */
function beltLoop(pts, x, r, parent) {
  const curve = new THREE.CatmullRomCurve3(pts.map(p => V3(x, p[0], p[1])), true, 'catmullrom', .5);
  return mesh(new THREE.TubeGeometry(curve, 96, r, 8, true), MAT.rubber, 0, 0, 0, parent);
}

/** Гофрированный патрубок по прямому отрезку a→b с кольцами */
function ribbedTube(a, b, r, parent, rings = 7) {
  const g = group(0, 0, 0, parent);
  const A = V3(...a), B = V3(...b);
  tube([A, B], r, MAT.rubber, { parent: g });
  const d = B.clone().sub(A).normalize();
  for (let i = 1; i < rings; i++) {
    const p = A.clone().lerp(B, i / rings);
    const m = mesh(new THREE.TorusGeometry(r + .002, .0045, 8, 20), MAT.rubber, p.x, p.y, p.z, g);
    m.quaternion.setFromUnitVectors(V3(0, 0, 1), d);
  }
  return g;
}

/* ============ СЕРВИСНЫЕ ДЕТАЛИ (одинаковые для всех моторов) ============ */

/** Крышка маслозаливной горловины (color — цвет пластика) */
function makeOilCap(color) {
  const g = group();
  const m = mat(color, { roughness: .55 });
  lathe([[.031, 0], [.031, .012], [.027, .012], [.027, .02], [.018, .026], [0, .028]], 20, m, 0, 0, 0, g);
  torus(.031, .003, m, 0, .006, 0, g);
  for (let i = 0; i < 3; i++) {          // упоры под пальцы
    const a = i * Math.PI * 2 / 3;
    place(box(.006, .013, .007, m, 0, 0, 0, g), Math.sin(a) * .028, .007, Math.cos(a) * .028, 0, a, 0);
  }
  return g;
}

/** Горловина — тёмное кольцо (видна, когда крышки нет) */
function makeFillerHole(r = .031) {
  const ring = new THREE.TorusGeometry(r, .005, 10, 24); ring.rotateX(Math.PI / 2);
  const bore = new THREE.CylinderGeometry(r * .8, r * .8, .02, 16); bore.translate(0, -.008, 0);
  return mesh(mergeGeometries([ring, bore]), MAT.dark, 0, 0, 0, null);
}

/** Сливная пробка (болт под 17), ось Y, головка вниз */
function makeDrainPlug() {
  const g = group();
  cyl(.017, .017, .004, 16, MAT.steel, 0, 0, 0, g);
  cyl(.0115, .0115, .013, 6, MAT.steelDark, 0, -.008, 0, g);
  return g;
}

/** Отверстие в поддоне (тёмное), видно при снятой пробке */
function makeDrainHole() { return cyl(.0085, .0085, .02, 12, MAT.dark, 0, -.008, 0, null); }

/** Щуп с жёлтой петлёй: group.origin — верх трубки */
function makeDipstick(len) {
  const g = group();
  cyl(.0035, .0035, .02, 8, MAT.yellow, 0, .004, 0, g);
  mesh(new THREE.TorusGeometry(.016, .0045, 8, 20), MAT.yellow, 0, .03, 0, g); // петля вертикально
  cyl(.0048, .0048, len, 8, MAT.steelDark, 0, -len / 2 - .006, 0, g);
  return g;
}

/** Spin-on фильтр: банка вдоль −Z, origin — привалочная плоскость бобышки */
function makeSpinOn(old) {
  const g = group();
  const m = old ? MAT.filterOld : MAT.filterNew;
  mesh(new THREE.CylinderGeometry(.048, .048, .092, 20).rotateX(Math.PI / 2), m, 0, 0, -.046, g);
  mesh(new THREE.CylinderGeometry(.049, .049, .012, 20).rotateX(Math.PI / 2), m, 0, 0, -.098, g);
  mesh(new THREE.TorusGeometry(.046, .004, 8, 24), m, 0, 0, -.08, g);   // рифление
  mesh(new THREE.CylinderGeometry(.011, .011, .018, 12).rotateX(Math.PI / 2), MAT.steel, 0, 0, -.112, g);
  if (!old) {                             // наклейка на торце нового
    const l = labelMesh('MANN-FILTER', .072, .026, { bg: '#f2f2ef', size: 40, rough: .5 });
    place(l, 0, 0, -.1052, 0, Math.PI, 0);
    g.add(l);
  }
  return g;
}

/** Cartridge фильтр: крышка + фильтрующий элемент, ось Y, origin — посадочная плоскость */
function makeCartridge(old) {
  const g = group();
  const capM = old ? MAT.capOld : MAT.blackSoft;
  cyl(.047, .047, .036, 20, capM, 0, .018, 0, g);
  cyl(.02, .02, .02, 6, MAT.black, 0, .046, 0, g);            // гайка под ключ
  cyl(.039, .039, .05, 16, old ? MAT.paperOld : MAT.paperNew, 0, -.025, 0, g);
  if (!old) {
    const l = labelMesh('MANN-FILTER', .062, .016, { bg: '#f2f2ef', size: 30, rough: .5 });
    place(l, 0, .018, -.0475, 0, Math.PI, 0);
    g.add(l);
  }
  return g;
}

/** Посадочное место фильтра (тёмное, видно при снятом фильтре) */
function makeFilterHole(type) {
  if (type === 'spin') {                  // шпилька + тёмный торец бобышки
    const stud = new THREE.CylinderGeometry(.013, .013, .05, 12).rotateX(Math.PI / 2); stud.translate(0, 0, -.015);
    const disc = new THREE.CylinderGeometry(.021, .021, .006, 16).rotateX(Math.PI / 2); disc.translate(0, 0, .004);
    return mesh(mergeGeometries([stud, disc]), MAT.dark, 0, 0, 0, null);
  }
  const bore = new THREE.CylinderGeometry(.042, .042, .014, 20); bore.translate(0, .005, 0);
  const ring = new THREE.TorusGeometry(.044, .005, 10, 24); ring.rotateX(Math.PI / 2);
  return mesh(mergeGeometries([bore, ring]), MAT.dark, 0, 0, 0, null);
}

/* ============ ОБЩИЕ УЗЛЫ ============ */

function makeAlternator(p, x, y, z, px, pulleys) {
  const g = group(x, y, z, p);
  cylX(.05, .05, .11, 18, MAT.aluDark, -.055, 0, 0, g);       // корпус
  box(.05, .04, .06, MAT.steelDark, -.06, .06, 0, g);          // лапа крепления
  pulleyMesh(.048, .038, MAT.steel, px - x, 0, 0, g, 2.6, pulleys);
  return g;
}
function makeAC(p, x, y, z, px, pulleys) {
  const g = group(x, y, z, p);
  rbox(.17, .13, .11, .02, mat('#2a2d31', { roughness: .6, metalness: .4 }), -.06, 0, 0, g);
  pulleyMesh(.062, .04, MAT.steelDark, px - x, 0, 0, g, 1.8, pulleys);
  return g;
}
function makePS(p, x, y, z, px, pulleys) {
  const g = group(x, y, z, p);
  cylX(.055, .055, .09, 18, MAT.aluDark, -.03, 0, 0, g);
  cyl(.024, .024, .07, 12, MAT.black, -.05, .07, 0, g);        // бачок
  pulleyMesh(.048, .036, MAT.steel, px - x, 0, 0, g, 1.6, pulleys);
  return g;
}
function makeTensioner(p, x, y, z, px, pulleys) {
  const g = group(x, y, z, p);
  rbox(.025, .06, .035, .008, MAT.steelDark, -.01, -.02, 0, g);
  pulleyMesh(.028, .024, MAT.steelDark, px - x, 0, 0, g, 1.2, pulleys);
  return g;
}
function makeWP(p, x, y, z, px, pulleys) {
  const g = group(x, y, z, p);
  cylX(.021, .021, .07, 12, MAT.aluDark, -(px - x) / 2 - .035, 0, 0, g); // нос помпы
  pulleyMesh(.052, .034, MAT.aluDark, px - x, 0, 0, g, 1.45, pulleys);
  return g;
}

/** Стартер справа-сзади снизу */
function makeStarter(p, x, y, z) {
  const g = group(x, y, z, p);
  cylX(.042, .042, .13, 14, mat('#3d4046', { roughness: .6, metalness: .5 }), 0, 0, 0, g);
  cylX(.026, .026, .09, 12, MAT.steelDark, .05, -.025, .03, g);   // втягивающее реле
  return g;
}

/** КПП: колокол + корпус 5-ступки + хвостовик с фланцем. size масштабирует «вылет» */
function makeTransmission(p, xBack, flyR, size = 1) {
  const g = group(0, 0, 0, p);
  const m = MAT.gearbox;
  const bellL = .06 * size, caseL = .11 * size, tailL = .025 * size;
  const x0 = xBack - .008;                       // задняя плоскость блока
  // фланец + конус колокола
  cylX(flyR + .05 * size, flyR + .05 * size, .014, 28, m, x0 - .004, 0, 0, g);
  const bell = new THREE.CylinderGeometry(flyR + .045 * size, flyR - .01, bellL + .01, 28).rotateZ(Math.PI / 2);
  mesh(bell, m, x0 - (bellL + .01) / 2, 0, 0, g);
  const br = flyR + .035 * size;
  for (let i = 0; i < 6; i++) {
    const a = i / 6 * Math.PI * 2 + Math.PI / 6;
    hexBolt(.009, .014, MAT.steelDark, x0 - .014, Math.cos(a) * br, Math.sin(a) * br, g).rotation.z = Math.PI / 2;
  }
  // корпус коробки
  const cx = x0 - bellL - caseL / 2 - .01;
  cylX(.135 * size, .125 * size, caseL, 24, m, cx, 0, 0, g);
  box(.07 * size, .05, .05, m, cx + caseL * .2, .12 * size, 0, g);   // площадка под рычаг
  for (const s of [-1, 1]) box(caseL * .8, .016, .01, MAT.aluDark, cx, -.06 * size, s * .128 * size, g);
  // хвостовик + фланец кардана
  const tx = x0 - bellL - caseL - .01;
  cylX(.055 * size, .05 * size, tailL + .01, 16, m, tx - (tailL + .01) / 2, 0, 0, g);
  cylX(.062 * size, .062 * size, .016, 20, MAT.steel, tx - tailL - .014, 0, 0, g);
  hexBolt(.011, .016, MAT.steelDark, tx - tailL - .024, 0, 0, g).rotation.z = Math.PI / 2;
  return g;
}

/** Маховик: диск + зубчатый венец + болты */
function makeFlywheel(p, x, r) {
  const g = group(x, 0, 0, p);
  cylX(r, r, .026, 36, MAT.steel, 0, 0, 0, g);
  gearRing(r, .018, MAT.steelDark, -.014, 0, 0, g);
  for (let i = 0; i < 6; i++) {
    const a = i / 6 * Math.PI * 2;
    hexBolt(.011, .014, MAT.steelDark, .016, Math.cos(a) * r * .55, Math.sin(a) * r * .55, g).rotation.z = Math.PI / 2;
  }
  return g;
}

/** Воздушный фильтр: круглый чёрный корпус + расходомер + патрубок к дросселю */
function makeAirbox(p, x, y, z, r, len, mafX, tbPos, ribbed = true) {
  const g = group(0, 0, 0, p);
  const ab = group(x, y, z, g);
  cylX(r, r, len, 26, MAT.black, 0, 0, 0, ab);                       // корпус
  cylX(r + .008, r + .008, .022, 26, MAT.blackSoft, len / 2 + .008, 0, 0, ab); // крышка
  mesh(new THREE.TorusGeometry(r + .004, .006, 10, 28).rotateY(Math.PI / 2), MAT.blackSoft, len / 2 - .004, 0, 0, ab);
  cylX(.048, .048, .075, 18, MAT.blackSoft, mafX - x - .037, 0, 0, ab); // расходомер
  box(.04, .03, .05, MAT.black, mafX - x - .05, .055, 0, ab);        // разъём ДМРВ
  let it;
  if (ribbed) it = ribbedTube([mafX - .075, y, z], [tbPos[0] + .02, tbPos[1], tbPos[2]], .048, g, 7);
  else {
    it = group(0, 0, 0, g);
    tube([V3(mafX - .075, y, z), V3((mafX + tbPos[0]) / 2, (y + tbPos[1]) / 2 + .03, (z + tbPos[2]) / 2), V3(tbPos[0] + .02, tbPos[1], tbPos[2])], .048, MAT.rubber, { parent: it });
  }
  return { airbox: ab, intakeTube: it };
}

/* ============ ЖГУТЫ, ОПОРЫ, ГРЯЗЬ ============ */

function makeWiring(p, looms, groundPos) {
  const g = group(0, 0, 0, p);
  looms.forEach((L, i) => droopTube(V3(...L[0]), V3(...L[1]), L[2], .011, i === 1 ? mat('#5d1f1f', { roughness: .7 }) : MAT.rubber, { parent: g, radial: 8 }));
  const strap = box(.1, .006, .022, MAT.steel, ...groundPos, g);   // массовая коса
  strap.rotation.z = .12;
  hexBolt(.007, .01, MAT.steelDark, groundPos[0] - .05, groundPos[1] + .004, groundPos[2], g);
  return g;
}

function makeMounts(p, x, y, halfZ) {
  const g = group(0, 0, 0, p);
  for (const s of [-1, 1]) {
    rbox(.07, .05, .06, .01, MAT.steelDark, x, y, s * (halfZ + .02), g);
    cylZ(.032, .032, .026, 16, MAT.black, x, y, s * (halfZ + .048), g);
  }
  return g;
}

/** Детерминированные потёки масла — немного жизни на литом алюминии */
function makeStains(p, spots, seed) {
  const rng = mulberry32(seed);
  const g = group(0, 0, 0, p);
  spots.forEach(([x, y, z, kind]) => {
    const r = .025 + rng() * .03;
    if (kind === 'z') cylZ(r, r, .004, 14, MAT.stain, x, y, z, g);
    else if (kind === 'x') cylX(r, r, .004, 14, MAT.stain, x, y, z, g);
    else cyl(r, r, .004, 14, MAT.stain, x, y, z, g);
  });
  return g;
}

function hashSeed(id) { let h = 7; for (const ch of id) h = h * 31 + ch.charCodeAt(0); return h >>> 0; }

/* ============================ РЯДНОЙ ДВИГАТЕЛЬ (I4 / I6) ============================ */

/**
 * Параметрический рядник. cfg — все отличия конкретного мотора,
 * геометрия общая: блок+голова+крышка, ГРМ, навесной, впуск/выпуск, КПП.
 */
function buildInline(cfg, o) {
  const g = group();
  const named = {};
  const n = cfg.n;
  const deck = .13;
  const headTop = deck + cfg.headH;
  const coverTop = headTop + cfg.coverH;
  const bl = cfg.frontX - cfg.backX;
  const bcx = (cfg.frontX + cfg.backX) / 2;
  const bz = cfg.blockZ;
  const xs = n === 6
    ? [-.2275, -.1365, -.0455, .0455, .1365, .2275]
    : [-.126, -.042, .042, .126];
  const coverMat = n===6 ? MAT.blackSoft : MAT[cfg.coverMat];

  /* —— БЛОК с рёбрами и заглушками + поддон */
  const block = group(0, 0, 0, g); named.block = block;
  rbox(bl, .26, bz * 2, .018, MAT.alu, bcx, 0, 0, block);
  for (const s of [-1, 1]) for (const yy of [-.055, -.005, .045])
    box(bl * .8, .012, .008, MAT.aluDark, bcx, yy, s * (bz + .003), block);
  for (const s of [-1, 1]) for (const px of (n === 6 ? [-.15, 0, .15] : [-.06, .06]))
    cylZ(.023, .023, .008, 14, MAT.steelDark, px, .01, s * (bz + .004), block);
  const pan = group(0, 0, 0, block); named.pan = pan;
  rbox(bl - .02, .05, bz * 2 - .02, .012, MAT.aluDark, bcx, -.155, 0, pan);
  const [sx1, sx2] = cfg.sump;
  rbox(sx2 - sx1, .05, bz * 2 - .05, .012, MAT.aluDark, (sx1 + sx2) / 2, -.18, 0, pan);
  for (let i = 0; i < 4; i++)
    box(.014, .014, bz * 1.3, MAT.aluDark, sx1 + .03 + i * (sx2 - sx1 - .07) / 3, -.207, 0, pan);

  /* —— ГОЛОВКА + термостат + зажигание */
  const head = group(0, 0, 0, g); named.head = head;
  rbox(bl - .04, cfg.headH, bz * 2 - .03, .015, MAT.head, bcx, deck + cfg.headH / 2, 0, head);
  box(bl - .06, .008, bz * 2 - .05, MAT.steelDark, bcx, deck + .004, 0, head);  // линия ГБЦ
  cyl(.034, .034, .038, 14, MAT.aluDark, ...cfg.thermo, head);       // термостат
  cyl(.024, .024, .04, 12, MAT.rubber, cfg.thermo[0] + .02, cfg.thermo[1] + .02, cfg.thermo[2], head);
  if (cfg.dist) {
    // трамблёр — перед крышкой ГРМ, на уровне верха головы
    const dy = headTop + .012, dz = n === 6 ? -.07 : -.06;
    cylX(.04, .04, .024, 14, MAT.aluDark, cfg.frontX + .034, dy, dz, head);
    cylX(.045, .045, .04, 16, MAT.blackSoft, cfg.frontX + .062, dy, dz, head);
    for (let i = 0; i < n; i++) {
      const a = i / n * Math.PI * 2;
      cylX(.007, .007, .016, 8, MAT.black, cfg.frontX + .086, dy + Math.cos(a) * .03, dz + Math.sin(a) * .03, head);
    }
  } else if (cfg.coils) {
    // блок катушек — перед крышкой ГРМ (виден)
    rbox(.05, .02, .24, .008, MAT.blackSoft, cfg.frontX + .075, .215, -.09, head);
    for (let i = 0; i < n; i++)
      cylX(.009, .009, .05, 8, MAT.black, cfg.frontX + .095, .215, -.18 + i * (n === 6 ? .03 : .045), head);
  }

  /* —— КЛАПАННАЯ КРЫШКА (материал/надписи по мотору) */
  const cover = group(0, 0, 0, g); named.valveCover = cover;
  rbox(bl - .06, cfg.coverH, bz * 2 - .06, .02, coverMat, bcx, headTop + cfg.coverH / 2, 0, cover);
  // Отлитые рёбра M40, двойной кожух M42 и продольные накладки шестёрок.
  const modern = cfg.id === 'm54b30';
  const rib = n===4 ? MAT.aluDark : MAT.aluBright;
  if (cfg.ribbed || modern) {
    for(const z of [-.066,.066])
      rbox(bl-.092,.023,.078,.011,coverMat,bcx,coverTop-.004,z,cover);
  }
  for(const z of (n===4 ? [.046,.057,.068,.079] : [-.042,-.03,-.018,.07,.082,.094]))
    box(bl-.11,.006,.005,rib,bcx,coverTop+(modern || cfg.ribbed?.01:.003),z,cover);
  if(n===6) {
    rbox(bl-.12,.014,.052,.006,MAT.black,bcx,coverTop,.027,cover);
    if(cfg.stripes) mesh(new THREE.PlaneGeometry(.053,.03),MAT.stripes,-.175,coverTop+.009,.027,cover,false).rotation.x=-Math.PI/2;
    coverText(cfg.stripes?'BMW Motorsport':'B M W',cfg.stripes?.253:.112,.031,0,coverTop+.009,.027,cover,'#e1e4e6');
    if(modern)roundel(.021,.176,coverTop+.009,.027,cover);
  } else {
    coverText(cfg.text,.186,.026,-.036,coverTop+.004,0,cover);
    for(const xi of xs)tube([[xi,.24,.14],[xi,.256,.17],[.15,.269,.153],[.24,.233,.06]],.005,MAT.rubber,{parent:head,radial:6});
  }
  for(const x of [cfg.backX+.065,bcx,cfg.frontX-.065])
    hexBolt(.008,.009,MAT.steel,x,coverTop+.002,bz-.048,cover);

  /* —— ПЕРЕД: крышка ГРМ, шкивы, ремень, вентилятор, навесной */
  const front = group(0, 0, 0, g);
  const pulleys = [];
  if (cfg.timing === 'belt') {
    rbox(.05, .34, bz * 2 - .04, .015, MAT.black, cfg.frontX + .025, .04, 0, front);
    for (const yy of [-.06, .04, .14]) hexBolt(.008, .01, MAT.steelDark, cfg.frontX + .052, yy, .06, front).rotation.z = Math.PI / 2;
  } else {
    rbox(.055, .4, bz * 2 + .02, .02, MAT.aluBright, cfg.frontX + .028, .03, 0, front);
    if (cfg.vanos) {                     // VANOS-блок на передней крышке
      cylX(.055, .055, .05, 20, MAT.aluBright, cfg.frontX + .062, .205, .10, front);
      cyl(.014, .014, .05, 10, MAT.blackSoft, cfg.frontX + .062, .265, .10, front);
      cylX(.03, .03, .012, 14, MAT.steelDark, cfg.frontX + .089, .205, .10, front);
    }
  }
  const px = cfg.pulleyX;
  damperMesh(cfg.damperR, .055, px, 0, 0, front, 1, pulleys);
  makeWP(front, px, cfg.wp[0], cfg.wp[1], px, pulleys);
  makeAlternator(front, px, cfg.alt[0], cfg.alt[1], px, pulleys);
  makePS(front, px, cfg.ps[0], cfg.ps[1], px, pulleys);
  makeAC(front, px, cfg.ac[0], cfg.ac[1], px, pulleys);
  if (cfg.ten) makeTensioner(front, px, cfg.ten[0], cfg.ten[1], px, pulleys);
  if (cfg.belt === 'serp') beltLoop(cfg.beltPts, px, .0105, front);
  else { beltLoop(cfg.beltPts[0], px, .009, front); beltLoop(cfg.beltPts[1], px, .009, front); }
  let fan = null;
  if (o.fan) fan = fanMesh(cfg.fanR, 7, cfg.fanX, 0, 0, front, .95, pulleys);
  named.fanGroup = front;

  /* —— ВПУСК: коллектор по типу мотора + рампа */
  const intake = group(0, 0, 0, g); named.intake = intake;
  const P = cfg.plenum;
  if (cfg.itb) {
    // S50: 6 отдельных дросселей с заслонками + общий ресивер
    rbox(P.len, P.h, P.w, .03, MAT.blackSoft, P.x, P.y, P.z, intake);
    for (const xi of xs) {
      cylZ(.034, .034, .05, 16, MAT.aluBright, xi, .19, -.26, intake);       // дроссель
      cylZ(.022, .022, .008, 12, MAT.steelDark, xi, .19, -.232, intake);     // заслонка
      tube([V3(xi, .185, -.168), V3(xi, .19, -.205), V3(xi, .19, -.235)], .022, MAT.aluBright, { parent: intake, radial: 10 });
    }
    tube([V3(-.24, .235, -.26), V3(.24, .235, -.26)], .011, MAT.steel, { parent: intake, radial: 8 });
    for (const xi of xs) cyl(.009, .009, .035, 8, MAT.steelDark, xi, .252, -.26, intake);
  } else {
    const manifold = n===6 ? MAT.black : MAT.aluDark;
    const radius = cfg.id==='m50b25' ? .039 : n===6 ? .033 : .027;
    rbox(P.len, P.h, P.w, .035, manifold, P.x, P.y, P.z, intake);
    for (const xi of xs) {
      tube([[xi,.19,-bz+.023],[xi,.268,-bz-.023],[xi,.29,P.z+.043],[xi,P.y,P.z]],
        radius,manifold,{parent:intake,radial:12,seg:15});
    }
    cylX(.042, .042, .055, 18, MAT.aluBright, cfg.tb[0], cfg.tb[1], cfg.tb[2], intake); // дроссель
    cylX(.03, .03, .02, 14, MAT.steelDark, cfg.tb[0] + .038, cfg.tb[1], cfg.tb[2], intake);
    if (cfg.disa) {                       // заслонка DISA у M52/M54
      rbox(.055, .05, .05, .012, MAT.blackSoft, P.x + P.len / 2 - .04, P.y - P.h / 2 - .02, P.z, intake);
      cyl(.012, .012, .035, 10, MAT.blackSoft, P.x + P.len / 2 - .04, P.y - P.h / 2 + .02, P.z, intake);
    }
    tube([V3(xs[0] - .02, .25, -.205), V3(xs[xs.length - 1] + .02, .25, -.205)], .011, MAT.steel, { parent: intake, radial: 8 });
    for (const xi of xs)
      place(cyl(.0085, .0085, .045, 8, MAT.steelDark, 0, 0, 0, intake), xi, .225, -.198, -.35, 0, 0);
    cyl(.02, .02, .022, 12, MAT.blackSoft, xs[xs.length - 1] + .03, .25, -.205, intake);
  }

  /* —— ВЫПУСК: паук из tube-бегунов, «жжёный» металл */
  const exhaust = group(0, 0, 0, g); named.exhaust = exhaust;
  box(bl - .1, .075, .012, MAT.steelDark, bcx, .185, .166, exhaust);
  const colY = cfg.col[0], colZ = cfg.col[1];
  if (cfg.twin) {                          // S50: 3-в-1 + 3-в-1
    tube([V3(-.26, colY, colZ), V3(-.01, colY, colZ)], .03, MAT.exh, { parent: exhaust, radial: 12 });
    tube([V3(.01, colY, colZ), V3(.26, colY, colZ)], .03, MAT.exh, { parent: exhaust, radial: 12 });
    cyl(.034, .034, .14, 14, MAT.exhHot, -.14, colY - .075, colZ, exhaust);
    cyl(.034, .034, .14, 14, MAT.exhHot, .12, colY - .075, colZ, exhaust);
  } else {
    tube([V3(-.26, colY, colZ), V3(.26, colY, colZ)], .03, MAT.exh, { parent: exhaust, radial: 12 });
    cyl(.034, .034, .14, 14, MAT.exhHot, -.03, colY - .075, colZ, exhaust);
  }
  for (const xi of xs)
    tube([V3(xi, .185, .17), V3(xi, .135, .225), V3(xi, colY + .01, colZ - .01)], .024, MAT.exhHot, { parent: exhaust, radial: 10 });

  /* —— МАХОВИК, КПП, СТАРТЕР, ОПОРЫ */
  const trans = group(0, 0, 0, g); named.transmission = trans;
  trans.add(makeFlywheel(trans, cfg.flyX, cfg.flyR));
  trans.add(makeTransmission(trans, cfg.backX, cfg.flyR, n === 6 ? .8 : .85));
  named.starter = makeStarter(g, ...cfg.starter);
  named.mounts = makeMounts(g, .05, .02, bz);

  /* —— ВОЗДУШНЫЙ ФИЛЬТР + патрубок */
  const ab = makeAirbox(g, ...cfg.airbox, cfg.abR, cfg.abLen, cfg.mafX, cfg.tb, cfg.airbox[1] < .12);
  named.airbox = ab.airbox; named.intakeTube = ab.intakeTube;

  /* —— ЖГУТЫ и масса */
  named.wiring = makeWiring(g, cfg.looms, cfg.ground);

  /* —— грязь по алюминию */
  if (o.grime) {
    makeStains(g, [
      [cfg.filter.pos[0] + .06, -.06, -(bz + .004), 'z'],
      [-.05, -.165, bz * .95 + .004, 'z'],
      [(sx1 + sx2) / 2, -.2085, .03, 'y'],
      [cfg.frontX + .03, -.08, .12, 'x'],
      [bcx + .08, .05, bz + .004, 'z'],
    ], hashSeed(cfg.id));
  }

  return {
    group: g, named, pulleys, fan,
    cap: { pos: V3(...cfg.cap), tilt: 0 },
    dip: { pos: V3(...cfg.dip), tilt: 0, len: cfg.dipLen },
    drain: { pos: V3(...cfg.drain) },
    filter: { type: cfg.filter.type, pos: V3(...cfg.filter.pos), tilt: 0 },
    thermo: V3(...cfg.thermo), wpOut: V3(...cfg.wpOut),
  };
}

/* ============================ V8 (M62B44) ============================ */

/** Точка банка в мировых координатах: банк повёрнут на side*45° вокруг X */
function bankPoint(side, x, ly, lz) {
  const a = side * Math.PI / 4;
  return V3(x, ly * Math.cos(a) - lz * Math.sin(a), ly * Math.sin(a) + lz * Math.cos(a));
}

function buildV8(spec, o) {
  const g = group();
  const named = {};
  const pulleys = [];

  /* —— картер + поддон */
  const block = group(0, 0, 0, g); named.block = block;
  rbox(.5, .24, .24, .018, MAT.alu, 0, -.02, 0, block);
  rbox(.4, .14, .18, .015, MAT.aluDark, 0, .17, 0, block);        // заполнение развала
  for (const s of [-1, 1]) {
    box(.4, .012, .008, MAT.aluDark, 0, -.06, s * .121, block);
    cylZ(.023, .023, .008, 14, MAT.steelDark, -.12, .01, s * .124, block);
    cylZ(.023, .023, .008, 14, MAT.steelDark, .1, .01, s * .124, block);
  }
  const pan = group(0, 0, 0, block); named.pan = pan;
  rbox(.46, .05, .28, .012, MAT.aluDark, 0, -.165, 0, pan);
  rbox(.2, .05, .26, .012, MAT.aluDark, -.13, -.18, 0, pan);
  for (let i = 0; i < 3; i++) box(.014, .014, .24, MAT.aluDark, -.19 + i * .06, -.207, 0, pan);

  /* —— два банка по 45°: блок, ГБЦ, чёрные кожухи «BMW 4.4» */
  const bankExh = [];      // мировые якоря выпускных портов
  for (const side of [-1, 1]) {
    const bank = group(0, 0, 0, g);
    bank.rotation.x = side * Math.PI / 4;
    rbox(.42, .17, .19, .015, MAT.alu, 0, .085, 0, bank);
    rbox(.4, .105, .17, .012, MAT.head, 0, .2225, 0, bank);
    rbox(.36, .085, .15, .02, MAT.black, 0, .3175, 0, bank);      // чёрный кожух
    rbox(.3, .016, .06, .008, MAT.black, -.02, .36, -.03 * side, bank); // ребро-ступенька
    for (let i = 0; i < 4; i++)                                   // катушки на переднем торце
      cyl(.008, .008, .05, 8, MAT.blackSoft, .16 - i * .07, .375, side * .01, bank);
    box(.36, .07, .012, MAT.steelDark, 0, .195, side * .088, bank); // фланец выпуска
    for (let i = 0; i < 4; i++) {
      const xi = -.147 + i * .098;
      bankExh.push({ side, xi, port: bankPoint(side, xi, .195, side * .085) });
    }
    // эмблема и надпись на каждом кожухе
    roundel(.02, .12, .371, .02, bank);
    coverText('BMW 4.4', .18, .02, -.07, .372, .02, bank, '#d6dade');
    // корпус масляного фильтра на наружной стенке левого банка
    if (side === -1) {
      rbox(.115, .11, .095, .012, MAT.aluDark, .2, 0, side * .13, bank);
      for (const yy of [.04, -.04]) {
        const b = hexBolt(.008, .01, MAT.steelDark, .2, yy, side * .178, bank);
        b.rotation.x = Math.PI / 2;
      }
    }
    bank.updateMatrixWorld(true);
  }

  /* —— впуск в развале: алюминиевое основание + чёрная крышка */
  const intake = group(0, 0, 0, g); named.intake = intake;
  rbox(.42, .05, .24, .012, MAT.aluBright, 0, .255, 0, intake);
  rbox(.4, .1, .22, .03, MAT.black, 0, .32, 0, intake);
  cylX(.044, .044, .05, 18, MAT.aluBright, .25, .32, 0, intake);   // дроссель
  cylX(.052, .052, .12, 18, MAT.blackSoft, .335, .32, 0, intake);  // расходомер
  cylX(.044, .044, .02, 14, MAT.steelDark, .4, .32, 0, intake);
  for(const side of [-1,1]) {
    for(let i=0;i<4;i++)rbox(.044,.094,.084,.018,MAT.blackSoft,-.141+i*.094,.303,side*.116,intake);
    for(let j=0;j<3;j++)box(.346,.006,.005,MAT.aluBright,0,.371,side*(.064+j*.012),intake);
  }
  roundel(.03, 0, .372, 0, intake);
  coverText('4.4 V8', .12, .02, -.1, .373, 0, intake, '#d6dade');

  /* —— выпуск: по пауку на банк, трубы в мировых координатах */
  const exhaust = group(0, 0, 0, g); named.exhaust = exhaust;
  for (const side of [-1, 1]) {
    tube([V3(-.15, .02, side * .318), V3(.15, .02, side * .318)], .028, MAT.exh, { parent: exhaust, radial: 12 });
    cyl(.032, .032, .13, 14, MAT.exhHot, -.06, -.05, side * .318, exhaust);
    for (const e of bankExh.filter(e => e.side === side))
      tube([e.port, V3(e.xi, .045, side * .26), V3(e.xi, .02, side * .312)], .023, MAT.exhHot, { parent: exhaust, radial: 10 });
  }

  /* —— перед: крышка ГРМ, шкивы, ремень, вентилятор */
  const front = group(0, 0, 0, g);
  rbox(.05, .36, .28, .02, MAT.aluBright, .275, .02, 0, front);
  const px = .315;
  damperMesh(.1, .055, px, 0, 0, front, 1, pulleys);
  makeWP(front, px, .17, 0, px, pulleys);
  makeAlternator(front, px, -.05, -.19, px, pulleys);
  makePS(front, px, -.02, .22, px, pulleys);
  makeAC(front, px, -.14, .08, px, pulleys);
  makeTensioner(front, px, .08, .12, px, pulleys);
  beltLoop([[-.105, .01], [-.2, .1], [-.02, .268], [.228, 0], [-.05, -.24], [.03, -.097]], px, .0105, front);
  let fan = null;
  if (o.fan) fan = fanMesh(.22, 9, .365, 0, 0, front, .95, pulleys);
  named.fanGroup = front;

  /* —— маховик, КПП, стартер, опоры */
  const trans = group(0, 0, 0, g); named.transmission = trans;
  trans.add(makeFlywheel(trans, -.273, .155));
  trans.add(makeTransmission(trans, -.25, .155, 1.05));
  named.starter = makeStarter(g, -.28, -.15, .19);
  named.mounts = makeMounts(g, .05, .02, .13);

  /* —— воздушный фильтр слева спереди + патрубок в развал */
  const ab = makeAirbox(g, .3, .08, -.344, .084, .22, .21, [.25, .315, 0], false);
  named.airbox = ab.airbox; named.intakeTube = ab.intakeTube;

  /* —— жгуты, масса */
  named.wiring = makeWiring(g, [
    [[.2, .3, -.08], [-.16, .27, -.12], .03],
    [[.26, 0, -.17], [.22, -.11, -.15], .02],
  ], [-.24, -.13, .1]);

  /* —— грязь */
  if (o.grime) makeStains(g, [
    [.12, -.05, -.124, 'z'], [-.06, -.165, .144, 'z'], [-.13, -.2085, .03, 'y'], [.1, .05, .124, 'z'],
  ], hashSeed(spec.id));

  // сервисные якоря в мировых координатах банка
  return {
    group: g, named, pulleys, fan,
    cap: { pos: bankPoint(-1, .06, .369, -.02), tilt: -Math.PI / 4 },
    dip: { pos: bankPoint(-1, .16, .22, -.11), tilt: -Math.PI / 4, len: .2 },
    drain: { pos: V3(-.13, -.205, .03) },
    filter: { type: 'cartridge', pos: bankPoint(-1, .2, .05, -.13), tilt: -Math.PI / 4 },
    thermo: V3(.26, .24, -.1), wpOut: V3(.28, -.06, -.06),
  };
}

/* ============================ КОНФИГИ МОТОРОВ ============================ */

const CFG = {
  m40b18: {
    id: 'm40b18', n: 4, backX: -.18, frontX: .18, blockZ: .14,
    headH: .09, coverH: .075, coverMat: 'alu', text: 'BMW 1.8',
    timing: 'belt', dist: true, belt: 'vbelt',
    plenum: { x: .01, y: .185, z: -.245, len: .28, w: .1, h: .09 },
    tb: [.17, .185, -.245], col: [.045, .245],
    damperR: .085, pulleyX: .25, fanR: .185, fanX: .30,
    wp: [.145, -.07], alt: [-.045, -.155], ps: [.10, .17], ac: [-.09, .20], ten: null,
    beltPts: [
      [[-.088, .01], [-.045, -.202], [.19, -.095], [.07, -.05], [-.01, -.088]],
      [[-.07, .048], [-.118, .246], [.131, .207], [.048, .068], [-.008, .086]],
    ],
    airbox: [.26, .09, -.31], abR: .095, abLen: .16, mafX: .185,
    thermo: [.2, .225, -.04], wpOut: [.22, -.06, -.08],
    cap: [.1, .295, -.06], dip: [.187, .247, -.149], dipLen: .17,
    drain: [-.09, -.205, .02], filter: { type: 'spin', pos: [.02, -.04, -.175] },
    sump: [-.17, -.01], flyX: -.196, flyR: .125,
    starter: [-.19, -.13, .165],
    looms: [
      [[.14, .22, -.2], [-.14, .165, -.245], .03],
      [[.22, .02, -.15], [.18, -.09, -.14], .02],
      [[.18, .235, -.09], [-.06, .2, -.2], .04],
    ],
    ground: [-.16, -.14, .09],
  },
  m42b18: {
    id: 'm42b18', n: 4, backX: -.18, frontX: .18, blockZ: .14,
    headH: .11, coverH: .09, coverMat: 'alu', text: 'BMW 1.8 16V', ribbed: true,
    timing: 'belt', dist: true, belt: 'vbelt',
    plenum: { x: .01, y: .19, z: -.245, len: .28, w: .1, h: .1 },
    tb: [.17, .19, -.245], col: [.045, .245],
    damperR: .088, pulleyX: .25, fanR: .185, fanX: .30,
    wp: [.145, -.07], alt: [-.045, -.155], ps: [.10, .17], ac: [-.09, .20], ten: null,
    beltPts: [
      [[-.088, .01], [-.045, -.202], [.19, -.095], [.07, -.05], [-.01, -.088]],
      [[-.07, .048], [-.118, .246], [.131, .207], [.048, .068], [-.008, .086]],
    ],
    airbox: [.26, .09, -.31], abR: .095, abLen: .16, mafX: .185,
    thermo: [.2, .245, -.04], wpOut: [.22, -.06, -.08],
    cap: [.1, .33, -.06], dip: [.155, .17, -.15], dipLen: .18,
    drain: [-.09, -.205, .02], filter: { type: 'spin', pos: [.02, -.04, -.175] },
    sump: [-.17, -.01], flyX: -.196, flyR: .125,
    starter: [-.19, -.13, .165],
    looms: [
      [[.14, .235, -.2], [-.14, .175, -.245], .03],
      [[.22, .02, -.15], [.18, -.09, -.14], .02],
      [[.18, .25, -.09], [-.06, .21, -.2], .04],
    ],
    ground: [-.16, -.14, .09],
  },
  m50b25: {
    id: 'm50b25', n: 6, backX: -.31, frontX: .31, blockZ: .17,
    headH: .11, coverH: .095, coverMat: 'mag', text: 'BMW 2.5',
    timing: 'chain', vanos: true, dist: true, belt: 'serp',
    plenum: { x: .01, y: .205, z: -.30, len: .44, w: .105, h: .105 },
    tb: [.26, .205, -.30], col: [.055, .30],
    damperR: .095, pulleyX: .40, fanR: .205, fanX: .45,
    wp: [.16, -.085], alt: [-.05, -.19], ps: [.12, .20], ac: [-.10, .22], ten: [.10, .12],
    beltPts: [[-.098, .015], [-.115, .285], [.148, .242], [.21, -.122], [-.055, -.242], [.03, -.092]],
    airbox: [.42, .10, -.38], abR: .105, abLen: .18, mafX: .33,
    thermo: [.33, .235, -.05], wpOut: [.33, -.05, -.10],
    cap: [.14, .335, -.095], dip: [.259, .284, -.217], dipLen: .2,
    drain: [-.16, -.205, .02], filter: { type: 'cartridge', pos: [.338, .257, -.187] },
    sump: [-.28, -.02], flyX: -.325, flyR: .145,
    starter: [-.31, -.13, .18],
    looms: [
      [[.26, .235, -.235], [-.24, .18, -.27], .03],
      [[.34, .02, -.2], [.3, -.1, -.19], .02],
      [[.3, .25, -.1], [.1, .22, -.24], .04],
    ],
    ground: [-.28, -.13, .1],
  },
  m52b28: {
    id: 'm52b28', n: 6, backX: -.31, frontX: .31, blockZ: .17,
    headH: .11, coverH: .095, coverMat: 'mag', text: 'BMW 2.8',
    timing: 'chain', vanos: true, coils: true, disa: true, belt: 'serp',
    plenum: { x: .01, y: .205, z: -.30, len: .5, w: .105, h: .105 },
    tb: [.29, .205, -.30], col: [.055, .30],
    damperR: .095, pulleyX: .40, fanR: .205, fanX: .45,
    wp: [.16, -.085], alt: [-.05, -.19], ps: [.12, .20], ac: [-.10, .22], ten: [.10, .12],
    beltPts: [[-.098, .015], [-.115, .285], [.148, .242], [.21, -.122], [-.055, -.242], [.03, -.092]],
    airbox: [.42, .10, -.38], abR: .105, abLen: .18, mafX: .33,
    thermo: [.33, .235, -.05], wpOut: [.33, -.05, -.10],
    cap: [.14, .335, -.095], capColor: '#f2c214',           // фирменная жёлтая крышка
    dip: [.259, .284, -.217], dipLen: .2,
    drain: [-.16, -.205, .02], filter: { type: 'cartridge', pos: [.338, .257, -.187] },
    sump: [-.28, -.02], flyX: -.325, flyR: .145,
    starter: [-.31, -.13, .18],
    looms: [
      [[.26, .235, -.235], [-.24, .18, -.27], .03],
      [[.34, .02, -.2], [.3, -.1, -.19], .02],
      [[.3, .23, -.12], [.05, .22, -.24], .04],
    ],
    ground: [-.28, -.13, .1],
  },
  m54b30: {
    id: 'm54b30', n: 6, backX: -.31, frontX: .31, blockZ: .17,
    headH: .11, coverH: .095, coverMat: 'alu', text: 'BMW 3.0',
    timing: 'chain', vanos: true, coils: true, disa: true, belt: 'serp',
    plenum: { x: .01, y: .205, z: -.30, len: .5, w: .105, h: .105 },
    tb: [.29, .205, -.30], col: [.055, .30],
    damperR: .095, pulleyX: .40, fanR: .205, fanX: .45,
    wp: [.16, -.085], alt: [-.05, -.19], ps: [.12, .20], ac: [-.10, .22], ten: [.10, .12],
    beltPts: [[-.098, .015], [-.115, .285], [.148, .242], [.21, -.122], [-.055, -.242], [.03, -.092]],
    airbox: [.42, .10, -.38], abR: .105, abLen: .18, mafX: .33,
    thermo: [.33, .235, -.05], wpOut: [.33, -.05, -.10],
    cap: [.14, .335, -.095], capColor: '#f2c214',
    dip: [.259, .284, -.217], dipLen: .2,
    drain: [-.16, -.205, .02], filter: { type: 'cartridge', pos: [.338, .257, -.187] },
    sump: [-.28, -.02], flyX: -.325, flyR: .145,
    starter: [-.31, -.13, .18],
    looms: [
      [[.26, .235, -.235], [-.24, .18, -.27], .03],
      [[.34, .02, -.2], [.3, -.1, -.19], .02],
      [[.3, .23, -.12], [.05, .22, -.24], .04],
    ],
    ground: [-.28, -.13, .1],
  },
  s50b30: {
    id: 's50b30', n: 6, backX: -.31, frontX: .31, blockZ: .17,
    headH: .11, coverH: .095, coverMat: 'black', text: 'M3 3.0 BMW Motorsport',
    textColor: '#d6dade', stripes: true,
    timing: 'chain', vanos: true, coils: true, itb: true, twin: true, belt: 'serp',
    plenum: { x: .01, y: .205, z: -.335, len: .48, w: .1, h: .1 },
    tb: [.245, .205, -.335], col: [.055, .30],
    damperR: .095, pulleyX: .40, fanR: .205, fanX: .45,
    wp: [.16, -.085], alt: [-.05, -.19], ps: [.12, .20], ac: [-.10, .22], ten: [.10, .12],
    beltPts: [[-.098, .015], [-.115, .285], [.148, .242], [.21, -.122], [-.055, -.242], [.03, -.092]],
    airbox: [.42, .10, -.38], abR: .105, abLen: .18, mafX: .33,
    thermo: [.33, .235, -.05], wpOut: [.33, -.05, -.10],
    cap: [.12, .34, -.095], capColor: '#1d2023',
    dip: [.22, .17, -.185], dipLen: .21,
    drain: [-.16, -.205, .02], filter: { type: 'cartridge', pos: [.338, .257, -.187] },
    sump: [-.28, -.02], flyX: -.325, flyR: .145,
    starter: [-.31, -.13, .18],
    looms: [
      [[.26, .235, -.24], [-.24, .18, -.28], .03],
      [[.34, .02, -.2], [.3, -.1, -.19], .02],
    ],
    ground: [-.28, -.13, .1],
  },
};

/* ============================ СБОРКА ============================ */

/**
 * buildEngine(id, opts) → RIG.
 * opts: { fan: true, grime: true, mount: Vector3, radiatorPorts: { top, bottom } }.
 * mount/radiatorPorts — в рамке МАШИНЫ: mount=(1.36,.42,0), top=(1.96,.74,-.30),
 * bottom=(1.96,.46,.22). Точка в рамке двигателя = точка − mount.
 */
export function buildEngine(id = 'm52b28', opts = {}) {
  const spec = ENGINES.find(e => e.id === id) || ENGINES.find(e => e.stock);
  const o = { fan: true, grime: true, ...opts };

  const b = spec.layout === 'V8'
    ? buildV8(spec, o)
    : buildInline(CFG[spec.id] || CFG.m52b28, o);
  const g = b.group;
  const parts = { ...b.named };

  /* —— сервисные детали (общие для всех) */
  const capColor = (CFG[spec.id] && CFG[spec.id].capColor) || '#1d2023';
  const oilCap = makeOilCap(capColor);
  oilCap.position.copy(b.cap.pos);
  if (b.cap.tilt) oilCap.rotation.x = b.cap.tilt;
  g.add(oilCap);
  const fillerHole = makeFillerHole();
  fillerHole.position.copy(b.cap.pos);
  if (b.cap.tilt) fillerHole.rotation.x = b.cap.tilt;
  fillerHole.visible = false;
  g.add(fillerHole);

  const drainPlug = makeDrainPlug();
  drainPlug.position.copy(b.drain.pos);
  g.add(drainPlug);
  const drainHole = makeDrainHole();
  drainHole.position.copy(b.drain.pos);
  drainHole.visible = false;
  g.add(drainHole);

  const isSpin = b.filter.type === 'spin';
  const oilFilter = isSpin ? makeSpinOn(true) : makeCartridge(true);
  oilFilter.position.copy(b.filter.pos);
  if (b.filter.tilt) oilFilter.rotation.x = b.filter.tilt;
  g.add(oilFilter);
  const newFilter = isSpin ? makeSpinOn(false) : makeCartridge(false);
  newFilter.position.copy(b.filter.pos);
  if (b.filter.tilt) newFilter.rotation.x = b.filter.tilt;
  newFilter.visible = false;
  g.add(newFilter);
  const filterHole = makeFilterHole(b.filter.type);
  filterHole.position.copy(b.filter.pos);
  if (b.filter.tilt) filterHole.rotation.x = b.filter.tilt;
  filterHole.visible = false;
  g.add(filterHole);
  // посадочное место на блоке: бобышка spin-on / стакан cartridge — видны всегда
  if (isSpin) rbox(.1, .1, .03, .008, MAT.aluDark, b.filter.pos.x, b.filter.pos.y, b.filter.pos.z + .02, g);
  else {
    rbox(.115, .11, .095, .012, MAT.aluDark, b.filter.pos.x, b.filter.pos.y - .055, b.filter.pos.z, g);
    for (const dx of [-.035, .035])
      cylZ(.008, .008, .012, 6, MAT.steelDark, b.filter.pos.x + dx, b.filter.pos.y - .02, b.filter.pos.z - .051, g);
  }

  const dipstick = makeDipstick(b.dip.len);
  dipstick.position.copy(b.dip.pos);
  if (b.dip.tilt) dipstick.rotation.x = b.dip.tilt;
  g.add(dipstick);

  parts.oilCap = oilCap;
  parts.oilCapHome = b.cap.pos.clone();
  parts.fillerHole = fillerHole;
  parts.drainPlug = drainPlug;
  parts.drainPlugHome = b.drain.pos.clone();
  parts.drainHole = drainHole;
  parts.oilFilter = oilFilter;
  parts.filterOut = isSpin
    ? V3(0, 0, -1)
    : (b.filter.tilt ? V3(0, Math.cos(b.filter.tilt), Math.sin(b.filter.tilt)) : V3(0, 1, 0));
  parts.filterHole = filterHole;
  parts.newFilter = newFilter;
  parts.dipstick = dipstick;
  parts.dipstickHome = b.dip.pos.clone();
  parts.pulleys = b.pulleys;
  parts.fan = b.fan;

  /* —— габариты (без патрубков радиатора) */
  g.updateMatrixWorld(true);
  const bb = new THREE.Box3().setFromObject(g);
  const size = bb.getSize(V3());
  const dims = { length: +size.x.toFixed(3), width: +size.z.toFixed(3), height: +size.y.toFixed(3) };

  /* —— патрубки к радиатору (если задан mount и порты) */
  if (opts.mount && opts.radiatorPorts) {
    const mount = opts.mount;
    const toEng = p => V3(p.x - mount.x, p.y - mount.y, p.z - mount.z);
    // Подвод воздуха от передней панели и жгут вдоль моторного щита.
    const air = parts.airbox.position;
    rbox(.22,.15,.19,.026,MAT.blackSoft,.412,.226,-.435,g);
    for(let j=0;j<6;j++)box(.009,.012,.16,MAT.black,.334+j*.031,.303,-.435,g);
    tube([[.415,.235,-.426],[air.x,.192,air.z],[air.x,air.y,air.z]],.064,MAT.rubber,{parent:g});
    tube([[-.493,.317,.55],[-.47,.344,0],[-.48,.315,-.45],[-.28,.21,-.52],[.29,.19,-.51]],.022,MAT.rubber,{parent:g});
    const topE = toEng(opts.radiatorPorts.top);
    const botE = toEng(opts.radiatorPorts.bottom);
    droopTube(b.thermo.clone().add(V3(.02, .03, 0)), topE, .05, .023, MAT.rubber, { parent: g, radial: 10 });
    droopTube(b.wpOut.clone(), botE, .04, .025, MAT.rubber, { parent: g, radial: 10 });
    cyl(.026, .026, .05, 12, MAT.rubber, b.thermo.x + .02, b.thermo.y + .01, b.thermo.z, g);
    cylX(.026, .026, .05, 12, MAT.rubber, b.wpOut.x + .02, b.wpOut.y, b.wpOut.z, g);
  }

  /* —— api: spin вращает шкивы (и вентилятор), update — вибрация на работающем */
  let rest = null;
  const api = {
    spin(angle) {
      for (const p of parts.pulleys) p.mesh.rotation.x += angle * p.ratio;
    },
    update(dt, time, running) {
      void dt;
      if (!rest) rest = g.position.clone();
      if (running) {
        const a = .0013;
        g.position.set(
          rest.x + Math.sin(time * 93) * a,
          rest.y + Math.sin(time * 127) * a * .7,
          rest.z + Math.cos(time * 81) * a * .8,
        );
      } else g.position.copy(rest);
    },
  };

  return { group: g, spec, parts, dims, api };
}

export default { ENGINES, buildEngine };
