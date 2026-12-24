// js/main.js — ядро «Моё баварское лето»: собирает модули, режимы, камеру и ввод
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createWorld } from './world.js?v=20b';
import { createTestMap } from './testmap.js?v=20b';
import { createMinimap } from './city/minimap.js?v=20b';
import { createSky } from './sky.js?v=20b';
import { createGarage } from './garage.js?v=20b';
import { createE36, CAR } from './car.js?v=20b';
import { ENGINES, buildEngine } from './engines.js?v=20b';
import { GEARBOXES, TIRES, OILS, COOLANTS, BOX_FLUIDS, effectiveSpec, byId } from './shop.js?v=20b';
import { AudioSys } from './audio.js?v=20b';
import { createDriving } from './driving.js?v=20b';
import { createMusic } from './music.js?v=20b';
import { mountHUD, createUI } from './ui.js?v=20b';
import { createService } from './service.js?v=20b';
import { createYa } from './ya.js?v=20b';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const SAVE_KEY = 'myBavarianSummer.v1';
const STARTING_CASH = 10_000_000;
const PAY = { oil: 60000, cool: 15000, gear: 20000, filters: 12000 };  // оплата за наряды
const fmt = (t) => `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const ease = (k) => (k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2);

mountHUD();
const ui = createUI();
const ya = createYa();

/* ============================ РЕНДЕР И КАМЕРА ============================ */
const renderer = new THREE.WebGLRenderer({ canvas: document.getElementById('c'), antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.05, 2600);
camera.position.set(2.52, 1.63, 3.13);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true; controls.dampingFactor = 0.08;
controls.minDistance = 0.35; controls.maxDistance = 13;
controls.minPolarAngle = 0.05; controls.maxPolarAngle = Math.PI * 0.92;
controls.target.set(0.23, 0.71, 0);
controls.autoRotate = false; controls.autoRotateSpeed = 0.6;
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

const garageMin = V(-5.4,.08,-4.02), garageMax = V(2.83,3.54,4.02);
const VIEW = {
  home: { pos: V(2.52, 1.63, 3.13), tgt: V(.23, .71, 0) },
};
let camTween = null;
function flyCamera(pos, tgt, dur = 1.25) { camTween = { t0: performance.now(), dur: dur * 1000, fp: camera.position.clone(), ft: controls.target.clone(), tp: pos.clone(), tt: tgt.clone() }; }
controls.addEventListener('start', () => (camTween = null));

/* ============================ МОДУЛИ ============================ */
// карта: по умолчанию — тестовая 1×1 км (js/testmap.js); ?map=bavaria — старая рукописная деревня
const params = new URLSearchParams(location.search);
let useMap = params.get('map') !== 'bavaria';
let world = null, city = null;
const mapSky = useMap ? createSky(scene, { radius: 2000, fog: [260, 2500] }) : null;   // свет в гараже
if (!useMap) world = createWorld(scene, renderer);
const garage = createGarage(scene);
// пол гаража и трава мира лежат на одной высоте y=0 и спорят за глубину — приподнимаем пол на 6 мм (ниже жёлтой разметки)
garage.group.traverse((o) => {
  if (o.isMesh && o.geometry && o.geometry.type === 'PlaneGeometry' && Math.abs(o.position.y) < 0.001 && (o.geometry.parameters?.width || 0) > 5) o.position.y = 0.006;
});
const car = createE36(); scene.add(car.group);
car.driverEye = car.driverEye || CAR.driverEye;
const audio = new AudioSys();

// карта собирается в фоне: гараж работает сразу, выезд открывается, когда тайлы вокруг гаража готовы
const DBG = { freeCam: null, cityError: null };
const cityReady = useMap
  ? Promise.resolve()
    .then(() => { city = createTestMap({ scene, renderer, sky: mapSky, garage }); return city.api.loadAround(0, 0); })
    .then(() => { city.api.update(0, 0, camera.position); return city; })
    .catch((e) => {
      DBG.cityError = String(e && e.stack || e);
      console.error('Карта не собралась:', e);
      ui.toast('Карта не собралась — включил старую деревню');
      useMap = false;
      scene.remove(mapSky.sky, mapSky.sun, mapSky.sun.target, mapSky.hemi);
      world = createWorld(scene, renderer);
      return null;
    })
  : Promise.resolve(null);

/* ---------- двигатели ---------- */
const rigs = new Map();
const buildRig = (id) => buildEngine(id, { mount: CAR.bay.mount.clone(), radiatorPorts: { top: car.bay.radiatorPorts.top.clone(), bottom: car.bay.radiatorPorts.bottom.clone() } });
const getRig = (id) => { if (!rigs.has(id)) rigs.set(id, buildRig(id)); return rigs.get(id); };

/* ---------- сохранение: сначала локальный сейв, затем облачный (Яндекс) ---------- */
function applySave(d) {
  if (!d) return false;
  try {
    if (ENGINES.some((e) => e.id === d.engineId)) G.engineId = d.engineId;
    G.owned = new Set(d.owned && d.owned.length ? d.owned : [G.engineId]);
    G.wallet = Number.isFinite(d.wallet) ? d.wallet : G.wallet;
    G.best = Number.isFinite(d.best) ? d.best : null;
    if (!d.boxId || GEARBOXES.some((b) => b.id === d.boxId)) G.boxId = d.boxId || null;
    if (TIRES.some((t) => t.id === d.tireId)) G.tireId = d.tireId;
    if (OILS.some((o) => o.id === d.oilId)) G.oilId = d.oilId;
    if (COOLANTS.some((c) => c.id === d.coolantId)) G.coolantId = d.coolantId;
    if (BOX_FLUIDS.some((f) => f.id === d.gbFluidId)) G.gbFluidId = d.gbFluidId;
    G.ownedBoxes = new Set(Array.isArray(d.ownedBoxes) ? d.ownedBoxes.filter((b) => GEARBOXES.some((x) => x.id === b)) : []);
    G.ownedTires = new Set(Array.isArray(d.ownedTires) && d.ownedTires.length ? d.ownedTires.filter((t) => TIRES.some((x) => x.id === t)) : ['dunlop']);
    if (d.season === 'winter' || d.season === 'summer') G.season = d.season;
    if (!d.funded) G.wallet = Math.max(G.wallet, STARTING_CASH);
    return true;
  } catch (e) { return false; }
}
const G = { mode: 'menu', engineId: 'm52b28', owned: new Set(['m52b28']), wallet: STARTING_CASH, best: null,
  boxId: null, tireId: 'dunlop', oilId: 'castrol', coolantId: 'g12', gbFluidId: null,
  ownedBoxes: new Set(), ownedTires: new Set(['dunlop']), season: 'summer' };
let save = function save() {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify({
      funded: true,
      engineId: G.engineId, owned: [...G.owned], wallet: G.wallet, best: G.best,
      boxId: G.boxId, tireId: G.tireId, oilId: G.oilId, coolantId: G.coolantId, gbFluidId: G.gbFluidId,
      ownedBoxes: [...G.ownedBoxes], ownedTires: [...G.ownedTires], season: G.season,
    }));
  } catch (e) { /* приватный режим */ }
};
(function loadLocal() {
  try { applySave(JSON.parse(localStorage.getItem(SAVE_KEY) || 'null')); } catch (e) { /* битое сохранение */ }
})();
// облачный сейв Яндекса применяем поверх, когда SDK ответит
const cloudSave = ya.init().then(() => ya.load()).then((d) => { applySave(d); }).catch(() => {});
save = (function (orig) { return function () { orig(); ya.saveData({ engineId: G.engineId, owned: [...G.owned], wallet: G.wallet, best: G.best, boxId: G.boxId, tireId: G.tireId, oilId: G.oilId, coolantId: G.coolantId, gbFluidId: G.gbFluidId, ownedBoxes: [...G.ownedBoxes], ownedTires: [...G.ownedTires], season: G.season, funded: true }); }; })(save);
/** эффективная машина: мотор + коробка + масло (+3% за гоночное) + шины (сцепление) */
const spec = () => effectiveSpec(
  ENGINES.find((e) => e.id === G.engineId) || ENGINES.find((e) => e.stock) || ENGINES[0],
  G.boxId ? byId(GEARBOXES, G.boxId) : null,
  byId(OILS, G.oilId, 1),
  byId(TIRES, G.tireId, 1),
);
let rig = getRig(G.engineId);
car.bay.mount.add(rig.group); rig.group.position.set(0, 0, 0); rig.group.rotation.set(0, 0, 0);

/* ---------- твины главного кода ---------- */
const tweens = [];
const tween = (dur, fn) => new Promise((res) => tweens.push({ t0: performance.now(), dur: dur * 1000, fn, res }));
function updateTweens(now) {
  for (let i = tweens.length - 1; i >= 0; i--) {
    const a = tweens[i], k = Math.min(1, (now - a.t0) / a.dur);
    a.fn(ease(k));
    if (k >= 1) { tweens.splice(i, 1); a.res(); }
  }
}
const until = (cond) => new Promise((res) => { const t = setInterval(() => { if (cond()) { clearInterval(t); res(); } }, 80); });

/* ---------- сценарий ТО ---------- */
const service = createService({
  scene, car, garage, ui, audio, camera,
  shop: () => {
    const box = G.boxId ? byId(GEARBOXES, G.boxId) : null;
    const type = box ? box.type : 'manual';                        // стоковая КПП — механика
    const pool = BOX_FLUIDS.filter((f) => f.type === type);
    return {
      oil: byId(OILS, G.oilId, 1),
      coolant: byId(COOLANTS, G.coolantId, 2),
      boxFluid: pool.find((f) => f.id === G.gbFluidId) || pool[0],
    };
  },
  onCamera: (pos, tgt) => flyCamera(pos, tgt, 1.25),
  onDone: ({ time, stars, engine, fluids, jobKind }) => {
    const net = PAY[jobKind] - fluids;                             // работа − купленные жидкости/запчасти
    G.wallet = Math.max(0, G.wallet + net);
    if (!G.best || time < G.best) G.best = time;
    save();
    ui.setDriveReady(true, '');
    ui.setGarageTools(true);
    ui.showWin({ stars, time, engine: engine.name, pay: net, fluids });
    flyCamera(VIEW.home.pos, VIEW.home.tgt, 1.4);
    // межуровневая реклама: не чаще раза в 3 минуты, звук глушим, GameplayAPI.stop/start
    jobCount++;
    if (ya.isYandex() && jobCount % 2 === 0) {
      setTimeout(async () => {
        const wasMuted = audio.muted;
        audio.muted = true; ya.gameplayStop();
        ui.hint('');
        await ya.showSticky();
        audio.muted = wasMuted; ya.gameplayStart();
        ui.hint('Выбери работу: <b>🛢 Масло</b>, <b>🧪 Антифриз</b>, <b>⚙ КПП</b> или <b>🌀 Фильтры</b>');
      }, 800);
    }
  },
});
let jobCount = 0;
service.setEngine(rig);

/* ---------- езда и музыка: создаются при первом входе, когда карта уже готова ---------- */
let driving = null, music = null, minimap = null;
let minimapOn = params.get('mini') !== '0';
function onDriveEvent(type) {
  if (type === 'engine-on') car.api.setLights(true);
  if (type === 'engine-off') car.api.setLights(false);
  if (type === 'parked') parked();
  if (type === 'minimap') { minimapOn = !minimapOn; if (minimap) minimap.setVisible(minimapOn); }
}
function ensureDriving() {
  if (driving) return driving;
  music = createMusic({ audio, rig: car, camera, renderer, ui });
  driving = createDriving({
    scene, camera, renderer, car, garage, audio, ui, music, onEvent: onDriveEvent,
    seasonFn: () => G.season,
    ground: city?.ground, statics: city?.statics, roads: city?.roads,
  });
  return driving;
}

/* ============================ РЕЖИМЫ ============================ */
function driveBlock() {
  if (G.mode === 'swap') return 'Дождись установки двигателя';
  if (service.active) return 'Сначала закончи ТО';
  if (!service.full) return 'В двигателе нет масла — сначала залей';
  if (garage.api.liftH > 0.05) return 'Опусти машину с подъёмника';
  return '';
}
async function enterDriving() {
  const why = driveBlock() || (useMap && !city ? 'Карта ещё собирается — подожди секунду' : '');
  if (why) { ui.toast(why); return; }
  audio.unlock();
  const d = ensureDriving();
  setDoors(false);
  G.mode = 'drive';
  await ui.fadeTo(1, 250);
  service.setHood(0);
  ui.hideWin(); ui.showSteps(false); ui.hint(''); ui.setGarageTools(false); ui.setAdEnabled(false);
  d.enter({ spec: spec(), rig: car });
  ya.gameplayStop();
  camTween = null;
  if (city && !minimap) minimap = createMinimap(city);
  if (minimap) minimap.setVisible(minimapOn);
  await ui.fadeTo(0, 250);
}
async function parked() {
  await ui.fadeTo(1, 250);
  if (minimap) minimap.setVisible(false);
  driving.exit();
  car.group.position.set(0, 0, 0); car.group.quaternion.set(0, 0, 0, 1);
  garage.api.setDoor(0);
  G.mode = 'garage';
  ui.setGarageTools(true); ui.crosshair(false); ui.setDriveReady(true, ''); ui.setAdEnabled(true);
  camera.position.copy(VIEW.home.pos); controls.target.copy(VIEW.home.tgt); camTween = null;
  await ui.fadeTo(0, 250);
  ya.gameplayStart();
  ui.toast('Загнали в гараж. Можно свапнуть мотор посерьёзнее 🔧');
}

/* ---------- магазин ---------- */
/* ---------- наряды: перед стартом выбираем, ЧЕМ заправляем ---------- */
function startJob(kind) {
  if (G.mode === 'drive' || G.mode === 'swap') return;
  if (service.active && !service.done) { ui.toast('Сначала закончи текущую работу'); return; }
  audio.unlock();
  ui.hideWin();
  if (kind === 'filters') {                     // фильтры — без выбора жидкостей
    ui.setGarageTools(false);
    service.start(0, kind);
    return;
  }
  const list = kind === 'oil' ? OILS : kind === 'cool' ? COOLANTS : BOX_FLUIDS;
  const cur = kind === 'oil' ? G.oilId : kind === 'cool' ? G.coolantId : G.gbFluidId;
  const title = kind === 'oil' ? 'Какое масло льём?' : kind === 'cool' ? 'Какой антифриз льём?' : 'Масло для твоей КПП';
  ui.pickFluid(title, list, cur, (it) => {
    if (!it) { ui.setGarageTools(true); return; }
    if (kind === 'oil') G.oilId = it.id;
    else if (kind === 'cool') G.coolantId = it.id;
    else G.gbFluidId = it.id;
    save();
    ui.setGarageTools(false);
    service.start(0, kind);
  });
}
function openStore() {
  if (G.mode === 'drive' || G.mode === 'swap') return;
  audio.unlock();
  const busy = (service.active && !service.done) || garage.api.liftH > 0.05;
  const box = G.boxId ? byId(GEARBOXES, G.boxId) : null;
  const oil = byId(OILS, G.oilId, 1), cool = byId(COOLANTS, G.coolantId, 2), tire = byId(TIRES, G.tireId, 1);
  ui.openStore({
    wallet: G.wallet, busy,
    installed: {
      boxName: box ? box.name : 'сток',
      tireName: tire.name, oilName: oil.name, coolantName: cool.name,
    },
    cats: [
      { id: 'engine', name: 'Двигатели', items: ENGINES.map((e) => ({
        id: e.id, name: e.name, tag: `${e.layout} · ${e.disp.toFixed(1)} л · ${e.year}`, desc: e.desc,
        stats: [['л.с.', e.powerHp], ['Нм', e.torqueNm], ['0–100', e.zeroTo100.toFixed(1) + ' с'], ['масло', e.oilLiters.toFixed(1) + ' л']],
        price: e.price, owned: G.owned.has(e.id), selected: e.id === G.engineId })) },
      { id: 'box', name: 'Коробки', selectable: true, items: [
        { id: '__stock', name: 'Сток КПП', tag: 'как с завода', desc: 'Родная коробка: передачи берутся из спецификации текущего мотора.',
          stats: [['передач', String(spec().gears.length)], ['тип', 'механика']], price: 0, owned: true, selected: !G.boxId },
        ...GEARBOXES.map((b) => ({
          id: b.id, name: b.name, tag: `${b.type === 'auto' ? 'автомат' : 'механика'} · ${b.gears.length} ступ. · ${b.year}`, desc: b.desc,
          stats: [['передач', String(b.gears.length)], ['тип', b.type === 'auto' ? 'автомат' : 'механика'], ['главная пара', String(b.finalDrive)]],
          price: b.price, owned: G.ownedBoxes.has(b.id), selected: G.boxId === b.id })),
      ] },
      { id: 'tire', name: 'Шины', selectable: true, items: TIRES.map((t) => ({
        id: t.id, name: t.name, tag: `${t.brand} · комплект`, desc: t.desc,
        stats: [['сцепление', '×' + t.grip.toFixed(2)], ['разгон/тормоз', t.grip >= 1.08 ? 'отлично' : t.grip >= 1 ? 'штатно' : 'прохладно']],
        price: t.price, owned: G.ownedTires.has(t.id), selected: G.tireId === t.id })) },
      { id: 'fluid', name: 'Масло и антифриз', selectable: true, items: [
        ...OILS.map((o) => ({
          id: o.id, name: o.name, tag: `масло · ${o.price} ₽/л${o.cold ? ' · 0W — зима' : ''}`, desc: o.desc,
          stats: [['за литр', o.price + ' ₽'], ['на ТО ~', '~' + Math.round(o.price * 6.5) + ' ₽'], ...(o.tune ? [['момент', '+' + Math.round(o.tune * 100) + '%']] : [])],
          price: 0, owned: true, selected: G.oilId === o.id })),
        ...COOLANTS.map((c) => ({
          id: c.id, name: c.name, tag: `антифриз · ${c.price} ₽/л`, desc: c.desc,
          stats: [['за литр', c.price + ' ₽'], ['на ТО ~', '~' + Math.round(c.price * 6.5) + ' ₽']],
          price: 0, owned: true, selected: G.coolantId === c.id })),
        ...BOX_FLUIDS.map((f) => ({
          id: f.id, name: f.name, tag: `масло КПП · ${f.type === 'auto' ? 'автомат' : 'механика'} · ${f.price} ₽/л`, desc: f.desc,
          stats: [['за литр', f.price + ' ₽'], ['объём', f.liters + ' л'], ['тип', f.type === 'auto' ? 'АКПП' : 'МКПП']],
          price: 0, owned: true, selected: G.gbFluidId === f.id })),
      ] },
    ],
    onPick: pickItem,
  });
}

async function pickItem(catId, it) {
  if (catId === 'engine') return pickEngine(it);
  const buy = (ownedSet) => {
    if (!ownedSet.has(it.id)) {
      if (G.wallet < it.price) { ui.toast('Не хватает денег — сделай ещё пару ТО'); return false; }
      G.wallet -= it.price; ownedSet.add(it.id);
    }
    return true;
  };
  if (catId === 'box') {
    if (it.id === '__stock') { G.boxId = null; ui.toast('Вернули стоковую коробку'); }
    else { if (!buy(G.ownedBoxes)) return; G.boxId = it.id; ui.toast(`Коробка ${it.name} установлена`); }
  } else if (catId === 'tire') {
    if (!buy(G.ownedTires)) return;
    G.tireId = it.id;
    ui.toast(`Шины ${it.name} — сцепление ×${it.grip.toFixed(2)}`);
  } else if (catId === 'fluid') {
    if (OILS.some((o) => o.id === it.id)) { G.oilId = it.id; ui.toast(`На следующем ТО льём ${it.name}`); }
    else { G.coolantId = it.id; ui.toast(`Антифриз на следующем ТО: ${it.name}`); }
  }
  ui.setEngine(spec()); save();
}

async function pickEngine(row) {
  try {
  const e = ENGINES.find((x) => x.id === row.id) || row;   // настоящий spec мотора — у строки магазина полей нет
  if (e.id === G.engineId) return;
  if (!G.owned.has(e.id)) {
    if (G.wallet < e.price) { ui.toast('Не хватает денег — сделай ещё пару ТО'); return; }
    G.wallet -= e.price; G.owned.add(e.id);
  }
  setDoors(false);
  G.mode = 'swap';
  garage.api.setLift(0);
  const h0 = service.hoodT;
  await tween(1.0, (k) => service.setHood(h0 + (1 - h0) * k));          // капот открыт — кран-балке нужен доступ
  await until(() => garage.api.liftH < 0.02);
  const newRig = getRig(e.id);
  service.forget(newRig);
  G.engineId = e.id; rig = newRig;
  ui.setEngine(spec()); ui.setDriveReady(false, driveBlock()); save();
  service.swap(newRig, (r, liftY) => {
    car.bay.mount.add(r.group);
    r.group.position.set(0, liftY, 0); r.group.rotation.set(0, 0, 0); r.group.visible = true;
  }, () => {
    // после свапа — выбор масла для нового мотора
    ui.pickFluid('Мотор стоит. Какое масло льём?', OILS, G.oilId, (it) => {
      if (it) { G.oilId = it.id; save(); }
      service.start(1, 'oil');
    });
  });
  G.mode = 'garage';
  } catch (err) {
    window.__swapErr = (err && err.stack) || String(err);
    G.mode = 'garage';
    try { service.cancel(); } catch (e2) {}
    ui.toast('Ошибка свапа — смотри консоль');
  }
}

/* ============================ UI-КНОПКИ ============================ */
const TOUCH_ONLY = ('ontouchstart' in window) && !matchMedia('(pointer: fine)').matches;
ui.showStart((G.best ? `Лучшее время ТО: <b>${fmt(G.best)}</b> · ` : '') +
  `Кошелёк механика: <b>${G.wallet.toLocaleString('ru-RU')} ₽</b>` +
  (useMap ? ' · Карта: <b>тестовая, 1×1 км</b>' : '') +
  (TOUCH_ONLY ? '<br><b>⚠ Игра рассчитана на компьютер с клавиатурой и мышью</b>' : ''));
ui.onStart(() => {
  audio.unlock(); ui.hideStart(); ui.setGarageTools(true); ui.setEngine(spec());
  ui.setAdEnabled(true);
  ya.gameplayStart();
  ui.setDriveReady(!driveBlock(), driveBlock() || 'нет масла — сделай ТО');
  ui.setJobsEnabled(true);
  ui.setSeason(G.season);
  world?.api?.setSeason && world.api.setSeason(G.season);   // зима-визуал есть только у карты «Бавария»
  G.mode = 'garage'; controls.autoRotate = false;
  flyCamera(VIEW.home.pos, VIEW.home.tgt, 1.4);
  ui.hint('Выбери работу: <b>🛢 Масло</b>, <b>🧪 Антифриз</b>, <b>⚙ КПП</b> или <b>🌀 Фильтры</b> — запчасти в <b>🛒 Магазине</b>');
});
ui.onMute(() => { audio.unlock(); audio.muted = !audio.muted; ui.setMuted(audio.muted); });
ui.onSeason(() => {
    audio.unlock();
    G.season = G.season === 'winter' ? 'summer' : 'winter';
    ui.setSeason(G.season);
    world?.api?.setSeason && world.api.setSeason(G.season);   // зима-визуал есть только у карты «Бавария»
    save();
    ui.toast(G.season === 'winter' ? '❄ Зима! На 5W/10W мотор может не завестись — лей 0W' : '☀ Лето. Любое масло по вкусу');
  });
  ui.onAd(async () => {
  if (G.mode === 'drive' || G.mode === 'swap') return;
  audio.unlock();
  const wasMuted = audio.muted;
  audio.muted = true; ya.gameplayStop();
  ui.setAdEnabled(false);
  const ok = await ya.showRewarded();
  audio.muted = wasMuted; ya.gameplayStart();
  ui.setAdEnabled(true);
  if (ok) { G.wallet += 50000; save(); ui.toast('💰 +50 000 ₽ за просмотр'); ui.setEngine(spec()); }
});
ui.onOil(() => startJob('oil'));
ui.onCool(() => startJob('cool'));
ui.onGear(() => startJob('gear'));
ui.onFilters(() => startJob('filters'));
ui.onSwap(() => openStore());
function setDoors(open) {
  for (const id of Object.keys(car.doors)) car.api.setDoor(id, open ? 1 : 0);
  ui.showDoorsOpen(open);
}
ui.onDoors(() => {
  if (G.mode === 'garage') setDoors(!car.doors.FL.userData.tgt);
});
ui.onCloseSwap(() => ui.closeSwap());
ui.onDrive(enterDriving);
ui.onWinDrive(enterDriving);
ui.onWinStay(() => ui.hideWin());

/* ============================ ВВОД ============================ */
const raycaster = new THREE.Raycaster(), ndc = new THREE.Vector2();
function pickAt(e) {
  ndc.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  return service.pick(raycaster);
}
let down = null, pressing = false, hoverAt = 0;
renderer.domElement.addEventListener('pointerdown', (e) => {
  audio.unlock();
  if (G.mode !== 'garage' || ui.swapOpen) return;
  down = { x: e.clientX, y: e.clientY };
  const p = pickAt(e);
  const id = service.stepId;
  if (p && ((p.action === 'canister' && id === 'pour') || (p.action === 'coolant' && id === 'cool_pour') || (p.action === 'gbFluid' && id === 'gb_pour'))) pressing = service.press();   // заливка: держим ЛКМ
});
addEventListener('pointerup', (e) => {
  if (pressing) { pressing = false; service.release(); down = null; return; }
  if (down && G.mode === 'garage' && !ui.swapOpen && (e.clientX - down.x) ** 2 + (e.clientY - down.y) ** 2 < 49) {
    const p = pickAt(e);
    if (p?.action === 'hood' && !service.active) service.setHood(service.hoodT ? 0 : 1);
    else if (p) service.click(p);
  }
  down = null;
});
addEventListener('pointermove', (e) => {
  if (G.mode !== 'garage' || performance.now() - hoverAt < 90) return;
  hoverAt = performance.now();
  const p = pickAt(e);
  renderer.domElement.style.cursor = p && service.active && !service.busy ? 'pointer' : 'grab';
});

/* ============================ ОТЛАДКА (автопрогон) ============================ */
window.__game = {
  G, service, car, garage, camera, controls, ui, cityReady, scene, renderer, DBG,
  get world() { return world; }, get city() { return city; }, get driving() { return driving; },
  get music() { return music; }, get minimap() { return minimap; },
  rig: () => rig, ENGINES,
  /** сам «кликает» правильные цели — для сквозной проверки */
  auto(interval = 450) {
    const map = { hood_open: 'hood', hood_close: 'hood', cap_off: 'oilCap', cap_on: 'oilCap', pan: 'pan', pan2: 'pan', gb_pan: 'pan', pan_away: 'pan', fb_pan: 'pan', lift: 'liftUp', lower: 'liftDown', drain: 'drainPlug', bolt_on: 'drainPlug', filter_off: 'oilFilter', filter_on: 'newFilter', take_can: 'canister', stick: 'dipstick', rad_cap_off: 'radCap', rad_cap_on: 'radCap', cool_drain: 'radDrain', cool_close: 'radDrain', cool_take: 'coolant', cool_pour: 'coolant', gb_drain: 'gbPlug', gb_close: 'gbPlug', gb_take: 'gbFluid', gb_pour: 'gbFluid', take_air: 'cartonAir', take_fuel: 'cartonFuel', air_lid: 'airLid', air_old: 'airOld', fuel_old: 'fuelOld' };
    return setInterval(() => {
      const id = service.stepId;
      if (!service.active || service.busy) return;
      if (id === 'wait' || id === 'cool_wait' || id === 'gb_wait' || id === 'lift' || id === 'lower') return;
      if (id === 'pour' || id === 'cool_pour' || id === 'gb_pour') { service.press(); return; }
      service.click({ action: map[id] });
    }, interval);
  },
};

/* ============================ ЦИКЛ ============================ */
const clock = new THREE.Clock();
const _fwd = new THREE.Vector3();
let frame = 0;
function loop() {
  requestAnimationFrame(loop);
  const dt = Math.min(clock.getDelta(), 0.05), now = performance.now(), t = clock.elapsedTime;
  frame++;

  garage.api.update(dt, t);
  service.update(dt, now);
  updateTweens(now);

  if (driving && driving.active) {
    driving.update(dt);
    const {rpm, engineOn} = driving.state;
    rig.api.update(dt, t, engineOn);
    if (engineOn) {
      const angle = rpm * Math.PI / 30 * dt;
      rig.api.spin(angle);
      car.fan.rotation.x += angle;
    }
  } else {
    car.group.position.y = garage.api.liftH;
    if (G.mode !== 'swap') rig.api.update(dt, t, false);
  }
  car.api.update(dt);

  // карта: поток тайлов вокруг машины (в гараже — вокруг нуля), миникарта
  const carPos = car.group.position;
  if (city) city.api.update(carPos.x, carPos.z, camera.position);
  else if (world) world.api.update(dt, t, carPos);
  if (minimap && driving && driving.active) {
    _fwd.set(1, 0, 0).applyQuaternion(car.group.quaternion);
    minimap.update(dt, carPos.x, carPos.z, Math.atan2(-_fwd.z, _fwd.x));
  }

  if (camTween) {
    const k = ease(Math.min(1, (now - camTween.t0) / camTween.dur));
    camera.position.lerpVectors(camTween.fp, camTween.tp, k);
    controls.target.lerpVectors(camTween.ft, camTween.tt, k);
    if (k >= 1) camTween = null;
  }
  const pourStep = (service.stepId === 'pour' || service.stepId === 'cool_pour' || service.stepId === 'gb_pour') && !service.busy;
  controls.enabled = G.mode !== 'drive' && !pourStep;
  if (G.mode !== 'drive') {
    controls.update();
    camera.position.clamp(garageMin, garageMax);
  }
  if (frame % 30 === 0 && G.mode === 'garage') ui.setDriveReady(!driveBlock(), driveBlock());

  garage.api.setView(G.mode === 'drive' ? null : camera.position);
  if (DBG.freeCam) { camera.position.copy(DBG.freeCam.pos); camera.lookAt(DBG.freeCam.tgt.x, DBG.freeCam.tgt.y, DBG.freeCam.tgt.z); }   // отладка: свободная камера
  renderer.render(scene, camera);
}
// Яндекс Игры: сигнал «игра загружена и готова» — после сборки карты (или сразу на деревне)
cityReady.then(() => ya.ready()).catch(() => ya.ready());

loop();
