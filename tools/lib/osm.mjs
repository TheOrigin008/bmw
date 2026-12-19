// tools/lib/osm.mjs — клиент Overpass API: ячейки запроса, зеркала с ротацией,
// бэкофф, вежливые паузы и дисковый кэш сырых ответов (tools/.cache/osm).
// Ответы сервера только парсим как JSON — никакого исполнения.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const MIRRORS = [
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

// Задержки перед повторами, сек (по нарастающей, циклично до сдачи)
const BACKOFF_S = [5, 15, 40, 90, 140, 200, 280, 360, 450, 540, 640, 740];
const FAILS_PER_MIRROR = 4; // сдаём ячейку, когда каждое зеркало failed ≥ 4 раз
const REQUEST_TIMEOUT_MS = 260000;
const POLITENESS_MS = 1100; // пауза между стартами запросов (вежливый клиент)

/** Размер ячейки запроса, градусы (именованная константа из ТЗ) */
export const CELL_LAT = 0.03;
export const CELL_LON = 0.05;
export const QUERY_VERSION = 'v3';

const UA = 'bmw-city-bake/1.0 (hobby Three.js driving game; one-off OSM extract for Ulan-Ude; node:fetch)';

/** Текст запроса по bbox [s,w,n,e]. Расширение против ТЗ: way["place"] и
 *  amenity=bicycle_parking — нужны полю F (площади, велопарковки). */
export function buildQuery(bbox) {
  const [s, w, n, e] = bbox;
  const B = `${s},${w},${n},${e}`;
  return `[out:json][timeout:240];
(
  way["highway"](${B}); way["railway"](${B}); way["building"](${B});
  way["landuse"](${B}); way["natural"](${B}); way["leisure"](${B}); way["barrier"](${B});
  way["waterway"="riverbank"](${B});
  way["place"](${B});
  way["amenity"~"^(parking|bicycle_parking|school|kindergarten|university|college|hospital|fuel|bus_station|marketplace|place_of_worship|theatre|townhall|police|fire_station|library|cinema)$"](${B});
  relation["building"](${B}); relation["landuse"](${B}); relation["natural"](${B}); relation["leisure"](${B});
  relation["waterway"="riverbank"](${B});
  relation["amenity"~"^(parking|school|kindergarten|university|college|hospital|bus_station|marketplace|place_of_worship)$"](${B});
  node["natural"="tree"](${B});
  node["highway"~"^(street_lamp|traffic_signals|crossing|bus_stop|turning_loop|turning_circle)$"](${B});
  node["power"~"^(pole|catenary_mast)$"](${B});
  node["place"](${B});
  node["amenity"~"^(fuel|bus_station|theatre|place_of_worship|marketplace|police|hospital|clinic|school|kindergarten|university|college|cinema|library|townhall|courthouse|post_office|community_centre|arts_centre)$"](${B});
  node["tourism"](${B}); node["historic"](${B});
  node["shop"~"^(mall|supermarket|department_store)$"](${B});
  node["railway"~"^(station|halt)$"](${B});
);
out geom;`;
}

/** Режет bbox на ячейки ~0.03°×0.05° */
export function splitCells(bbox) {
  const [s, w, n, e] = bbox;
  const cells = [];
  const nLat = Math.max(1, Math.ceil((n - s - 1e-9) / CELL_LAT));
  const nLon = Math.max(1, Math.ceil((e - w - 1e-9) / CELL_LON));
  for (let i = 0; i < nLat; i++) {
    for (let j = 0; j < nLon; j++) {
      const cs = s + i * CELL_LAT;
      const cw = w + j * CELL_LON;
      cells.push([cs, cw, Math.min(n, cs + CELL_LAT), Math.min(e, cw + CELL_LON)]);
    }
  }
  return cells;
}

function cacheKey(bbox) {
  const h = crypto.createHash('sha256');
  h.update(QUERY_VERSION + '|' + bbox.join(','));
  return h.digest('hex').slice(0, 24);
}

class OverpassError extends Error {
  constructor(msg, network) {
    super(msg);
    this.network = network;
  }
}

// Глобальный «шлагбаум»: между стартами запросов ≥ POLITENESS_MS
let lastStart = 0;
function politenessGate() {
  const now = Date.now();
  const wait = Math.max(0, lastStart + POLITENESS_MS - now);
  lastStart = Math.max(now, lastStart + POLITENESS_MS);
  return new Promise((r) => setTimeout(r, wait));
}

async function attempt(mirror, query) {
  await politenessGate();
  let res;
  try {
    res = await fetch(mirror, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': UA,
      },
      body: 'data=' + encodeURIComponent(query),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    throw new OverpassError('сеть: ' + (err?.cause?.code || err?.name || String(err)), true);
  }
  if (res.status === 429 || res.status >= 500) {
    throw new OverpassError('HTTP ' + res.status, true);
  }
  if (!res.ok) {
    throw new OverpassError('HTTP ' + res.status, false);
  }
  const text = await res.text();
  if (text.length === 0 || text[0] === '<') throw new OverpassError('HTML вместо JSON', true);
  let obj;
  try {
    obj = JSON.parse(text);
  } catch {
    throw new OverpassError('битый JSON', true);
  }
  if (!obj || !Array.isArray(obj.elements)) throw new OverpassError('нет elements', true);
  if (obj.remark) throw new OverpassError('remark Overpass: ' + String(obj.remark).slice(0, 120), true);
  return text;
}

/**
 * Тянет все ячейки (с кэшем), возвращает сырые ответы.
 * log(info, err) — колбэк прогресса.
 * @returns {{texts:string[], networkFailure:boolean}}
 */
export async function fetchCells(cells, { cacheDir, concurrency = 2, log = () => {} }) {
  fs.mkdirSync(cacheDir, { recursive: true });
  const results = new Array(cells.length);
  let networkFailure = false;
  let next = 0;

  async function fetchOne(idx) {
    const bbox = cells[idx];
    const key = cacheKey(bbox);
    const file = path.join(cacheDir, key + '.json');
    if (fs.existsSync(file)) {
      try {
        const text = fs.readFileSync(file, 'utf8');
        const obj = JSON.parse(text); // кэш может быть побит — тогда перекачаем
        if (obj && Array.isArray(obj.elements)) {
          results[idx] = { text, cached: true, bytes: Buffer.byteLength(text) };
          log(`cell ${idx + 1}/${cells.length} [${bbox.map((v) => v.toFixed(4)).join(',')}] cache ok ${fmtBytes(text.length)} 0.0s`);
          return;
        }
      } catch { /* битый кэш — качаем заново */ }
    }
    const query = buildQuery(bbox);
    const fails = new Map(); // mirror → счётчик провалов
    const t0 = Date.now();
    let attemptNo = 0;
    let lastErr = null;
    outer: while (true) {
      for (const m of MIRRORS) {
        const f = fails.get(m) || 0;
        if (f >= FAILS_PER_MIRROR) continue;
        attemptNo++;
        try {
          const text = await attempt(m, query);
          results[idx] = { text, cached: false, bytes: Buffer.byteLength(text) };
          fs.writeFileSync(file, text);
          log(`cell ${idx + 1}/${cells.length} [${bbox.map((v) => v.toFixed(4)).join(',')}] ok ${fmtBytes(text.length)} ${((Date.now() - t0) / 1000).toFixed(1)}s (${new URL(m).host})`);
          return;
        } catch (err) {
          fails.set(m, f + 1);
          lastErr = err;
          log(`cell ${idx + 1}/${cells.length} fail#${attemptNo} ${new URL(m).host}: ${err.message}`);
          const delay = BACKOFF_S[Math.min(attemptNo - 1, BACKOFF_S.length - 1)] * 1000;
          await sleep(delay);
          if (err.network) networkFailure = true;
        }
      }
      // все зеркала исчерпали лимит?
      const total = [...fails.values()].reduce((a, b) => a + b, 0);
      if ([...fails.values()].every((v) => v >= FAILS_PER_MIRROR) || total >= MIRRORS.length * FAILS_PER_MIRROR + MIRRORS.length * 3) {
        break outer;
      }
    }
    throw new Error(`ячейка ${idx + 1} не скачалась после ${attemptNo} попыток: ${lastErr ? lastErr.message : '?'}`);
  }

  const workers = [];
  for (let k = 0; k < Math.max(1, concurrency); k++) {
    workers.push((async () => {
      while (true) {
        const i = next++;
        if (i >= cells.length) return;
        await fetchOne(i);
      }
    })());
  }
  await Promise.all(workers);
  return { texts: results.map((r) => r.text), networkFailure };
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function fmtBytes(n) {
  if (n >= 1 << 20) return (n / (1 << 20)).toFixed(1) + ' MB';
  if (n >= 1 << 10) return (n / (1 << 10)).toFixed(0) + ' kB';
  return n + ' B';
}
