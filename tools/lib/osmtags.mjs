// tools/lib/osmtags.mjs — разбор ответа Overpass и теговая логика: классы дорог,
// ширины/полосы, покрытия, флаги, типы зданий, крыши, типы местности, точки интереса.
// Чистые функции без состояния — их использует tools/bake-city.mjs.
import {
  SURF, ROAD, RF, BLD, ROOF, BAR, COVER, POI, PLACE, DOT,
} from '../../js/city/defs.js';
import { stitchRings } from './geom.mjs';

/** highway, которые не рисуем вовсе (из ТЗ) */
const SKIP_HIGHWAY = new Set([
  'construction', 'proposed', 'raceway', 'corridor', 'elevator', 'platform', 'bus_guideway', 'bridleway',
]);

const HW_CLASS = {
  motorway: ROAD.MOTORWAY, trunk: ROAD.TRUNK, primary: ROAD.PRIMARY, secondary: ROAD.SECONDARY,
  tertiary: ROAD.TERTIARY, residential: ROAD.RESIDENTIAL, unclassified: ROAD.UNCLASSIFIED,
  living_street: ROAD.LIVING, service: ROAD.SERVICE, pedestrian: ROAD.PEDESTRIAN,
  footway: ROAD.FOOTWAY, cycleway: ROAD.CYCLEWAY, path: ROAD.PATH, track: ROAD.TRACK,
  steps: ROAD.STEPS, road: ROAD.OTHER,
};

/** Класс ROAD по тегам; −1 — линию не берём (в skip-списке или неизвестный тип) */
export function roadClass(tags) {
  const h = tags.highway;
  if (!h || SKIP_HIGHWAY.has(h)) return -1;
  if (HW_CLASS[h] !== undefined) return HW_CLASS[h];
  const m = /^(.+)_link$/.exec(h); // съезды → класс родителя
  if (m && HW_CLASS[m[1]] !== undefined) return HW_CLASS[m[1]];
  return -1;
}

/** Дорожные классы (0..8) с настоящим покрытием колёсами (для гаража, перекрёстков, обчистки деревьев) */
export const isCarRoad = (cls) => cls >= ROAD.MOTORWAY && cls <= ROAD.SERVICE;
/** Езда по классам 1–8 (TRUNK…SERVICE): у гаража именно они, шоссе не считаем */
export const isDrivable = (cls) => cls >= ROAD.TRUNK && cls <= ROAD.SERVICE;

const firstNumber = (s) => {
  if (typeof s !== 'string') return NaN;
  const m = /(-?\d+(?:[.,]\d+)?)/.exec(s);
  return m ? parseFloat(m[1].replace(',', '.')) : NaN;
};
const intTag = (v) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : -1;
};

const DEFAULT_LANES = {
  [ROAD.MOTORWAY]: 4, [ROAD.TRUNK]: 4, [ROAD.PRIMARY]: 4, [ROAD.SECONDARY]: 4,
  [ROAD.TERTIARY]: 2, [ROAD.RESIDENTIAL]: 2, [ROAD.UNCLASSIFIED]: 2, [ROAD.LIVING]: 2,
  [ROAD.SERVICE]: 1,
};

/** Полная ширина (м) и число полос; у не-авто линий — табличные ширины */
export function roadWidth(tags, cls) {
  const car = isCarRoad(cls);
  if (!car) {
    let w = { [ROAD.PEDESTRIAN]: 6, [ROAD.FOOTWAY]: 2.2, [ROAD.CYCLEWAY]: 2.2, [ROAD.PATH]: 1.4, [ROAD.TRACK]: 3.2, [ROAD.STEPS]: 2 }[cls] ?? 4;
    if (cls === ROAD.FOOTWAY && tags.footway === 'sidewalk') w = 2.5;
    return { full: w, lanes: 1 };
  }
  const laneW = (cls === ROAD.MOTORWAY || cls === ROAD.TRUNK) ? 3.6
    : (cls === ROAD.PRIMARY || cls === ROAD.SECONDARY) ? 3.5 : 3.1;
  const defLanes = DEFAULT_LANES[cls] ?? 1;
  let lanes = -1;
  const fw = intTag(tags['lanes:forward']), bw = intTag(tags['lanes:backward']);
  if (fw > 0 || bw > 0) lanes = Math.max(1, Math.max(fw, 0) + Math.max(bw, 0));
  else {
    const l = intTag(tags.lanes);
    if (l > 0 && l <= 16) lanes = l;
  }
  let full;
  const wTag = firstNumber(tags.width);
  if (wTag >= 2 && wTag <= 40) full = wTag;
  else if (lanes > 0) full = lanes * laneW;
  else full = defLanes * laneW;
  // парковочные полосы: +2.2 м за размеченную сторону
  let sides = 0;
  const pl = (v) => v !== undefined && v !== 'no' && v !== 'separate';
  if (pl(tags['parking:lane:both'])) sides += 2;
  else {
    if (pl(tags['parking:lane:left'])) sides++;
    if (pl(tags['parking:lane:right'])) sides++;
  }
  if (tags['parking:both'] === 'lane' || tags.parking === 'lane') sides += 2;
  else {
    if (tags['parking:left'] === 'lane') sides++;
    if (tags['parking:right'] === 'lane') sides++;
  }
  sides = Math.min(sides, 2);
  full += 2.2 * sides;
  full = Math.min(Math.max(full, 2.5), 28);
  return { full, lanes: lanes > 0 ? lanes : defLanes };
}

/** Покрытие SURF по тегам surface, иначе по классу */
export function roadSurface(tags, cls) {
  const t = tags.surface;
  switch (t) {
    case 'asphalt':
    case 'paved': return SURF.ASPHALT;
    case 'concrete':
    case 'concrete:plates': return SURF.CONCRETE;
    case 'paving_stones':
    case 'sett':
    case 'unhewn_cobblestone':
    case 'compacted': return SURF.PAVING;
    case 'gravel':
    case 'pebblestone':
    case 'fine_gravel':
    case 'wood': return SURF.GRAVEL;
    case 'unpaved': return (cls === ROAD.TRACK || cls === ROAD.PATH) ? SURF.DIRT : SURF.GRAVEL;
    case 'dirt':
    case 'ground':
    case 'mud': return SURF.DIRT;
    case 'grass': return SURF.GRASS;
    case 'sand': return SURF.SAND;
    default: break;
  }
  if (t) return SURF.GRAVEL; // незнакомое значение — считаем гравийным
  if (isCarRoad(cls) || cls === ROAD.CYCLEWAY || cls === ROAD.MOTORWAY) return SURF.ASPHALT;
  if (cls === ROAD.PEDESTRIAN || cls === ROAD.FOOTWAY) return SURF.PAVING;
  if (cls === ROAD.PATH || cls === ROAD.TRACK) return SURF.DIRT;
  if (cls === ROAD.STEPS) return SURF.CONCRETE;
  return SURF.ASPHALT;
}

/** Флаги RF (без BRIDGE — он покусочно) */
export function roadFlags(tags, cls) {
  let f = 0;
  const ow = tags.oneway;
  if (ow === 'yes' || ow === '1' || ow === 'true' || ow === '-1' || ow === 'reverse'
    || cls === ROAD.MOTORWAY || tags.junction === 'roundabout') f |= RF.ONEWAY;
  if (tags.tunnel !== undefined && tags.tunnel !== 'no') f |= RF.TUNNEL;
  if (tags.highway === 'footway' && tags.footway === 'sidewalk') f |= RF.RAISED;
  if (cls === ROAD.STEPS) f |= RF.STEPS;
  const noVal = (v) => v === 'no' || v === 'separate';
  const sl = tags['sidewalk:left'], sr = tags['sidewalk:right'], sb = tags['sidewalk:both'];
  if (sl !== undefined || sr !== undefined || sb !== undefined) {
    if (sb !== undefined && !noVal(sb)) f |= RF.SIDEWALK_L | RF.SIDEWALK_R;
    if (!noVal(sl)) f |= RF.SIDEWALK_L;
    if (!noVal(sr)) f |= RF.SIDEWALK_R;
  } else {
    const s = tags.sidewalk;
    if (s === 'left' || s === 'both' || s === 'yes') f |= RF.SIDEWALK_L;
    if (s === 'right' || s === 'both' || s === 'yes') f |= RF.SIDEWALK_R;
    if (s === undefined && (cls === ROAD.PRIMARY || cls === ROAD.SECONDARY)) f |= RF.SIDEWALK_L | RF.SIDEWALK_R;
  }
  return f;
}

const HOUSES = new Set(['house', 'detached', 'semidetached_house', 'terrace', 'farm', 'hut', 'cabin', 'dacha']);
const PUBLICS = new Set(['school', 'kindergarten', 'university', 'college', 'hospital', 'government', 'public',
  'office', 'civic', 'police', 'fire_station', 'townhall', 'courthouse', 'post_office', 'library', 'museum']);
const INDUSTRIALS = new Set(['industrial', 'warehouse', 'manufacture', 'hangar', 'factory']);
const CHURCHES = new Set(['church', 'cathedral', 'chapel', 'monastery', 'temple', 'mosque', 'religious']);
const COMMERCIALS = new Set(['commercial', 'retail', 'supermarket', 'kiosk', 'pavilion', 'train_station', 'transportation']);
const SHEDS = new Set(['shed', 'service', 'carport', 'outbuilding', 'barn']);

/** Тип здания BLD по тегу building */
export function bldKind(tags) {
  const b = (tags.building || '').toLowerCase();
  if (HOUSES.has(b)) return BLD.HOUSE;
  if (b === 'dormitory' || b === 'hotel') return BLD.PUBLIC;
  if (b === 'apartments' || b === 'apartment' || b === 'block' || b === 'residential') return BLD.BLOCK;
  if (b === 'garages') return BLD.GARAGE;
  if (INDUSTRIALS.has(b)) return BLD.INDUSTRIAL;
  if (b === 'garage') return BLD.GARAGE;
  if (SHEDS.has(b)) return BLD.SHED;
  if (CHURCHES.has(b)) return BLD.CHURCH;
  if (COMMERCIALS.has(b)) return BLD.COMMERCIAL;
  if (PUBLICS.has(b)) return BLD.PUBLIC;
  if (b === 'yes') {
    const lv = intTag(tags['building:levels']);
    return lv >= 3 ? BLD.BLOCK : BLD.HOUSE;
  }
  return BLD.HOUSE;
}

/** Высота стен (м) по тегам height/levels, иначе по таблице вида */
export function wallHeight(tags, kind, id) {
  const h = firstNumber(tags.height);
  if (h >= 2 && h <= 150) return h;
  const lv = intTag(tags['building:levels']);
  if (lv > 0 && lv <= 60) return lv * 3.0;
  switch (kind) {
    case BLD.HOUSE: return hash10('h' + id) < 3 ? 5.6 : 2.8;
    case BLD.BLOCK: return [5, 5, 9, 5, 4, 9, 5, 5, 9, 4][hash10('b' + id)] * 3.0;
    case BLD.PUBLIC: return 3 * 3.0;
    case BLD.INDUSTRIAL: return 7;
    case BLD.GARAGE: return 2.6;
    case BLD.SHED: return 2.3;
    case BLD.CHURCH: return 12;
    case BLD.COMMERCIAL: return 2 * 3.0;
    default: return 3;
  }
}
const hash10 = (s) => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 33) ^ s.charCodeAt(i)) >>> 0;
  return h % 10;
};

/** Крыша: GABLE у домов/церквей и явно двускатных форм */
export function roofOf(tags, kind) {
  const rs = (tags['roof:shape'] || '').toLowerCase();
  if (rs === 'gabled' || rs === 'hipped' || rs === 'half-hipped' || rs === 'gambrel') return ROOF.GABLE;
  if (kind === BLD.HOUSE || kind === BLD.CHURCH) return ROOF.GABLE;
  return ROOF.FLAT;
}

const PARK_LEISURE = new Set(['park', 'garden', 'golf_course', 'nature_reserve', 'playground', 'pitch',
  'stadium', 'track', 'dog_park', 'sports_centre']);

/** ID покрытия COVER по тегам полигона; −1 — не красим */
export function coverOf(tags) {
  const lu = tags.landuse, nat = tags.natural, lei = tags.leisure, am = tags.amenity;
  if (lu === 'farmland' || lu === 'meadow' || lu === 'greenfield' || lu === 'vineyard') return COVER.FIELD;
  if (nat === 'meadow' || nat === 'grassland' || nat === 'heath' || nat === 'scrub') return COVER.FIELD;
  if (lu === 'forest' || lu === 'orchard') return COVER.FOREST;
  if (nat === 'wood') return COVER.FOREST;
  if (lei && PARK_LEISURE.has(lei)) return COVER.PARK;
  if (lu === 'cemetery') return COVER.CEMETERY;
  if (lu === 'residential' || lu === 'farmyard' || lu === 'retail' || lu === 'commercial'
    || lu === 'education' || lu === 'institutional' || lu === 'recreation_ground') return COVER.YARD;
  if (lu === 'industrial' || lu === 'railway' || lu === 'brownfield' || lu === 'construction'
    || lu === 'landfill' || lu === 'quarry' || lu === 'military') return COVER.INDUSTRIAL;
  if (am === 'parking') return COVER.PARKING;
  if (nat === 'sand' || nat === 'beach') return COVER.SAND;
  if (nat === 'bare_rock') return COVER.ROCK;
  if (nat === 'water' || tags.waterway === 'riverbank' || lu === 'reservoir' || lu === 'basin' || lu === 'pond') return COVER.WATER;
  return -1;
}

/** Водная поверхность для вырезки рельефа */
export function isWaterPoly(tags) {
  return tags.natural === 'water' || tags.waterway === 'riverbank'
    || tags.landuse === 'reservoir' || tags.landuse === 'basin' || tags.landuse === 'pond';
}

/** Плоские заасфальтированные площади (pave); возвращает SURF или −1 */
export function paveOf(tags) {
  if (tags.amenity === 'parking') {
    const p = tags.parking;
    if (p === 'underground' || p === 'multi_storey' || p === 'street_side' || p === 'lane' || p === 'rooftop') return -1;
    if (tags['building:levels'] !== undefined && tags.building === 'parking') return -1;
    const st = tags.surface;
    if (st) return roadSurface(tags, ROAD.SERVICE);
    return SURF.ASPHALT;
  }
  if (tags.highway === 'pedestrian' && tags.area === 'yes') return SURF.PAVING;
  if (tags.place === 'square') return SURF.PAVING;
  if (tags.amenity === 'bicycle_parking' || tags.amenity === 'marketplace') return SURF.PAVING;
  return -1;
}

/** POI-тип точечного объекта; −1 — не метка */
export function poiOf(tags) {
  const a = tags.amenity, s = tags.shop, r = tags.railway;
  if (a === 'fuel') return POI.FUEL;
  if (r === 'station' || r === 'halt' || a === 'bus_station') return POI.TRANSPORT;
  if (a === 'hospital' || a === 'clinic') return POI.MED;
  if (a === 'school' || a === 'kindergarten' || a === 'university' || a === 'college') return POI.EDU;
  if (a === 'theatre' || a === 'cinema' || a === 'library' || a === 'arts_centre' || a === 'community_centre') return POI.CULTURE;
  if (a === 'place_of_worship') return POI.WORSHIP;
  if (a === 'townhall' || a === 'courthouse' || a === 'police' || a === 'post_office' || a === 'marketplace') return POI.CIVIC;
  if (s === 'mall' || s === 'supermarket' || s === 'department_store') return POI.SHOP;
  if (tags.tourism) return POI.TOURISM;
  if (tags.historic) return POI.HISTORIC;
  return -1;
}

/** PLACE-тип для node place=* */
export function placeOf(tags) {
  const p = tags.place;
  if (p === 'suburb' || p === 'quarter') return PLACE.SUBURB;
  if (p === 'neighbourhood') return PLACE.NEIGHBOURHOOD;
  if (p === 'village' || p === 'hamlet' || p === 'town') return PLACE.VILLAGE;
  return -1;
}

/** DOT-тип точечного объекта; −1 — не берём */
export function dotOf(tags) {
  if (tags.highway === 'street_lamp') return DOT.LAMP;
  if (tags.power === 'pole' || tags.power === 'catenary_mast') return DOT.POLE;
  if (tags.highway === 'traffic_signals') return DOT.TRAFFIC_LIGHT;
  if (tags.highway === 'bus_stop') return DOT.BUS_STOP;
  return -1;
}

/** Ограждение: BAR-тип и высота по умолчанию; −1 — не берём */
export function barOf(tags) {
  const h = firstNumber(tags.height);
  const H = (def) => (Number.isFinite(h) && h >= 0.3 && h <= 20 ? h : def);
  switch (tags.barrier) {
    case 'fence': return { bar: BAR.FENCE, h: H(1.6) };
    case 'handrail': return { bar: BAR.FENCE, h: H(0.9) };
    case 'chain': return { bar: BAR.FENCE, h: H(1.0) };
    case 'wall':
    case 'city_wall': return { bar: BAR.WALL, h: H(1.8) };
    case 'guard_rail': return { bar: BAR.GUARDRAIL, h: H(0.8) };
    case 'hedge': return { bar: BAR.HEDGE, h: H(1.5) };
    case 'retaining_wall': return { bar: BAR.RETAINING, h: H(1.0) };
    default: return null;
  }
}

/** Разбор сырых ответов Overpass → карты объектов (дедуп по type:id) */
export function collectElements(texts) {
  const ways = new Map(), rels = new Map(), nodes = new Map();
  for (const text of texts) {
    const obj = JSON.parse(text);
    for (const el of obj.elements) {
      if (el.type === 'way' && Array.isArray(el.geometry)) {
        const pts = [];
        for (const g of el.geometry) {
          if (g && Number.isFinite(g.lat) && Number.isFinite(g.lon)) pts.push([g.lat, g.lon]);
        }
        if (pts.length >= 2) ways.set(el.id, { id: el.id, tags: el.tags || {}, pts });
      } else if (el.type === 'relation' && Array.isArray(el.members)) {
        const members = [];
        for (const m of el.members) {
          if (m.type === 'way' && Array.isArray(m.geometry)) {
            const pts = [];
            for (const g of m.geometry) {
              if (g && Number.isFinite(g.lat) && Number.isFinite(g.lon)) pts.push([g.lat, g.lon]);
            }
            if (pts.length >= 2) members.push({ type: 'way', ref: m.ref, role: m.role || '', pts });
          } else if (m.type === 'node' && Number.isFinite(m.lat)) {
            members.push({ type: 'node', ref: m.ref, role: m.role || '', lat: m.lat, lon: m.lon });
          }
        }
        rels.set(el.id, { id: el.id, tags: el.tags || {}, members });
      } else if (el.type === 'node' && Number.isFinite(el.lat)) {
        nodes.set(el.id, { id: el.id, lat: el.lat, lon: el.lon, tags: el.tags || {} });
      }
    }
  }
  return { ways, rels, nodes };
}

/** Кольца полигона из relation: внешние и внутренние (сшивка по концам линий) */
export function relationRings(rel) {
  const rings = stitchRings(rel.members.filter((m) => m.type === 'way').map((m) => ({ role: m.role, pts: m.pts })));
  const outers = rings.filter((r) => r.role !== 'inner').map((r) => r.pts);
  const inners = rings.filter((r) => r.role === 'inner').map((r) => r.pts);
  return { outers, inners };
}
