// Смоук-тест модели BMW E36 (без браузера): строит createE36, проверяет API,
// габариты, число треугольников/мешей и «пустую зону» подкапотки под двигатель.
// Запуск: node tests/smoke-car.mjs
import { ENGINES, buildEngine } from '../js/engines.js';
import * as THREE from '../lib/three.module.js';
import * as U from '../js/util.js';

const mod = await import(new URL('../js/car.js', import.meta.url).href);
function ok(cond, msg) {
  console.log((cond ? 'OK  ' : 'FAIL') + ' ' + msg);
  if (!cond) process.exitCode = 1;
}

ok('CAR' in mod && typeof mod.createE36 === 'function', 'экспорты CAR, createE36');
const CAR = mod.CAR;
const rig = mod.createE36();
ok(rig.group && rig.group.isObject3D, 'rig.group');
ok(rig.hoodPivot && rig.doors.FL && rig.doors.FR && Object.keys(rig.doors).length === 2, 'rig.hoodPivot, rig.doors {FL,FR}');
ok(rig.wheels.length === 4 && rig.wheels.every(w => w.steer && w.spin && w.tire && w.rim), 'rig.wheels[4] {steer,spin,tire,rim}');
ok(rig.steeringWheel && rig.dash && rig.interior && rig.bay.mount && rig.bay.shell, 'rig.steeringWheel/dash/interior/bay');
ok(rig.fan && rig.fan.isMesh, 'rig.fan (Mesh крыльчатки)');
ok(rig.driverEye && rig.driverEye.isVector3, 'rig.driverEye');
ok(rig.lights.headlights.length && rig.lights.taillights.length && rig.lights.brake.length && rig.lights.reverse.length, 'rig.lights.*');
const mountPos = new THREE.Vector3(); rig.bay.mount.getWorldPosition(mountPos);
ok(mountPos.distanceTo(CAR.bay.mount) < 1e-6, 'bay.mount в (1.36, 0.42, 0)');
const ports = rig.bay.radiatorPorts;
ok(ports.top.distanceTo(new THREE.Vector3(1.96, 0.74, -0.30)) < 1e-6 && ports.bottom.distanceTo(new THREE.Vector3(1.96, 0.46, 0.22)) < 1e-6, 'radiatorPorts top/bottom');
for (const fn of ['setHood', 'setDoor', 'setSteer', 'setSteeringWheel', 'spin', 'setGauges', 'setLights', 'setBrake', 'setReverse', 'update'])
  ok(typeof rig.api[fn] === 'function', 'api.' + fn);

// габариты и полигонаж
rig.group.updateMatrixWorld(true);
const b = U.bbox(rig.group);
const len = b.max.x - b.min.x, wid = b.max.z - b.min.z, hei = b.max.y;
console.log('tri:', U.triCount(rig.group), ' мешей:', (() => { let n = 0; rig.group.traverse(o => { if (o.isMesh) n++; }); return n; })());
console.log('габариты:', len.toFixed(2), 'x', wid.toFixed(2), 'x', hei.toFixed(2), '(цель ~4.432 x 1.73 без зеркал x 1.36)');
ok(U.triCount(rig.group) < 250000, 'tri < 250k');
let meshes = 0; rig.group.traverse(o => { if (o.isMesh) meshes++; });
ok(meshes < 500, 'мешей < 500');
ok(Math.abs(len - CAR.length) < 0.15 && hei < 1.5, 'длина/высота в допуске');

// Для наклонного капота проверяем зазор в системе самой панели.
// Берём самую низкую точку рёбер и высшую вершину каждого установленного мотора.
const hood = rig.hoodPivot.children[0];
const toHood = hood.matrixWorld.clone().invert();
const point = new THREE.Vector3();
function heightRange(root) {
  let min = Infinity, max = -Infinity;
  root.traverse(o => {
    if (!o.isMesh) return;
    const transform = toHood.clone().multiply(o.matrixWorld);
    const pos = o.geometry.attributes.position;
    for (let i=0; i<pos.count; ++i) {
      point.fromBufferAttribute(pos,i).applyMatrix4(transform);
      min = Math.min(min,point.y);
      max = Math.max(max,point.y);
    }
  });
  return {min,max};
}
const underside = heightRange(hood).min;
for (const {id} of ENGINES) {
  const engine = buildEngine(id,{mount: CAR.bay.mount, radiatorPorts: rig.bay.radiatorPorts});
  rig.bay.mount.add(engine.group);
  rig.group.updateMatrixWorld(true);
  const gap = underside - heightRange(engine.group).max;
  ok(gap > .002, id + ' зазор под капотом ' + Math.round(1000*gap) + ' мм');
  engine.group.removeFromParent();
}
rig.api.setHood(1);
rig.api.update(2);
rig.group.updateMatrixWorld(true);

// пустая зона подкапотки: x 0.84..1.94, |z| < 0.56, y 0.18..0.88 (там двигатель)
const zone = new THREE.Box3(new THREE.Vector3(0.84, 0.18, -0.56), new THREE.Vector3(1.94, 0.88, 0.56));
const intruders = [];
rig.group.traverse(o => {
  if (!o.isMesh) return;
  const bb = new THREE.Box3().setFromObject(o);
  // One GLB mesh may contain both fenders. Its bounding box spans the
  // engine even when every triangle lies completely outside the bay.
  const inside = zone.clone().expandByScalar(-.02);
  if (!bb.intersectsBox(inside)) return;
  const {index, attributes: {position}} = o.geometry;
  const tri = new THREE.Triangle();
  for (let i=0; i<(index?.count ?? position.count); i+=3) {
    for (const [j,v] of [tri.a,tri.b,tri.c].entries()) {
      v.fromBufferAttribute(position,index ? index.getX(i+j) : i+j).applyMatrix4(o.matrixWorld);
    }
    if (inside.intersectsTriangle(tri)) {
      intruders.push(o.name || o.uuid);
      break;
    }
  }
});
ok(intruders.length === 0, 'зона двигателя пуста' + (intruders.length ? '; вторжения: ' + intruders.join(' | ') : ''));

// API-дымок: анимации не ломают матрицы
rig.api.setHood(1); rig.api.setDoor('FL', 1); rig.api.setSteer(0.5); rig.api.spin(1);
rig.api.setGauges(120, 3000, 0.5, 0.5); rig.api.setLights(true); rig.api.setBrake(true); rig.api.setReverse(true);
rig.api.update(0.016); rig.api.update(1);
rig.api.setDoor('FR', 1);
rig.api.update(2);
ok(rig.doors.FL.rotation.y < -1 && rig.doors.FR.rotation.y > 1, 'обе двери открываются наружу');
for (const [id, door] of Object.entries(rig.doors)) {
  const panel = door.children.filter(m => m.userData.role === 'door'+id);
  ok(panel.length > 1 && panel.some(m => m.material.transparent), id+' стекло и панель на одном шарнире');
}
ok(rig.hoodPivot.rotation.z > .9 && hood.children.some(m => m.userData.role === 'hood'), 'поднята панель капота из GLB');
for (const [name, materials] of Object.entries(rig.lights)) {
  const attached = new Set();
  rig.group.traverse(o => { if (o.isMesh) attached.add(o.material); });
  ok(materials.every(m => attached.has(m) && m.emissiveIntensity > 0), name+' на модели');
}
console.log('готово');
