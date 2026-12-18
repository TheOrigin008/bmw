// Репро: масляный наряд в node
import * as THREE from 'three';
import { createService } from '../js/service.js';
import { makeStubCar, makeStubGarage, makeStubEngine } from './_stubs.js';

const noop = () => {};
const uiStub = new Proxy({}, { get: (t, k) => noop });
const audioStub = new Proxy({}, { get: (t, k) => (k === 'flow' ? () => ({ stop() {} }) : noop) });
const car = makeStubCar();
car.bay.radiatorPorts = { top: new THREE.Vector3(1.96, 0.74, -0.30), bottom: new THREE.Vector3(1.96, 0.46, 0.22) };
const garage = makeStubGarage(new THREE.Scene());
const done = [];
const service = createService({
  scene: new THREE.Scene(), car, garage, ui: uiStub, audio: audioStub, camera: new THREE.PerspectiveCamera(),
  shop: () => ({ oil: { brand: 'ЛУКОЙЛ', label: '5W-40', color: '#2456a8', price: 800 }, coolant: { brand: 'COOLANT', label: 'G12', color: '#c0281f', price: 480 } }),
  onDone: (r) => done.push(r),
});
const rig = makeStubEngine();
car.bay.mount.add(rig.group);
service.setEngine(rig);
service.start(0, 'oil');

let now = performance.now();
const tick = (ms = 300) => { now += ms; garage.api.update(ms / 1000); service.update(ms / 1000, now); };
const ACT = { hood_open: 'hood', hood_close: 'hood', cap_off: 'oilCap', cap_on: 'oilCap', lift: 'liftUp', lower: 'liftDown', pan: 'pan', pan_away: 'pan', drain: 'drainPlug', bolt_on: 'drainPlug', filter_off: 'oilFilter', filter_on: 'newFilter', take_can: 'canister', stick: 'dipstick' };
const fails = [];
let lastId = '';
const seen = [];
for (let i = 0; i < 600; i++) {
  const id = service.stepId;
  if (id !== lastId) { seen.push(`${id}@${(now - performance.now() + performance.now() === now ? '' : '')}${i}`); lastId = id; }
  if (id === 'wait') { tick(7500); continue; }
  if ((id === 'pour') && !service.busy) { service.press(); tick(600); service.release(); tick(50); continue; }
  if (!service.busy) { if (!service.click({ action: ACT[id] || 'current' })) fails.push('отказ на ' + id); }
  tick(300);
  if (service.done) break;
}
console.log('шаги:', seen.join(' -> '));
// точечная диагностика застрявшего шага
{
  const before = service.busy;
  const acts = ['hood', 'oilCap', 'liftUp', 'liftDown', 'pan', 'drainPlug', 'oilFilter', 'newFilter', 'canister', 'dipstick', 'current'];
  const res = acts.map((a) => a + '=' + (service.busy ? '(busy)' : String(service.click({ action: a }))));
  console.log('диагностика до:', before, res.join(' '));
  for (let i = 0; i < 10; i++) tick(300);
  console.log('после тиков: busy=', service.busy, 'step=', service.stepId, 'liftH=', garage.api.liftH.toFixed(3));
}
console.log('liftH:', garage.api.liftH.toFixed(3), 'busy:', service.busy, 'step:', service.stepId);
console.log('fails:', fails.length ? fails.join(';') : 'нет');
console.log('итог: done=', service.done, 'full(rig.oilFilled)=', rig.oilFilled, 'fluids=', service.fluids, 'onDone=', done.length ? { time: +done[0].time.toFixed(1), fluids: done[0].fluids, jobKind: done[0].jobKind } : null);
