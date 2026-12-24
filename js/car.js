// js/car.js — BVM M3 E36 купе: кузов, салон, подкапотное пространство.
//
// ЕДИНИЦЫ: метры. Машина в мировом нуле, нос в +X, Y вверх, +Z вправо (пассажир),
// водитель слева (z ≈ -0.37). Origin на земле между осями (см. js/util.js).
// Экспорт: CAR (габариты/точки привязки) и createE36() -> RIG.
//
import { buildBody } from './body.js';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  mat, paintMat, mesh, group, place, box, rbox, cyl, cylX, cylZ, tube,
  canvasTex, labelMesh, clamp,
} from './util.js';

const D2R = Math.PI / 180;

/** Габариты и точки привязки (используются главным кодом и другими модулями) */
export const CAR = {
  length: 4.432, width: 1.73, height: 1.36,
  wheelbase: 2.70, axleX: 1.35, trackZ: 0.746,
  tireR: 0.322, tireW: 0.224, rimR: 0.226,
  driverEye: new THREE.Vector3(-.235, 1.155, -0.37),            // глаза водителя (локально)
  bay: {
    firewallX: 0.82, noseX: 2.04, radiatorX: 1.98, halfWidth: 0.80,
    mount: new THREE.Vector3(1.36, 0.42, 0), floorY: 0.36,
  },
  liftPoints: [[0.72, -0.72], [0.72, 0.72], [-0.72, -0.72], [-0.72, 0.72]], // [x,z] точки подхвата
};

/* ====================== текстуры ====================== */

/** Эмблема BVM (вымышленный бренд): чёрный обод с надписью, диск с диагональным
 *  сплитом бирюза/серебро и тонким золотым кольцом — не копия круглых «пропеллеров». */
function roundelTex(px = 128) {
  return canvasTex(px, px, (g, W) => {
    const c = W / 2;
    g.fillStyle = '#0b0d10'; g.beginPath(); g.arc(c, c, c, 0, 7); g.fill();
    g.fillStyle = '#e8ebe9'; g.beginPath(); g.arc(c, c, c * 0.80, 0, 7); g.fill();
    g.save();                                          // диагональный сплит 50/50
    g.beginPath(); g.arc(c, c, c * 0.80, 0, 7); g.clip();
    g.fillStyle = '#1d8a9c'; g.fillRect(0, 0, W, W / 2);
    g.fillStyle = '#dfe3e6'; g.fillRect(0, W / 2, W, W / 2);
    g.strokeStyle = '#c9a227'; g.lineWidth = px * 0.02;
    g.beginPath(); g.moveTo(c - c * 0.80, c + c * 0.80 * 0.28); g.lineTo(c + c * 0.80, c - c * 0.80 * 0.28); g.stroke();
    g.restore();
    g.strokeStyle = '#c9a227'; g.lineWidth = px * 0.012;
    g.beginPath(); g.arc(c, c, c * 0.80, 0, 7); g.stroke();
    g.fillStyle = '#d7dade'; g.font = `bold ${Math.round(px * 0.13)}px Arial, sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('BVM', c, c * 0.45);
    g.font = `${Math.round(px * 0.085)}px Arial, sans-serif`;
    g.fillText('MOTORWERK', c, c * 1.62);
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
        g.moveTo(c + Math.cos(a) * 92, c + Math.sin(a) * 92);
        g.lineTo(c + Math.cos(a) * 104, c + Math.sin(a) * 104);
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
      g.beginPath(); g.arc(c, c, 112, aOf(6.5), aOf(max), false); g.stroke();
    }
    for (let v = 0; v <= max + 1e-6; v += step) {
      const a = aOf(v), big = Math.abs(v / major - Math.round(v / major)) < 1e-6;
      const r1 = big ? 96 : 106, r2 = 112;
      g.strokeStyle = big ? '#e8ecef' : '#8a9096'; g.lineWidth = big ? 3.5 : 1.6;
      g.beginPath();
      g.moveTo(c + Math.cos(a) * r1, c + Math.sin(a) * r1);
      g.lineTo(c + Math.cos(a) * r2, c + Math.sin(a) * r2);
      g.stroke();
      if (big && Math.abs(v / labelEvery - Math.round(v / labelEvery)) < 1e-6) {
        g.fillStyle = '#e8ecef'; g.font = `bold ${kind === 'speed' ? 24 : 30}px Arial`;
        g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(String(Math.round(v)), c + Math.cos(a) * 74, c + Math.sin(a) * 74);
      }
    }
    g.fillStyle = '#e8a33d'; g.font = 'bold 19px Arial'; g.textAlign = 'center';
    g.fillText(kind === 'speed' ? 'km/h' : '1/min ×1000', c, c + 58);
  });
}

/* ====================== сборка колеса ====================== */

/** Крыльчатка вентилятора: ступица + 7 лопастей одним Mesh (крутится с двигателем) */
function fanGeometry() {
  const parts = [];
  const hub = new THREE.CylinderGeometry(0.045, 0.045, 0.05, 12); hub.rotateZ(Math.PI / 2);
  parts.push(hub);
  for (let k = 0; k < 7; k++) {
    const b = new THREE.BoxGeometry(0.01, 0.15, 0.052);
    b.translate(0, 0.105, 0);
    b.rotateY(0.55);                                  // наклон лопасти
    b.rotateX(k * Math.PI * 2 / 7);
    parts.push(b);
  }
  return mergeGeometries(parts, false);
}

/* ====================== главное ====================== */

export function createE36() {
  const paint = paintMat();                                   // один материал кузова на всё
  const DS = THREE.DoubleSide;
  const glassM = mat('#18242e', { roughness: 0.06, metalness: 0.55, transparent: true, opacity: 0.31, depthWrite: false, side: DS });
  const trim = mat('#17191b', { roughness: 0.62 });
  const trimGloss = mat('#0e1012', { roughness: 0.22, metalness: 0.25 });
  const rubber = mat('#101113', { roughness: 0.92 });
  const dark = mat('#1b1d1f', { roughness: 0.85 });
  const silver = mat('#c9cdd2', { roughness: 0.32, metalness: 0.9 });
  const silverDark = mat('#7c8288', { roughness: 0.45, metalness: 0.85 });
  const lensM = mat('#dde6ec', { roughness: 0.12, metalness: 0.3, transparent: true, opacity: 0.35 });
  const headL = mat('#818790', { roughness: 0.1, metalness: 0.2, emissive: '#ffeec2', emissiveIntensity: 0 });
  const headR = headL.clone();
  const tailL = mat('#8c1620', { roughness: 0.25, emissive: '#ff3a30', emissiveIntensity: 0.15 });
  const tailR = tailL.clone();
  const brakeM = mat('#a01018', { roughness: 0.22, emissive: '#ff2020', emissiveIntensity: 0.12 });
  const revM = mat('#d9dcd6', { roughness: 0.3, emissive: '#ffffff', emissiveIntensity: 0 });
  const ipDark = mat('#1c1f22', { roughness: 0.8, side: DS });
  const ipMid = mat('#26292d', { roughness: 0.75, side: DS });
  const carpetM = mat('#141618', { roughness: 0.95, side: DS });
  const seatM = mat('#2e3237', { roughness: 0.92, side: DS });
  const linerM = mat('#141619', { roughness: 0.9, side: DS });
  const creamM = mat('#e3ded0', { roughness: 0.45 });
  const roundelM = mat('#ffffff', { map: roundelTex(), roughness: 0.4, metalness: 0.1 });

  const car = group(0, 0, 0);
  const rig = { carName: 'BVM M36 Coupe', driverEye: CAR.driverEye };

  const {doors, hoodPivot, wheels} = buildBody(car, {glassM,trim,trimGloss,silver,lensM,
    headL,headR,tailL,tailR,brakeM,revM,ipDark,ipMid}, CAR);
  rig.lights = { headlights: [headL, headR], taillights: [tailL, tailR], brake: [brakeM], reverse: [revM] };

  /* ---------- подкапотное пространство (shell); зона ДВС пуста ---------- */
  const bay = { shell: group(0, 0, 0, car) };
  const bs = bay.shell;
  for (const sz of [-0.68, 0.68]) box(1.12, 0.62, 0.03, linerM, 1.43, 0.51, sz, bs);        // внутренние крылья
  box(.024,.68,1.42,linerM,.828,.565,0,bs);
  for(const side of [-1,1]){
    rbox(1.11,.16,.207,.035,paint,1.396,.71,side*.664,bs);
    box(1.1,.032,.066,trim,1.397,.786,side*.709,bs).rotation.z=-.09;
  }
  for (const sz of [-0.6175, 0.6175]) box(1.10, 0.02, 0.105, linerM, 1.42, 0.345, sz, bs);  // полки пола
  box(0.06, 0.10, 1.30, dark, 1.99, 0.29, 0, bs);                                           // передняя поперечина
  for (const sz of [-0.62, 0.62]) box(1.10, 0.06, 0.10, dark, 1.42, 0.30, sz, bs);          // лонжероны
  for(const s of [-1,1]){
    // Нижние брызговики оставляют доступ к пробке поддона по центру.
    box(1.08,.017,.376,linerM,1.396,.167,s*.434,bs);
    box(.71,.02,.22,trim,1.33,.16,s*.346,bs);
  }
  const tower = (sz) => {                            // стаканы стоек (x 1.30, z ±0.62, y 0.60..0.87)
    const g = group(1.30, 0, sz, bs);
    cyl(.092,.116,.153,24,paint,0,.755,0,g);
    cyl(.085,.096,.018,24,paint,0,.833,0,g);
    cyl(.046,.048,.022,24,trim,0,.849,0,g);
    cyl(.018,.018,.023,6,silver,0,.858,0,g);
    for(let i=0;i<3;i++)cyl(.009,.009,.019,6,silver,.066*Math.cos(i*2.094),.847,.066*Math.sin(i*2.094),g);
    return g;
  };
  tower(-.656); tower(.656);
  const rad = group(1.985, 0.585, 0, bs);            // радиатор + кожух + крыльчатка
  box(0.05, 0.42, 1.10, trimGloss, 0, 0, 0, rad);
  const fins = canvasTex(128, 64, (g, W, H) => { g.fillStyle = '#232629'; g.fillRect(0, 0, W, H); g.strokeStyle = '#3d4145'; g.lineWidth = 3; for (let x = 4; x < W; x += 10) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); } }, { repeat: [4, 1] });
  mesh(new THREE.PlaneGeometry(1.06, 0.38), mat('#ffffff', { map: fins, roughness: 0.8 }), -0.032, 0, 0, rad, false).rotation.y = -Math.PI / 2;
  box(0.02, 0.44, 1.14, trim, -0.032, 0, 0, rad);                                            // кожух
  const fan = mesh(fanGeometry(), trimGloss, -.008, -0.02, 0.05, rad);
  fan.castShadow = true;
  cyl(0.02, 0.02, 0.07, 8, trim, 0.0, 0.155, -0.30, rad);            // верхний порт (1.96, 0.74, -0.30)
  place(cylX(0.02, 0.02, 0.07, 8, trim, 0, 0, 0, rad), -0.02, -0.125, 0.22, 0, 0, 0); // нижний порт (1.96, 0.46, 0.22)
  bay.radiatorPorts = { top: new THREE.Vector3(1.96, 0.74, -0.30), bottom: new THREE.Vector3(1.96, 0.46, 0.22) };
  // Бачки, блок предохранителей и верхняя рамка радиатора.
  rbox(.23,.104,.167,.018,trim,.992,.825,-.655,bs);
  rbox(.211,.015,.15,.006,ipMid,.992,.882,-.655,bs);
  rbox(.215,.096,.149,.019,creamM,1.661,.765,.643,bs);
  cyl(.039,.039,.024,18,mat('#1769b1'),1.61,.822,.636,bs);
  cyl(.069,.074,.107,18,creamM,.993,.81,.65,bs);
  cyl(.042,.042,.024,18,trim,.993,.873,.65,bs);
  rbox(.26,.09,.16,.014,trimGloss,1.679,.774,-.649,bs);
  for(let i=0;i<7;i++)box(.009,.012,.141,ipMid,1.595+i*.028,.82,-.649,bs);
  rbox(.079,.031,1.336,.009,trim,1.982,.757,0,bs);
  for(const z of [-.58,-.34,.34,.58])cyl(.011,.011,.008,6,silver,1.98,.774,z,bs);
  box(.065,.015,.143,silverDark,1.98,.775,0,bs);
  box(.047,.017,.096,trimGloss,1.98,.777,0,bs);
  bay.mount = group(CAR.bay.mount.x, CAR.bay.mount.y, CAR.bay.mount.z, bs);  // ПУСТАЯ точка установки ДВС

  /* ---------- салон (DoubleSide — видно изнутри) ---------- */
  const interior = group(0, 0, 0, car);
  box(0.60, 0.02, 1.30, carpetM, 0.48, 0.368, 0, interior);
  box(1.90, 0.02, 1.34, carpetM, -0.35, 0.368, 0, interior);
  rbox(1.30, 0.20, 0.28, 0.03, carpetM, -0.30, 0.46, 0, interior);   // туннель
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
  box(0.40, 0.02, 1.40, ipDark, -1.36, 0.922, 0, interior);          // полка
  for (const sz of [-0.31, 0.31]) place(rbox(0.016, 0.133, 0.29, 0.008, ipDark, 0, 0, 0, interior), -0.052, 1.294, sz, 0, 0, -1.41); // козырьки
  rbox(0.03, 0.06, 0.26, 0.01, ipDark, -0.11, 1.252, 0, interior);    // салонное зеркало

  /* ---------- панель приборов ---------- */
  const dash = group(0, 0, 0, interior);
  rbox(.413,.097,1.44,.037,ipDark,.535,.875,0,dash);
  rbox(.26,.26,1.4,.032,ipMid,.502,.719,0,dash);
  rbox(.025,.024,1.36,.009,trim,.365,.772,0,dash);
  for (const z of [-.641,-.069,.074,.60]) {
    rbox(.036,.088,.136,.013,trimGloss,.33,.859,z,dash);
    for(let i=-2;i<=2;i++)box(.012,.006,.12,ipMid,.309,.86+.014*i,z,dash);
    box(.012,.017,.024,silverDark,.303,.86,z,dash);
  }
  const stack = group(.32,.697,.006,dash);
  stack.rotation.y=.17;
  stack.rotation.z=.157;
  rbox(.127,.29,.327,.023,ipMid,.04,0,0,stack);
  // --- магнитола «BVM Professional»: лицевая панель, живой ЖК-дисплей, щель CD, кнопки ---
  // Схема лица (в координатах stack, лицо смотрит в -X к водителю): дисплей y .088,
  // щель CD y .036, ряд кнопок y .012, три ручки ниже на корпусе (y -.052).
  const faceTex = canvasTex(256, 96, (g, W, H) => {          // плата: тёмный пластик + мелкая надпись
    g.fillStyle = '#1a1d20'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#23262b'; g.fillRect(0, 0, W, 22);
    g.fillStyle = '#9aa0a6'; g.font = 'bold 12px Arial'; g.textAlign = 'center';
    g.fillText('BVM Professional', W / 2, 53);
  });
  const faceM = mat('#ffffff', { map: faceTex, roughness: 0.5, side: DS, emissive: '#ff9d2e', emissiveIntensity: 0 });
  const face = mesh(new THREE.PlaneGeometry(0.30, 0.11), faceM, -.029, 0.06, 0, stack, false);
  face.rotation.y = -Math.PI / 2;
  // ЖК-дисплей: своя канва, MeshBasicMaterial без тонмаппинга — подсветка «светится» в темноте.
  const lcdTex = canvasTex(512, 128, (g, W, H) => { g.fillStyle = '#080706'; g.fillRect(0, 0, W, H); });
  const lcdG = lcdTex.image && lcdTex.image.getContext ? lcdTex.image.getContext('2d') : null; // в Node канвы нет
  let lcdState = { mode: 'off' };
  const AMBER = '#ffb347';
  const drawLcd = () => {                                    // перерисовка по lcdState; в Node просто пропускается
    if (!lcdG) return;
    const g = lcdG, S = lcdState, W = 512, H = 128, on = S.mode !== 'off';
    g.fillStyle = on ? '#0d0902' : '#080706';
    g.fillRect(0, 0, W, H);
    if (!on) return;
    g.fillStyle = AMBER; g.textBaseline = 'middle';
    if (S.mode === 'clock') {                                // часы — когда зажигание включено, диска нет
      const d = new Date(), hh = String(d.getHours()).padStart(2, '0'), mm = String(d.getMinutes()).padStart(2, '0');
      g.font = 'bold 64px Consolas, "Courier New", monospace'; g.textAlign = 'left';
      g.fillText(hh + ':' + mm, 16, H / 2 + 2);
      g.font = 'bold 26px Arial'; g.textAlign = 'right';
      g.fillText('BVM', W - 16, H - 26);
    } else if (S.mode === 'play') {                          // значок диска + название (бегущая строка) + время
      g.strokeStyle = AMBER; g.lineWidth = 5;
      g.beginPath(); g.arc(30, 34, 15, 0, 7); g.stroke();
      g.fillStyle = AMBER; g.beginPath(); g.arc(30, 34, 4, 0, 7); g.fill();
      const title = S.title || '';
      g.font = 'bold 44px Arial'; g.textAlign = 'left';
      const tw = g.measureText(title).width;
      if (tw <= W - 74) g.fillText(title, 60, 34);
      else {                                                 // длинное название едет по кругу
        const t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000;
        const off = (t0 * 44) % (tw + 90);
        g.save(); g.beginPath(); g.rect(56, 4, W - 66, 58); g.clip();
        g.fillText(title, 60 - off, 34); g.fillText(title, 60 - off + tw + 90, 34);
        g.restore();
      }
      g.font = 'bold 38px Consolas, "Courier New", monospace'; g.textAlign = 'right';
      g.fillText((S.time || '0:00') + ' / ' + (S.duration || '--:--'), W - 14, H - 30);
      if (S.vol !== undefined) {                             // полоса громкости (показывается на 1.5 с)
        g.strokeStyle = AMBER; g.lineWidth = 3; g.strokeRect(14, H - 44, 200, 26);
        g.fillRect(18, H - 40, 192 * clamp(S.vol, 0, 1), 18);
      }
    } else {                                                 // 'load' / 'eject'
      g.font = 'bold 46px Arial'; g.textAlign = 'center';
      g.fillText(S.mode === 'load' ? 'ЧТЕНИЕ ДИСКА…' : 'ИЗВЛЕЧЕНИЕ…', W / 2, H / 2);
    }
  };
  const setDisplay = (state) => {                            // безопасна в Node: хранит состояние, не рисует
    lcdState = { ...lcdState, ...state };
    if (lcdG) { drawLcd(); lcdTex.needsUpdate = true; }
  };
  const lcd = mesh(new THREE.PlaneGeometry(.165, .04), new THREE.MeshBasicMaterial({ map: lcdTex, toneMapped: false }), -.031, .088, 0, stack, false);
  lcd.rotation.y = -Math.PI / 2;
  box(.006,.011,.17,mat('#08090b',{roughness:.9}),-.028,.036,0,stack,false);            // щель CD
  rbox(.009,.023,.186,.003,trimGloss,-.0265,.036,0,stack);                              // тонкая губка щели
  const btnGeos = [];                                                                   // 6 кнопок одним мешем
  for (let i = 0; i < 6; i++) { const b = new THREE.BoxGeometry(.012,.013,.026); b.translate(-.0275,.012,-.125+.05*i); btnGeos.push(b); }
  mesh(mergeGeometries(btnGeos, false), trimGloss, 0, 0, 0, stack, false);
  for (const sz of [-.095,0,.095]) {
    cylX(.032,.032,.024,24,trimGloss,-.031,-.052,sz,stack);
    box(.012,.014,.004,creamM,-.042,-.034,sz,stack);
  }
  const slot = new THREE.Object3D();                       // якорь устья щели, локальный +X — НАРУЖУ из панели
  slot.position.set(-.031,.036,0); slot.rotation.y = Math.PI; stack.add(slot);
  const hit = mesh(new THREE.BoxGeometry(.14,.22,.40), new THREE.MeshBasicMaterial({ visible: false }), -.03,.02,0,stack,false);
  hit.visible = false;                                     // невидимая зона наведения — Raycaster её видит
  rbox(.03,.15,.4,.014,ipMid,.368,.67,.46,dash);
  rbox(.015,.023,.105,.006,trim,.347,.708,.46,dash);
  const cluster=group(.342,.918,-.37,dash);
  cluster.rotation.z=-.18;
  rbox(.16,.199,.439,.054,ipDark,.065,0,0,cluster);
  rbox(.043,.171,.423,.021,trimGloss,-.01,0,0,cluster);
  rbox(.157,.026,.419,.012,ipDark,.014,.092,0,cluster);
  const backlit = map => new THREE.MeshBasicMaterial({map,toneMapped:false});
  const mkDial = (tex,z,r,y=0) => {
    cylX(r+.003,r+.003,.009,40,ipMid,-.034,y,z,cluster);
    mesh(new THREE.CircleGeometry(r,48),backlit(tex),-.04,y,z,cluster,false).rotation.y=-Math.PI/2;
    const n=group(-.045,y,z,cluster);
    box(.003,r*.9,.003,new THREE.MeshBasicMaterial({color:'#ff6a21'}),0,r*.39,0,n);
    cylX(.008,.008,.009,14,trim,-.003,0,0,n);
    return n;
  };
  const needleSpeed=mkDial(dialTex('speed'),-.066,.063,.008);
  const needleTach=mkDial(dialTex('tach'),.066,.063,.008);
  const needleFuel=mkDial(dialTex('fuel'),-.164,.032,-.014);
  const needleTemp=mkDial(dialTex('temp'),.164,.032,-.014);
  const odo=labelMesh('128 536',.082,.017,{color:'#ffab53',bg:'#30170d',size:84});
  odo.material=backlit(odo.material.map);
  odo.rotation.y=-Math.PI/2; odo.position.set(-.043,-.063,0); cluster.add(odo);

  const steeringWheel=group(.109,.903,-.37,interior);
  steeringWheel.rotation.z=-.33;
  const wheelSpin=group(0,0,0,steeringWheel);
  mesh(new THREE.TorusGeometry(.179,.018,12,56),ipDark,0,0,0,wheelSpin).rotateY(Math.PI/2);
  for(const s of [-1,1]){
    rbox(.039,.042,.125,.016,ipDark,0,-.013,s*.119,wheelSpin).rotation.x=s*.113;
    rbox(.034,.021,.129,.01,trimGloss,.083,.012,s*.157,steeringWheel);
    rbox(.043,.037,.063,.013,ipMid,.082,.011,s*.212,steeringWheel);
  }
  rbox(.039,.116,.059,.015,ipDark,0,-.119,0,wheelSpin);
  rbox(.071,.124,.171,.034,ipMid,0,-.017,0,wheelSpin);
  cylX(.031,.031,.009,32,trimGloss,-.036,0,0,wheelSpin);
  mesh(new THREE.CircleGeometry(.026,32),roundelM,-.042,0,0,wheelSpin).rotation.y=-Math.PI/2;
  cylX(.038,.038,.216,18,trim,.121,0,0,steeringWheel);
  place(cyl(0.011, 0.013, 0.16, 8, silverDark, 0, 0, 0, interior), 0.12, 0.70, 0, 0, 0, 0.25);
  mesh(new THREE.SphereGeometry(0.033, 14, 12), trimGloss, 0.08, 0.78, 0, interior);
  place(rbox(0.16, 0.035, 0.05, 0.012, trimGloss, 0, 0, 0, interior), -0.18, 0.585, 0.10, 0, 0, -0.3); // ручник
  for (const pz of [-0.49, -0.36, -0.24]) place(rbox(0.02, 0.11, 0.05, 0.008, trimGloss, 0, 0, 0, interior), 0.56, 0.46, pz, 0, 0, 0.5); // педали

  /* ---------- днище, бак, антенна ---------- */
  box(2.00, 0.02, 1.26, dark, -0.16, 0.265, 0, car);       // под салоном (моторная зона открыта снизу)
  box(0.22, 0.02, 1.26, dark, 2.05, 0.265, 0, car);
  rbox(0.50, 0.15, 1.00, 0.03, dark, -0.80, 0.345, 0, car); // бак
  tube([[-0.95, 0.40, 0.45], [-1.30, 0.55, 0.62], [-1.44, 0.72, 0.79]], 0.024, trim, { parent: car });
  tube([[0.82, 0.33, 0.30], [0.20, 0.315, 0.38], [-0.90, 0.31, 0.42], [-1.55, 0.31, 0.45]], 0.028, dark, { parent: car });
  rbox(0.35, 0.13, 0.24, 0.03, dark, -1.72, 0.31, 0.45, car);
  cylX(0.024, 0.024, 0.10, 10, dark, 0.60, 0.335, 0, car);  // кардан
  for (const [lx, lz] of CAR.liftPoints) rbox(0.18, 0.05, 0.12, 0.012, rubber, lx, 0.235, lz, car); // домкратные площадки
  rbox(0.30, 0.10, 1.00, 0.02, dark, -1.35, 0.295, 0, car);  // задний подрамник
  mesh(new THREE.SphereGeometry(0.11, 14, 10), silverDark, -1.30, 0.33, 0, car); // редуктор
  for (const sz of [-1, 1]) {
    rbox(0.05, 0.035, 0.16, 0.01, dark, 1.28, 0.26, sz * 0.64, car);   // передние рычаги
    rbox(0.28, 0.04, 0.045, 0.01, dark, -1.20, 0.27, sz * 0.50, car);
    cyl(0.05, 0.05, 0.16, 10, silverDark, 1.30, 0.60, sz * 0.60, car); // пружины
    cyl(0.018, 0.018, 0.30, 8, dark, 1.30, 0.52, sz * 0.60, car);
    place(cyl(0.04, 0.04, 0.22, 8, silverDark, 0, 0, 0, car), -1.36, 0.56, sz * 0.55, 0, 0, -0.25);
    cylZ(0.016, 0.016, 0.50, 8, dark, -1.35, 0.315, sz * 0.45, car);   // полуоси
  }

  /* ---------- API и анимация ---------- */
  rig.group = car;
  rig.hoodPivot = hoodPivot;
  rig.bay = bay;
  rig.doors = doors;
  rig.wheels = wheels;
  rig.steeringWheel = steeringWheel;
  rig.dash = dash;
  rig.radio = {
    group: stack, face, display: lcd, slot, hit,
    /** лёгкая оранжевая подсветка панели при наведении курсора */
    setHighlight(on) { faceM.emissiveIntensity = on ? 0.35 : 0; },
    setDisplay,                                                        // { mode:'off'|'clock'|'load'|'play'|'eject', ... }
    /** зажигание: 'off' <-> 'clock' (не трогает 'play'/'load') */
    keyOn(on) { if (!on) setDisplay({ mode: 'off' }); else if (lcdState.mode === 'off') setDisplay({ mode: 'clock' }); },
  };
  rig.interior = interior;
  rig.fan = fan;

  const st = {
    hood: { cur: 0, tgt: 0 }, steer: { cur: 0, tgt: 0 }, steer2: { cur: 0, tgt: 0 }, sw: { cur: 0, tgt: 0 },
    speed: { cur: 0, tgt: 0 }, rpm: { cur: 0, tgt: 0 }, fuel: { cur: 0.7, tgt: 0.7 }, temp: { cur: 0.35, tgt: 0.35 },
  };
  const DOOR_ANG = 1.03;
  const dial = (v, max) => (-135 + 270 * clamp(v / max, 0, 1)) * D2R;   // «часовой» угол стрелки
  const setEmissive = (arr, v) => arr.forEach(m => { m.emissiveIntensity = v; });

  rig.api = {
    setHood(t) { st.hood.tgt = clamp(t, 0, 1); },
    setDoor(name, t) { if (doors[name]) doors[name].userData.tgt = clamp(t, 0, 1); },
    /** угол поворота передних колёс, рад: одним аргументом — оба одинаково, двумя — [левое, правое] (Аккерман) */
    setSteer(left, right) {
      st.steer.tgt = clamp(left, -.7, .7);
      st.steer2.tgt = clamp(right === undefined ? left : right, -.7, .7);
    },
    setSteeringWheel(rad) { st.sw.tgt = rad; },
    spin(distM) { for (const w of wheels) w.spin.rotation.z -= distM / CAR.tireR; },
    /** прокрутить одно колесо (0 FL, 1 FR, 2 RL, 3 RR) на distM метров вперёд — для буксования и блокировки */
    spinWheel(i, distM) { const w = wheels[i]; if (w) w.spin.rotation.z -= distM / CAR.tireR; },
    /** ход подвески колеса, м (+ — колесо поджато вверх относительно статического положения) */
    setTravel(i, dy) {
      const w = wheels[i]; if (!w) return;
      if (w.baseY === undefined) w.baseY = w.steer.position.y;
      w.steer.position.y = w.baseY + dy;
    },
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
      for (const key of ['hood', 'steer', 'steer2', 'sw', 'speed', 'rpm', 'fuel', 'temp']) st[key].cur += (st[key].tgt - st[key].cur) * k;
      hoodPivot.rotation.z = st.hood.cur * 0.95;
      for (const name of Object.keys(doors)) {
        const d = doors[name]; d.userData.cur += (d.userData.tgt - d.userData.cur) * k;
        d.rotation.y = d.userData.side * d.userData.cur * DOOR_ANG;
      }
      wheels[0].steer.rotation.y = st.steer.cur;
      wheels[1].steer.rotation.y = st.steer2.cur;
      wheelSpin.rotation.x = st.sw.cur;
      needleSpeed.rotation.x = dial(st.speed.cur, 240);
      needleTach.rotation.x = dial(st.rpm.cur / 1000, 7);
      needleFuel.rotation.x = (-60 + 120 * st.fuel.cur) * D2R;
      needleTemp.rotation.x = (-60 + 120 * st.temp.cur) * D2R;
    },
  };
  rig.api.update(0);

  return rig;
}
