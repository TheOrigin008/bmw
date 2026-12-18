// Смоук-тест режима езды на симуляторе js/vehicle.js (без браузера):
// enter → облёт → стартер → разгон задним приводом сквозь открывшиеся ворота →
// торможение с глохнущим мотором → перезапуск → телепорт на дорогу (R) → паркинг (G) → exit.
// Передаём БЕЗ ground/statics/roads/music — работают запасные пути driving.js.
// Запуск: node --import ./tests/three-imports.mjs tests/smoke-driving.mjs
import * as THREE from 'three';
import { createDriving } from '../js/driving.js';
import { STUB_ENGINES } from './_stubs.js';

let fail = 0;
function ok(cond, msg) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' ' + msg);
  if (!cond) fail = 1;
}
const finite = (v) => Number.isFinite(v);
const near = (v, target, eps) => Math.abs(v - target) <= eps;

/* ---------- минимальные DOM-заглушки (driving.js трогает window/document) ---------- */
const winListeners = new Map();
globalThis.window = {
  addEventListener(type, fn) { if (!winListeners.has(type)) winListeners.set(type, []); winListeners.get(type).push(fn); },
  removeEventListener(type, fn) { const a = winListeners.get(type); if (a) { const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); } },
};
function domEl() {
  return {
    style: {}, textContent: '', innerHTML: '',
    appendChild(c) { return c; }, remove() {}, querySelector() { return domEl(); },
  };
}
globalThis.document = { createElement: () => domEl(), body: domEl() };
const canvasListeners = new Map();
const canvas = {
  style: {}, clientWidth: 1280, clientHeight: 720,
  addEventListener(type, fn) { if (!canvasListeners.has(type)) canvasListeners.set(type, []); canvasListeners.get(type).push(fn); },
  removeEventListener(type, fn) { const a = canvasListeners.get(type); if (a) { const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); } },
};
function key(code, down = true) {
  const ev = { code, repeat: false, prevented: false, preventDefault() { this.prevented = true; } };
  for (const fn of winListeners.get(down ? 'keydown' : 'keyup') || []) fn(ev);
  return ev;
}

/* ---------- заглушки машины, гаража, звука ---------- */
function makeCar() {
  const group = new THREE.Group();
  const calls = { setSteer: 0, setSteeringWheel: 0, spinWheel: [], setTravel: [], gauges: null, brake: null, reverse: null, lights: null };
  const api = {
    setSteer(l, r) { calls.setSteer++; void r; },
    setSteeringWheel() { calls.setSteeringWheel++; },
    spin() {},
    spinWheel(i, d) { calls.spinWheel.push(d); },
    setTravel(i, dy) { calls.setTravel.push(dy); },
    setGauges(kmh, rpm) { calls.gauges = [kmh, rpm]; },
    setLights(on) { calls.lights = on; },
    setBrake(on) { calls.brake = on; },
    setReverse(on) { calls.reverse = on; },
    setDoor() {},
    update() {},
  };
  return { group, api, driverEye: new THREE.Vector3(0.02, 1.14, -0.37), calls };
}
const audioN = { engineStart: 0, engineStop: 0, engineUpdate: 0, starter: 0, thunk: 0, clunk: 0, ding: 0, driveStop: 0 };
const audio = {
  engine: { start: () => audioN.engineStart++, stop: () => audioN.engineStop++, update: () => audioN.engineUpdate++ },
  drive: { update() {}, stop: () => audioN.driveStop++ },
  starter: () => audioN.starter++,
  thunk: () => audioN.thunk++,
  clunk: () => audioN.clunk++,
  click() {}, ding: () => audioN.ding++, blip() {}, curbHit() {}, gearLash() {},
};
const garage = {
  api: {
    doorT: 0,
    setDoor(t) { this.doorT = t; },
  },
};

/* ---------- запуск режима (без ground/statics/roads/music) ---------- */
const car = makeCar();
const events = [];
const camera = new THREE.PerspectiveCamera(60, 1.6, 0.05, 1500);
camera.position.set(8, 3.2, 7);
const driving = createDriving({
  scene: new THREE.Scene(), camera, renderer: { domElement: canvas },
  car, garage, audio,
  onEvent: (type) => events.push(type),
});
const spec = STUB_ENGINES[0];
const STEP = 1 / 60;
function run(sec) {
  const n = Math.round(sec / STEP);
  for (let i = 0; i < n; i++) driving.update(STEP);
}
const vs = () => driving.state.veh.state;
const maxSpeed = { v: 0 };
function trackSpeed() { if (vs().speed > maxSpeed.v) maxSpeed.v = vs().speed; }
function noNaN(tag) {
  const s = vs();
  const q = s.quat;
  ok(finite(s.pos.x) && finite(s.pos.y) && finite(s.pos.z)
    && finite(q.x) && finite(q.y) && finite(q.z) && finite(q.w)
    && finite(s.rpm) && s.wheels.every((w) => finite(w.travel) && finite(w.spinRate)),
    'нет NaN в позе/кватернионе/оборотах/колёсах (' + tag + ')');
}

driving.enter({ spec, rig: car });
ok(driving.active, 'active после enter');
ok(driving.state.veh && driving.state.camMode === 0 && driving.state.gear === 0, 'state: veh создан, салон, N');
run(2.0);
ok(driving.state.phase === 'inside', 'облёт камеры дошёл до салона (phase=' + driving.state.phase + ')');
ok(near(vs().pos.y, 0, 0.05) && Math.abs(vs().pos.x) < 0.05, 'машина осела на подвеске у (0, 0)');
noNaN('после облёта');

// до запуска газ не работает, тормоз удержан — машина не катится
key('KeyW');
run(0.5);
key('KeyW', false);
ok(Math.abs(vs().speed) < 0.01, 'без мотора газ игнорируется, тормоз держит');
const evSpace = key('Space');
ok(evSpace.prevented, 'preventDefault на Space');
const evS = key('KeyS');
ok(evS.prevented, 'preventDefault на S (не пролезает Ctrl+S)');
key('KeyS', false);
key('Space', false);
const evUp = key('ArrowUp');
ok(evUp.prevented, 'preventDefault на ArrowUp');
key('ArrowUp', false);

// E: стартер → двигатель
key('KeyE');
run(2.8);
ok(driving.state.engineOn && driving.state.phase === 'drive', 'мотор завёлся (E → engineOn)');
ok(events.includes('engine-on'), "событие 'engine-on' ушло в main");
ok(audioN.engineStart === 1 && audioN.starter === 1 && audioN.ding >= 1, 'звук: стартер, engine.start, ding');
ok(garage.api.doorT === 1, 'ворота гаража открыты после запуска');
ok(vs().rpm > 500 && vs().rpm < 1400, 'холостые в норме (' + Math.round(vs().rpm) + ' об/мин)');
noNaN('после запуска');

// переключение передач: N → 1 → N → 1 (после кадра state.gear уже свежий)
key('ShiftLeft');
run(STEP);
ok(driving.state.gear === 1, 'Shift — вверх, включена 1-я (gear=' + driving.state.gear + ')');
key('ShiftLeft', false);
key('ControlLeft');
run(STEP);
ok(driving.state.gear === 0, 'Ctrl — вниз, вернулись в N');
key('ControlLeft', false);
key('ShiftLeft');
run(STEP);
ok(driving.state.gear === 1, 'снова 1-я для разгона');
key('ShiftLeft', false);

// разгон: W на 10 с — задний привод должен прокатить машину сквозь открывшиеся ворота
key('KeyW');
run(10);
key('KeyW', false);
trackSpeed();
const x = vs().pos.x;
ok(x > 4, 'машина проехала вперёд и выкатилась за ворота (x=' + x.toFixed(2) + ' м, ворота на 3.0)');
ok(maxSpeed.v > 3, 'скорость набрана (' + maxSpeed.v.toFixed(1) + ' м/с)');
ok(car.calls.spinWheel.length > 0 && car.calls.spinWheel.some((d) => Math.abs(d) > 1e-5), 'колёса крутятся (spinWheel)');
ok(car.calls.setSteer > 0 && car.calls.gauges !== null, 'руль и приборы обновляются');
ok(Math.abs(driving.state.veh.input.steer) < 0.05, 'руль самовозвратился после отпускания');
ok(audioN.engineUpdate > 100, 'audio.engine.update крутится каждый кадр');
noNaN('после разгона');

// торможение в передаче без газа: водитель сам выжал сцепление — мотор не глохнет
key('Space');
key('KeyS');
run(8);
key('KeyS', false);
key('Space', false);
trackSpeed();
ok(Math.abs(vs().speed) < 0.5, 'машина заторможена (v=' + vs().speed.toFixed(2) + ' м/с)');
ok(driving.state.engineOn && !driving.state.stalled, 'торможение в передаче без газа — мотор жив');
noNaN('после торможения');

// а тронуться на 3-й под газом — заглохнет (без ABS и защиты от глохновения на высших передачах)
for (let i = 0; i < 2; i++) { key('ShiftLeft'); run(STEP); key('ShiftLeft', false); }
ok(driving.state.gear === 3, 'включили 3-ю на месте');
const stopsBefore = audioN.engineStop;
key('KeyW');
run(4);
key('KeyW', false);
ok(!driving.state.engineOn && driving.state.stalled, 'трогание на 3-й под газом — мотор заглох');
ok(audioN.engineStop > stopsBefore, "событие 'stall' от симулятора дошло до звука (engine.stop)");
noNaN('после глохновения');
run(1.5);

// E после глохновения — перезапуск
key('KeyE');
run(2.5);
ok(driving.state.engineOn && !driving.state.stalled, 'перезапуск после глохновения работает');

// камера по кругу и обратно в салон
key('KeyC'); key('KeyC', false);
ok(driving.state.camMode === 1, 'C — капот');
key('KeyC'); key('KeyC', false);
ok(driving.state.camMode === 2, 'C — сзади');
key('KeyC'); key('KeyC', false);
ok(driving.state.camMode === 0, 'C — снова салон');
run(0.5);

// свободный обзор: RMB down → движение → камера повернулась; RMB up → плавный возврат
const canvasEvt = (type, ev) => { for (const fn of canvasListeners.get(type) || []) fn(ev); };
canvasEvt('pointerdown', { button: 2, clientX: 600, clientY: 350, preventDefault() {} });
canvasEvt('pointermove', { clientX: 740, clientY: 310, preventDefault() {} });
canvasEvt('pointermove', { clientX: 880, clientY: 270, preventDefault() {} });
run(0.12);
ok(driving.state.lookYaw < -0.5, 'RMB-движение вращает камеру (yaw=' + driving.state.lookYaw.toFixed(2) + ')');
// pointerup driving.js слушает на window (в браузере событие всплывает от канвы);
// в стенде всплытия нет — шлём прямо туда
for (const fn of winListeners.get('pointerup') || []) fn({ button: 2, clientX: 880, clientY: 270, preventDefault() {} });
run(2.5);
ok(Math.abs(driving.state.lookYaw) < 0.01 && Math.abs(driving.state.lookPitch) < 0.01, 'после отпускания обзор вернулся в центр');
const evCtx = { prevented: false, preventDefault() { this.prevented = true; } };
canvasEvt('contextmenu', evCtx);
ok(evCtx.prevented, 'contextmenu на канве подавлен');

// R: телепорт (дорог нет на запасном пути → перед воротами, носом к гаражу)
key('KeyR'); key('KeyR', false);
run(0.3);
ok(near(vs().pos.x, 6, 0.05) && near(vs().pos.z, 0, 0.05), 'R — машина перед воротами (6, 0)');
ok(Math.abs(vs().speed) < 0.01, 'R — скорости обнулены');
ok(driving.state.engineOn, 'R — состояние мотора сохранено');
noNaN('после R');

// G: паркинг — только в боксе и на месте; сначала далеко — не сработает
key('KeyG'); key('KeyG', false);
run(0.2);
ok(!events.includes('parked'), 'G вне бокса не паркует');
driving.state.veh.teleport(0, 0, 0, 0); // вернули машину в бокс (как driver бы)
run(0.3);
key('KeyG'); key('KeyG', false);
run(0.2);
ok(events.includes('parked'), 'G в боксе — событие parked');
ok(!driving.state.engineOn, 'мотор заглушён на паркинге');

// M — карта (событие в main)
key('KeyM'); key('KeyM', false);
ok(events.includes('minimap'), "событие 'minimap' ушло в main");

// exit — чисто
driving.exit();
ok(!driving.active, 'exit — active=false');
ok(events.includes('engine-off'), "событие 'engine-off'");
ok(audioN.driveStop === 1 && audioN.engineStop >= 1, 'звуки остановлены (engine.stop, drive.stop)');
ok((winListeners.get('keydown') || []).length === 0 && (winListeners.get('keyup') || []).length === 0, 'слушатели клавиш сняты');
ok((canvasListeners.get('pointerdown') || []).length === 0, 'слушатели мыши сняты');
run(0.2); // update после exit — должен молчать
noNaN('в конце');

console.log(fail ? '\nЕСТЬ ПРОВАЛЫ' : '\nсмоук пройден');
process.exit(fail ? 1 : 0);
