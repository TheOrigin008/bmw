// Смоук-тест тестовой карты (js/testmap.js) без браузера: карта собирается, тайлы строятся,
// коллизии и дороги на месте, машина выезжает из гаража и едет по главной улице.
// Запуск: node --import ./tests/three-imports.mjs tests/smoke-map.mjs
import * as THREE from 'three';
import { createTestMap, MAP, terrainAt } from '../js/testmap.js';
import { SURF } from '../js/city/defs.js';
import { createVehicle, VEHICLE_STEP } from '../js/vehicle.js';
import { ENGINES } from '../js/engines.js';

function ok(cond, msg) { console.log((cond ? 'OK  ' : 'FAIL') + ' ' + msg); if (!cond) process.exitCode = 1; }

const t0 = performance.now();
const scene = new THREE.Scene();
const city = createTestMap({ scene, garage: { api: { clearance: 3 } } });   // ворота открыты
const tBuild = performance.now() - t0;
const t1 = performance.now();
const n = await city.api.loadAround(0, 0);
const tLoad = performance.now() - t1;
ok(n >= 4, `тайлов собрано: ${n} (генерация ${tBuild.toFixed(0)} мс, сборка ${tLoad.toFixed(0)} мс)`);
ok(tBuild + tLoad < 4000, `карта собирается за ${(tBuild + tLoad).toFixed(0)} мс`);

let tris = 0, meshes = 0, nan = 0;
city.group.traverse((o) => {
  if (!o.isMesh) return;
  meshes++;
  const g = o.geometry, a = g.attributes.position.array;
  tris += (g.index ? g.index.count : g.attributes.position.count) / 3 * (o.isInstancedMesh ? o.count : 1);
  for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) nan++;
});
ok(tris > 50000 && nan === 0, `треугольников ${Math.round(tris)}, мешей ${meshes}, NaN: ${nan}`);
ok(city.roads.tileCount > 0 && city.statics.size > 100, `тайлов дорог ${city.roads.tileCount}, препятствий ${city.statics.size}`);
city.api.update(0, 0, null);

// гараж: пол в нуле, площадка чистая, выезд — асфальт
ok(Math.abs(city.H.at(0, 0)) < 1e-6 && Math.abs(city.ground.heightAt(0, 0)) < 0.01, `пол гаража: ${city.ground.heightAt(0, 0).toFixed(3)}`);
const near = city.roads.nearestDrivable(0, 0, 100);
ok(near && near.d < 12, `ближайшая проезжая часть в ${near ? near.d.toFixed(1) : '?'} м, «${city.name(near?.name)}»`);
ok(city.ground.typeAt(MAP.mainX, 40) === SURF.ASPHALT && city.ground.typeAt(6, 0) === SURF.ASPHALT, 'Главная улица и выезд — асфальт');
ok(city.ground.typeAt(-300, -150) === SURF.GRASS, 'лес — трава');
// стены гаража — свои (боксы); чужое (стены, заборы, деревья) ближе 8 м от гаража не должно стоять
let closest = Infinity;
for (const s of city.statics.query(0, 0, 12)) {
  let d;
  if (s.kind === 'seg') d = distSeg(0, 0, s.ax, s.az, s.bx, s.bz) - (s.t || 0);
  else if (s.kind === 'cyl') d = Math.hypot(s.x, s.z) - s.r;
  else continue;
  closest = Math.min(closest, d);
}
ok(closest > 8, `ближайшее чужое препятствие: ${closest.toFixed(1)} м от гаража`);
function distSeg(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1e-9;
  const t = Math.max(0, Math.min(1, -(ax * dx + az * dz) / L2));
  return Math.hypot(ax + dx * t, az + dz * t);
}

// плавность рельефа и дороги: шаг высоты по главной улице на 0.5 м
let maxStep = 0, prev = city.ground.heightAt(MAP.mainX, -480);
for (let z = -479.5; z <= 480; z += 0.5) { const h = city.ground.heightAt(MAP.mainX, z); maxStep = Math.max(maxStep, Math.abs(h - prev)); prev = h; }
ok(maxStep < 0.045, `макс. наклон по главной улице (на 0.5 м): ${maxStep.toFixed(3)} м`);

// пруд: вода ниже берега
ok(city.pond.y < terrainAt(city.pond.x + city.pond.rx, city.pond.z) + 0.01, `пруд: вода ${city.pond.y.toFixed(2)} м`);

// поездка 1: выезд из гаража вперёд по газу
const spec = ENGINES.find((e) => e.id === 'm52b28');
const veh = createVehicle({ spec, ground: city.ground, world: city.statics });
const drive = (seconds, input) => {
  for (let i = 0; i < Math.round(seconds / VEHICLE_STEP); i++) {
    Object.assign(veh.input, input);
    veh.advance(VEHICLE_STEP);
    const p = veh.state.pos;
    if (!Number.isFinite(p.x + p.y + p.z) || p.y < -50) return false;
  }
  return true;
};
const y0 = city.ground.heightAt(0.5, 0);
veh.teleport(0.5, y0, 0, 0);
drive(1.5, { throttle: 0, brake: 1, steer: 0, handbrake: false });
veh.engineStart();
drive(1.5, { throttle: 0, brake: 0, steer: 0, handbrake: false });
veh.shift(1);
let fine = drive(7, { throttle: 1, brake: 0, steer: 0, handbrake: false });
let p = veh.state.pos;
ok(fine && p.x > 20, `выехал из гаража: x = ${p.x.toFixed(1)} (y ${p.y.toFixed(2)}, ${Math.round(veh.state.speed * 3.6)} км/ч), заглох: ${veh.state.stalled}`);
ok(Math.abs(p.y - city.ground.heightAt(p.x, p.z)) < 0.35, `машина на земле: y − ground = ${(p.y - city.ground.heightAt(p.x, p.z)).toFixed(3)}`);

// поездка 2: разгон по главной улице с севера на юг, потом тормозим в пол
veh.teleport(MAP.mainX, city.ground.heightAt(MAP.mainX, 420), 420, Math.PI / 2);
drive(1, { throttle: 0, brake: 0, steer: 0, handbrake: false });
fine = true;
for (let k = 0; k < 16 && fine; k++) fine = drive(0.5, { throttle: 1, brake: 0, steer: 0, handbrake: false }) && (veh.state.rpm > 5600 ? veh.shift(1) : true, true);
const vBefore = veh.state.speed, pB = veh.state.pos.clone();
ok(fine && vBefore > 25, `разгон: ${Math.round(vBefore * 3.6)} км/ч к z = ${pB.z.toFixed(0)}`);
fine = true;
for (let k = 0; k < 6 && fine && veh.state.speed > 0.3; k++) fine = drive(1, { throttle: 0, brake: 1, steer: 0, handbrake: false });
p = veh.state.pos;
const stopM = Math.hypot(p.x - pB.x, p.z - pB.z);
ok(fine && veh.state.speed < 0.6, `торможение с ${Math.round(vBefore * 3.6)} км/ч: остановился за ${stopM.toFixed(0)} м`);

// поездка 3: во всю длину главной улицы, с переключениями (прямо, без руля)
veh.teleport(MAP.mainX, city.ground.heightAt(MAP.mainX, 420), 420, Math.PI / 2);
drive(1, { throttle: 0, brake: 0, steer: 0, handbrake: false });
fine = true;
for (let k = 0; k < 6 && fine; k++) fine = drive(5, { throttle: 1, brake: 0, steer: 0, handbrake: false }) && (veh.state.rpm > 5500 ? veh.shift(1) : true, true);
p = veh.state.pos;
ok(fine && p.z < -250, `проехала главную улицу: z = ${p.z.toFixed(0)}, x = ${p.x.toFixed(1)}, ${Math.round(veh.state.speed * 3.6)} км/ч, передача ${veh.state.gear}`);
ok(Math.abs(p.x - MAP.mainX) < 4, `без руля осталась на улице (уклон поперёк): |x − ${MAP.mainX}| = ${Math.abs(p.x - MAP.mainX).toFixed(2)}`);

console.log(city.manifest.name, '· тайлы', city.api.tiles, '· статика', city.statics.size, '· улиц:', city.roadsList.length);
