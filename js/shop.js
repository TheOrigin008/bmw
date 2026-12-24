// js/shop.js — каталог запчастей и расходников: коробки передач, шины, масла, антифризы.
//
// КОНЦЕПЦИЯ: в гаражном магазине выбирается «комплектация» машины — коробка, шины и
// расходники для ТО. Коробка и шины меняют физику езды (эффективный spec), масло и
// антифриз — состав шагов ТО и цвет струй/канистр. Цены масел и антифризов — за литр,
// списываются по факту заливки в service.js.

/** Коробки передач. gears/finalDrive подменяют моторные в эффективном spec. */
export const GEARBOXES = [
  { id: 'getrag260', name: 'Getrag 260G', type: 'manual', gears: [3.72, 2.02, 1.35, 1.00, 0.81], finalDrive: 3.45,
    price: 45000, year: 1987, desc: 'Родная 5-ступка «четвёрок». Короткая, честная, с механическим чувством переключений.' },
  { id: 'getrag280', name: 'Getrag 280Z', type: 'manual', gears: [3.35, 1.99, 1.42, 1.00, 0.83], finalDrive: 3.15,
    price: 65000, year: 1990, desc: '5-ступка «шестёрок» — длиннее и спокойнее, держит большой момент.' },
  { id: 'getrag420', name: 'Getrag 420G', type: 'manual', gears: [4.23, 2.52, 1.66, 1.24, 1.00, 0.83], finalDrive: 3.15,
    price: 125000, year: 1992, desc: '6-ступка из гоночной M36 — передачи чаще, движок всегда в тонусе.' },
  { id: 'zf4hp22', name: 'ZF 4HP22', type: 'auto', gears: [2.80, 1.53, 1.00, 0.73], finalDrive: 3.64,
    price: 38000, year: 1986, desc: 'Классический 4-ступ автомат. Гидротрансформатор тянет с низов, переключения неторопливые.' },
  { id: 'zf5hp18', name: 'ZF 5HP18', type: 'auto', gears: [3.57, 2.20, 1.50, 1.00, 0.80], finalDrive: 3.45,
    price: 95000, year: 1991, desc: '5-ступ автомат с электронным управлением — плавные переключения и пятая для трассы.' },
  { id: 'zf5hp24', name: 'ZF 5HP24', type: 'auto', gears: [3.55, 2.24, 1.54, 1.09, 0.79], finalDrive: 3.15,
    price: 140000, year: 1996, desc: 'Топовый 5-ступ автомат для V8. Держит момент, переключается почти незаметно.' },
];

/** Шины: grip — множитель сцепления (1 = сток). Влияет на разгон и скольжения в заносе. */
export const TIRES = [
  { id: 'kama', name: 'Кама-205', brand: 'KAMA', grip: 0.86, price: 9000, year: 2024,
    desc: 'Бюджетная всесезонка. Ехать можно, но машина скользит раньше, чем хочется.' },
  { id: 'dunlop', name: 'Dunlop SP Sport', brand: 'DUNLOP', grip: 1.00, price: 24000, year: 1996,
    desc: 'Стоковый выбор E36 — предсказуемая и сбалансированная.' },
  { id: 'bridgestone', name: 'Bridgestone Potenza', brand: 'BRIDGESTONE', grip: 1.08, price: 38000, year: 1998,
    desc: 'Спортивная резина: цепляется заметно злее, ручник радует.' },
  { id: 'michelin', name: 'Michelin Pilot Sport', brand: 'MICHELIN', grip: 1.15, price: 52000, year: 2000,
    desc: 'Максимум сцепления. Разгон — без пробуксовок, занос — только по заказу.' },
];

/** Масла: price — за литр (списывается по факту заливки). tune — бонус к моменту.
 *  cold: true — 0W-масло, не замерзает зимой; без флага зимой на морозе мотор не завести. */
export const OILS = [
  { id: 'semi', name: 'Полусинтетика 10W-40', brand: 'ВСЁ ПО 500', label: '10W-40', color: '#5a5148', price: 350,
    desc: 'Что было на полке у ворот. Двигатель работает, и ладно.' },
  { id: 'lukoil', name: 'Лукойл Люкс 5W-40', brand: 'ЛУКОЙЛ', label: '5W-40', color: '#2456a8', price: 800,
    desc: 'Наш ответ немецким канистрам. Летом — отлично, зимой запнешься.' },
  { id: 'castrol', name: 'Castrol GTX 5W-40', brand: 'CASTROL', label: '5W-40', color: '#b98f1e',
    price: 1100, desc: 'Золотой стандарт для рядных моторов BVM.' },
  { id: 'ravenol', name: 'Ravenol MPF 5W-40', brand: 'RAVENOL', label: '5W-40', color: '#1d7a4a', price: 1500,
    desc: 'Немецкая классика с зелёной этикеткой. Тихая работа и стабильное давление на горячую.' },
  { id: 'liquimoly', name: 'Liqui Moly Molygen 5W-40', brand: 'LIQUI MOLY', label: '5W-40', color: '#b3251e',
    price: 1700, desc: 'С молибденом. Мотор крутится чуть легче.' },
  { id: 'motul', name: 'Motul 300V Competition 5W-30', brand: 'MOTUL', label: '5W-30', color: '#1c3c6e',
    price: 2700, tune: 0.03, desc: 'Гоночное масло: +3% момента. Для S50 — как надо, для стока — роскошь.' },
  { id: 'lukoil-arctica', name: 'Лукойл Арктика 0W-40', brand: 'ЛУКОЙЛ', label: '0W-40', color: '#3a76c4', price: 950, cold: true,
    desc: '0W — прокачивается на любом морозе. Зимний выбор без разорения.' },
  { id: 'castrol-0w30', name: 'Castrol Magnatec 0W-30', brand: 'CASTROL', label: '0W-30', color: '#7a5cb8', price: 1400, cold: true,
    desc: '«Молекулы пристают к металлу» — и на холодную сразу масляная плёнка.' },
  { id: 'motul-0w8', name: 'Motul 300V 0W-8 Factory', brand: 'MOTUL', label: '0W-8', color: '#0e2f5c', price: 3200, cold: true, tune: 0.04,
    desc: 'Гоночное ультратонкое: +4% момента и зима не страшна. Дорого, зато красиво.' },
];

/** Антифризы: заливается в радиатор отдельным этапом ТО. price — за литр. */
export const COOLANTS = [
  { id: 'water', name: 'Вода из колонки', brand: 'H2O', label: 'ВОДА', color: '#3d6ea8', price: 40,
    desc: 'Бесплатно почти. Летом — вариант, зимой помпа встречает лёд.' },
  { id: 'g11', name: 'Антифриз G11', brand: 'COOLANT', label: 'G11', color: '#27ae4e', price: 260,
    desc: 'Классический зелёный силикатный. Родной вариант для старых BVM.' },
  { id: 'g12', name: 'Антифриз G12', brand: 'COOLANT', label: 'G12', color: '#c0281f', price: 480,
    desc: 'Красный карбоксилатный — то, что льют в E36 с завода.' },
  { id: 'g13', name: 'Антифриз G13', brand: 'COOLANT', label: 'G13', color: '#8d47b8', price: 850,
    desc: 'Фиолетовый лобридный, ресурс «навсегда». Дороже, но зато по программе максимум.' },
];

/** Вместимость системы охлаждения E36, л */
export const COOLANT_LITERS = 6.5;

/** Масло в КПП. type должен совпадать с типом установленной коробки; liters — объём заправки. */
export const BOX_FLUIDS = [
  { id: 'gl4', name: 'GL-4 75W-80', brand: 'GETRAG', label: '75W-80', color: '#a8862c', type: 'manual', liters: 1.6, price: 900,
    desc: 'Трансмиссионное для механики. Меняется редко, но меняется.' },
  { id: 'gl5-motul', name: 'Motul Gear 300 75W-110', brand: 'MOTUL', label: '75W-110', color: '#123c2e', type: 'manual', liters: 1.6, price: 1900,
    desc: 'Спортивное трансмиссионное — чётче включения передач.' },
  { id: 'zf-lifeguard6', name: 'ZF LifeguardFluid 6', brand: 'ZF', label: 'ATF-6', color: '#8f2f3a', type: 'auto', liters: 8.0, price: 1400,
    desc: 'Родная ATF для 5HP. Заливать только «жёлтую банку ZF», иначе гидроблок обидится.' },
  { id: 'atf-generic', name: 'ATF Dexron III', brand: 'ATF', label: 'DEXRON', color: '#b3342a', type: 'auto', liters: 8.0, price: 700,
    desc: 'Универсальная ATF подешевле. Автомату Normal — хватит.' },
];

/** Набор фильтров для наряда «Фильтры»: стоимости запчастей, ₽ */
export const FILTER_PARTS = { air: 1200, fuel: 1500 };

export const byId = (list, id, fallbackIndex = 0) => list.find((x) => x.id === id) || list[fallbackIndex];

/** Эффективный spec для езды: мотор + коробка + масло (+тюнинг, +признак «0W») + шины. */
export function effectiveSpec(engine, box, oil, tire) {
  return {
    ...engine,
    gears: box ? box.gears : engine.gears,
    finalDrive: box ? box.finalDrive : engine.finalDrive,
    torqueNm: Math.round(engine.torqueNm * (1 + (oil && oil.tune ? oil.tune : 0))),
    name: engine.name + (box ? ' · ' + box.name : ''),
    oilLabel: oil ? oil.label : '',
    _auto: !!(box && box.type === 'auto'),
    _tireGrip: tire ? tire.grip : 1,
    _oilCold: !!(oil && oil.cold),
  };
}
