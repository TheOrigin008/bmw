// Smoke-тест двигателей в node: строит все 7 без opts, печатает triCount и bbox,
// проверяет укладку в габаритную рамку (I4/I6/V8). Использование: node tests/smoke-engines.mjs
import { pathToFileURL } from 'node:url';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as U from '../js/util.js';

const here = dirname(fileURLToPath(import.meta.url));
const mod = await import(pathToFileURL(resolve(here, '../js/engines.js')).href);

const LIMITS = {
  I4: { x: [-.45, .45], y: [-.22, .40], z: .42 },
  I6: { x: [-.52, .55], y: [-.22, .40], z: .50 },
  V8: { x: [-.52, .50], y: [-.22, .42], z: .44 },
};

console.log('экспорты:', Object.keys(mod).join(', '));
let fail = 0;
for (const spec of mod.ENGINES) {
  const rig = mod.buildEngine(spec.id);
  const root = rig.group;
  root.updateMatrixWorld(true);
  const b = U.bbox(root);
  const tri = U.triCount(root);
  const L = LIMITS[spec.layout];
  const bad = [];
  if (b.min.x < L.x[0] || b.max.x > L.x[1]) bad.push(`x [${b.min.x.toFixed(3)},${b.max.x.toFixed(3)}]`);
  if (b.min.y < L.y[0] || b.max.y > L.y[1]) bad.push(`y [${b.min.y.toFixed(3)},${b.max.y.toFixed(3)}]`);
  if (Math.abs(b.min.z) > L.z || Math.abs(b.max.z) > L.z) bad.push(`z [${b.min.z.toFixed(3)},${b.max.z.toFixed(3)}]`);
  const p = rig.parts;
  const ok = bad.length === 0;
  if (!ok) fail++;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${spec.id} (${spec.layout}) tri=${tri} dims=${JSON.stringify(rig.dims)}`);
  console.log(`     bbox x[${b.min.x.toFixed(3)},${b.max.x.toFixed(3)}] y[${b.min.y.toFixed(3)},${b.max.y.toFixed(3)}] z[${b.min.z.toFixed(3)},${b.max.z.toFixed(3)}]`);
  if (!ok) console.log('     ВЫХОД ЗА РАМКУ:', bad.join(' | '));
  console.log(`     cap=${p.oilCapHome.toArray().map(v => +v.toFixed(3))} drain=${p.drainPlugHome.toArray().map(v => +v.toFixed(3))} dip=${p.dipstickHome.toArray().map(v => +v.toFixed(3))} filterOut=${p.filterOut.toArray().map(v => +v.toFixed(2))} pulleys=${p.pulleys.length} fan=${p.fan ? 'yes' : 'no'}`);
}
console.log(fail ? `\n${fail} мотор(ов) вне рамки` : '\nвсе моторы в рамке');
process.exit(fail ? 1 : 0);
