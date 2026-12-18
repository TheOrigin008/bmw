// Репро: наряды «КПП» (gear) и «Фильтры» (filters) в node
import * as THREE from 'three';
import { createService } from '../js/service.js';
import { makeStubCar, makeStubGarage, makeStubEngine } from './_stubs.js';

const noop = () => {};
const uiStub = new Proxy({}, { get: (t, k) => noop });
const audioStub = new Proxy({}, { get: (t, k) => (k === 'flow' ? () => ({ stop() {} }) : noop) });

function makeRig(withAirbox) {
  const rig = makeStubEngine();
  if (withAirbox) {
    const ab = new THREE.Group(); ab.name = 'airbox';
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.14, 0.2), new THREE.MeshStandardMaterial());
    b.position.set(0, 0.32, -0.2); ab.add(b);
    rig.parts.airbox = ab;
    rig.group.add(ab);
  }
  return rig;
}

function runJob(kind, withAirbox) {
  const scene = new THREE.Scene();
  const car = makeStubCar();
  car.bay.radiatorPorts = { top: new THREE.Vector3(1.96, 0.74, -0.30), bottom: new THREE.Vector3(1.96, 0.46, 0.22) };
  const garage = makeStubGarage(scene);
  scene.add(car.group);
  const rig = makeRig(withAirbox);
  car.bay.mount.add(rig.group);
  scene.updateMatrixWorld(true);
  const done = [];
  const service = createService({
    scene, car, garage, ui: uiStub, audio: audioStub, camera: new THREE.PerspectiveCamera(),
    shop: () => ({ oil: { brand: 'ЛУКОЙЛ', label: '5W-40', color: '#2456a8', price: 800 }, coolant: { brand: 'COOLANT', label: 'G12', color: '#c0281f', price: 480 }, boxFluid: { brand: 'ZF', label: 'ATF-6', color: '#8f2f3a', price: 1400, liters: 8, type: 'auto' } }),
    onDone: (r) => done.push(r),
  });
  service.setEngine(rig);
  service.start(0, kind);

  let now = performance.now();
  const ACT = { hood_open: 'hood', hood_close: 'hood', rad_cap_off: 'radCap', rad_cap_on: 'radCap', pan: 'pan', pan2: 'pan', gb_pan: 'pan', fb_pan: 'pan', pan_away: 'pan', lift: 'liftUp', lower: 'liftDown', cool_drain: 'radDrain', cool_close: 'radDrain', gb_drain: 'gbPlug', gb_close: 'gbPlug', take_air: 'cartonAir', take_fuel: 'cartonFuel', air_lid: 'airLid', air_old: 'airOld', fuel_old: 'fuelOld' };
  const fails = []; let last = '';
  for (let i = 0; i < 900; i++) {
    const id = service.stepId;
    if (id !== last) { last = id; }
    if (id === 'wait' || id === 'cool_wait' || id === 'gb_wait') { now += 7000; garage.api.update(7); service.update(7, now); continue; }
    if ((id === 'pour' || id === 'cool_pour' || id === 'gb_pour') && !service.busy) {
      service.press(); now += 600; garage.api.update(0.6); service.update(0.6, now); service.release(); now += 60; service.update(0.06, now); continue;
    }
    if (!service.busy) {
      const ok = service.click({ action: ACT[id] || 'current' });
      if (!ok) fails.push('отказ на ' + id);
    }
    now += 300; garage.api.update(0.3); service.update(0.3, now);
    if (service.done) break;
    if (i === 899) fails.push('НЕ ДОШЛИ КОНЕЦ, застряли на ' + service.stepId);
  }
  return { kind, fails, done: service.done, fluids: service.fluids, jobKind: done.length ? done[0].jobKind : null, oilFilled: !!rig.oilFilled };
}

console.log('gear:  ', JSON.stringify(runJob('gear', false)));
console.log('filters:', JSON.stringify(runJob('filters', true)));
