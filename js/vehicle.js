// js/vehicle.js — жёсткое тело: 6DOF кузов + 4 raycast-колеса + шинная модель.
// Замена аркадного «велосипеда» из js/driving.js: хардкорный симулятор без ABS
// и стабилизации — пробуксовка, блокировка, весовой перенос, занос, глохнущий мотор.
//
// МОДЕЛЬ:
//  · Кузов — твердотельное тело: позиция ЦТ (мировая), кватернион, линейная и угловая
//    скорости. Тензор инерции диагональный в системе кузова (бокс 4.43×1.73×1.36 ×0.8
//    вокруг ЦТ). Полушаг Эйлера на 240 Гц; кватернион интегрируется от мировой угловой
//    скорости; гироскопический член ω×(Iω) учтён — считается в осях кузова, где I
//    диагонален (дёшево и стабильно; для автомобиля член мал, но при вращениях в воздухе
//    он спасает от разгона ошибки).
//  · Подвеска — луч из точки крепления вдоль −Y кузова до heightfield: пересечение
//    методом неподвижной точки (3 итерации — с запасом для уклонов < 100%), нормаль
//    земли — конечными разностями. Пружина + асимметричный демпфер (сжатие/отбой,
//    с «предохранительным клапаном» против пиков на бордюрах) + антиролл-бары.
//    Отбойник — жёсткая доп. пружина за полным ходом + событие 'bump'.
//  · Шина — магическая формула (нормированная: пик при характерном скольжении,
//    асимптота ≈ 0.99 пика), совместное скольжение через эллипс трения, чувствительность
//    к нагрузке (μ ∝ (Fz0/Fz)^0.15 → −10% при удвоении Fz), μ из SURF_MU покрытия.
//    Боковое скольжение фильтруется длиной релаксации (~0.4 м) — на малых скоростях
//    нет дрожания, отклик «живой» на ходу.
//  · Спин колеса — состояние (I ≈ 1.1 кг·м²): пробуксовка под газом и блокировка
//    в тормозах возникают сами. Интегрирование неявно-линейзованное по продольной силе —
//    безусловно стабильно даже в линейной зоне сцепления (там жёсткость ω→сила огромна).
//  · Трансмиссия: задний привод, открытый дифференциал (равный момент на оба задних
//    колеса), сцепление с конечной ёмкостью: буксует на старте и при переключении,
//    блокируется при малой разнице скоростей. Автосцепление — вязкое (момент ∝ разности
//    скоростей, зажатый ёмкостью); защита от глохновения (ёмкость→0 у холостых, только
//    на газу) выводит равновесие на предел сцепления — пробуксовка на старте выходит
//    сама. Размыкается на месте без газа (имитация выжатой педали). Отсечка
//    с гистерезисом; stall при < stallRpm с заблокированным сцеплением.
//  · Тормоза без ABS: полный педаль блокирует колёса; ручник — только задняя ось.
//    Тормозной момент не может развернуть колесо за шаг (зажим в ноль).
//  · Кузов — 15 сфер (бамперы, борта, крыша, капот/багажник, днище): столкновения
//    со стенами/боксами/цилиндрами мира и с heightfield. Последовательные импульсы
//    (нормаль с реституцией 0.05 + кулоновское трение, ограниченное накопленным
//    нормальным импульсом) + позиционная коррекция. На 150 км/ч подшаги движения
//    не дают проскочить стену 0.4 м.
//  · Покой: при почти нулевых скоростях и без газа вязко гасим остатки скорости
//    («статическое трение») — машина не ползёт и не дрожит, но на уклоне в N катится.
//
// ДЕТЕРМИНИЗМ: ни Math.random, ни часов — только входы и фиксированный шаг 1/240.
// БЕЗ DOM: только three и js/util.js; геометрия кузова задана константами ниже
// (js/car.js грузит GLB и из Node недоступен).
//
// Все настраиваемые константы — в VEHICLE_TUNING:
//  baseMassKg, cgX, cgY, inertiaScale, gravity, dragK, maxLinVel, maxAngVel,
//  springK, damperBump, damperRebound, damperMax, arbFront, arbRear,
//  susDroop, susTravel, bumpStopK, bumpStopSpan, suspForceMin, suspForceMax,
//  tirePeakLat, tirePeakLon, curveC, curveE, loadSensExp, loadMuMaxGain,
//  relaxLat, slipVmin, wheelInertia, rollResistScale,
//  flywheelInertia, drivetrainEff, clutchCapacityFactor, clutchVisc,
//  clutchSyncK, clutchRpmFloor, clutchRpmSpan, clutchLockBand,
//  reverseRatio, shiftTime, idleKp, idleKi, idleTorqueMax, engFrictionA, engFrictionB,
//  engFrictionOffA, engFrictionOffB, stallRpm, stallTime, starterTorque,
//  limiterHyst, crawlSpeed,
//  brakeTorqueF, brakeTorqueR, handbrakeTorque,
//  maxSteerDeg, steerRatio,
//  restitution, chassisFriction, posCorr, penSlop, impactMinDv,
//  contactIterations, corrIterations,
//  restDampLin, restDampAng, restLinSpeed, restAngSpeed,
//  maxSubStepMove, maxSubSteps.
import * as THREE from 'three';
import { clamp, lerp } from './util.js';
import { SURF_MU, SURF_ROLL } from './city/defs.js';

/** Фиксированный шаг физики, с */
export const VEHICLE_STEP = 1 / 240;

/** Все настраиваемые константы модели — в одном месте (см. шапку) */
export const VEHICLE_TUNING = {
  // --- шасси ---
  baseMassKg: 1240,          // кузов без двигателя; полная масса = baseMassKg + spec.massKg
  cgX: -0.05,                // ЦТ по X в системе модели (чуть назад → лёгкий перевес задa)
  cgY: 0.53,                 // высота ЦТ — определяет весовой перенос
  inertiaScale: 0.8,         // масштаб тензора (бокс габаритов кузова — слишком «квадратный»)
  gravity: 9.81,
  dragK: 0.5 * 1.22 * 0.66,  // ½·ρ·CdA: F = dragK·|v|·v
  maxLinVel: 160,            // предохранители, м/с и рад/с
  maxAngVel: 30,

  // --- подвеска (на колесо) ---
  springK: 36000,            // Н/м: статический прогиб ≈ 3500/36000 ≈ 96 мм
  damperBump: 2600,          // Н·с/м, ход сжатия
  damperRebound: 3600,       // Н·с/м, ход отбоя (отбой всегда жёстче)
  damperMax: 16000,          // «клапан» демпфера, Н — иначе бордюр даёт пиковый удар
  arbFront: 32000,           // антиролл-бар передний, Н/м разности хода левого/правого
  arbRear: 14000,            // задний слабее → перед держит нагрузку в повороте
  susDroop: 0.20,            // крепление→ступица при полном отбое, м
  susTravel: 0.18,           // полный ход сжатия от отбоя, м
  bumpStopK: 260000,         // отбойник, Н/м
  bumpStopSpan: 0.03,        // ход отбойника, м
  suspForceMin: -9000,       // зажим силы подвески (страховка от взрыва)
  suspForceMax: 45000,

  // --- шины ---
  tirePeakLat: 0.163,        // tan угла скольжения на пике (~9.3°)
  tirePeakLon: 0.11,         // продольное скольжение на пике (~11%)
  curveC: 1.1,               // форма магической формулы: асимптота sin(Cπ/2) ≈ 0.99 пика
  curveE: -2.0,              // отрицательный E сдвигает пик к малым скольжениям
  loadSensExp: 0.15,         // μ ∝ (Fz0/Fz)^exp: удвоение нагрузки → −10% μ
  loadMuMaxGain: 1.1,        // потолок μ на разгруженном колесе (×μ покрытия)
  relaxLat: 0.4,             // длина релаксации бокового скольжения, м
  slipVmin: 1.2,             // эпс скорости в знаменателе slip ratio, м/с
  wheelInertia: 1.1,         // кг·м², колесо+ступица
  rollResistScale: 1.0,      // множитель SURF_ROLL

  // --- трансмиссия ---
  flywheelInertia: 0.2,      // кг·м², мотор+маховик
  drivetrainEff: 0.9,        // КПД трансмиссии
  clutchCapacityFactor: 1.4, // ёмкость сцепления × макс. момент мотора
  clutchVisc: 30,            // Нм/(рад/с): вязкость буксующего сцепления (мотор быстрее)
  clutchSyncK: 2.5,          // Нм/(рад/с): синхронизация при перегазовке (мотор медленнее)
  clutchRpmFloor: 900,       // защита от глохновения: ниже этих оборотов ёмкость→0
  clutchRpmSpan: 700,        // …и восстанавливается до clutchRpmFloor+span
  clutchLockBand: 12,        // рад/с: разница скоростей, при которой сцепление «схватано»
  reverseRatio: -3.2,        // передаточное заднего хода
  shiftTime: 0.22,           // время переключения (сцепление разомкнуто, газ срезан), с
  idleKp: 0.06,              // ПИ-регулятор холостых, Нм/обмин
  idleKi: 0.6,               // Нм/(обмин·с)
  idleTorqueMax: 150,
  engFrictionA: 8,           // трение работающего мотора: T = A + B·rpm (моторный тормоз)
  engFrictionB: 0.028,
  engFrictionOffA: 25,       // заглушенный мотор тормозит сильнее
  engFrictionOffB: 0.06,
  stallRpm: 500,             // ниже — и сцепление заблокировано → глохнет
  stallTime: 0.2,            // столько секунд держатся обороты ниже stallRpm, с
  starterTorque: 110,        // Нм, стартер
  limiterHyst: 130,          // гистерезис отсечки, об/мин
  crawlSpeed: 0.6,           // ниже этой скорости без газа сцепление разомкнуто, м/с

  // --- тормоза (моменты на колесо при полной педали) ---
  brakeTorqueF: 3200,
  brakeTorqueR: 1900,
  handbrakeTorque: 2500,     // ручник — только задние колёса

  // --- руль ---
  maxSteerDeg: 32,           // макс. угол дорожного колеса
  steerRatio: 15.9,          // руль→колёса (для визуализации руля вызывающим кодом)

  // --- столкновения кузова ---
  restitution: 0.05,
  chassisFriction: 0.5,      // кулоновское трение кузова (о землю масштабируется покрытием)
  posCorr: 0.75,             // доля исправления проникновения за проход
  penSlop: 0.01,             // допускаемое проникновение, м
  impactMinDv: 0.4,          // порог события 'impact', м/с
  contactIterations: 5,      // итерации последовательных импульсов
  corrIterations: 2,         // проходы позиционной коррекции

  // --- «статическое трение» на стоянке ---
  restDampLin: 3.0,          // вязкое гашение линейной скорости, 1/с
  restDampAng: 4.0,          // угловой, 1/с
  restLinSpeed: 0.25,        // пороги включения, м/с и рад/с
  restAngSpeed: 0.35,

  // --- подшаги против туннелирования на скорости ---
  maxSubStepMove: 0.10,      // макс. перемещение кузова за подшаг, м
  maxSubSteps: 4,
};

/* ====================== геометрия кузова (копия констант js/car.js) ====================== */

const DIMS = {
  length: 4.432, width: 1.73, height: 1.36,
  wheelbase: 2.70, axleX: 1.35, trackZ: 0.746, tireR: 0.322,
};
const HALF_TRACK = DIMS.trackZ;
// Порядок колёс: FL, FR, RL, RR. Водитель слева (−Z), нос +X.
const WHEEL_XZ = [
  [DIMS.axleX, -HALF_TRACK], [DIMS.axleX, HALF_TRACK],
  [-DIMS.axleX, -HALF_TRACK], [-DIMS.axleX, HALF_TRACK],
];
// Составной кузов из сфер (модельная рама: нос +X, +Y вверх, +Z вправо; днище y ≈ 0.26).
// [x, y, z, r]
const BODY_SPHERES = [
  [ 2.02, 0.46,  0.00, 0.20], // нос
  [ 1.88, 0.48,  0.55, 0.19], // угол носа R
  [ 1.88, 0.48, -0.55, 0.19], // угол носа L
  [ 1.30, 0.78,  0.00, 0.17], // капот
  [ 0.40, 1.05,  0.48, 0.17], // стойка лобового R
  [ 0.40, 1.05, -0.48, 0.17], // стойка лобового L
  [-0.45, 1.22,  0.00, 0.17], // крыша
  [ 0.70, 0.62,  0.70, 0.16], // борт R перед
  [ 0.70, 0.62, -0.70, 0.16], // борт L перед
  [-1.10, 0.64,  0.68, 0.16], // борт R зад
  [-1.10, 0.64, -0.68, 0.16], // борт L зад
  [-1.60, 0.82,  0.00, 0.18], // багажник
  [-1.95, 0.50,  0.58, 0.18], // угол кормы R
  [-1.95, 0.50, -0.58, 0.18], // угол кормы L
  [ 0.00, 0.32,  0.00, 0.17], // днище (порог — «сесть на брюхо»)
];

/* ====================== шинная кривая (магическая формула) ====================== */

// Нормированная магическая формула: y(x) = sin(C·atan(u − E(u − atan u))), u = B·x.
// C задаёт асимптоту sin(Cπ/2) (степень падения силы после пика), E — положение пика.
// Отрицательный E нужен потому, что при жёсткой асимптоте (близкой к пику) чистая sin-
// форма даёт пик только на больших скольжениях, а нам нужен пик ~9–12° при скольжении
// ≈ 0.99 пика (иначе заблокированные колёса тормозят заметно хуже пикового сцепления).
function tireCurve(x, B, C, E) {
  const u = B * x;
  const w = u * (1 - E) + E * Math.atan(u);
  return Math.sin(C * Math.atan(w));
}
// dy/dx — для неявного интегрирования спина (якобиан сила↔скорость колеса)
function tireCurveSlope(x, B, C, E) {
  const u = B * x;
  const w = u * (1 - E) + E * Math.atan(u);
  const wp = B * (1 - E) + E * B / (1 + u * u);
  return C * Math.cos(C * Math.atan(w)) * wp / (1 + w * w);
}
// u при пике: w(u) = tan(π/(2C)); w(u) монотонна при наших C, E — бисекция (детерминированно)
function solvePeakU(C, E) {
  const target = Math.tan(Math.PI / (2 * C));
  let lo = 0.01, hi = 60;
  for (let i = 0; i < 60; i++) {
    const mid = 0.5 * (lo + hi);
    const w = mid * (1 - E) + E * Math.atan(mid);
    if (w < target) lo = mid; else hi = mid;
  }
  return 0.5 * (lo + hi);
}

const RAD2RPM = 30 / Math.PI;   // рад/с → об/мин
const RPM2RAD = Math.PI / 30;

/* ====================== создание автомобиля ====================== */

export function createVehicle({ spec, ground, world, onEvent } = {}) {
  if (!spec) throw new TypeError('createVehicle: нужен spec (элемент ENGINES из js/engines.js)');
  if (!ground || typeof ground.heightAt !== 'function' || typeof ground.typeAt !== 'function') {
    throw new TypeError('createVehicle: нужен ground { heightAt(x, z, yMax), typeAt(x, z) }');
  }
  const TUN = VEHICLE_TUNING;
  const emit = typeof onEvent === 'function' ? onEvent : null;

  // --- характеристики из спека (с запасными значениями) ---
  const gearsArr = Array.isArray(spec.gears) && spec.gears.length ? spec.gears : [3.55, 2.16, 1.37, 1.0, 0.81];
  const finalDrive = spec.finalDrive || 3.0;
  const idleRpm = spec.idle || 800;
  const redline = spec.redline || 6500;
  const torqueNm = spec.torqueNm || 200;
  let torqueMul = 1;                       // спорт-режим АКПП (+тяга)
  const NmRpm = spec.NmRpm || torqueNm * 1.4;
  const revRatio = TUN.reverseRatio;

  // --- производные шасси ---
  const mass = TUN.baseMassKg + (spec.massKg || 150);
  const invMass = 1 / mass;
  const gY = TUN.gravity;
  const Fz0 = mass * gY / 4;                       // номинальная нагрузка колеса
  const sag = Fz0 / TUN.springK;                   // статический прогиб → модельный origin на земле
  const hpY = DIMS.tireR + TUN.susDroop - sag;     // высота точки крепления подвески
  const rayLen = TUN.susDroop + DIMS.tireR;        // длина луча колеса от крепления
  // Тензор инерции: бокс габаритов кузова вокруг ЦТ, масштаб 0.8
  const sI = TUN.inertiaScale * mass / 12;
  const Ix = sI * (DIMS.height * DIMS.height + DIMS.width * DIMS.width);   // крен
  const Iy = sI * (DIMS.length * DIMS.length + DIMS.width * DIMS.width);   // рыскание
  const Iz = sI * (DIMS.length * DIMS.length + DIMS.height * DIMS.height); // тангаж
  // Жёсткости шинной кривой из пиков скольжения
  const peakU = solvePeakU(TUN.curveC, TUN.curveE) * (spec._tireGrip || 1);   // шины из магазина
  const B_LAT = peakU / TUN.tirePeakLat;
  const B_LON = peakU / TUN.tirePeakLon;
  const B_COMB = peakU; // нормированная кривая: пик при σ = 1
  const clutchCap = TUN.clutchCapacityFactor * torqueNm;
  const dragK = TUN.dragK;

  /* --- внутреннее состояние --- */
  const cgPos = new THREE.Vector3(0, TUN.cgY, 0);
  const quat = new THREE.Quaternion();
  const vel = new THREE.Vector3();
  const angVel = new THREE.Vector3();
  // базис кузова (обновляется на подшаге)
  const fwd = new THREE.Vector3(1, 0, 0);
  const up = new THREE.Vector3(0, 1, 0);
  const right = new THREE.Vector3(0, 0, 1);
  // аккумуляторы сил/моментов (скаляры — без аллокаций)
  let Fx = 0, Fy = 0, Fz = 0, Tx = 0, Ty = 0, Tz = 0;

  const eng = { on: false, cranking: false, crankT: 0, we: 0, cut: false, idleI: 0 };
  let gear = 0;                 // −1 = R, 0 = N, 1..N
  let shiftT = 0;               // остаток времени переключения
  let clutchLocked = false;
  let stallT = 0;
  let stalled = false;
  let prevAirborne = false;
  let loadSm = 0;               // сглаженная нагрузка для звука
  let impactDv = 0;             // суммарная нормальная Δv за шаг
  let impactJx = 0, impactJy = 0, impactJz = 0;
  let impactX = 0, impactY = 0, impactZ = 0;
  let impactW = -1;             // вес худшего контакта для точки события
  let velStartY = 0;            // вертикальная скорость на входе в шаг (для 'land')

  // колёса: физика
  const wh = [];
  for (let i = 0; i < 4; i++) {
    wh.push({
      steer: 0, spinRate: 0, spinAngle: 0,
      travel: sag, travelPrev: sag,
      onGround: false, surface: 0, locked: false,
      slip: 0, load: 0,
      cx: 0, cy: 0, cz: 0,        // точка контакта (мир)
      nx: 0, ny: 1, nz: 0,        // нормаль земли
      sLat: 0,                    // фильтрованное боковое скольжение (tan α)
      bumpOn: false,
      driveT: 0, brakeT: 0,
    });
  }
  // колёса: публичный срез (интерполированный) — state.wheels
  const wheelsPub = [];
  for (let i = 0; i < 4; i++) {
    wheelsPub.push({
      steer: 0, spinAngle: 0, spinRate: 0, travel: sag,
      slip: 0, load: 0, onGround: false, locked: false, surface: 0,
    });
  }
  const prevTravel = [sag, sag, sag, sag];
  const prevSpin = [0, 0, 0, 0];
  const prevSteer = [0, 0, 0, 0];

  // срезы позы для интерполяции рендера
  const prevPos = new THREE.Vector3(0, 0, 0);
  const curPos = new THREE.Vector3(0, 0, 0);
  const prevQuat = new THREE.Quaternion();
  const curQuat = new THREE.Quaternion();
  let acc = 0;

  const input = { throttle: 0, brake: 0, steer: 0, handbrake: false };

  const state = {
    pos: new THREE.Vector3(0, 0, 0),
    quat: new THREE.Quaternion(),
    vel: new THREE.Vector3(),
    angVel: new THREE.Vector3(),
    speed: 0,
    rpm: 0,
    gear: 0,
    clutch: 0,          // 0 разомкнуто … 1 заблокировано
    load: 0,            // нагрузка мотора 0..1 (для звука)
    throttle: 0, brake: 0,
    steer: 0, steerL: 0, steerR: 0,
    handbrake: false,
    stalled: false,
    airborne: false,
    time: 0,
    wheels: wheelsPub,
  };

  /* --- временные объекты (без аллокаций в горячем цикле) --- */
  const qTmp = new THREE.Quaternion();
  const axisY = new THREE.Vector3(0, 1, 0); // мировая вертикаль, не мутируется
  const CONTACTS = [];
  for (let i = 0; i < 24; i++) {
    CONTACTS.push({ cx: 0, cy: 0, cz: 0, nx: 0, ny: 1, nz: 0, pen: 0, kN: 0, jn: 0, jt: 0, vn0: 0, mu: 0.5, ground: false, surf: 0 });
  }
  let contactCount = 0;
  let shapesCache = null;   // результат world.query за подшаг (массив общий — потребляем сразу)

  /* ====================== вспомогательная математика ====================== */

  function refreshBasis() {
    fwd.set(1, 0, 0).applyQuaternion(quat);
    up.set(0, 1, 0).applyQuaternion(quat);
    right.set(0, 0, 1).applyQuaternion(quat);
  }

  // Iw⁻¹·v (мировая→кузов→диагональ→мир), базис уже обновлён
  function invInertia(vx, vy, vz, out) {
    const bx = vx * fwd.x + vy * fwd.y + vz * fwd.z;
    const by = vx * up.x + vy * up.y + vz * up.z;
    const bz = vx * right.x + vy * right.y + vz * right.z;
    out.x = fwd.x * (bx / Ix) + up.x * (by / Iy) + right.x * (bz / Iz);
    out.y = fwd.y * (bx / Ix) + up.y * (by / Iy) + right.y * (bz / Iz);
    out.z = fwd.z * (bx / Ix) + up.z * (by / Iy) + right.z * (bz / Iz);
  }
  const invITmp = { x: 0, y: 0, z: 0 };

  // модельный origin = cgPos − R·cgLocal (базис уже обновлён)
  function modelOrigin(out) {
    const cx = TUN.cgX, cy = TUN.cgY;
    out.set(
      cgPos.x - (fwd.x * cx + up.x * cy),
      cgPos.y - (fwd.y * cx + up.y * cy),
      cgPos.z - (fwd.z * cx + up.z * cy),
    );
  }

  // Локальные координаты колёс/сфер ниже заданы в МОДЕЛЬНОЙ раме (origin на земле
  // между осями); мир = cgPos + R·(p − cg) — на месте это ± up·(ly − cgY).

  // эффективная масса контакта: 1/m + (r×n)·I⁻¹(r×n)
  function contactEffMass(rx, ry, rz, nx, ny, nz) {
    let cxn = ry * nz - rz * ny;
    let cyn = rz * nx - rx * nz;
    let czn = rx * ny - ry * nx;
    invInertia(cxn, cyn, czn, invITmp);
    return invMass + cxn * invITmp.x + cyn * invITmp.y + czn * invITmp.z;
  }

  function torqueCurve(rpm) {
    const half = NmRpm * 1.6;
    const s = (rpm - NmRpm) / half;
    if (s <= -1 || s >= 1) return 0;
    return torqueMul * torqueNm * (1 - s * s);
  }

  function addContact(cx, cy, cz, nx, ny, nz, pen, mu, ground, surf) {
    if (contactCount >= CONTACTS.length) return;
    const c = CONTACTS[contactCount++];
    c.cx = cx; c.cy = cy; c.cz = cz;
    c.nx = nx; c.ny = ny; c.nz = nz;
    c.pen = pen; c.mu = mu; c.ground = ground; c.surf = surf;
    c.jn = 0; c.jt = 0;
    const rx = cx - cgPos.x, ry = cy - cgPos.y, rz = cz - cgPos.z;
    c.kN = contactEffMass(rx, ry, rz, nx, ny, nz);
  }

  /* ====================== столкновения кузова ====================== */

  function collectContacts() {
    contactCount = 0;
    const eps = 0.25; // шаг конечных разностей нормали земли
    for (let i = 0; i < BODY_SPHERES.length; i++) {
      const sp = BODY_SPHERES[i];
      const lx = sp[0], ly = sp[1], lz = sp[2], r = sp[3];
      const cwx = cgPos.x + fwd.x * lx + up.x * (ly - TUN.cgY) + right.x * lz;
      const cwy = cgPos.y + fwd.y * lx + up.y * (ly - TUN.cgY) + right.y * lz;
      const cwz = cgPos.z + fwd.z * lx + up.z * (ly - TUN.cgY) + right.z * lz;
      // --- земля (heightfield) ---
      const hh = ground.heightAt(cwx, cwz, cwy + r);
      if (hh > -1e8) {
        const hx = ground.heightAt(cwx + eps, cwz, cwy + r);
        const hz = ground.heightAt(cwx, cwz + eps, cwy + r);
        let nx = -(hx - hh) / eps, nz = -(hz - hh) / eps;
        const il = 1 / Math.sqrt(nx * nx + 1 + nz * nz);
        nx *= il;
        const ny = il;
        nz *= il;
        // знаковое расстояние до плоскости через (cwx, hh, cwz)
        const dist = ny * (cwy - hh);
        const pen = r - dist;
        if (pen > 0) {
          const surf = ground.typeAt(cwx, cwz);
          const mu = clamp(TUN.chassisFriction * (SURF_MU[surf] || 0.8) / 0.95, 0.15, 0.65);
          addContact(cwx - nx * r, cwy - ny * r, cwz - nz * r, nx, ny, nz, pen, mu, true, surf);
        }
      }
      // --- статические формы мира ---
      if (!shapesCache) continue;
      for (let k = 0; k < shapesCache.length; k++) {
        const sh = shapesCache[k];
        if (sh.kind === 'seg') {
          if (cwy + r < sh.y0 || cwy - r > sh.y1) continue;
          const abx = sh.bx - sh.ax, abz = sh.bz - sh.az;
          const L2 = abx * abx + abz * abz;
          let t = L2 > 1e-9 ? ((cwx - sh.ax) * abx + (cwz - sh.az) * abz) / L2 : 0;
          t = clamp(t, 0, 1);
          const px = sh.ax + abx * t, pz = sh.az + abz * t;
          let dx = cwx - px, dz = cwz - pz;
          const d = Math.sqrt(dx * dx + dz * dz);
          const rr = r + sh.t;
          if (d >= rr) continue;
          let nx, nz;
          if (d < 1e-6) {
            // центр на оси стены — выталкиваем по нормали отрезка
            const il = 1 / Math.sqrt(L2) || 1;
            nx = -abz * il; nz = abx * il;
            dx = cwx - sh.ax; dz = cwz - sh.az;
            if (dx * nx + dz * nz < 0) { nx = -nx; nz = -nz; }
          } else { nx = dx / d; nz = dz / d; }
          addContact(cwx - nx * r, cwy, cwz - nz * r, nx, 0, nz, rr - d, TUN.chassisFriction, false, 0);
        } else if (sh.kind === 'box') {
          const mn = sh.min, mx = sh.max;
          if (cwy + r < mn[1] || cwy - r > mx[1]) continue;
          if (cwx < mn[0] - r || cwx > mx[0] + r || cwz < mn[2] - r || cwz > mx[2] + r) continue;
          const qx = clamp(cwx, mn[0], mx[0]);
          const qy = clamp(cwy, mn[1], mx[1]);
          const qz = clamp(cwz, mn[2], mx[2]);
          let dx = cwx - qx, dy2 = cwy - qy, dz = cwz - qz;
          const d2 = dx * dx + dy2 * dy2 + dz * dz;
          if (d2 > 1e-12) {
            const d = Math.sqrt(d2);
            if (d >= r) continue;
            addContact(cwx - dx / d * r, cwy - dy2 / d * r, cwz - dz / d * r,
              dx / d, dy2 / d, dz / d, r - d, TUN.chassisFriction, false, 0);
          } else {
            // центр внутри бокса — выталкиваем по минимальной оси
            const px = Math.min(cwx - mn[0], mx[0] - cwx);
            const py = Math.min(cwy - mn[1], mx[1] - cwy);
            const pz = Math.min(cwz - mn[2], mx[2] - cwz);
            let nx = 0, ny2 = 0, nz2 = 0, pen;
            if (px <= py && px <= pz) { nx = cwx - (mn[0] + mx[0]) * 0.5 >= 0 ? 1 : -1; pen = px + r; }
            else if (py <= pz) { ny2 = cwy - (mn[1] + mx[1]) * 0.5 >= 0 ? 1 : -1; pen = py + r; }
            else { nz2 = cwz - (mn[2] + mx[2]) * 0.5 >= 0 ? 1 : -1; pen = pz + r; }
            addContact(cwx - nx * r, cwy - ny2 * r, cwz - nz2 * r, nx, ny2, nz2, pen, TUN.chassisFriction, false, 0);
          }
        } else if (sh.kind === 'cyl') {
          if (cwy + r < sh.y0 || cwy - r > sh.y1) continue;
          let dx = cwx - sh.x, dz = cwz - sh.z;
          const d = Math.sqrt(dx * dx + dz * dz);
          const rr = r + sh.r;
          if (d >= rr) continue;
          if (d < 1e-6) { dx = 1; dz = 0; }
          const il = 1 / Math.sqrt(dx * dx + dz * dz);
          addContact(cwx - dx * il * r, cwy, cwz - dz * il * r,
            dx * il, 0, dz * il, rr - d, TUN.chassisFriction, false, 0);
        }
      }
    }
  }

  /** Последовательные импульсы: нормаль с реституцией + трение, зажатое нормальным импульсом */
  function solveContacts() {
    // начальные нормальные скорости (для реституции)
    for (let i = 0; i < contactCount; i++) {
      const c = CONTACTS[i];
      const rx = c.cx - cgPos.x, ry = c.cy - cgPos.y, rz = c.cz - cgPos.z;
      const vx = vel.x + (angVel.y * rz - angVel.z * ry);
      const vy = vel.y + (angVel.z * rx - angVel.x * rz);
      const vz = vel.z + (angVel.x * ry - angVel.y * rx);
      c.vn0 = vx * c.nx + vy * c.ny + vz * c.nz;
    }
    const iters = TUN.contactIterations;
    for (let it = 0; it < iters; it++) {
      for (let i = 0; i < contactCount; i++) {
        const c = CONTACTS[i];
        const rx = c.cx - cgPos.x, ry = c.cy - cgPos.y, rz = c.cz - cgPos.z;
        let vx = vel.x + (angVel.y * rz - angVel.z * ry);
        let vy = vel.y + (angVel.z * rx - angVel.x * rz);
        let vz = vel.z + (angVel.x * ry - angVel.y * rx);
        const vn = vx * c.nx + vy * c.ny + vz * c.nz;
        // реституция только для заметных ударов — иначе при стоянии дрожит
        const target = c.vn0 < -1.0 ? -TUN.restitution * c.vn0 : 0;
        if (vn < target) {
          let dl = (target - vn) / c.kN;
          const jnNew = Math.max(0, c.jn + dl);
          dl = jnNew - c.jn;
          c.jn = jnNew;
          vel.x += c.nx * dl * invMass;
          vel.y += c.ny * dl * invMass;
          vel.z += c.nz * dl * invMass;
          invInertia(ry * c.nz - rz * c.ny, rz * c.nx - rx * c.nz, rx * c.ny - ry * c.nx, invITmp);
          angVel.x += invITmp.x * dl;
          angVel.y += invITmp.y * dl;
          angVel.z += invITmp.z * dl;
          impactJx += c.nx * dl; impactJy += c.ny * dl; impactJz += c.nz * dl;
          if (dl > impactW) { impactW = dl; impactX = c.cx; impactY = c.cy; impactZ = c.cz; }
        }
        // трение
        vx = vel.x + (angVel.y * rz - angVel.z * ry);
        vy = vel.y + (angVel.z * rx - angVel.x * rz);
        vz = vel.z + (angVel.x * ry - angVel.y * rx);
        const vn2 = vx * c.nx + vy * c.ny + vz * c.nz;
        let vtx = vx - c.nx * vn2, vty = vy - c.ny * vn2, vtz = vz - c.nz * vn2;
        const vtMag = Math.sqrt(vtx * vtx + vty * vty + vtz * vtz);
        if (vtMag > 1e-4) {
          const tx = -vtx / vtMag, ty = -vty / vtMag, tz = -vtz / vtMag;
          const kT = contactEffMass(rx, ry, rz, tx, ty, tz);
          const maxF = c.mu * c.jn;
          const jtNew = clamp(c.jt + vtMag / kT, -maxF, maxF);
          const dl = jtNew - c.jt;
          c.jt = jtNew;
          vel.x += tx * dl * invMass;
          vel.y += ty * dl * invMass;
          vel.z += tz * dl * invMass;
          invInertia(ry * tz - rz * ty, rz * tx - rx * tz, rx * ty - ry * tx, invITmp);
          angVel.x += invITmp.x * dl;
          angVel.y += invITmp.y * dl;
          angVel.z += invITmp.z * dl;
        }
      }
    }
    impactDv = Math.sqrt(impactJx * impactJx + impactJy * impactJy + impactJz * impactJz) * invMass;
  }

  /** Позиционная коррекция: выталкиваем из земли/стен после интегрирования */
  function correctPenetration() {
    const eps = 0.25;
    for (let pass = 0; pass < TUN.corrIterations; pass++) {
      for (let i = 0; i < BODY_SPHERES.length; i++) {
        const sp = BODY_SPHERES[i];
        const r = sp[3];
        const cwx = cgPos.x + fwd.x * sp[0] + up.x * (sp[1] - TUN.cgY) + right.x * sp[2];
        const cwy = cgPos.y + fwd.y * sp[0] + up.y * (sp[1] - TUN.cgY) + right.y * sp[2];
        const cwz = cgPos.z + fwd.z * sp[0] + up.z * (sp[1] - TUN.cgY) + right.z * sp[2];
        // земля
        const hh = ground.heightAt(cwx, cwz, cwy + r);
        if (hh > -1e8) {
          const hx = ground.heightAt(cwx + eps, cwz, cwy + r);
          const hz = ground.heightAt(cwx, cwz + eps, cwy + r);
          let nx = -(hx - hh) / eps, nz = -(hz - hh) / eps;
          const il = 1 / Math.sqrt(nx * nx + 1 + nz * nz);
          nx *= il;
          const ny = il;
          nz *= il;
          const pen = r - ny * (cwy - hh);
          if (pen > TUN.penSlop) {
            const push = Math.min(0.15, TUN.posCorr * (pen - TUN.penSlop));
            cgPos.x += nx * push; cgPos.y += ny * push; cgPos.z += nz * push;
          }
        }
        // формы
        if (!shapesCache) continue;
        for (let k = 0; k < shapesCache.length; k++) {
          const sh = shapesCache[k];
          if (sh.kind === 'seg') {
            if (cwy + r < sh.y0 || cwy - r > sh.y1) continue;
            const abx = sh.bx - sh.ax, abz = sh.bz - sh.az;
            const L2 = abx * abx + abz * abz;
            let t = L2 > 1e-9 ? ((cwx - sh.ax) * abx + (cwz - sh.az) * abz) / L2 : 0;
            t = clamp(t, 0, 1);
            const px = sh.ax + abx * t, pz = sh.az + abz * t;
            const dx = cwx - px, dz = cwz - pz;
            const d = Math.sqrt(dx * dx + dz * dz);
            const rr = r + sh.t;
            if (d < rr && d > 1e-6) {
              const push = Math.min(0.15, TUN.posCorr * (rr - d - TUN.penSlop));
              cgPos.x += dx / d * push; cgPos.z += dz / d * push;
            }
          } else if (sh.kind === 'box') {
            const mn = sh.min, mx = sh.max;
            if (cwy + r < mn[1] || cwy - r > mx[1]) continue;
            if (cwx < mn[0] - r || cwx > mx[0] + r || cwz < mn[2] - r || cwz > mx[2] + r) continue;
            const qx = clamp(cwx, mn[0], mx[0]);
            const qy = clamp(cwy, mn[1], mx[1]);
            const qz = clamp(cwz, mn[2], mx[2]);
            const dx = cwx - qx, dy2 = cwy - qy, dz = cwz - qz;
            const d2 = dx * dx + dy2 * dy2 + dz * dz;
            if (d2 > 1e-12 && d2 < r * r) {
              const d = Math.sqrt(d2);
              const push = Math.min(0.15, TUN.posCorr * (r - d - TUN.penSlop));
              cgPos.x += dx / d * push; cgPos.y += dy2 / d * push; cgPos.z += dz / d * push;
            }
          } else if (sh.kind === 'cyl') {
            if (cwy + r < sh.y0 || cwy - r > sh.y1) continue;
            const dx = cwx - sh.x, dz = cwz - sh.z;
            const d = Math.sqrt(dx * dx + dz * dz);
            const rr = r + sh.r;
            if (d < rr && d > 1e-6) {
              const push = Math.min(0.15, TUN.posCorr * (rr - d - TUN.penSlop));
              cgPos.x += dx / d * push; cgPos.z += dz / d * push;
            }
          }
        }
      }
    }
  }

  /* ====================== подвеска и шины ====================== */

  /** Лучи колёс до heightfield: неподвижная точка, 3 итерации */
  function wheelRays() {
    for (let i = 0; i < 4; i++) {
      const w = wh[i];
      const lx = WHEEL_XZ[i][0], lz = WHEEL_XZ[i][1];
      const hpx = cgPos.x + fwd.x * lx + up.x * (hpY - TUN.cgY) + right.x * lz;
      const hpy = cgPos.y + fwd.y * lx + up.y * (hpY - TUN.cgY) + right.y * lz;
      const hpz = cgPos.z + fwd.z * lx + up.z * (hpY - TUN.cgY) + right.z * lz;
      const dx = -up.x, dy = -up.y, dz = -up.z;
      w.onGround = false;
      // колесо «работает», только если луч смотрит вниз достаточно круто:
      // на боку/крыше луч горизонтален — контакт не ищем (не взрывается)
      if (dy < -0.08) {
        let t = 0, ok = true;
        for (let k = 0; k < 3; k++) {
          const px = hpx + dx * t, py = hpy + dy * t, pz = hpz + dz * t;
          const hh = ground.heightAt(px, pz, hpy);
          if (hh <= -1e8) { ok = false; break; }
          t = (hh - hpy) / dy;
          if (t < 0) t = 0;
        }
        if (ok && t <= rayLen) {
          const travel = TUN.susDroop + DIMS.tireR - t;
          if (travel > 0.001) {
            w.onGround = true;
            w.travel = Math.min(travel, TUN.susTravel + TUN.bumpStopSpan);
            w.cx = hpx + dx * t;
            w.cy = hpy + dy * t;
            w.cz = hpz + dz * t;
            w.surface = ground.typeAt(w.cx, w.cz);
            // нормаль земли конечными разностями (высота в точке контакта уже известна)
            const hh = ground.heightAt(w.cx, w.cz, hpy);
            const eps = 0.25;
            const hx = ground.heightAt(w.cx + eps, w.cz, hpy);
            const hz = ground.heightAt(w.cx, w.cz + eps, hpy);
            let nx = -(hx - hh) / eps, nz = -(hz - hh) / eps;
            const il = 1 / Math.sqrt(nx * nx + 1 + nz * nz);
            w.nx = nx * il; w.ny = il; w.nz = nz * il;
          }
        }
      }
      if (!w.onGround) {
        w.travel = 0;
        w.slip = 0;
        w.load = 0;
        w.locked = false;
        w.sLat = 0;
        w.bumpOn = false;
      }
    }
  }

  /** Силы подвески + шины + интегрирование спинов */
  function suspensionAndTyres(h) {
    // тормозные моменты на этот шаг
    const pedal = state.brake;
    const hb = state.handbrake;
    wh[0].brakeT = pedal * TUN.brakeTorqueF;
    wh[1].brakeT = pedal * TUN.brakeTorqueF;
    wh[2].brakeT = pedal * TUN.brakeTorqueR + (hb ? TUN.handbrakeTorque : 0);
    wh[3].brakeT = pedal * TUN.brakeTorqueR + (hb ? TUN.handbrakeTorque : 0);

    // антиролл-бары: на сжатое колесо — добавить, на разгруженное — отнять
    // (сила стержня пропорциональна РАЗНОСТИ хода пары, действует в противофазе)

    for (let i = 0; i < 4; i++) {
      const w = wh[i];
      const rate = (w.travel - w.travelPrev) / h;
      w.travelPrev = w.travel;

      if (!w.onGround) {
        // в воздухе: спин крутят только газ и тормоз
        integrateAirborneWheel(w, h);
        continue;
      }
      // --- пружина + демпфер + отбойник ---
      let Fs = TUN.springK * w.travel;
      const dF = clamp((rate > 0 ? TUN.damperBump : TUN.damperRebound) * rate, -TUN.damperMax, TUN.damperMax);
      Fs += dF;
      if (w.travel > TUN.susTravel) {
        Fs += TUN.bumpStopK * (w.travel - TUN.susTravel);
        if (!w.bumpOn) {
          w.bumpOn = true;
          if (emit) emit('bump', { speed: Math.max(0.5, Math.abs(rate)) });
        }
      } else w.bumpOn = false;
      const other = wh[i ^ 1]; // пара по оси: 0↔1, 2↔3
      Fs += (i < 2 ? TUN.arbFront : TUN.arbRear) * (w.travel - other.travel);
      Fs = clamp(Fs, TUN.suspForceMin, TUN.suspForceMax);
      w.load = Math.max(0, Fs);
      // сила вдоль нормали земли в точке контакта
      const fx = w.nx * Fs, fy = w.ny * Fs, fz = w.nz * Fs;
      Fx += fx; Fy += fy; Fz += fz;
      const rx = w.cx - cgPos.x, ry = w.cy - cgPos.y, rz = w.cz - cgPos.z;
      Tx += ry * fz - rz * fy;
      Ty += rz * fx - rx * fz;
      Tz += rx * fy - ry * fx;

      // --- направления колеса (руль уже с Аккерманом) ---
      const d = w.steer;
      const cd = Math.cos(d), sd = Math.sin(d);
      // вперёд колеса в мире, спроецировано на плоскость контакта
      let fwx = fwd.x * cd - right.x * sd;
      let fwy = fwd.y * cd - right.y * sd;
      let fwz = fwd.z * cd - right.z * sd;
      const fdot = fwx * w.nx + fwy * w.ny + fwz * w.nz;
      fwx -= w.nx * fdot; fwy -= w.ny * fdot; fwz -= w.nz * fdot;
      const fl = Math.sqrt(fwx * fwx + fwy * fwy + fwz * fwz) || 1;
      fwx /= fl; fwy /= fl; fwz /= fl;
      let rwx = fwd.x * sd + right.x * cd;
      let rwy = fwd.y * sd + right.y * cd;
      let rwz = fwd.z * sd + right.z * cd;
      const rdn = rwx * w.nx + rwy * w.ny + rwz * w.nz;
      rwx -= w.nx * rdn; rwy -= w.ny * rdn; rwz -= w.nz * rdn;
      const rdf = rwx * fwx + rwy * fwy + rwz * fwz;
      rwx -= fwx * rdf; rwy -= fwy * rdf; rwz -= fwz * rdf;
      const rl = Math.sqrt(rwx * rwx + rwy * rwy + rwz * rwz) || 1;
      rwx /= rl; rwy /= rl; rwz /= rl;

      // --- скорость пятна контакта ---
      const vx = vel.x + (angVel.y * rz - angVel.z * ry);
      const vy = vel.y + (angVel.z * rx - angVel.x * rz);
      const vz = vel.z + (angVel.x * ry - angVel.y * rx);
      const vLon = vx * fwx + vy * fwy + vz * fwz;
      const vLat = vx * rwx + vy * rwy + vz * rwz;
      const vAbs = Math.max(Math.abs(vLon), TUN.slipVmin);

      // --- скольжения (предварительные — для якобиана спина) ---
      const sRaw0 = (w.spinRate * DIMS.tireR - vLon) / vAbs;   // >0 — пробуксовка
      const aRaw = vLat / vAbs;                                // tan угла увода
      // релаксация бокового скольжения: сила нарастает по длине скольжения,
      // у нуля скорости эпс — чтобы стоящая машина не дрожала
      const kRel = Math.min(1, (Math.abs(vLon) + 1.0) * h / TUN.relaxLat);
      w.sLat += (aRaw - w.sLat) * kRel;

      // --- μ покрытия с чувствительностью к нагрузке ---
      const mu0 = SURF_MU[w.surface] || 0.8;
      const FzN = w.load;
      let mu = mu0 * Math.pow(Fz0 / Math.max(FzN, 150), TUN.loadSensExp);
      mu = Math.min(mu, mu0 * TUN.loadMuMaxGain);
      const fMax = mu * FzN;

      // --- спин: неявно-линейзованный шаг с полом демпфирования.
      // На пике кривой трения якобиан силы = 0 — явный шаг там неустойчив (колесо
      // качается между +μ и −μ, средняя сила падает). Пол kDamp = 0.3·линейной
      // жёсткости держит интегрирование устойчивым на любом участке кривой,
      // а сила на кузов ниже считается заново уже от нового спина.
      const Iw = TUN.wheelInertia;
      const sx0 = sRaw0 / TUN.tirePeakLon;
      const slope0 = tireCurveSlope(sx0, B_LON, TUN.curveC, TUN.curveE) / TUN.tirePeakLon;
      const kLin = mu * FzN * (TUN.curveC * B_LON) * (DIMS.tireR / vAbs);
      const fLon0 = fMax * tireCurve(Math.abs(sx0), B_COMB, TUN.curveC, TUN.curveE) * Math.sign(sx0 || 1);
      const kDamp = Math.max(mu * FzN * slope0 * (DIMS.tireR / vAbs), 0.3 * kLin);
      let wn = w.spinRate + h * (w.driveT - 0.05 * w.spinRate - DIMS.tireR * fLon0)
        / (Iw + h * DIMS.tireR * kDamp);
      // --- тормоз: не может развернуть колесо за шаг — зажим в ноль ---
      const dWb = w.brakeT * h / Iw;
      if (Math.abs(wn) <= dWb) {
        wn = 0;
        w.locked = w.brakeT > 50;
      } else {
        wn -= Math.sign(wn) * dWb;
        w.locked = false;
      }
      w.spinRate = clamp(wn, -400, 400);

      // --- финальные скольжения и силы шины — от нового спина (полуявная связь
      // сила↔состояние: кузов всегда получает силу, согласованную с колесом) ---
      const sRaw = (wn * DIMS.tireR - vLon) / vAbs;
      const sx = sRaw / TUN.tirePeakLon;
      const sy = w.sLat / TUN.tirePeakLat;
      const sig = Math.sqrt(sx * sx + sy * sy);
      w.slip = Math.min(1.5, sig);
      let fLon = 0, fLat = 0;
      if (sig > 1e-6) {
        const Fmag = fMax * tireCurve(sig, B_COMB, TUN.curveC, TUN.curveE);
        fLon = Fmag * sx / sig;      // + вперёд
        fLat = -Fmag * sy / sig;     // + вправо (против скольжения)
      }

      // --- силы шины к кузову в точке контакта ---
      const tfx = fwx * fLon + rwx * fLat;
      const tfy = fwy * fLon + rwy * fLat;
      const tfz = fwz * fLon + rwz * fLat;
      Fx += tfx; Fy += tfy; Fz += tfz;
      Tx += ry * tfz - rz * tfy;
      Ty += rz * tfx - rx * tfz;
      Tz += rx * tfy - ry * tfx;

      // --- сопротивление качению по покрытию ---
      const fr = (SURF_ROLL[w.surface] || 0.013) * TUN.rollResistScale * FzN * clamp(vLon / 0.5, -1, 1);
      Fx -= fwx * fr; Fy -= fwy * fr; Fz -= fwz * fr;
      Tx += ry * (-fwz * fr) - rz * (-fwy * fr);
      Ty += rz * (-fwx * fr) - rx * (-fwz * fr);
      Tz += rx * (-fwy * fr) - ry * (-fwx * fr);
    }
  }

  function integrateAirborneWheel(w, h) {
    const Iw = TUN.wheelInertia;
    let wn = w.spinRate + h * (w.driveT - 0.05 * w.spinRate) / Iw;
    const dWb = w.brakeT * h / Iw;
    if (Math.abs(wn) <= dWb) wn = 0;
    else wn -= Math.sign(wn) * dWb;
    w.spinRate = clamp(wn, -400, 400);
    w.slip = 0;
    w.load = 0;
    w.locked = false;
    w.bumpOn = false;
  }

  /* ====================== трансмиссия и двигатель ====================== */

  /** Полное передаточное число мотор→колёса (со главной парой), со знаком */
  function gearRatio() {
    if (gear === 0) return 0;
    if (gear === -1) return revRatio * finalDrive;
    return (gearsArr[gear - 1] || gearsArr[gearsArr.length - 1]) * finalDrive;
  }

  /** Момент на валу мотора: сгорание (с отсечкой) − трение + регулятор холостых */
  function engineTorque(rpm, thr) {
    let t = 0;
    if (eng.on && !eng.cranking) {
      t += eng.cut ? 0 : thr * torqueCurve(rpm);
      t += clamp(eng.idleI + TUN.idleKp * (idleRpm - rpm), 0, TUN.idleTorqueMax);
    }
    // трение всегда есть, но на открытом газе насосные потери падают до четверти —
    // иначе «моторный тормоз» съедает разгон на высоких оборотах под полной тягой
    t -= eng.on
      ? (TUN.engFrictionA + TUN.engFrictionB * rpm) * (1 - 0.75 * thr)
      : (TUN.engFrictionOffA + TUN.engFrictionOffB * rpm);
    return t;
  }

  /** Свободный вал (N / переключение / сцепление разомкнуто / стартер) */
  function engineOpen(h, thr) {
    const rpm = Math.max(0, eng.we * RAD2RPM);
    let t = engineTorque(rpm, thr);
    if (eng.cranking) t += TUN.starterTorque;
    eng.we += h * t / TUN.flywheelInertia;
    if (eng.we < 0) eng.we = 0;
    const wMax = (redline + 1200) * RPM2RAD;
    if (eng.we > wMax) eng.we = wMax;
    state.clutch = 0;
  }

  function drivetrain(h) {
    const throttleEff = shiftT > 0 ? 0 : state.throttle;
    // отсечка с гистерезисом
    const rpmNow = Math.max(0, eng.we * RAD2RPM);
    if (rpmNow >= redline) eng.cut = true;
    else if (rpmNow < redline - TUN.limiterHyst) eng.cut = false;

    const G = gearRatio();
    const onThrottle = state.throttle >= 0.05;
    const lowGear = Math.abs(state.gear) <= 2;          // 1-я, 2-я и задняя: трогание прощается
    // «выжатое сцепление»: без газа на малой скорости машина не ползёт; а при торможении
    // или накате, когда обороты вот-вот упадут ниже холостых, водитель сам выжимает педаль
    // (клавиши сцепления в игре нет — глохнуть на каждой остановке было бы нечестно)
    const vLonBody = vel.x * fwd.x + vel.y * fwd.y + vel.z * fwd.z;
    // обороты, которые дают колёса на этой передаче: пока они ниже защитных — сцепление
    // выжато и не «дребезжит» на грани схватывания
    const gbRpm = G !== 0 ? Math.abs((wh[2].spinRate + wh[3].spinRate) * 0.5 * G) * RAD2RPM : 0;
    const crawlOpen = gear !== 0 && !onThrottle
      && (Math.abs(vLonBody) < TUN.crawlSpeed || gbRpm < TUN.clutchRpmFloor * 0.75 || eng.we * RAD2RPM < TUN.clutchRpmFloor * 0.75);

    if (G === 0 || shiftT > 0 || crawlOpen || eng.cranking) {
      clutchLocked = false;
      engineOpen(h, throttleEff);
      wh[0].driveT = 0; wh[1].driveT = 0; wh[2].driveT = 0; wh[3].driveT = 0;
      return;
    }

    // скорость коробки от средних оборотов задних колёс (открытый дифференциал)
    const wGb = (wh[2].spinRate + wh[3].spinRate) * 0.5 * G;
    const dW = eng.we - wGb;
    let axleT = 0;

    // блокировка возможна, только если сцепление «может держать»: на низших передачах с газом не
    // блокируем ниже защитных оборотов (иначе на трогании колесо догонит землю, мотор останется
    // на ~400 об. и машина заглохнет на каждом старте). На 3-й и выше с газом — блокируется всегда:
    // тронуться «не с той передачи» — мотор захлёбывается и глохнет, как в жизни.
    const lockGuardOk = !onThrottle || !lowGear || eng.we * RAD2RPM >= TUN.clutchRpmFloor * 0.75;
    const mayLock = Math.abs(dW) < TUN.clutchLockBand && lockGuardOk;
    if (clutchLocked && mayLock) {
      // заблокировано: обороты мотора следуют за колёсами, момент идёт через передачи
      eng.we = Math.max(0, wGb);
      const rpm = Math.max(0, eng.we * RAD2RPM);
      const Te = engineTorque(rpm, throttleEff);
      // ёмкость сцепления: излишек моментом выше ёмкости слегка раскручивает маховик
      const Tcl = clamp(Te, -clutchCap, clutchCap);
      eng.we += h * (Te - Tcl) / TUN.flywheelInertia;
      axleT = Tcl * G * TUN.drivetrainEff;
      state.clutch = 1;
    } else {
      clutchLocked = false;
      let Tc; // момент НА моторе от сцепления
      if (dW > 0) {
        // мотор быстрее: вязкое сцепление грузит мотор и тянет колёса.
        // Защита от глохновения — только НА ГАЗУ и только на низших передачах (трогание):
        // у холостых ёмкость → 0, мотор отрывается и раскручивается. Равновесие
        // «ёмкость = момент мотора» само выходит на предел сцепления — пробуксовка на
        // старте возникает сама. На 3-й и выше ёмкость полная: мотор не отрывается от колёс.
        const rpm = Math.max(0, eng.we * RAD2RPM);
        const capFloor = onThrottle && lowGear
          ? clutchCap * clamp((rpm - TUN.clutchRpmFloor) / TUN.clutchRpmSpan, 0, 1)
          : clutchCap;
        Tc = -Math.min(capFloor, TUN.clutchVisc * dW);
      } else {
        // мотор медленнее (пуски/дауншифт): перегазовка от колёс, полная ёмкость
        Tc = Math.min(clutchCap, TUN.clutchSyncK * (wGb - eng.we));
      }
      const rpm = Math.max(0, eng.we * RAD2RPM);
      eng.we += h * (engineTorque(rpm, throttleEff) + Tc) / TUN.flywheelInertia;
      if (eng.we < 0) eng.we = 0;
      axleT = -Tc * G * TUN.drivetrainEff;
      state.clutch = clutchCap > 0 ? Math.min(1, Math.abs(Tc) / clutchCap) : 0;
      // схватывание на следующем шаге, если разница скоростей мала и сцепление может держать
      clutchLocked = Math.abs(eng.we - wGb) < TUN.clutchLockBand && lockGuardOk;
    }
    // открытый дифференциал: поровну на оба задних колеса
    const half = axleT * 0.5;
    wh[0].driveT = 0; wh[1].driveT = 0;
    wh[2].driveT = half;
    wh[3].driveT = half;
  }

  /* ====================== интегрирование кузова ====================== */

  function miscForces() {
    // гравитация
    Fy -= mass * gY;
    // аэродинамика в ЦТ
    const v = Math.sqrt(vel.x * vel.x + vel.y * vel.y + vel.z * vel.z);
    if (v > 1e-4) {
      const k = dragK * v;
      Fx -= vel.x * k; Fy -= vel.y * k; Fz -= vel.z * k;
    }
    // «статическое трение» на стоянке: вязко гасим остатки, чтобы не ползла и не дрожала.
    // Вязкость, а не зажим: на уклоне в N равновесная скорость ползучести > порога — катится.
    const grounded = (wh[0].onGround ? 1 : 0) + (wh[1].onGround ? 1 : 0)
      + (wh[2].onGround ? 1 : 0) + (wh[3].onGround ? 1 : 0);
    const vAbs = v;
    const wAbs = Math.sqrt(angVel.x * angVel.x + angVel.y * angVel.y + angVel.z * angVel.z);
    if (state.throttle < 0.05 && grounded >= 3
      && vAbs < TUN.restLinSpeed && wAbs < TUN.restAngSpeed) {
      const kl = TUN.restDampLin * (1 - vAbs / TUN.restLinSpeed);
      Fx -= vel.x * kl * mass;
      Fy -= vel.y * kl * mass;
      Fz -= vel.z * kl * mass;
      const ka = TUN.restDampAng * (1 - wAbs / TUN.restAngSpeed) * Iy * 0.35;
      Tx -= angVel.x * ka; Ty -= angVel.y * ka; Tz -= angVel.z * ka;
    }
  }

  function integrate(h) {
    // линейное (полушаг: скорость → позиция)
    vel.x += Fx * h * invMass;
    vel.y += Fy * h * invMass;
    vel.z += Fz * h * invMass;
    const v2max = TUN.maxLinVel * TUN.maxLinVel;
    const v2 = vel.x * vel.x + vel.y * vel.y + vel.z * vel.z;
    if (v2 > v2max) vel.multiplyScalar(TUN.maxLinVel / Math.sqrt(v2));
    // угловое: в осях кузова тензор диагонален, гироскоп ω×(Iω) считается там же
    const wx = angVel.x * fwd.x + angVel.y * fwd.y + angVel.z * fwd.z;
    const wy = angVel.x * up.x + angVel.y * up.y + angVel.z * up.z;
    const wz = angVel.x * right.x + angVel.y * right.y + angVel.z * right.z;
    const tx = Tx * fwd.x + Ty * fwd.y + Tz * fwd.z;
    const ty = Tx * up.x + Ty * up.y + Tz * up.z;
    const tz = Tx * right.x + Ty * right.y + Tz * right.z;
    const Lx = Ix * wx, Ly = Iy * wy, Lz = Iz * wz;
    let nwx = wx + h * (tx - (wy * Lz - wz * Ly)) / Ix;
    let nwy = wy + h * (ty - (wz * Lx - wx * Lz)) / Iy;
    let nwz = wz + h * (tz - (wx * Ly - wy * Lx)) / Iz;
    const w2 = nwx * nwx + nwy * nwy + nwz * nwz;
    if (w2 > TUN.maxAngVel * TUN.maxAngVel) {
      const s = TUN.maxAngVel / Math.sqrt(w2);
      nwx *= s; nwy *= s; nwz *= s;
    }
    angVel.set(
      fwd.x * nwx + up.x * nwy + right.x * nwz,
      fwd.y * nwx + up.y * nwy + right.y * nwz,
      fwd.z * nwx + up.z * nwy + right.z * nwz,
    );
    cgPos.x += vel.x * h;
    cgPos.y += vel.y * h;
    cgPos.z += vel.z * h;
    // кватернион: q̇ = ½·ω⊗q, затем нормализация
    qTmp.set(0.5 * h * angVel.x, 0.5 * h * angVel.y, 0.5 * h * angVel.z, 0);
    qTmp.multiply(quat);
    quat.x += qTmp.x;
    quat.y += qTmp.y;
    quat.z += qTmp.z;
    quat.w += qTmp.w;
    quat.normalize();
    // страховка конечности (падение ниже −200 не ловим — пусть летит, вызывающий сбросит)
    if (!isFinite(quat.x + quat.y + quat.z + quat.w)) quat.set(0, 0, 0, 1);
    if (!isFinite(cgPos.x + cgPos.y + cgPos.z)) cgPos.set(0, TUN.cgY, 0);
    if (!isFinite(vel.x + vel.y + vel.z)) vel.set(0, 0, 0);
    if (!isFinite(angVel.x + angVel.y + angVel.z)) angVel.set(0, 0, 0);
  }

  /* ====================== фиксированный шаг ====================== */

  function applySteering() {
    const s = clamp(input.steer, -1, 1);
    const maxLock = TUN.maxSteerDeg * Math.PI / 180;
    const delta = s * maxLock;
    state.steer = delta;
    // Аккерман: внутреннее колесо всегда круче
    const L = DIMS.wheelbase, W2 = HALF_TRACK;
    let sl = 0, sr = 0;
    if (Math.abs(delta) > 1e-6) {
      const sgn = delta > 0 ? 1 : -1;
      const rho = Math.max(L / Math.tan(Math.abs(delta)), W2 + 0.1);
      const inner = Math.atan(L / (rho - W2));
      const outer = Math.atan(L / (rho + W2));
      sl = sgn * (sgn > 0 ? inner : outer);  // левое: внутреннее на левом повороте
      sr = sgn * (sgn > 0 ? outer : inner);
    }
    state.steerL = sl;
    state.steerR = sr;
    wh[0].steer = sl;
    wh[1].steer = sr;
    wh[2].steer = 0;
    wh[3].steer = 0;
  }

  function subStep(h) {
    refreshBasis();
    Fx = 0; Fy = 0; Fz = 0; Tx = 0; Ty = 0; Tz = 0;
    // мир: формы — общая статистика локации, потребляем сразу
    shapesCache = world && typeof world.query === 'function'
      ? world.query(cgPos.x, cgPos.z, 4.6)
      : null;
    // 1) контакты кузова и импульсы (до колёс — шины видят скорость после удара)
    collectContacts();
    if (contactCount > 0) solveContacts();
    // 2) лучи колёс
    wheelRays();
    // 3) трансмиссия (моменты на колёса)
    drivetrain(h);
    // 4) подвеска + шины + спины
    suspensionAndTyres(h);
    // 5) прочие силы
    miscForces();
    // 6) интегрирование
    integrate(h);
    // 7) позиционная коррекция по тем же формам (базис уже новый — quat изменился)
    refreshBasis();
    if (contactCount > 0) correctPenetration();
  }

  function fixedStep() {
    state.time += VEHICLE_STEP;
    // снимки для интерполяции рендера
    prevPos.copy(curPos);
    prevQuat.copy(curQuat);
    for (let i = 0; i < 4; i++) {
      prevTravel[i] = wh[i].travel;
      prevSpin[i] = wh[i].spinAngle;
      prevSteer[i] = wh[i].steer;
    }
    applySteering();
    state.throttle = clamp(input.throttle, 0, 1);
    state.brake = clamp(input.brake, 0, 1);
    state.handbrake = !!input.handbrake;
    if (shiftT > 0) shiftT -= VEHICLE_STEP;
    engineTickIdle();
    velStartY = vel.y;
    // накопители удара — на весь шаг (подшаги суммируются)
    impactJx = 0; impactJy = 0; impactJz = 0;
    impactDv = 0; impactW = -1;

    // подшаги при высокой скорости — защита от туннелирования сквозь тонкие стены
    const spd = Math.sqrt(vel.x * vel.x + vel.y * vel.y + vel.z * vel.z);
    let n = 1;
    if (spd * VEHICLE_STEP > TUN.maxSubStepMove) {
      n = Math.min(TUN.maxSubSteps, Math.ceil(spd * VEHICLE_STEP / TUN.maxSubStepMove));
    }
    const h = VEHICLE_STEP / n;
    for (let i = 0; i < n; i++) subStep(h);

    // визуальный спин колёс
    for (let i = 0; i < 4; i++) wh[i].spinAngle += wh[i].spinRate * VEHICLE_STEP;

    // события
    if (impactDv > TUN.impactMinDv && emit) {
      emit('impact', { speed: impactDv, x: impactX, y: impactY, z: impactZ });
    }
    const airborneNow = !(wh[0].onGround || wh[1].onGround || wh[2].onGround || wh[3].onGround);
    if (prevAirborne && !airborneNow && emit) {
      emit('land', { speed: Math.max(0, -velStartY) });
    }
    prevAirborne = airborneNow;
    state.airborne = airborneNow;

    // глохнущий мотор: заблокированное сцепление + низкие обороты
    const rpm = Math.max(0, eng.we * RAD2RPM);
    if (eng.on && !eng.cranking && clutchLocked && gear !== 0 && rpm < TUN.stallRpm) {
      stallT += VEHICLE_STEP;
      if (stallT >= TUN.stallTime) {
        eng.on = false;
        eng.cranking = false;
        eng.cut = false;
        stalled = true;
        stallT = 0;
        if (emit) emit('stall', {});
      }
    } else stallT = 0;

    // регулятор холостых: интегральная часть на фиксированном шаге
    if (eng.on && !eng.cranking) {
      eng.idleI += (idleRpm - rpm) * VEHICLE_STEP * TUN.idleKi;
      eng.idleI = clamp(eng.idleI, 0, TUN.idleTorqueMax);
      if (state.throttle > 0.1) eng.idleI *= 1 - Math.min(1, 3 * VEHICLE_STEP);
    } else eng.idleI = 0;

    refreshBasis();
    modelOrigin(curPos);
    curQuat.copy(quat);
    syncState();
  }

  function engineTickIdle() {
    if (eng.cranking) {
      eng.crankT += VEHICLE_STEP;
      const rpm = eng.we * RAD2RPM;
      if ((eng.crankT > 0.12 && rpm > 400) || eng.crankT > 1.6) {
        eng.cranking = false;
        eng.on = true;
        eng.cut = false;
        eng.idleI = 40; // предзарядка — холостые сразу держатся ровно
      }
    }
  }

  function syncState() {
    state.vel.copy(vel);
    state.angVel.copy(angVel);
    state.speed = vel.x * fwd.x + vel.y * fwd.y + vel.z * fwd.z;
    state.rpm = Math.max(0, eng.we * RAD2RPM);
    state.gear = gear;
    state.stalled = stalled;
    state.handbrake = !!input.handbrake;
    // нагрузка мотора для звука: газ, но срез на переключении; лёгкое сглаживание
    const loadTarget = eng.on && !eng.cranking && shiftT <= 0 ? state.throttle : 0;
    loadSm += (loadTarget - loadSm) * Math.min(1, 10 * VEHICLE_STEP);
    state.load = clamp(loadSm, 0, 1);
  }

  /** Интерполяция публичной позы и колёс между предыдущим и текущим шагом */
  function interpolatePose() {
    const alpha = clamp(acc / VEHICLE_STEP, 0, 1);
    state.pos.lerpVectors(prevPos, curPos, alpha);
    state.quat.slerpQuaternions(prevQuat, curQuat, alpha);
    for (let i = 0; i < 4; i++) {
      const p = wheelsPub[i];
      p.steer = lerp(prevSteer[i], wh[i].steer, alpha);
      p.spinAngle = lerp(prevSpin[i], wh[i].spinAngle, alpha);
      p.spinRate = wh[i].spinRate;
      p.travel = lerp(prevTravel[i], wh[i].travel, alpha);
      p.slip = wh[i].slip;
      p.load = wh[i].load;
      p.onGround = wh[i].onGround;
      p.locked = wh[i].locked;
      p.surface = wh[i].surface;
    }
  }

  function snapPose() {
    refreshBasis();
    modelOrigin(curPos);
    curQuat.copy(quat);
    prevPos.copy(curPos);
    prevQuat.copy(curQuat);
    acc = 0;
    interpolatePose();
  }

  /* ====================== публичный API ====================== */

  const veh = {
    input,
    state,

    get engineOn() { return eng.on; },

    engineStart() {
      if (eng.on || eng.cranking) return;
      eng.cranking = true;
      eng.crankT = 0;
      eng.we = Math.max(eng.we, 8 * RPM2RAD);
      stalled = false;
    },

    setSport(on) {
      torqueMul = on ? 1.08 : 1;
    },

    engineStop() {
      eng.on = false;
      eng.cranking = false;
      eng.cut = false;
      stalled = false;
    },

    /** Последовательная КПП: +1 вверх / −1 вниз по цепочке R, N, 1..N */
    shift(dir) {
      const n = gearsArr.length;
      const target = clamp(gear + (dir > 0 ? 1 : -1), -1, n);
      if (target === gear) return;
      gear = target;
      state.gear = gear; // сразу — не дожидаясь следующего шага физики
      shiftT = TUN.shiftTime;
      clutchLocked = false;
      if (emit) emit('shift', { gear });
    },

    /** Поставить машину в модельную позу: origin (x,y,z) на земле, нос +X, повёрнут на heading */
    teleport(x, y, z, heading) {
      quat.setFromAxisAngle(axisY, heading);
      cgPos.set(x, y, z);
      refreshBasis();
      cgPos.x += fwd.x * TUN.cgX + up.x * TUN.cgY;
      cgPos.y += fwd.y * TUN.cgX + up.y * TUN.cgY;
      cgPos.z += fwd.z * TUN.cgX + up.z * TUN.cgY;
      vel.set(0, 0, 0);
      angVel.set(0, 0, 0);
      for (let i = 0; i < 4; i++) {
        const w = wh[i];
        w.spinRate = 0;
        w.spinAngle = 0;
        w.travel = sag;
        w.travelPrev = sag;
        w.onGround = true;
        w.slip = 0;
        w.locked = false;
        w.sLat = 0;
        w.bumpOn = false;
      }
      shiftT = 0;
      stallT = 0;
      clutchLocked = false;
      prevAirborne = false;
      loadSm = 0;
      snapPose();
      syncState();
    },

    /** Подать время кадра: фиксированные шаги 240 Гц + интерполяция позы */
    advance(dt) {
      acc += Math.min(Math.max(dt, 0), 0.1);
      let steps = 0;
      while (acc >= VEHICLE_STEP && steps < 64) {
        fixedStep();
        acc -= VEHICLE_STEP;
        steps++;
      }
      if (steps >= 64) acc = 0; // защита от спирали смерти
      interpolatePose();
      return steps;
    },

    debugString() {
      const g = gear === -1 ? 'R' : gear === 0 ? 'N' : String(gear);
      const grounded = (wh[0].onGround ? 1 : 0) + (wh[1].onGround ? 1 : 0)
        + (wh[2].onGround ? 1 : 0) + (wh[3].onGround ? 1 : 0);
      return 't=' + state.time.toFixed(2)
        + ' v=' + state.speed.toFixed(2) + 'm/s'
        + ' rpm=' + Math.round(state.rpm)
        + ' gear=' + g
        + ' clutch=' + state.clutch.toFixed(2)
        + ' pos=[' + state.pos.x.toFixed(2) + ' ' + state.pos.y.toFixed(2) + ' ' + state.pos.z.toFixed(2) + ']'
        + ' grounded=' + grounded + '/4'
        + ' slip=[' + wh[0].slip.toFixed(2) + ' ' + wh[1].slip.toFixed(2) + ' '
        + wh[2].slip.toFixed(2) + ' ' + wh[3].slip.toFixed(2) + ']';
    },
  };

  // стартовая поза (0,0,0), нос +X — вызывающий обычно сразу зовёт teleport()
  snapPose();
  syncState();
  return veh;
}
