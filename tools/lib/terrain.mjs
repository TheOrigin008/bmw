// tools/lib/terrain.mjs — рельеф: Mapzen Terrarium (AWS Open Data, CC-BY 4.0).
// height_m = R·256 + G + B/256 − 32768, стандартные slippy-тайлы Web-Mercator
// (y растёт на юг). Своя загрузка с ретраями + кэш в tools/.cache/terr.
// Выборка — билинейная по широте/долготе (строки тайла имеют постоянную широту).
import fs from 'node:fs';
import path from 'node:path';
import { decodePNG } from './png.mjs';
import { sleep } from './osm.mjs';

const TERR_URL = (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
const UA = 'bmw-city-bake/1.0 (hobby Three.js driving game; Mapzen terrain tiles; node:fetch)';
const TRIES = 6;
const BACKOFF_S = [2, 8, 20, 45, 60, 90];

const D2R = Math.PI / 180;
const R_EARTH = 6378137;

/** Выбор зума: 13 для областей ≤ 6 км поперёк, иначе 12 */
export function pickZoom(bbox) {
  const [s, w, n, e] = bbox;
  const hM = (n - s) * D2R * R_EARTH;
  const wM = (e - w) * D2R * R_EARTH * Math.cos(((s + n) / 2) * D2R);
  return Math.max(hM, wM) <= 6000 ? 13 : 12;
}

function lonToPx(lon, N) { return ((lon + 180) / 360) * N; }
function latToPx(lat, N) {
  const phi = lat * D2R;
  return ((1 - Math.log(Math.tan(phi) + 1 / Math.cos(phi)) / Math.PI) / 2) * N;
}
function rowToLat(py, N) {
  const n = Math.PI * (1 - (2 * (py + 0.5)) / N);
  return (Math.atan(Math.sinh(n)) / D2R);
}
function colToLon(px, N) { return ((px + 0.5) / N - 0.5) * 360; }

/** Список тайлов с запасом по краям для интерполяции. ВНИМАНИЕ: N здесь —
 *  число ТАЙЛОВ по миру (2^z), не пикселей: индекс тайла = floor(px/256). */
export function tilesFor(bbox, zoom) {
  const [s, w, n, e] = bbox;
  const T = 1 << zoom;
  const x0 = Math.floor(lonToPx(w, T)) - 1;
  const x1 = Math.floor(lonToPx(e, T)) + 1;
  const y0 = Math.floor(latToPx(n, T)) - 1;
  const y1 = Math.floor(latToPx(s, T)) + 1;
  const max = T - 1;
  const out = [];
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) out.push([zoom, Math.min(Math.max(x, 0), max), Math.min(Math.max(y, 0), max)]);
  }
  return out;
}

export class DEM {
  /** tiles: Map 'z/x/y' → {w,h,px(RGB)} */
  constructor(tiles, zoom) {
    this.tiles = tiles;
    this.zoom = zoom;
    this.N = 256 * (1 << zoom);
    this.ratio = 256; // R*256 + G + B/256 − 32768
  }

  heightAtPx(px, py) {
    const tx = Math.floor(px / 256), ty = Math.floor(py / 256);
    const t = this.tiles.get(`${this.zoom}/${tx}/${ty}`);
    if (!t) return null;
    const ix = px - tx * 256, iy = py - ty * 256;
    const o = (iy * t.w + ix) * 3;
    const h = t.px[o] * 256 + t.px[o + 1] + t.px[o + 2] / 256 - 32768;
    // пустые пиксели Terrarium (nodata = −32768 и прочая ерунда) — дырки:
    // билинейная смесь дырки с берегом давала бы высоты вроде −418 м
    if (h < -32000 || h > 9000) return null;
    return h;
  }

  /** Билинейная интерполяция по широте/долготе, метры */
  sample(lat, lon) {
    const fx = lonToPx(lon, this.N) - 0.5;
    const fy = latToPx(lat, this.N) - 0.5;
    const x0 = Math.floor(fx), y0 = Math.floor(fy);
    const tx = fx - x0;
    // веса по долготе — линейно; по широте — через широты соседних строк
    const lat0 = rowToLat(y0, this.N);
    const lat1 = rowToLat(y0 + 1, this.N);
    let ty = (lat - lat0) / (lat1 - lat0);
    if (!Number.isFinite(ty)) ty = 0;
    ty = Math.min(Math.max(ty, 0), 1);
    const h00 = this.heightAtPx(x0, y0), h10 = this.heightAtPx(x0 + 1, y0);
    const h01 = this.heightAtPx(x0, y0 + 1), h11 = this.heightAtPx(x0 + 1, y0 + 1);
    // край данных: тянем ближайший доступный пиксель
    const hx0 = h00 === null ? h10 : h00;
    const hx1 = h10 === null ? h00 : h10;
    const hy0 = h01 === null ? h11 : h01;
    const hy1 = h11 === null ? h01 : h11;
    if (hx0 === null && hx1 === null) return null;
    if (hy0 === null && hy1 === null) return null;
    const top = (hx0 === null ? hx1 : hx0) * (1 - tx) + (hx1 === null ? hx0 : hx1) * tx;
    const bot = (hy0 === null ? hy1 : hy0) * (1 - tx) + (hy1 === null ? hy0 : hy1) * tx;
    return top * (1 - ty) + bot * ty;
  }
}

export function flatDEM() {
  return { sample: () => 0, flat: true, zoom: 0 };
}

async function fetchTile(z, x, y, cacheDir, log) {
  const file = path.join(cacheDir, `${z}_${x}_${y}.png`);
  if (fs.existsSync(file)) {
    try {
      const buf = fs.readFileSync(file);
      decodePNG(buf); // проверка целостности
      return buf;
    } catch { /* битый кэш — перекачаем */ }
  }
  let lastErr = null;
  for (let i = 0; i < TRIES; i++) {
    try {
      const res = await fetch(TERR_URL(z, x, y), {
        headers: { 'User-Agent': UA },
        signal: AbortSignal.timeout(60000),
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const ab = await res.arrayBuffer();
      const buf = Buffer.from(ab);
      decodePNG(buf); // упадёт на не-PNG заглушке — сочтём сбоем попытки
      fs.writeFileSync(file, buf);
      return buf;
    } catch (err) {
      lastErr = err;
      const cause = err && err.cause && err.cause.code ? ' (' + err.cause.code + ')' : '';
      log(`terr ${z}/${x}/${y} fail#${i + 1}: ${err.message}${cause}`);
      if (i + 1 < TRIES) await sleep(BACKOFF_S[i] * 1000);
    }
  }
  throw lastErr || new Error('terr download failed');
}

/**
 * Загружает Terrarium-тайлы для bbox и строит сэмплер.
 * @returns {Promise<{dem:DEM, failed:number}|null>} null — ни один тайл не скачался
 */
export async function loadDEM(bbox, { cacheDir, log = () => {} }) {
  const zoom = pickZoom(bbox);
  const list = tilesFor(bbox, zoom);
  fs.mkdirSync(cacheDir, { recursive: true });
  const tiles = new Map();
  let failed = 0;
  const t0 = Date.now();
  for (const [z, x, y] of list) {
    try {
      const buf = await fetchTile(z, x, y, cacheDir, log);
      const { w, h, ch, px } = decodePNG(buf);
      if (ch !== 3) throw new Error('terrarium не RGB');
      tiles.set(`${z}/${x}/${y}`, { w, h, px });
    } catch (err) {
      failed++;
      log(`terr ${z}/${x}/${y} FAILED: ${err.message}`);
    }
  }
  if (tiles.size === 0) return null;
  const dem = new DEM(tiles, zoom);
  // страховка от «не тех тайлов»: центр и углы bbox обязаны иметь высоту,
  // иначе весь мир молча станет плоским
  const [s, w, n, e] = bbox;
  const probes = [
    [s, w], [s, e], [n, w], [n, e],
    [(s + n) / 2, (w + e) / 2],
    [(s + n) / 2, w], [(s + n) / 2, e], [s, (w + e) / 2], [n, (w + e) / 2],
  ];
  let misses = 0;
  for (const [la, lo] of probes) if (dem.sample(la, lo) === null) misses++;
  if (misses > probes.length / 2) {
    log(`terrain: скачанные тайлы не покрывают bbox (${misses}/${probes.length} проб мимо)`);
    return { dem, failed: list.length };
  }
  log(`terrain: ${tiles.size}/${list.length} tiles, zoom ${zoom}, ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  return { dem, failed };
}
