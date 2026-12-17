// tests/_stubs.js — заглушки машины, гаража и двигателя для проверки сценария без настоящих моделей
import * as THREE from 'three';
import { mat, rbox, box, cyl, group } from '../js/util.js';

export const STUB_ENGINES = [
  { id: 'm52b28', name: 'M52B28', layout: 'I6', disp: 2.8, powerHp: 193, hpRpm: 5500, torqueNm: 280, NmRpm: 3950, redline: 6200, oilLiters: 6.5, filterType: 'cartridge',
    gears: [3.55, 2.16, 1.37, 1.0, 0.81], finalDrive: 2.93, massKg: 174, idle: 800, cylinders: 6, year: 1995, zeroTo100: 7.4, topSpeedKmh: 230, price: 0, desc: 'сток', stock: true },
];

export function makeStubCar() {
  const g = new THREE.Group();
  const paint = mat('#2f74b9', { roughness: 0.3, metalness: 0.1 });
  rbox(4.43, 0.6, 1.71, 0.12, paint, 0, 0.65, 0, g);
  rbox(2.2, 0.5, 1.5, 0.2, mat('#101418', { roughness: 0.1 }), -0.4, 1.1, 0, g);
  const hoodPivot = group(0.8, 0.95, 0, g);
  const hoodGeo = new THREE.BoxGeometry(1.26, 0.04, 1.4); hoodGeo.translate(0.63, 0, 0);
  const hood = new THREE.Mesh(hoodGeo, paint.clone()); hood.castShadow = true; hoodPivot.add(hood);
  const mount = group(1.36, 0.42, 0, g);
  const no = () => {};
  const api = { setHood: (t) => (hoodPivot.rotation.z = t * 0.95), setDoor: no, setSteer: no, setSteeringWheel: no, spin: no, setGauges: no, setLights: no, setBrake: no, setReverse: no, update: no };
  return { group: g, hoodPivot, bay: { mount }, api, driverEye: new THREE.Vector3(0.02, 1.14, -0.37) };
}

export function makeStubGarage(scene) {
  const st = { target: 0, cur: 0, doorTarget: 0, doorT: 0 };
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(11.6, 8.4), mat('#4a4e55', { roughness: 0.9 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
  const wall = mat('#6b6f76', { roughness: 0.9 });
  box(0.2, 3.7, 8.4, wall, -5.6, 1.85, 0); box(11.6, 3.7, 0.2, wall, -1.3, 1.85, -4.2); box(11.6, 3.7, 0.2, wall, -1.3, 1.85, 4.2);
  box(0.2, 3.7, 2.4, wall, 3.0, 1.85, -3.0); box(0.2, 3.7, 2.4, wall, 3.0, 1.85, 3.0); box(0.2, 1.0, 3.6, wall, 3.0, 3.2, 0);
  return {
    api: {
      setLift: (h) => (st.target = h), get liftH() { return st.cur; },
      setDoor: (t) => (st.doorTarget = t), get doorT() { return st.doorT; },
      setLights: () => {},
      update(dt) {
        st.cur += (st.target - st.cur) * Math.min(1, dt * 1.3);
        if (Math.abs(st.cur - st.target) < 0.004) st.cur = st.target;
        st.doorT = st.doorTarget;
      },
    },
  };
}

export function makeStubEngine(id = 'm52b28') {
  const g = new THREE.Group();
  const alu = mat('#9aa0a6', { roughness: 0.55, metalness: 0.6 });
  rbox(0.7, 0.36, 0.3, 0.03, alu, 0, 0.02, 0, g);
  rbox(0.66, 0.08, 0.28, 0.03, mat('#a9adb0', { roughness: 0.4, metalness: 0.5 }), 0, 0.26, 0, g);
  rbox(0.6, 0.14, 0.26, 0.03, alu, 0, -0.15, 0, g);
  const oilCap = group(0.18, 0.315, 0.02, g); cyl(0.045, 0.05, 0.028, 14, mat('#f2c214'), 0, 0, 0, oilCap);
  const fillerHole = cyl(0.04, 0.04, 0.014, 14, mat('#111111'), 0.18, 0.305, 0.02, g); fillerHole.visible = false;
  const drainPlug = group(-0.12, -0.215, 0.06, g); cyl(0.017, 0.017, 0.02, 6, mat('#cccccc', { metalness: 0.8, roughness: 0.3 }), 0, 0, 0, drainPlug);
  const drainHole = cyl(0.02, 0.02, 0.014, 12, mat('#111111'), -0.12, -0.212, 0.06, g); drainHole.visible = false;
  const oilFilter = group(0.22, -0.05, -0.36, g); cyl(0.07, 0.07, 0.2, 18, mat('#5a3212', { roughness: 0.7 }), 0, 0, 0, oilFilter);
  const filterHole = cyl(0.05, 0.05, 0.03, 12, mat('#111111'), 0.22, -0.17, -0.36, g); filterHole.visible = false;
  const newFilter = group(0, 0, 0, g); cyl(0.07, 0.07, 0.2, 18, mat('#e8e8e8', { roughness: 0.5 }), 0, 0, 0, newFilter); newFilter.visible = false;
  const dipstick = group(0.3, 0.3, -0.44, g); cyl(0.008, 0.008, 0.16, 8, mat('#333333'), 0, 0, 0, dipstick); cyl(0.025, 0.025, 0.01, 12, mat('#f2c214'), 0, 0.085, 0, dipstick);
  const no = () => {};
  return {
    group: g, spec: STUB_ENGINES.find((e) => e.id === id),
    parts: { oilCap, fillerHole, drainPlug, drainHole, oilFilter, filterOut: new THREE.Vector3(0, 1, 0), filterHole, newFilter, dipstick, pulleys: [], fan: null },
    api: { spin: no, update: no },
  };
}
