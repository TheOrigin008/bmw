// Репро: антифризный наряд в node — ищем застревание на «закрой краник»
import * as THREE from 'three';
import { createService } from '../js/service.js';
import { makeStubCar, makeStubGarage, makeStubEngine } from './_stubs.js';

const uiStub = new Proxy({}, { get: (t, k) => (typeof k === 'string' && !k.startsWith('get') ? (...a) => {} : undefined) });
const audioStub = new Proxy({}, { get: (t, k) => (k === 'flow' ? () => ({ stop() {} }) : () => {}) });
const car = makeStubCar();
car.bay.radiatorPorts = { top: new THREE.Vector3(1.96, 0.74, -0.30), bottom: new THREE.Vector3(1.96, 0.46, 0.22) };
const garage = makeStubGarage(new THREE.Scene());
const camera = new THREE.PerspectiveCamera();
const done = [];
const service = createService({
  scene: new THREE.Scene(), car, garage, ui: uiStub, audio: audioStub, camera,
  shop: () => ({ oil: { brand: 'T', label: '5W-40', color: '#b98f1e', price: 1000 }, coolant: { brand: 'COOLANT', label: 'G12', color: '#c0281f', price: 480 }, includeCoolant: true }),
  onDone: (r) => done.push(r),
});
const rig = makeStubEngine();
car.bay.mount.add(rig.group);
service.setEngine(rig);
service.start(0, 'cool');

let now = performance.now();
const tick = (ms = 100) => { now += ms; service.update(ms / 1000, now); };
const ACT = { hood_open: 'hood', hood_close: 'hood', rad_cap_off: 'radCap', rad_cap_on: 'radCap', pan2: 'pan', cool_drain: 'radDrain', cool_close: 'radDrain', cool_take: 'coolant', cool_pour: 'coolant', cap_off: 'oilCap', cap_on: 'oilCap', lift: 'liftUp', lower: 'liftDown', pan: 'pan', drain: 'drainPlug', bolt_on: 'drainPlug', filter_off: 'oilFilter', filter_on: 'newFilter', take_can: 'canister', stick: 'dipstick' };
const clickStep = () => service.click({ action: ACT[service.stepId] || 'current' });

const log = [];
for (let i = 0; i < 400; i++) {
  const id = service.stepId;
  if (id === 'cool_wait' || id === 'wait') { tick(7000); continue; }
  if ((id === 'pour' || id === 'cool_pour') && !service.busy) { service.press(); tick(600); service.release(); tick(50); continue; }
  if (!service.busy) {
    const r = clickStep();
    if (!r) log.push(`КЛИК ОТКЛОНЁН на ${id} (busy=${service.busy})`);
  }
  tick(300);
  if (service.done) break;
}
console.log('шаги:', service.stepIds.join(','));
console.log('лог:', log.join(' | ') || '(без отказов)');
console.log('итог: done=', service.done, 'fluids=', service.fluids, 'onDone=', JSON.stringify(done));
