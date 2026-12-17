// Дымовой тест без браузера: строит модуль в node и печатает треугольники/габариты.
// Использование: node tests/_smoke.mjs js/car.js [args...]
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import * as U from '../js/util.js';
const file = process.argv[2];
if (!file) { console.log('укажи файл модуля'); process.exit(1); }
const mod = await import(pathToFileURL(resolve(file)).href);
const fnName = Object.keys(mod).find(k => typeof mod[k] === 'function' && /^create|^build/.test(k));
console.log('экспорты:', Object.keys(mod).join(', '));
if (fnName) {
  const obj = mod[fnName]();
  const root = obj && (obj.group || obj);
  if (root && root.isObject3D) {
    root.updateMatrixWorld(true);
    const b = U.bbox(root);
    console.log('tri:', U.triCount(root), 'мешей:', (() => { let n = 0; root.traverse(o => { if (o.isMesh) n++; }); return n; })());
    console.log('bbox min', b.min.toArray().map(v => +v.toFixed(3)), 'max', b.max.toArray().map(v => +v.toFixed(3)));
  }
  console.log('ключи:', Object.keys(obj || {}).join(', '));
}
