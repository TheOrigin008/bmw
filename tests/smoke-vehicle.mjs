// Смоук-тест физики автомобиля (js/vehicle.js) — без браузера.
// Стаб-миры: плоскость, уклон 10°, бордюр 12 см, стены-боксы. Детерминизм, рамка
// независимости от fps, разгон/торможение/поворот/ручник/удары/уклон/двигатель.
// Запуск: node --import ./tests/three-imports.mjs tests/smoke-vehicle.mjs
import * as THREE from 'three';
import { createVehicle, VEHICLE_STEP, VEHICLE_TUNING } from '../js/vehicle.js';
import { SURF } from '../js/city/defs.js';

const VOID_H = -1e9;
const TAN10 = Math.tan(10 * Math.PI / 180);

/** Спеки двигателей — копии элементов ENGINES (js/engines.js), чтобы тест не тянул GLB-модуль */
const M52B28 = {
  id: 'm52b28', name: 'M52B28', layout: 'I6', disp: 2.8, stock: true,
  powerHp: 193, hpRpm: 5500, torqueNm: 280, NmRpm: 3950, redline: 6200,
  gears: [3.55, 2.16, 1.37, 1.00, 0.81], finalDrive: 2.93, massKg: 174,
  idle: 800, cylinders: 6,
};
const M62B44 = {
  id: 'm62b44', name: 'M62B44', layout: 'V8', disp: 4.4,
  powerHp: 286, hpRpm: 5400, torqueNm: 420, NmRpm: 3600, redline: 6000,
  gears: [4.20, 2.49, 1.66, 1.24, 1.00], finalDrive: 2.93, massKg: 210,
  idle: 800, cylinders: 8,
};
const M40B18 = {
  id: 'm40b18', name: 'M40B18', layout: 'I4', disp: 1.8,
  powerHp: 113, hpRpm: 5500, torqueNm: 162, NmRpm: 4250, redline: 6200,
  gears: [3.55, 2.16, 1.37, 1.00, 0.81], finalDrive: 3.91, massKg: 127,
  idle: 800, cylinders: 4,
};

/* ====================== стаб-миры ====================== */

function makeGround(hFn, surfFn) {
  return {
    heightAt(x, z, yMax) {
      const h = hFn(x, z);
      return h <= yMax ? h : VOID_H;
    },
    typeAt(x, z) { return surfFn ? surfFn(x, z) : SURF.ASPHALT; },
  };
}
const flatGround = () => makeGround(() => 0);
const slopeGround = () => makeGround((x) => x * TAN10);       // уклон 10°, подъём в +X
const curbGround = () => makeGround((x) => (x < 20 ? 0 : 0.12)); // ступенька 12 см поперёк хода

/** Мир со стенами: query отдаёт фигуры, пересекающие квадрат вокруг (x, z) */
function makeWorld(shapes, ground) {
  return {
    ground: ground || flatGround(),
    shapes,
    query(x, z, r) {
      return this.shapes.filter((s) => {
        if (s.kind === 'box') {
          return x + r > s.min[0] - 1 && x - r < s.max[0] + 1
            && z + r > s.min[2] - 1 && z - r < s.max[2] + 1;
        }
        return true;
      });
    },
  };
}

/** Детерминированный ГПСЧ (LCG) — никакого Math.random */
function lcg(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/* ====================== каркас отчёта ====================== */

const results = [];
function ok(cond, msg, value = '') {
  results.push({ cond: !!cond, msg, value });
  if (!cond) process.exitCode = 1;
}
function section(name) { results.push({ header: name }); }
function printTable() {
  console.log('');
  for (const r of results) {
    if (r.header) { console.log('\n=== ' + r.header + ' ==='); continue; }
    console.log((r.cond ? 'OK  ' : 'FAIL') + ' ' + r.msg + (r.value !== '' ? '  [' + r.value + ']' : ''));
  }
  const fails = results.filter((r) => r.cond === false).length;
  console.log('\n' + (results.filter((r) => r.cond !== undefined && r.header === undefined).length - fails) + ' OK, ' + fails + ' FAIL');
}

/** Прогнать veh секунд Sek с шагом кадра dtFrame, каждый кадр вызывая ctrl(t, veh) */
function drive(veh, seconds, dtFrame, ctrl) {
  const frames = Math.round(seconds / dtFrame);
  for (let i = 0; i < frames; i++) {
    if (ctrl) ctrl(i * dtFrame, veh);
    veh.advance(dtFrame);
  }
}

function quatBasis(q) {
  const fwd = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
  const right = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
  return { fwd, up, right };
}
function headingOf(q) {
  const { fwd } = quatBasis(q);
  return Math.atan2(-fwd.z, fwd.x); // нос +X при heading 0, +π/2 → нос в −Z
}
function allFinite(veh) {
  const s = veh.state;
  const nums = [s.pos.x, s.pos.y, s.pos.z, s.quat.x, s.quat.y, s.quat.z, s.quat.w,
    s.vel.x, s.vel.y, s.vel.z, s.angVel.x, s.angVel.y, s.angVel.z,
    s.speed, s.rpm, s.clutch, s.load];
  for (const w of s.wheels) nums.push(w.spinAngle, w.spinRate, w.travel, w.slip, w.load, w.steer);
  return nums.every((n) => Number.isFinite(n));
}

/* ====================== 1. Покой ====================== */

section('1. Покой в N: колёса на земле, origin y≈0, без дрейфа и дрожи');
{
  const veh = createVehicle({ spec: M52B28, ground: flatGround(), world: makeWorld([]) });
  veh.teleport(0, 0, 0, 0);
  let maxV = 0;
  drive(veh, 5, 1 / 60, (t, v) => { if (t >= 4) maxV = Math.max(maxV, Math.hypot(v.state.vel.x, v.state.vel.z)); });
  const grounded = veh.state.wheels.every((w) => w.onGround);
  ok(grounded, 'все колёса на земле', veh.state.wheels.map((w) => w.onGround ? 1 : 0).join(','));
  ok(Math.abs(veh.state.pos.y) <= 0.015, 'origin y в ±0.015 м', veh.state.pos.y.toFixed(4));
  ok(Math.hypot(veh.state.pos.x, veh.state.pos.z) < 0.02, 'дрейф < 2 см', Math.hypot(veh.state.pos.x, veh.state.pos.z).toFixed(4));
  ok(maxV < 0.01, 'дрожь за последнюю секунду < 0.01 м/с', maxV.toFixed(5));
  ok(allFinite(veh), 'все значения конечны');
}

/* ====================== 2. Детерминизм ====================== */

section('2. Детерминизм: две машины, 30 с одинаковых входов → позиции равны до 1e-9');
{
  const world = makeWorld([]);
  const script = [];
  const rnd = lcg(20240601);
  for (let k = 0; k < 60; k++) {
    script.push({
      throttle: rnd() < 0.75 ? rnd() : 0,
      brake: rnd() < 0.25 ? rnd() : 0,
      steer: (rnd() - 0.5) * 1.4,
      handbrake: rnd() < 0.1,
      shift: rnd() < 0.18 ? (rnd() < 0.5 ? 1 : -1) : 0,
    });
  }
  const run = () => {
    const veh = createVehicle({ spec: M52B28, ground: world.ground, world });
    veh.teleport(0, 0, 0, 0);
    veh.engineStart();
    for (let k = 0; k < 60; k++) {
      const seg = script[k];
      drive(veh, 0.5, 1 / 60, (t, v) => {
        v.input.throttle = seg.throttle;
        v.input.brake = seg.brake;
        v.input.steer = seg.steer;
        v.input.handbrake = seg.handbrake;
      });
      if (seg.shift) veh.shift(seg.shift);
    }
    return veh;
  };
  const a = run();
  const b = run();
  const dx = Math.max(Math.abs(a.state.pos.x - b.state.pos.x), Math.abs(a.state.pos.y - b.state.pos.y), Math.abs(a.state.pos.z - b.state.pos.z));
  ok(dx < 1e-9, 'расхождение позиций < 1e-9', dx.toExponential(2));
  ok(allFinite(a) && allFinite(b), 'все значения конечны');
}

/* ====================== 3. Независимость от частоты кадров ====================== */

section('3. Кадры 1/30, 1/240 и 0.05 → финальные позиции в 0.15 м');
{
  const world = makeWorld([]);
  const script = [];
  const rnd = lcg(777);
  for (let k = 0; k < 40; k++) {
    script.push({
      throttle: rnd() < 0.7 ? 0.65 * rnd() : 0,
      brake: rnd() < 0.2 ? rnd() : 0,
      steer: (rnd() - 0.5) * 1.0,
      handbrake: rnd() < 0.08,
      shift: rnd() < 0.15 ? 1 : 0,
    });
  }
  const run = (dtFrame) => {
    const veh = createVehicle({ spec: M52B28, ground: world.ground, world });
    veh.teleport(0, 0, 0, 0);
    veh.engineStart();
    for (let k = 0; k < 40; k++) {
      const seg = script[k];
      drive(veh, 0.5, dtFrame, (t, v) => {
        v.input.throttle = seg.throttle;
        v.input.brake = seg.brake;
        v.input.steer = seg.steer;
        v.input.handbrake = seg.handbrake;
      });
      if (seg.shift) veh.shift(seg.shift);
    }
    return veh.state.pos.clone();
  };
  const p30 = run(1 / 30);
  const p240 = run(1 / 240);
  const p50 = run(0.05);
  const d1 = p30.distanceTo(p240);
  const d2 = p50.distanceTo(p240);
  ok(d1 < 0.15, '1/30 против 1/240: < 0.15 м', d1.toFixed(4));
  ok(d2 < 0.15, '0.05 против 1/240: < 0.15 м', d2.toFixed(4));
}

/* ====================== 4. Живучесть ====================== */

section('4. 60 с псевдослучайных входов: всё конечно, без исключений');
{
  const shapes = [
    { kind: 'box', min: [12, -1, -4], max: [12.4, 3, 4] },
    { kind: 'box', min: [-8, -1, 8], max: [24, 3, 8.4] },
    { kind: 'cyl', x: -4, z: -6, y0: 0, y1: 5, r: 0.4 },
    { kind: 'seg', ax: 20, az: -10, bx: 30, bz: -6, y0: 0, y1: 4, t: 0.2 },
  ];
  const world = makeWorld(shapes);
  const veh = createVehicle({ spec: M52B28, ground: world.ground, world });
  veh.teleport(0, 0, 0, 0);
  veh.engineStart();
  veh.shift(1);
  const rnd = lcg(42);
  let finite = true, bounded = true;
  try {
    for (let i = 0; i < 60 * 60; i++) {
      const r = rnd();
      veh.input.throttle = r < 0.6 ? r / 0.6 : 0;
      veh.input.brake = r > 0.85 ? (r - 0.85) / 0.15 : 0;
      veh.input.steer = (rnd() - 0.5) * 2;
      veh.input.handbrake = rnd() < 0.08;
      if (rnd() < 0.02) veh.shift(rnd() < 0.5 ? 1 : -1);
      if (i > 0 && i % (30 * 20) === 0) { veh.engineStop(); }
      if (i > 0 && i % (30 * 20) === 30 * 5) veh.engineStart();
      veh.advance(1 / 30);
      if (i % 30 === 0) {
        if (!allFinite(veh)) { finite = false; break; }
        const s = veh.state;
        if (Math.hypot(s.vel.x, s.vel.y, s.vel.z) > 165 || Math.hypot(s.angVel.x, s.angVel.y, s.angVel.z) > 30.6) bounded = false;
      }
    }
  } catch (e) {
    finite = false;
    ok(false, 'исключение: ' + e.message);
  }
  ok(finite, 'все значения конечны весь прогон');
  ok(bounded, 'скорости в пределах clamp');
  ok(Number.isFinite(veh.state.pos.x), 'финиш: ' + veh.debugString());
  // падение в «дыру» (ground отдаёт −1e9 ниже нуля): не NaN, просто летим
  veh.teleport(0, -150, 0, 0);
  drive(veh, 2, 1 / 60, (t, v) => { v.input.throttle = 1; });
  ok(Number.isFinite(veh.state.pos.y) && veh.state.pos.y < -150 && allFinite(veh),
    'падение ниже земли без NaN', 'y = ' + veh.state.pos.y.toFixed(0));
}

/* ====================== 5. Разгон ====================== */

section('5. Разгон 0–100 км/ч: M52B28 ≈ 7.4±1.5 с, чирк колёсами, M62 быстрее M40');
{
  const run100 = (sp) => {
    const veh = createVehicle({ spec: sp, ground: flatGround(), world: makeWorld([]) });
    veh.teleport(0, 0, 0, 0);
    veh.engineStart();
    drive(veh, 0.7, 1 / 60); // прогреть до холостых
    veh.shift(1);
    let t100 = -1, maxSlip = 0, t = 0;
    for (let i = 0; i < 60 * 25; i++) {
      t += 1 / 60;
      veh.input.throttle = t100 < 0 ? 1 : 0;
      veh.input.brake = t100 >= 0 ? 1 : 0;
      if (t100 < 0 && veh.state.gear >= 1 && veh.state.gear < 5 && veh.state.rpm >= sp.redline - 60) veh.shift(1);
      if (t100 < 0) maxSlip = Math.max(maxSlip, veh.state.wheels[2].slip, veh.state.wheels[3].slip);
      veh.advance(1 / 60);
      if (t100 < 0 && veh.state.speed >= 27.78) t100 = t;
      if (t100 >= 0 && veh.state.speed < 0.05) return { t100, maxSlip, dist: veh.state.pos.x - veh.state.pos.x };
    }
    return { t100, maxSlip, dist: -1 };
  };
  const a = run100(M52B28);
  ok(a.t100 > 5.9 && a.t100 < 8.9, 'M52B28 0–100 в 7.4±1.5 с', a.t100.toFixed(2) + ' с');
  ok(a.maxSlip > 0.1, 'буксование задних на старте (slip > 0.1)', a.maxSlip.toFixed(2));
  const fast = run100(M62B44);
  const slow = run100(M40B18);
  ok(fast.t100 > 0 && slow.t100 > 0 && fast.t100 + 0.5 < slow.t100,
    'M62B44 ощутимо быстрее M40B18', fast.t100.toFixed(2) + ' vs ' + slow.t100.toFixed(2) + ' с');
}

/* ====================== 6. Торможение ====================== */

section('6. 100–0 км/ч полным педалем по асфальту: 36–46 м');
{
  const veh = createVehicle({ spec: M52B28, ground: flatGround(), world: makeWorld([]) });
  veh.teleport(0, 0, 0, 0);
  veh.engineStart();
  veh.shift(1);
  let xBrake = 0, t100 = -1;
  for (let i = 0; i < 60 * 25; i++) {
    veh.input.throttle = t100 < 0 ? 1 : 0;
    veh.input.brake = t100 >= 0 ? 1 : 0;
    if (t100 < 0 && veh.state.gear >= 1 && veh.state.gear < 5 && veh.state.rpm >= M52B28.redline - 60) veh.shift(1);
    veh.advance(1 / 60);
    if (t100 < 0 && veh.state.speed >= 27.79) { t100 = i; xBrake = veh.state.pos.x; }
    if (t100 >= 0 && veh.state.speed < 0.05) break;
  }
  const dist = veh.state.pos.x - xBrake;
  ok(dist > 36 && dist < 46, 'тормозной путь 100–0 в 36–46 м', dist.toFixed(1) + ' м');
  ok(allFinite(veh), 'все значения конечны');
}

/* ====================== 7. Поворот ====================== */

section('7. 50 км/ч, левый поворот: рыскание > 0, крен вправо, перенос веса вперёд');
{
  const veh = createVehicle({ spec: M52B28, ground: flatGround(), world: makeWorld([]) });
  veh.teleport(0, 0, 0, 0);
  veh.engineStart();
  veh.shift(1);
  drive(veh, 3.2, 1 / 60, (t, v) => { v.input.throttle = 1; if (v.state.rpm >= M52B28.redline - 60 && v.state.gear < 3) v.shift(1); });
  let h0 = 0, yaw = 0, roll = 0, transfer = 0, n = 0;
  drive(veh, 3.5, 1 / 60, (t, v) => {
    v.input.throttle = 0.18;
    v.input.steer = 0.17;
    if (t >= 0.5) {
      const { right } = quatBasis(v.state.quat);
      // крен наружу левого поворота = правый борт вниз: ось right наклонена к земле
      roll += right.y;
      yaw += v.state.angVel.y;
      const load = v.state.wheels.map((w) => w.load);
      transfer += (load[1] - load[0]) - (load[3] - load[2]);
      n++;
    }
    if (t < 0.01) h0 = headingOf(v.state.quat);
  });
  const h1 = headingOf(veh.state.quat);
  ok(yaw / n > 0.15, 'рыскание влево (yaw rate > 0)', (yaw / n).toFixed(3) + ' рад/с');
  ok(h1 > h0 + 0.2, 'курс вырос (поворачивает влево)', ((h1 - h0) * 180 / Math.PI).toFixed(1) + '°');
  ok(roll / n < -0.005, 'крен наружу поворота (вправо)', (roll / n * 180 / Math.PI).toFixed(2) + '°');
  ok(transfer / n > 30, 'перенос веса: передняя колея нагружена сильнее', (transfer / n).toFixed(0) + ' Н');
  ok(allFinite(veh), 'все значения конечны');
}

/* ====================== 8. Ручник ====================== */

section('8. Разворот ручником: 60 км/ч, влево + ручник → занос > 20°, рыскание ×1.5');
{
  const run = (handbrake) => {
    const veh = createVehicle({ spec: M52B28, ground: flatGround(), world: makeWorld([]) });
    veh.teleport(0, 0, 0, 0);
    veh.engineStart();
    veh.shift(1);
    drive(veh, 2.0, 1 / 60, (t, v) => { v.input.throttle = 1; if (v.state.rpm >= M52B28.redline - 60 && v.state.gear < 3) v.shift(1); });
    let maxYaw = 0, maxBeta = 0;
    drive(veh, 2.5, 1 / 60, (t, v) => {
      v.input.throttle = 0.6;
      v.input.steer = 0.35;
      v.input.handbrake = handbrake;
      const { fwd, right } = quatBasis(v.state.quat);
      const sp = v.state.vel.length();
      const beta = sp > 1 ? Math.asin(THREE.MathUtils.clamp(v.state.vel.dot(right) / sp, -1, 1)) : 0;
      maxYaw = Math.max(maxYaw, Math.abs(v.state.angVel.y));
      maxBeta = Math.max(maxBeta, Math.abs(beta));
    });
    return { maxYaw, maxBeta, veh };
  };
  const base = run(false);
  const hb = run(true);
  ok(hb.maxBeta > 20 * Math.PI / 180, 'угол заноса > 20°', (hb.maxBeta * 180 / Math.PI).toFixed(1) + '°');
  ok(hb.maxYaw > 1.5 * base.maxYaw, 'рыскание с ручником > 1.5× без', hb.maxYaw.toFixed(2) + ' vs ' + base.maxYaw.toFixed(2) + ' рад/с');
  ok(allFinite(base.veh) && allFinite(hb.veh), 'значения конечны');
}

/* ====================== 9. Стена ====================== */

section('9. Удар в стену 0.4 м на ~150 км/ч и скольжение вдоль стены');
{
  // — лоб в стену
  const wall = { kind: 'box', min: [349.6, -1, -6], max: [350, 4, 6] };
  const veh = createVehicle({ spec: M52B28, ground: flatGround(), world: makeWorld([wall]) });
  veh.teleport(0, 0, 0, 0);
  veh.engineStart();
  veh.shift(1);
  let maxImpact = 0, maxX = -1e9;
  const events = [];
  for (let i = 0; i < 60 * 20; i++) {
    veh.input.throttle = veh.state.pos.x < 330 ? 1 : 1;
    veh.input.brake = 0;
    if (veh.state.gear >= 1 && veh.state.gear < 5 && veh.state.rpm >= M52B28.redline - 60) veh.shift(1);
    veh.advance(1 / 60);
    maxX = Math.max(maxX, veh.state.pos.x);
    if (veh.state.pos.x > 348) break;
  }
  // события удара собираем вторым прогоном с onEvent
  const veh2 = createVehicle({
    spec: M52B28, ground: flatGround(), world: makeWorld([wall]),
    onEvent(type, data) { if (type === 'impact') events.push(data.speed); },
  });
  veh2.teleport(0, 0, 0, 0);
  veh2.engineStart();
  veh2.shift(1);
  for (let i = 0; i < 60 * 20; i++) {
    veh2.input.throttle = 1;
    if (veh2.state.gear >= 1 && veh2.state.gear < 5 && veh2.state.rpm >= M52B28.redline - 60) veh2.shift(1);
    veh2.advance(1 / 60);
    if (events.length && veh2.state.speed < 2) break;
  }
  maxImpact = events.length ? Math.max(...events) : 0;
  ok(maxImpact > 20, 'событие impact с Δv > 20 м/с', maxImpact.toFixed(1) + ' м/с');
  ok(maxX < 349.4, 'нос не пересёк ближнюю плоскость стены', maxX.toFixed(2));
  ok(allFinite(veh2), 'после удара всё конечно: ' + veh2.debugString());

  // — скольжение вдоль длинной стены на ~60 км/ч
  const scrape = { kind: 'box', min: [-20, -1, 5], max: [400, 4, 5.4] };
  const veh3 = createVehicle({ spec: M52B28, ground: flatGround(), world: makeWorld([scrape]) });
  veh3.teleport(0, 0, 0, 0);
  veh3.engineStart();
  veh3.shift(1);
  drive(veh3, 3.4, 1 / 60, (t, v) => { v.input.throttle = 1; if (v.state.rpm >= M52B28.redline - 60 && v.state.gear < 3) v.shift(1); });
  const v0 = veh3.state.speed;
  let stable = true;
  drive(veh3, 8, 1 / 60, (t, v) => {
    v.input.throttle = v.state.speed < 16 ? 0.5 : 0.15;
    v.input.steer = v.state.pos.z > 3.9 ? -0.02 : -0.09;
    if (Math.hypot(v.state.angVel.x, v.state.angVel.y, v.state.angVel.z) > 6) stable = false;
  });
  const vEnd = veh3.state.speed;
  const hEnd = Math.abs(headingOf(veh3.state.quat));
  ok(stable && allFinite(veh3), 'скольжение стабильно, всё конечно');
  ok(vEnd > 0.55 * v0, 'сохранил большую часть скорости', (v0 * 3.6).toFixed(0) + '→' + (vEnd * 3.6).toFixed(0) + ' км/ч');
  ok(hEnd < 0.35, 'в конце идёт почти параллельно стене', (hEnd * 180 / Math.PI).toFixed(1) + '°');
  ok(veh3.state.pos.z < 4.95, 'не пересёк стену', veh3.state.pos.z.toFixed(2));
}

/* ====================== 10. Уклон ====================== */

section('10. Уклон 10°: с ручником стоит (< 0.5 м), без — катится');
{
  const world = makeWorld([], slopeGround());
  const a = createVehicle({ spec: M52B28, ground: world.ground, world });
  a.teleport(0, 0, 0, 0);
  drive(a, 10, 1 / 60, (t, v) => { v.input.handbrake = true; });
  ok(Math.abs(a.state.pos.x) < 0.5, 'с ручником на уклоне: дрейф < 0.5 м', a.state.pos.x.toFixed(3) + ' м');
  ok(allFinite(a), 'конечно');

  const b = createVehicle({ spec: M52B28, ground: world.ground, world });
  b.teleport(0, 0, 0, 0);
  drive(b, 6, 1 / 60, () => {});
  ok(b.state.pos.x < -2, 'без ручника катится вниз', b.state.pos.x.toFixed(1) + ' м');
}

/* ====================== 11. Бордюр ====================== */

section('11. Бордюр 12 см на 30 км/ч: без переворота, всё конечно, толчок ограничен');
{
  const world = makeWorld([], curbGround());
  const veh = createVehicle({ spec: M52B28, ground: world.ground, world });
  const events = [];
  const vehE = createVehicle({
    spec: M52B28, ground: world.ground, world,
    onEvent(type) { events.push(type); },
  });
  vehE.teleport(0, 0, 0, 0);
  vehE.engineStart();
  vehE.shift(1);
  let minUpY = 1, maxAirEpisode = 0, airT = 0, wasAir = false, epT = 0;
  drive(vehE, 5, 1 / 60, (t, v) => {
    v.input.throttle = v.state.pos.x < 12 ? 1 : 0.3;
    if (v.state.rpm >= M52B28.redline - 60 && v.state.gear < 3) v.shift(1);
    const { up } = quatBasis(v.state.quat);
    minUpY = Math.min(minUpY, up.y);
    if (v.state.airborne) { airT += 1 / 60; epT += 1 / 60; wasAir = true; }
    else if (epT > 0) { maxAirEpisode = Math.max(maxAirEpisode, epT); epT = 0; }
  });
  if (epT > 0) maxAirEpisode = Math.max(maxAirEpisode, epT);
  ok(minUpY > 0.5, 'не перевернулась (min up·Y > 0.5)', minUpY.toFixed(3));
  ok(maxAirEpisode < 0.3, 'потеря контакта короче 0.3 с (эпизод)', maxAirEpisode.toFixed(2) + ' с');
  ok(wasAir || events.includes('bump') || events.includes('impact'), 'колёса теряли контакт или событие толчка', 'air=' + wasAir + ' events=' + events.join(','));
  ok(allFinite(vehE), 'все значения конечны');
  // и второй экземпляр без событий едет так же стабильно
  veh.teleport(0, 0, 0, 0);
  drive(veh, 5, 1 / 60, (t, v) => { v.input.throttle = v.state.pos.x < 12 ? 1 : 0.3; });
  ok(allFinite(veh), 'значения конечны (без onEvent)');
}

/* ====================== 12. Двигатель ====================== */

section('12. Двигатель: холостые ±60, отсечка, stall и restart');
{
  const world = makeWorld([]);
  const events = [];
  const veh = createVehicle({
    spec: M52B28, ground: world.ground, world,
    onEvent(type, data) { events.push({ type, data }); },
  });
  veh.teleport(0, 0, 0, 0);
  veh.engineStart();
  drive(veh, 3, 1 / 60);
  let maxDev = 0;
  drive(veh, 1.5, 1 / 60, (t, v) => { maxDev = Math.max(maxDev, Math.abs(v.state.rpm - M52B28.idle)); });
  ok(maxDev <= 60, 'холостые в ±60 об/мин', 'макс. отклонение ' + maxDev.toFixed(1));

  // отсечка в N под полным газом
  drive(veh, 3, 1 / 60, (t, v) => { v.input.throttle = 1; });
  let rpmMin = 1e9, rpmMax = -1e9;
  drive(veh, 2, 1 / 60, (t, v) => {
    v.input.throttle = 1;
    rpmMin = Math.min(rpmMin, v.state.rpm);
    rpmMax = Math.max(rpmMax, v.state.rpm);
  });
  ok(rpmMax <= M52B28.redline + 250 && rpmMin >= M52B28.redline - 250,
    'отсечка держит redline ±250', rpmMin.toFixed(0) + '…' + rpmMax.toFixed(0));

  // stall: трогаемся на 3-й под газом — мотор захлёбывается
  events.length = 0;
  veh.engineStop();
  drive(veh, 1, 1 / 60);
  veh.engineStart();
  drive(veh, 1, 1 / 60);
  veh.shift(1); veh.shift(1); veh.shift(1); // N → 3
  drive(veh, 4, 1 / 60, (t, v) => { v.input.throttle = 1; });
  const stalled = events.some((e) => e.type === 'stall');
  ok(stalled, 'событие stall при трогании на 3-й под газом', 'v = ' + (veh.state.speed * 3.6).toFixed(0) + ' км/ч');
  ok(!veh.engineOn && veh.state.stalled, 'мотор заглох (engineOn = false)');
  veh.input.throttle = 0; veh.input.brake = 0; // водитель отпустил газ и заводит
  drive(veh, 1.5, 1 / 60);
  veh.engineStart();
  drive(veh, 2.5, 1 / 60);
  let dev = 0;
  drive(veh, 1, 1 / 60, (t, v) => { dev = Math.max(dev, Math.abs(v.state.rpm - M52B28.idle)); });
  ok(veh.engineOn && dev <= 120, 'после engineStart снова держит холостые', dev.toFixed(0));

  // торможение в передаче без газа до полной остановки — не глохнет (водитель выжал сцепление)
  events.length = 0;
  veh.shift(-1); veh.shift(-1); // 3 → 1
  drive(veh, 7, 1 / 60, (t, v) => { v.input.throttle = 1; v.input.brake = 0; });
  veh.shift(1); // → 2
  const vBeforeStop = veh.state.speed;
  drive(veh, 9, 1 / 60, (t, v) => { v.input.throttle = 0; v.input.brake = 1; });
  ok(!events.some((e) => e.type === 'stall') && veh.engineOn, 'торможение на 2-й без газа до остановки — мотор жив', 'с ' + (vBeforeStop * 3.6).toFixed(0) + ' км/ч до ' + (veh.state.speed * 3.6).toFixed(1) + ' км/ч');
  ok(Math.abs(veh.state.rpm - M52B28.idle) < 150, 'на месте в передаче держит холостые', veh.state.rpm.toFixed(0));
  ok(allFinite(veh), 'все значения конечны');
}

/* ====================== 13. API-контракт ====================== */

section('13. API: шаг, телепорт, интерполяция позы');
{
  ok(VEHICLE_STEP === 1 / 240, 'VEHICLE_STEP = 1/240', VEHICLE_STEP.toString());
  const veh = createVehicle({ spec: M52B28, ground: flatGround(), world: makeWorld([]) });
  ok(typeof veh.advance === 'function' && typeof veh.shift === 'function'
    && typeof veh.teleport === 'function' && typeof veh.engineStart === 'function'
    && typeof veh.engineStop === 'function' && typeof veh.debugString === 'function',
    'методы veh на месте');
  ok(veh.engineOn === false, 'сразу после создания мотор заглушён');
  veh.teleport(5, 0, -3, Math.PI / 2);
  ok(Math.abs(veh.state.pos.x - 5) < 1e-9 && Math.abs(veh.state.pos.z - (-3)) < 1e-9,
    'teleport ставит точную позу', veh.state.pos.x.toFixed(1) + ', ' + veh.state.pos.z.toFixed(1));
  const { fwd } = quatBasis(veh.state.quat);
  ok(Math.abs(fwd.z + 1) < 1e-6 && Math.abs(fwd.x) < 1e-6, 'heading +π/2 → нос в −Z');
  const before = veh.state.pos.clone();
  veh.advance(1 / 240);
  const moved = veh.state.pos.distanceTo(before);
  ok(moved < 0.05, 'первый шаг после teleport не подбрасывает машину', moved.toFixed(4));
  ok(veh.state.wheels.every((w) => w.travel > 0 && w.travel < VEHICLE_TUNING.susTravel),
    'ходы подвески в разумных пределах');
  veh.shift(1);
  ok(veh.state.gear === 1, 'shift(+1) из N даёт 1-ю');
  veh.shift(-1); veh.shift(-1);
  ok(veh.state.gear === -1, 'последовательность вниз до R');
  veh.shift(-1);
  ok(veh.state.gear === -1, 'ниже R не уходит');
  // teleport среди движения: heading считается от мировой вертикали, не от кузова
  veh.engineStart();
  drive(veh, 1.5, 1 / 60, (t, v) => { v.input.throttle = 1; v.input.steer = 0.4; });
  veh.teleport(10, 0, 10, Math.PI);
  const { fwd: f2 } = quatBasis(veh.state.quat);
  ok(Math.abs(f2.x + 1) < 1e-6 && Math.abs(f2.z) < 1e-6,
    'teleport на ходу ставит точный heading (нос −X при π)');
}

printTable();
