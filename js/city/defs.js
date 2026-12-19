// js/city/defs.js — общий словарь карты: им пользуются генератор тестовой карты (js/testmap.js),
// рантайм (js/city/*) и выпечка из OpenStreetMap (tools/bake-city.mjs, в игре не используется).
// Менять только синхронно с форматом тайла.
//
// ЕДИНИЦЫ: метры, секунды. Y вверх. Гараж стоит в мировом нуле, ворота смотрят в +X.
// Данные карты: манифест (сетка высот и покрытий, строки) и тайлы t/{ix}_{iz}.json (500×500 м).

/** Сторона тайла, м (x ∈ [ix·TILE, (ix+1)·TILE), z так же) */
export const TILE = 500;

/** Подъём полотна над рельефом (толщина асфальта) и обочина, на которой подъём спадает */
export const ROAD_LIFT = 0.04;
export const ROAD_SHOULDER = 1.5;
/** Высота бордюра у тротуаров */
export const CURB_H = 0.13;

/** Покрытия под колёсами (поле s у дорог, поле s у площадок) */
export const SURF = {
  ASPHALT: 0, CONCRETE: 1, PAVING: 2, GRAVEL: 3, DIRT: 4, GRASS: 5, SAND: 6, BED: 7,
};
/** Сцепление шины с покрытием */
export const SURF_MU = [0.95, 0.92, 0.9, 0.62, 0.56, 0.45, 0.38, 0.3];
/** Сопротивление качению */
export const SURF_ROLL = [0.013, 0.013, 0.022, 0.036, 0.05, 0.07, 0.09, 0.12];

/** Классы дорог по тегу highway */
export const ROAD = {
  MOTORWAY: 0, TRUNK: 1, PRIMARY: 2, SECONDARY: 3, TERTIARY: 4, RESIDENTIAL: 5,
  UNCLASSIFIED: 6, LIVING: 7, SERVICE: 8, PEDESTRIAN: 9, FOOTWAY: 10, CYCLEWAY: 11,
  PATH: 12, TRACK: 13, STEPS: 14, OTHER: 15,
};
/** Флаги дороги — биты поля f */
export const RF = {
  ONEWAY: 1,        // односторонняя
  BRIDGE: 2,        // мост: высоты полотна заданы полем y, рельеф под ним не тронут
  SIDEWALK_L: 4,    // у дороги есть свой тротуар слева по ходу
  SIDEWALK_R: 8,    // … справа
  TUNNEL: 16,       // тоннель: рельеф не режется
  RAISED: 32,       // сама дорожка приподнята как тротуар (footway=sidewalk)
  STEPS: 64,        // лестница: под ней рельеф — пандус
};

/** Типы зданий (поле k) */
export const BLD = { HOUSE: 0, BLOCK: 1, PUBLIC: 2, INDUSTRIAL: 3, GARAGE: 4, SHED: 5, CHURCH: 6, COMMERCIAL: 7 };
/** Крыши (поле r): плоская или двускатная (высота стен = поле t, конёк рантайм строит сам) */
export const ROOF = { FLAT: 0, GABLE: 1 };

/** Точечные объекты (поле dots) */
export const DOT = { TREE: 0, LAMP: 1, POLE: 2, TRAFFIC_LIGHT: 3, BUS_STOP: 4 };
/** Ограждения (поле bars): отрезки [x1, z1, x2, z2, тип, высота] */
export const BAR = { FENCE: 0, WALL: 1, GUARDRAIL: 2, HEDGE: 3, RETAINING: 4 };

/** Тип местности — растр cover.png, задаёт цвет земли и рассадку деревьев */
export const COVER = {
  DEFAULT: 0, GRASS: 1, FOREST: 2, YARD: 3, INDUSTRIAL: 4, WATER: 5, FIELD: 6, PARK: 7,
  SAND: 8, ROCK: 9, CEMETERY: 10, PARKING: 11,
};

/** Метки на карте (pois): [x, z, id названия, тип] */
export const POI = {
  FUEL: 0, SHOP: 1, FOOD: 2, CULTURE: 3, WORSHIP: 4, TRANSPORT: 5, MED: 6, EDU: 7,
  CIVIC: 8, TOURISM: 9, HISTORIC: 10,
};
/** Названия районов (places): [x, z, id названия, тип] */
export const PLACE = { SUBURB: 0, NEIGHBOURHOOD: 1, VILLAGE: 2 };
