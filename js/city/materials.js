// js/city/materials.js — общие материалы и текстуры города (создаются один раз на игру).
// Все текстуры рисуются на canvas, как в world.js/garage.js: игра работает без интернета.
import * as THREE from 'three';
import { mat, canvasTex } from '../util.js';
import { COVER } from './defs.js';

/* ---------------- canvas-текстуры ---------------- */
function speckle(g, W, H, n, fn) { for (let i = 0; i < n; i++) { fn(g, Math.random() * W, Math.random() * H, i); } }
function texAsphalt(g, W, H) {
  g.fillStyle = '#55575b'; g.fillRect(0, 0, W, H);
  speckle(g, W, H, 2600, (g, x, y) => { const v = 70 + Math.random() * 50 | 0; g.fillStyle = `rgba(${v},${v},${v + 3},${0.12 + Math.random() * 0.2})`; g.fillRect(x, y, 1 + Math.random() * 3, 1 + Math.random() * 3); });
  g.strokeStyle = 'rgba(30,31,34,0.35)'; g.lineWidth = 1;
  for (let i = 0; i < 6; i++) { g.beginPath(); let x = Math.random() * W, y = Math.random() * H; g.moveTo(x, y); for (let k = 0; k < 5; k++) { x += (Math.random() - 0.5) * 40; y += (Math.random() - 0.5) * 40; g.lineTo(x, y); } g.stroke(); }
}
function texPaving(g, W, H) {
  g.fillStyle = '#9d9d98'; g.fillRect(0, 0, W, H);
  speckle(g, W, H, 900, (g, x, y) => { const v = 140 + Math.random() * 40 | 0; g.fillStyle = `rgba(${v},${v},${v - 4},${0.14 + Math.random() * 0.2})`; g.fillRect(x, y, 1 + Math.random() * 2, 1 + Math.random() * 2); });
  g.strokeStyle = 'rgba(70,70,68,0.55)'; g.lineWidth = 2;
  for (let k = 0; k <= W; k += W / 4) { g.beginPath(); g.moveTo(k, 0); g.lineTo(k, H); g.stroke(); g.beginPath(); g.moveTo(0, k); g.lineTo(W, k); g.stroke(); }
}
function texDirt(g, W, H, base = '#7c6c4f', amp = 46) {
  g.fillStyle = base; g.fillRect(0, 0, W, H);
  speckle(g, W, H, 1400, (g, x, y) => { const v = Math.random(); g.fillStyle = v < 0.5 ? `rgba(60,48,32,${0.1 + Math.random() * 0.2})` : `rgba(${150 + amp | 0},${130 + amp | 0},${95 + amp | 0},${0.1 + Math.random() * 0.18})`; g.fillRect(x, y, 1 + Math.random() * 4, 1 + Math.random() * 3); });
}
function texDetail(g, W, H) { // серый шум-множитель для земли: цвет даёт растр местности
  g.fillStyle = '#d8d8d8'; g.fillRect(0, 0, W, H);
  speckle(g, W, H, 2400, (g, x, y) => { const v = 190 + Math.random() * 65 | 0; g.fillStyle = `rgba(${v},${v},${v},${0.2 + Math.random() * 0.3})`; g.fillRect(x, y, 2 + Math.random() * 7, 1 + Math.random() * 4); });
}
function windowRect(g, x, y, w, h, frame = '#e9e6dc') {
  g.fillStyle = frame; g.fillRect(x - 3, y - 3, w + 6, h + 6);
  const grad = g.createLinearGradient(x, y, x + w, y + h);
  grad.addColorStop(0, '#3b4b5a'); grad.addColorStop(0.5, '#6d8296'); grad.addColorStop(1, '#2d3a46');
  g.fillStyle = grad; g.fillRect(x, y, w, h);
  g.fillStyle = frame; g.fillRect(x + w / 2 - 1.5, y, 3, h); g.fillRect(x, y + h * 0.42, w, 3);
  g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(x - 5, y + h + 3, w + 10, 4);   // тень под подоконником
}
function texHouse(g, W, H) { // модуль 3.0 × 2.8 м: дощатая стена, окно
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
  g.strokeStyle = 'rgba(0,0,0,0.13)'; g.lineWidth = 2;
  for (let y = 0; y < H; y += H / 9) { g.beginPath(); g.moveTo(0, y + 0.5); g.lineTo(W, y + 0.5); g.stroke(); }
  windowRect(g, W * 0.3, H * 0.2, W * 0.4, H * 0.46);
  g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(0, H - 10, W, 10);               // цоколь
}
function texBlock(g, W, H) { // модуль 3.6 × 3.0 м: панель с двумя окнами
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
  windowRect(g, W * 0.1, H * 0.2, W * 0.34, H * 0.46);
  windowRect(g, W * 0.56, H * 0.2, W * 0.34, H * 0.46);
  g.strokeStyle = 'rgba(0,0,0,0.16)'; g.lineWidth = 3;
  g.beginPath(); g.moveTo(0, 1); g.lineTo(W, 1); g.moveTo(W - 1, 0); g.lineTo(W - 1, H); g.stroke();
  g.fillStyle = 'rgba(0,0,0,0.2)'; g.fillRect(0, H - 8, W, 8);
}
function texSheet(g, W, H) { // профлист
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
  for (let x = 0; x < W; x += 8) { g.fillStyle = 'rgba(0,0,0,0.16)'; g.fillRect(x, 0, 2, H); g.fillStyle = 'rgba(255,255,255,0.5)'; g.fillRect(x + 3, 0, 2, H); }
}

/** Цвет земли по классу местности (sRGB) */
export const COVER_COLORS = [
  '#6c8b45', '#78984a', '#3d6633', '#8a8a62', '#7c7a72', '#3a5a66', '#a9a75c', '#5c9247', '#c4b37f', '#8e887a', '#547c3f', '#6e6e70',
];

export function createMaterials(renderer) {
  const aniso = renderer?.capabilities?.getMaxAnisotropy?.() ?? 4;
  const T = (w, h, draw) => { const t = canvasTex(w, h, draw); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = Math.min(8, aniso); return t; };
  // дороги лежат на рельефе: смещение по глубине выигрывает спор у почти совпадающих поверхностей
  const off = (f, u) => ({ polygonOffset: true, polygonOffsetFactor: f, polygonOffsetUnits: u });
  // под открытым небом света хватает от солнца и неба; карта окружения (студия для лака) лишь чуть подсвечивает
  const env = { envMapIntensity: 0.3 };
  return {
    terrain: mat('#ffffff', { map: T(256, 256, texDetail), roughness: 1, ...env }),
    asphalt: mat('#ffffff', { map: T(256, 256, texAsphalt), roughness: 0.95, ...env, ...off(-1, -2) }),
    paving: mat('#ffffff', { map: T(128, 128, texPaving), roughness: 0.92, ...env, ...off(-1, -2) }),
    dirt: mat('#ffffff', { map: T(128, 128, (g, W, H) => texDirt(g, W, H)), roughness: 1, ...env, ...off(-1, -2) }),
    gravel: mat('#ffffff', { map: T(128, 128, (g, W, H) => texDirt(g, W, H, '#8a8476', 30)), roughness: 1, ...env, ...off(-1, -2) }),
    mark: mat('#ece9df', { roughness: 0.6, ...off(-3, -10) }),
    concrete: mat('#a3a19a', { roughness: 0.9, ...env, ...off(-1, -2) }),
    vc: mat('#ffffff', { vertexColors: true, roughness: 0.88, side: THREE.DoubleSide, ...env }),
    house: mat('#ffffff', { vertexColors: true, map: T(256, 256, texHouse), roughness: 0.86, ...env }),
    block: mat('#ffffff', { vertexColors: true, map: T(256, 256, texBlock), roughness: 0.8, ...env }),
    sheet: mat('#ffffff', { vertexColors: true, map: T(64, 64, texSheet), roughness: 0.55, metalness: 0.3, ...env }),
    roof: mat('#ffffff', { vertexColors: true, roughness: 0.9, ...env }),
    water: mat('#2b6a84', { roughness: 0.06, metalness: 0.12, transparent: true, opacity: 0.86 }),
    rail: mat('#55575c', { roughness: 0.35, metalness: 0.9 }),
    tree: mat('#ffffff', { vertexColors: true, roughness: 1, ...env }),
    prop: mat('#ffffff', { vertexColors: true, roughness: 0.75, metalness: 0.05, ...env }),
  };
}

/** Растр cover.png как текстура (класс в R, без фильтрации) */
export function makeCoverTexture(H) {
  const n = H.cnx * H.cnz, data = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) data[i * 4] = H.cover ? H.cover[i] : 0;
  const t = new THREE.DataTexture(data, H.cnx, H.cnz, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.minFilter = t.magFilter = THREE.NearestFilter; t.generateMipmaps = false; t.needsUpdate = true;
  return t;
}
/** Палитра цветов земли (линейные значения), 16×1 */
export function makeCoverPalette() {
  const data = new Uint8Array(16 * 4);
  const c = new THREE.Color();
  COVER_COLORS.forEach((hex, i) => { c.set(hex); data[i * 4] = Math.round(c.r * 255); data[i * 4 + 1] = Math.round(c.g * 255); data[i * 4 + 2] = Math.round(c.b * 255); data[i * 4 + 3] = 255; });
  const t = new THREE.DataTexture(data, 16, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.minFilter = t.magFilter = THREE.NearestFilter; t.generateMipmaps = false; t.needsUpdate = true;
  return t;
}

/** Учить материал земли цвету местности: цвет = детальная текстура × растр cover по мировым XZ */
export function patchTerrainCover(material, coverTex, paletteTex, H) {
  const sx = 1 / (H.cstep * H.cnx), sz = 1 / (H.cstep * H.cnz);
  material.onBeforeCompile = (sh) => {
    sh.uniforms.coverMap = { value: coverTex };
    sh.uniforms.coverPal = { value: paletteTex };
    sh.uniforms.coverXZ = { value: new THREE.Vector4(sx, sz, -H.cx0 * sx, -H.cz0 * sz) };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vWXZ;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWXZ = (modelMatrix * vec4(position, 1.0)).xz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vWXZ;\nuniform sampler2D coverMap;\nuniform sampler2D coverPal;\nuniform vec4 coverXZ;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec2 cuv = vWXZ * coverXZ.xy + coverXZ.zw;
        float cid = floor(texture2D(coverMap, cuv).r * 255.0 + 0.5);
        diffuseColor.rgb *= texture2D(coverPal, vec2((cid + 0.5) / 16.0, 0.5)).rgb * 1.3;`);
  };
  material.customProgramCacheKey = () => 'terrain-cover';
}
