// js/service.js — сценарий замены масла и антифриза, свап двигателя и всё, что с этим связано
import * as THREE from 'three';
import { lerp, easeInOut, easeOut, mat, group, cyl, box } from './util.js?v=20b';
import { Stream, OIL_DARK, makeCanister, makePan, makeCart, makeLiftPost, makeHoist, makePallet, makeCarton, makeAirFilter, makeFuelFilter } from './props.js?v=20b';
import { OILS, COOLANTS, COOLANT_LITERS, FILTER_PARTS, BOX_FLUIDS } from './shop.js?v=20b';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const DRAIN_MS = 7000;        // сколько сливается старое масло
const COOL_DRAIN_MS = 6000;   // сколько сливается старый антифриз
const GB_DRAIN_MS = 5000;     // сколько сливается масло из КПП
const POUR_RATE = 1.7;        // литров в секунду при заливке
const LIFT_H = 1.25;          // высота подъёма
const fmt = (t) => `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const WRONG = ['Не та деталь — смотри на оранжевый маркер', 'Механик хмурится: сейчас это не нужно', 'Это Bavaria, тут всё строго по регламенту', 'Сначала закончи текущий шаг'];

/** твины на абсолютном времени — не растягиваются при пропуске кадров */
function tweens() {
  const list = [];
  return {
    add(dur, fn, onDone, ease = easeInOut) { list.push({ t0: performance.now(), dur: dur * 1000, fn, onDone, ease }); },
    clear() { list.length = 0; },
    update(now) {
      for (let i = list.length - 1; i >= 0; i--) {
        const a = list[i], k = Math.min(1, (now - a.t0) / a.dur);
        a.fn(a.ease(k));
        if (k >= 1) { list.splice(i, 1); a.onDone && a.onDone(); }
      }
    },
  };
}

export function createService(ctx) {
  const { scene, car, garage, ui, audio, camera } = ctx;
  const onCamera = ctx.onCamera || (() => {});
  const onDone = ctx.onDone || (() => {});
  const shopNow = ctx.shop || (() => ({}));
  const tw = tweens();

  /* ============================ РАССТАНОВКА ============================ */
  const CART = V(-3.75, 0, 1.25);            // тележка за машиной, ящиками к машине (свободная зона по планировке гаража)
  const PAN_HOME = V(-3.7, 0, 0.3);          // ёмкость рядом с тележкой
  const POST = V(0.55, 0, -2.35);            // пульт подъёмника у дальней колонны
  const PALLET_Z = [-2.75, 2.75, -3.7, 3.7];  // поддоны под кран-балкой для снятых моторов
  const root = new THREE.Group(); scene.add(root);
  const cart = makeCart(); cart.position.copy(CART); cart.rotation.y = Math.PI / 2; root.add(cart);
  const pan = makePan(); pan.position.copy(PAN_HOME); root.add(pan);
  const post = makeLiftPost(); post.position.copy(POST); root.add(post);
  const hoist = makeHoist(scene);
  const pallets = PALLET_Z.map((z) => { const p = makePallet(); p.position.set(hoist.x, 0, z); p.visible = false; scene.add(p); return p; });
  const drainStream = new Stream(scene), pourStream = new Stream(scene), coolStream = new Stream(scene);
  const cartTop = (dx = 0, dz = 0) => cart.localToWorld(cart.userData.top.clone().add(V(dx, 0, dz)));
  const shelfPos = (i) => cart.localToWorld(V(-0.17 + i * 0.36, 0.24, 0));
  const anchor = (parent, x, y, z) => { const o = new THREE.Object3D(); o.position.set(x, y, z); parent.add(o); return o; };

  /* ============================ КЛИКИ И ПОДСВЕТКА ============================ */
  const picks = []; let hl = null, wrongIdx = 0;
  const proxyMat = new THREE.MeshBasicMaterial({ visible: false });
  const sphereGeo = new THREE.SphereGeometry(0.05, 10, 8);
  const meshesOf = (o) => { const out = []; o.traverse((c) => { if (c.isMesh && c.material !== proxyMat) out.push(c); }); return out; };
  /** невидимая зона клика: по болту 3 см попасть трудно, по шару 8 см — легко */
  function proxy(parent, r) { const m = new THREE.Mesh(sphereGeo, proxyMat); m.visible = false; m.scale.setScalar(r / 0.05); parent.add(m); return m; }
  function armPick(p) {
    p.mats = p.meshes.map((m) => { m.material = m.material.clone(); return m.material; });
    p.save = p.mats.map((m) => [m.emissive.clone(), m.emissiveIntensity]);
    return p;
  }
  function addPick(action, hit, o = {}) {
    const p = { action, hit, meshes: o.meshes || meshesOf(hit), focus: o.focus || hit, enabled: o.enabled || (() => true), max: o.max ?? 1, engine: !!o.engine };
    picks.push(armPick(p)); return p;
  }
  function setHighlight(p) {
    if (hl) hl.mats.forEach((m, i) => { m.emissive.copy(hl.save[i][0]); m.emissiveIntensity = hl.save[i][1]; });
    hl = p;
    if (hl) hl.mats.forEach((m) => m.emissive.setHex(0xff9d2e));
  }
  const markerMat = new THREE.MeshBasicMaterial({ color: 0xff9d2e, depthTest: false, transparent: true, opacity: 0.95 });
  const marker = new THREE.Group(); marker.renderOrder = 999; marker.visible = false; scene.add(marker);
  marker.add(new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.007, 8, 40), markerMat));
  const dot = new THREE.Mesh(new THREE.SphereGeometry(0.011, 10, 8), markerMat); dot.position.y = 0.11; marker.add(dot);
  // сам маркер — зона клика: деталь может лежать в ёмкости или за стенкой, а клик по маркеру всегда доходит
  const markerHit = new THREE.Mesh(new THREE.CircleGeometry(0.13, 24), proxyMat);
  markerHit.visible = false; marker.add(markerHit);
  const curPick = { action: 'current', hit: markerHit, meshes: [], focus: null, enabled: () => !!hl && !S.busy && S.active };
  picks.push(curPick);

  // капот
  const hoodHit = new THREE.Mesh(new THREE.BoxGeometry(1.30, 0.11, 1.44), proxyMat);
  hoodHit.visible = false; hoodHit.position.set(.642, -.04, 0); hoodHit.rotation.z = -.107; car.hoodPivot.add(hoodHit);
  addPick('hood', hoodHit, { meshes: meshesOf(car.hoodPivot), focus: anchor(car.hoodPivot, .642, -.015, 0), max: 0.35 });
  // пульт
  addPick('liftUp', proxy(post.userData.up, 0.1), { meshes: [post.userData.up], focus: post.userData.up });
  addPick('liftDown', proxy(post.userData.down, 0.1), { meshes: [post.userData.down], focus: post.userData.down });
  // ёмкость
  addPick('pan', pan, { focus: anchor(pan, 0, 0.17, 0), max: 0.6 });
  // канистра — какая именно, меняется по ходу заливки
  const canPick = { action: 'canister', hit: null, meshes: [], focus: null, enabled: () => !!canPick.hit, max: 0.7 };
  picks.push(canPick);
  // канистра антифриза
  const coolPick = { action: 'coolant', hit: null, meshes: [], focus: null, enabled: () => !!coolPick.hit, max: 0.7 };
  picks.push(coolPick);
  // канистра масла КПП
  const gbPick = { action: 'gbFluid', hit: null, meshes: [], focus: null, enabled: () => !!gbPick.hit, max: 0.7 };
  picks.push(gbPick);

  /* ---------- детали радиатора (принадлежат машине, не двигателю) ---------- */
  const radTop = car.bay.radiatorPorts.top.clone(), radBot = car.bay.radiatorPorts.bottom.clone();
  const radCap = group(radTop.x, radTop.y + 0.017, radTop.z, car.group);
  cyl(0.046, 0.05, 0.03, 16, mat('#d9dde2', { roughness: 0.3, metalness: 0.7 }), 0, 0, 0, radCap);
  cyl(0.05, 0.05, 0.008, 16, mat('#eef1f4', { roughness: 0.25, metalness: 0.8 }), 0, 0.019, 0, radCap);
  const radHole = cyl(0.043, 0.043, 0.012, 14, mat('#111417'), radTop.x, radTop.y + 0.004, radTop.z, car.group);
  radHole.visible = false;
  const radDrain = group(radBot.x, radBot.y - 0.024, radBot.z, car.group);
  cyl(0.017, 0.014, 0.03, 6, mat('#c8a83c', { roughness: 0.4, metalness: 0.6 }), 0, 0, 0, radDrain);
  box(0.052, 0.008, 0.014, mat('#c8a83c', { roughness: 0.4, metalness: 0.6 }), 0, 0.012, 0, radDrain);
  addPick('radCap', proxy(radCap, 0.085), { meshes: meshesOf(radCap), focus: radCap, enabled: () => radCap.visible });
  addPick('radDrain', proxy(radDrain, 0.06), { meshes: meshesOf(radDrain), focus: radDrain, enabled: () => radDrain.visible });
  const homeRad = { capPos: radCap.position.clone(), capQ: radCap.quaternion.clone(), drainPos: radDrain.position.clone(), drainQ: radDrain.quaternion.clone() };
  const radTopWorld = () => car.group.localToWorld(radTop.clone());
  const radBotWorld = () => car.group.localToWorld(V(radBot.x, radBot.y - 0.03, radBot.z));

  /* ---------- КПП: сливная пробка и заправочная трубка (рамка машины, за мотором) ---------- */
  const GB_DRAIN = V(0.62, 0.30, 0.05), GB_FILL = V(0.58, 0.54, 0.10);
  const gbPlug = group(GB_DRAIN.x, GB_DRAIN.y, GB_DRAIN.z, car.group);
  cyl(0.022, 0.022, 0.035, 6, mat('#c8a83c', { roughness: 0.4, metalness: 0.6 }), 0, 0, 0, gbPlug);
  const gbHole = cyl(0.024, 0.024, 0.016, 10, mat('#111417'), GB_DRAIN.x, GB_DRAIN.y - 0.012, GB_DRAIN.z, car.group);
  gbHole.visible = false;
  const gbFillStub = cyl(0.02, 0.02, 0.10, 10, mat('#7c8288', { roughness: 0.5, metalness: 0.55 }), GB_FILL.x, GB_FILL.y, GB_FILL.z, car.group);
  const gbFillHole = cyl(0.024, 0.024, 0.014, 12, mat('#111417'), GB_FILL.x, GB_FILL.y + 0.056, GB_FILL.z, car.group);
  gbFillHole.visible = false;
  addPick('gbPlug', proxy(gbPlug, 0.07), { meshes: meshesOf(gbPlug), focus: gbPlug, enabled: () => gbPlug.visible });
  const homeGb = { plugPos: gbPlug.position.clone(), plugQ: gbPlug.quaternion.clone() };
  const gbDrainWorld = () => car.group.localToWorld(V(GB_DRAIN.x, GB_DRAIN.y - 0.02, GB_DRAIN.z));
  const gbFillWorld = () => car.group.localToWorld(V(GB_FILL.x, GB_FILL.y + 0.06, GB_FILL.z));

  /* ---------- топливный фильтр (под машиной у бака) и воздушный (в отсеке) ---------- */
  const FUEL_POS = V(-1.55, 0.30, 0.35);
  const fuelOld = makeFuelFilter('#8d939b'); fuelOld.position.copy(FUEL_POS); car.group.add(fuelOld);
  const fuelNew = makeFuelFilter('#3b74d0'); fuelNew.position.copy(FUEL_POS); fuelNew.visible = false; car.group.add(fuelNew);
  addPick('fuelOld', proxy(fuelOld, 0.09), { meshes: meshesOf(fuelOld), focus: fuelOld, enabled: () => fuelOld.visible });
  const fuelWorld = () => car.group.localToWorld(FUEL_POS.clone());

  let airOK = false, airLid = null, airOld = null, airNew = null, airHome = null;
  addPick('airLid', proxy(new THREE.Object3D(), 0.001), { meshes: [], focus: null, enabled: () => false, engine: false });
  addPick('airOld', proxy(new THREE.Object3D(), 0.001), { meshes: [], focus: null, enabled: () => false, engine: false });

  /* ---------- картонные коробки с фильтрами на полу у тележки ---------- */
  const airCarton = makeCarton('ВОЗД.ФИЛЬТР', '#3b74d0', 'pane');
  airCarton.position.copy(CART).add(V(0.52, 0, 0.42)); airCarton.rotation.y = -Math.PI / 2; root.add(airCarton);
  const fuelCarton = makeCarton('ТОПЛ.ФИЛЬТР', '#3b74d0', 'cyl');
  fuelCarton.position.copy(CART).add(V(0.52, 0, -0.42)); fuelCarton.rotation.y = -Math.PI / 2; root.add(fuelCarton);
  const openCarton = (c) => {
    audio.click();
    c.userData.part.visible = true;
    c.userData.open = true;
    tw.add(0.5, (k) => (c.userData.lid.rotation.x = -1.7 * k));
  };
  addPick('cartonAir', airCarton, { focus: anchor(airCarton, 0, 0.2, 0), enabled: () => S.job && S.job.kind === 'filters' && !airCarton.userData.open, max: 0.6 });
  addPick('cartonFuel', fuelCarton, { focus: anchor(fuelCarton, 0, 0.2, 0), enabled: () => S.job && S.job.kind === 'filters' && !fuelCarton.userData.open, max: 0.6 });

  /** первый кликабельный объект под курсором; клик по маркеру текущей цели — приоритетный */
  function pick(raycaster) {
    const list = picks.filter((p) => p.enabled());
    const hits = raycaster.intersectObjects(list.map((p) => p.hit), true);
    for (const h of hits) {
      let o = h.object;
      while (o) {
        if (o === markerHit) return curPick;
        o = o.parent;
      }
    }
    for (const h of hits) {
      let o = h.object;
      while (o) { const p = list.find((q) => q.hit === o); if (p) return p; o = o.parent; }
    }
    return null;
  }
  function click(p) {
    if (!S.active || S.busy || S.idx < 0) return false;
    if (p.action === 'current') { run(); return true; }     // клик по маркеру = клик по подсвеченной цели
    const want = S.steps[S.idx][2] ? S.steps[S.idx][2]() : null;
    if (!want || p.action !== want.action) { ui.toast(WRONG[wrongIdx++ % WRONG.length]); audio.blip(220, 0.06, 'square', 0.1); return false; }
    run(); return true;
  }

  /* ============================ СОСТОЯНИЕ ============================ */
  const S = { active: false, idx: -1, busy: false, gen: 0, rig: null, oil: 0, full: false, done: false, t0: 0, elapsed: 0,
    draining: false, drainT0: 0, pouring: false, canIdx: 0, waitLift: null, hoodT: 0,
    cool: 0, coolCanIdx: 0, coolFull: false, coolDraining: false, coolDrainT0: 0, fluids: 0, job: null, steps: null,
    gb: 0, gbCanIdx: 0, gbFull: false, gbDraining: false, gbDrainT0: 0, airLidOpen: false };
  let home = {}, cans = [], coolCans = [], gbCans = [], stored = [], storedCount = 0, flowDrain = null, flowPour = null, hoistOn = null;
  const parts = () => S.rig.parts;
  const rigGroup = () => S.rig.group;
  const world = (local) => rigGroup().localToWorld(local.clone());
  const fillerWorld = () => world(home.cap);
  const plugWorld = () => world(V(home.plug.x, home.plug.y - 0.02, home.plug.z));
  const curId = () => (S.idx >= 0 && S.steps && S.idx < S.steps.length ? S.steps[S.idx][0] : '');
  const cumCapacity = (list, i) => list.slice(0, i + 1).reduce((a, c) => a + c.userData.liters, 0);
  const byAction = (a) => picks.find((p) => p.action === a);

  /** состав работы: kind — 'oil' | 'cool' | 'gear' | 'filters' */
  function buildSteps(job) {
    const hoodOpen = ['hood_open', 'Открой капот', () => byAction('hood')];
    const hoodClose = ['hood_close', 'Закрой капот — работа сдана', () => byAction('hood')];
    if (job.kind === 'cool') {
      return [hoodOpen,
        ['lift', 'Подними машину на подъёмнике', () => byAction('liftUp')],
        ['rad_cap_off', 'Открути крышку радиатора', () => byAction('radCap')],
        ['pan2', 'Подставь ёмкость под краник радиатора', () => byAction('pan')],
        ['cool_drain', 'Открой сливной краник радиатора', () => byAction('radDrain')],
        ['cool_wait', 'Жди, пока старый антифриз стечёт', () => null],
        ['cool_close', 'Закрой краник на место', () => byAction('radDrain')],
        ['lower', 'Опусти машину', () => byAction('liftDown')],
        ['cool_take', 'Возьми канистру с антифризом', () => coolPick],
        ['cool_pour', 'Зажми и держи ЛКМ — лей антифриз в радиатор', () => coolPick],
        ['rad_cap_on', 'Закрути крышку радиатора', () => byAction('radCap')],
        hoodClose];
    }
    if (job.kind === 'gear') {
      return [hoodOpen,
        ['lift', 'Подними машину на подъёмнике', () => byAction('liftUp')],
        ['gb_pan', 'Подставь ёмкость под пробку КПП', () => byAction('pan')],
        ['gb_drain', 'Открути сливную пробку КПП', () => byAction('gbPlug')],
        ['gb_wait', 'Жди, пока старое масло стечёт из КПП', () => null],
        ['gb_close', 'Верни пробку КПП на место', () => byAction('gbPlug')],
        ['lower', 'Опусти машину', () => byAction('liftDown')],
        ['gb_take', 'Возьми канистру с маслом для КПП', () => gbPick],
        ['gb_pour', 'Зажми и держи ЛКМ — лей масло в заливную трубку КПП', () => gbPick],
        hoodClose];
    }
    if (job.kind === 'filters') {
      const air = airOK ? [
        ['take_air', 'Возьми коробку с воздушным фильтром', () => byAction('cartonAir')],
        ['air_lid', 'Откинь крышку корпуса воздушного фильтра', () => byAction('airLid')],
        ['air_old', 'Вынь старый фильтрующий элемент', () => byAction('airOld')],
      ] : [];
      return [hoodOpen, ...air,
        ['take_fuel', 'Возьми коробку с топливным фильтром', () => byAction('cartonFuel')],
        ['lift', 'Подними машину на подъёмнике', () => byAction('liftUp')],
        ['fb_pan', 'Подставь ёмкость под топливный фильтр', () => byAction('pan')],
        ['fuel_old', 'Сними старый топливный фильтр', () => byAction('fuelOld')],
        ['lower', 'Опусти машину', () => byAction('liftDown')],
        hoodClose];
    }
    return [hoodOpen,
      ['cap_off', 'Открути крышку маслозаливной горловины', () => byAction('oilCap')],
      ['lift', 'Подними машину на подъёмнике', () => byAction('liftUp')],
      ['pan', 'Подставь ёмкость под сливную пробку', () => byAction('pan')],
      ['drain', 'Открути сливную пробку', () => byAction('drainPlug')],
      ['wait', 'Жди, пока старое масло стечёт', () => null],
      ['filter_off', 'Сними старый масляный фильтр', () => byAction('oilFilter')],
      ['filter_on', 'Возьми новый фильтр с тележки', () => byAction('newFilter')],
      ['bolt_on', 'Верни сливную пробку на место', () => byAction('drainPlug')],
      ['pan_away', 'Убери ёмкость с отработкой', () => byAction('pan')],
      ['lower', 'Опусти машину', () => byAction('liftDown')],
      ['take_can', 'Возьми канистру со свежим маслом', () => canPick],
      ['pour', 'Зажми и держи ЛКМ на канистре — лей', () => canPick],
      ['stick', 'Проверь уровень масла щупом', () => byAction('dipstick')],
      ['cap_on', 'Закрути крышку обратно', () => byAction('oilCap')],
      hoodClose];
  }

  /* ============================ РАСХОДНИКИ ПОД ДВИГАТЕЛЬ ============================ */
  function disposeGroup(g) { g.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m.dispose()); } }); }
  function buildConsumables(spec) {
    cans.forEach((c) => { root.remove(c); disposeGroup(c); });
    cans = [];
    const oil = S.job && S.job.oil;
    let left = spec.oilLiters;
    while (left > 0.05) {
      const l = Math.min(5, left); left -= l;
      const c = oil ? makeCanister(l, { brand: oil.brand, label: oil.label, color: oil.color }) : makeCanister(l);
      root.add(c); cans.push(c);
    }
    S.canIdx = 0; refreshCanPick();
    cans.forEach((_, i) => putCanOnShelf(i));
  }
  /** одна канистра антифриза на всю систему охлаждения */
  function buildCoolCans() {
    coolCans.forEach((c) => { root.remove(c); disposeGroup(c); });
    coolCans = [];
    const cl = S.job && S.job.coolant;
    const c = makeCanister(COOLANT_LITERS, { brand: cl ? cl.brand : 'COOLANT', label: cl ? cl.label : 'G12', color: cl ? cl.color : '#c0281f' });
    root.add(c); coolCans.push(c);
    S.coolCanIdx = 0; refreshCoolPick();
    coolCans[0].position.copy(cartTop(0, -0.14)); coolCans[0].rotation.set(0, Math.PI / 2, 0);
  }
  function refreshCanPick() {
    if (canPick.save) canPick.mats.forEach((m, i) => { m.emissive.copy(canPick.save[i][0]); m.emissiveIntensity = canPick.save[i][1]; });
    const c = cans[S.canIdx];
    canPick.hit = c || null; canPick.meshes = c ? meshesOf(c) : []; canPick.focus = c ? anchor(c, 0, c.userData.height * 0.55, 0) : null;
    armPick(canPick);
  }
  function refreshCoolPick() {
    if (coolPick.save) coolPick.mats.forEach((m, i) => { m.emissive.copy(coolPick.save[i][0]); m.emissiveIntensity = coolPick.save[i][1]; });
    const c = coolCans[S.coolCanIdx];
    coolPick.hit = c || null; coolPick.meshes = c ? meshesOf(c) : []; coolPick.focus = c ? anchor(c, 0, c.userData.height * 0.55, 0) : null;
    armPick(coolPick);
  }
  function buildGbCan() {
    gbCans.forEach((c) => { root.remove(c); disposeGroup(c); });
    gbCans = [];
    const f = S.job.boxFluid;
    const c = makeCanister(f.liters, { brand: f.brand, label: f.label, color: f.color });
    root.add(c); gbCans.push(c);
    S.gbCanIdx = 0; refreshGbPick();
    c.position.copy(cartTop(0, -0.14)); c.rotation.set(0, Math.PI / 2, 0);
  }
  function refreshGbPick() {
    if (gbPick.save) gbPick.mats.forEach((m, i) => { m.emissive.copy(gbPick.save[i][0]); m.emissiveIntensity = gbPick.save[i][1]; });
    const c = gbCans[S.gbCanIdx];
    gbPick.hit = c || null; gbPick.meshes = c ? meshesOf(c) : []; gbPick.focus = c ? anchor(c, 0, c.userData.height * 0.55, 0) : null;
    armPick(gbPick);
  }
  function putCanOnShelf(i) {
    const c = cans[i];
    c.position.copy(shelfPos(i)); c.rotation.set(0, Math.PI / 2, 0); c.visible = true;
  }

  /* ============================ ДВИГАТЕЛЬ ============================ */
  /** регистрируем сервисные точки двигателя (вызывается и при свапе) */
  function setEngine(rig) {
    setHighlight(null);
    for (let i = picks.length - 1; i >= 0; i--) if (picks[i].engine) picks.splice(i, 1);
    S.rig = rig; const p = rig.parts;
    home = {
      cap: p.oilCap.position.clone(), capQ: p.oilCap.quaternion.clone(),
      plug: p.drainPlug.position.clone(), plugQ: p.drainPlug.quaternion.clone(),
      stick: p.dipstick.position.clone(), stickQ: p.dipstick.quaternion.clone(),
      filter: p.oilFilter.position.clone(), filterQ: p.oilFilter.quaternion.clone(),
    };
    addPick('oilCap', proxy(p.oilCap, 0.085), { meshes: meshesOf(p.oilCap), focus: p.oilCap, engine: true });
    addPick('drainPlug', proxy(p.drainPlug, 0.07), { meshes: meshesOf(p.drainPlug), focus: p.drainPlug, engine: true });
    addPick('oilFilter', proxy(p.oilFilter, 0.11), { meshes: meshesOf(p.oilFilter), focus: p.oilFilter, engine: true, enabled: () => p.oilFilter.visible });
    addPick('newFilter', proxy(p.newFilter, 0.11), { meshes: meshesOf(p.newFilter), focus: p.newFilter, engine: true, enabled: () => p.newFilter.visible });
    addPick('dipstick', proxy(p.dipstick, 0.08), { meshes: meshesOf(p.dipstick), focus: p.dipstick, engine: true });
    buildConsumables(rig.spec);
    resetEngineParts();
    locateAirbox(rig);
  }
  /** находим корпус воздушного фильтра у нового мотора и ставим крышку с элементом */
  function locateAirbox(rig) {
    airOK = false; airLid = null; airOld = null; airNew = null; S.airLidOpen = false;
    const ab = (rig.parts && rig.parts.airbox) || (rig.named && rig.named.airbox);
    if (!ab || !ab.isObject3D) return;
    ab.updateMatrixWorld(true);
    const bb = new THREE.Box3().setFromObject(ab);
    if (bb.max.x - bb.min.x < 0.12 || bb.max.y - bb.min.y < 0.05) return;
    // центр верхней грани в рамке машины (кар помечен в мировом нуле без поворота)
    const rigQ = rigGroup().getWorldQuaternion(new THREE.Quaternion());
    const topWorld = new THREE.Vector3((bb.min.x + bb.max.x) / 2, bb.max.y + 0.01, (bb.min.z + bb.max.z) / 2);
    const top = rigGroup().worldToLocal(topWorld.clone());
    const w = Math.min(0.3, bb.max.x - bb.min.x), d = Math.min(0.26, bb.max.z - bb.min.z);
    airLid = group(top.x, top.y + 0.008, top.z, car.group);
    const plateGeo = new THREE.BoxGeometry(w + 0.02, 0.012, d + 0.02);
    plateGeo.translate(0, 0, -(d + 0.02) / 2);                       // шарнир у задней кромки
    const plate = new THREE.Mesh(plateGeo, mat('#22262a', { roughness: 0.6 }));
    plate.castShadow = true; airLid.add(plate);
    const boltL = cyl(0.012, 0.012, 0.03, 8, mat('#111417'), -w / 2 + 0.03, 0.008, -d / 2 + 0.03, airLid);
    cyl(0.012, 0.012, 0.03, 8, mat('#111417'), w / 2 - 0.03, 0.008, -d / 2 + 0.03, airLid);
    airOld = makeAirFilter('#c96a1e'); airOld.position.copy(top).add(V(0, -0.03, 0)); airOld.visible = false; car.group.add(airOld);
    airNew = makeAirFilter('#3b74d0'); airNew.position.copy(top).add(V(0, -0.03, 0)); airNew.visible = false; car.group.add(airNew);
    airHome = { lidPos: airLid.position.clone(), lidQ: airLid.quaternion.clone(), oldPos: airOld.position.clone() };
    airOK = true;
    const pLid = byAction('airLid'), pOld = byAction('airOld');
    if (pLid) {
      pLid.hit = proxy(airLid, 0.1); pLid.focus = airLid; pLid.meshes = meshesOf(airLid);
      pLid.enabled = () => airLid.visible && S.job && S.job.kind === 'filters' && !S.airLidOpen;
      armPick(pLid);
    }
    if (pOld) {
      pOld.hit = proxy(airOld, 0.09); pOld.focus = airOld; pOld.meshes = meshesOf(airOld);
      pOld.enabled = () => S.airLidOpen && airOld.visible && airOld.userData.action !== 'done';
      armPick(pOld);
    }
    void boltL;
  }
  /** вернуть все снимаемые детали двигателя «как с завода» */
  function resetEngineParts() {
    const p = parts(), g = rigGroup();
    for (const [obj, pos, q] of [[p.oilCap, home.cap, home.capQ], [p.drainPlug, home.plug, home.plugQ], [p.dipstick, home.stick, home.stickQ], [p.oilFilter, home.filter, home.filterQ]]) {
      if (obj.parent !== g) g.attach(obj);
      obj.position.copy(pos); obj.quaternion.copy(q); obj.visible = true; obj.scale.setScalar(1);
    }
    if (p.newFilter.parent !== g) g.attach(p.newFilter);
    p.newFilter.visible = false;
    p.fillerHole.visible = false; p.drainHole.visible = false; p.filterHole.visible = false;
  }
  /** в мир (отвязать от машины), чтобы лежало на тележке, а не ездило вверх-вниз с подъёмником */
  const detach = (o) => { scene.attach(o); return o; };
  const reattach = (o) => { rigGroup().attach(o); return o; };

  /* ============================ КАДРЫ ============================ */
  function poseFor(id) {
    const wp = (o) => o.getWorldPosition(new THREE.Vector3());
    switch (id) {
      case 'hood_open': case 'hood_close': return { pos: V(2.35, 1.95, 2.25), tgt: V(1.3, 1.05, 0) };
      case 'cap_off': case 'cap_on': { const f = fillerWorld(); return { pos: f.clone().add(V(0.9, 1.0, 1.1)), tgt: f }; }
      case 'lift': case 'lower': return { pos: V(-1.5, 2.0, -3.5), tgt: V(0.4, 1.15, -2.3) };
      case 'pan': case 'pan_away': return { pos: PAN_HOME.clone().add(V(-1.2, 1.3, -2.0)), tgt: PAN_HOME.clone().add(V(0, 0.1, 0)) };
      case 'drain': case 'wait': { const p = plugWorld(); return { pos: p.clone().add(V(1.1, -0.35, 1.5)), tgt: p.clone().add(V(0, -0.3, 0)) }; }
      case 'bolt_on': { const p = plugWorld(); return { pos: p.clone().add(V(0.8, -0.45, 1.2)), tgt: p }; }
      case 'filter_off': { const f = wp(parts().oilFilter); return { pos: f.clone().add(V(0.35, 1.5, -0.9)), tgt: f }; }
      case 'filter_on': return { pos: CART.clone().add(V(0.2, 1.4, -2.2)), tgt: cartTop(0, 0.1) };
      case 'take_can': return { pos: CART.clone().add(V(2.0, 1.55, -1.2)), tgt: CART.clone().add(V(0, 0.5, 0)) };
      case 'pour': { const f = fillerWorld(); return { pos: f.clone().add(V(1.2, 1.05, 1.7)), tgt: f.clone().add(V(0.15, 0.05, 0)) }; }
      case 'stick': { const d = wp(parts().dipstick); return { pos: d.clone().add(V(0.9, 1.0, -1.2)), tgt: d }; }
      case 'rad_cap_off': case 'rad_cap_on': { const r = radTopWorld(); return { pos: r.clone().add(V(0.75, 0.75, 0.95)), tgt: r }; }
      case 'pan2': { const b = radBotWorld(); return { pos: V(b.x, 0, b.z).add(V(-1.1, 1.3, -1.9)), tgt: V(b.x, 0.1, b.z) }; }
      case 'cool_drain': case 'cool_wait': case 'cool_close': { const b = radBotWorld(); return { pos: b.clone().add(V(0.85, -0.3, 1.25)), tgt: b.clone().add(V(0, -0.25, 0)) }; }
      case 'cool_take': return { pos: CART.clone().add(V(1.7, 1.5, -1.1)), tgt: cartTop(0, -0.14) };
      case 'cool_pour': { const r = radTopWorld(); return { pos: r.clone().add(V(1.1, 1.0, 1.5)), tgt: r.clone().add(V(0.1, 0.05, 0)) }; }
      case 'gb_pan': { const b = gbDrainWorld(); return { pos: V(b.x, 0, b.z).add(V(-1.1, 1.3, -1.9)), tgt: V(b.x, 0.1, b.z) }; }
      case 'gb_drain': case 'gb_wait': case 'gb_close': { const b = gbDrainWorld(); return { pos: b.clone().add(V(0.8, -0.3, 1.2)), tgt: b.clone().add(V(0, -0.25, 0)) }; }
      case 'gb_take': return { pos: CART.clone().add(V(1.7, 1.5, -1.1)), tgt: cartTop(0, -0.14) };
      case 'gb_pour': { const r = gbFillWorld(); return { pos: r.clone().add(V(0.9, 0.8, 1.3)), tgt: r }; }
      case 'take_air': case 'take_fuel': {
        const c = id === 'take_air' ? airCarton : fuelCarton;
        const w = c.getWorldPosition(new THREE.Vector3());
        return { pos: w.clone().add(V(1.3, 1.2, -0.9)), tgt: w.clone().add(V(0, 0.15, 0)) };
      }
      case 'air_lid': case 'air_old': {
        const w = airLid ? airLid.getWorldPosition(new THREE.Vector3()) : V(1.3, 0.9, 0);
        return { pos: w.clone().add(V(0.85, 0.85, 0.85)), tgt: w };
      }
      case 'fb_pan': { const b = fuelWorld(); return { pos: V(b.x, 0, b.z).add(V(-1.1, 1.3, -1.9)), tgt: V(b.x, 0.1, b.z) }; }
      case 'fuel_old': { const b = fuelWorld(); return { pos: b.clone().add(V(0.8, -0.35, 1.25)), tgt: b.clone().add(V(0, -0.15, 0)) }; }
      default: return null;
    }
  }

  /* ============================ ПОЛЁТЫ И КАНИСТРА ============================ */
  /** перелёт по дуге с поворотом; obj должен лежать в мировых координатах */
  function fly(obj, to, dur, arc, onDone, rotTo = null, ease = easeInOut) {
    const from = obj.position.clone(), q0 = obj.quaternion.clone(), q1 = rotTo ? rotTo.clone() : q0;
    tw.add(dur, (k) => {
      obj.position.lerpVectors(from, to, k); obj.position.y += Math.sin(k * Math.PI) * arc;
      obj.quaternion.slerpQuaternions(q0, q1, k);
    }, onDone, ease);
  }
  /** поза канистры над горловиной: наклонена горловиной вниз, носик чуть выше отверстия */
  function poseAbove(can, target) {
    can.rotation.set(0, 0, 2.25);
    const f = target;
    can.position.copy(f).add(V(0.30, 0.46, 0.02));
    can.updateMatrixWorld(true);
    const spout = can.userData.spout.getWorldPosition(new THREE.Vector3());
    can.position.add(f.clone().add(V(0.015, 0.11, 0)).sub(spout));
    can.updateMatrixWorld(true);
  }
  const canPoseAboveFiller = (can) => poseAbove(can, fillerWorld());

  /* ============================ ХОД СЦЕНАРИЯ ============================ */
  function setStep(i, keepCamera = false) {
    S.idx = i; S.busy = false;
    const [id, text, pickFn] = S.steps[i];
    ui.setSteps(S.steps.map((s) => s[1]), i);
    ui.hint(`Шаг ${i + 1}/${S.steps.length}: <b>${text}</b>`);
    setHighlight(pickFn ? pickFn() : null);
    if (id === 'pour') ui.gauge(true, S.oil, S.rig.spec.oilLiters);
    else if (id === 'cool_pour') ui.gauge(true, S.cool, COOLANT_LITERS, 'Антифриз');
    else if (id === 'gb_pour') ui.gauge(true, S.gb, S.job.boxFluid.liters, 'Масло КПП');
    else ui.gauge(false);
    const pose = poseFor(id);
    if (pose && !keepCamera) onCamera(pose.pos, pose.tgt);
    if (id === 'filter_on') { const nf = detach(parts().newFilter); nf.visible = true; nf.position.copy(cartTop(0.18, 0.05)); nf.rotation.set(0, 0, 0); }
    if (id === 'take_can') { putCanOnShelf(S.canIdx); refreshCanPick(); }
    if (id === 'cool_take') { coolCans[0].position.copy(cartTop(0, -0.14)); coolCans[0].rotation.set(0, Math.PI / 2, 0); refreshCoolPick(); }
    if (id === 'gb_take') { gbCans[0].position.copy(cartTop(0, -0.14)); gbCans[0].rotation.set(0, Math.PI / 2, 0); refreshGbPick(); }
  }
  const next = () => (S.idx + 1 < S.steps.length ? setStep(S.idx + 1) : finish());
  const setHood = (t) => { S.hoodT = t; car.api.setHood(t); };

  function start(from = 0, kind = 'oil') {
    cancel();
    const sh = shopNow();
    S.job = { kind, oil: sh.oil || OILS[1], coolant: sh.coolant || COOLANTS[2], boxFluid: sh.boxFluid || BOX_FLUIDS[0] };
    S.steps = buildSteps(S.job);
    S.active = true; S.done = false; S.oil = 0; S.full = false; S.t0 = performance.now(); S.elapsed = 0;
    S.cool = 0; S.coolFull = false; S.coolDraining = false; S.fluids = 0;
    S.gb = 0; S.gbFull = false; S.gbDraining = false; S.airLidOpen = false;
    pourStream.color = S.job.oil.color;
    coolStream.color = S.job.coolant.color;
    resetEngineParts(); resetRadParts(); resetGbParts(); resetFilterParts();
    buildConsumables(S.rig.spec);
    if (kind === 'cool') buildCoolCans();
    if (kind === 'gear') buildGbCan();
    if (kind === 'filters') S.fluids += FILTER_PARTS.air + FILTER_PARTS.fuel;   // запчасти картонкой
    pan.position.copy(PAN_HOME); pan.userData.pool.scale.set(0.001, 0.001, 1);
    ui.showSteps(true); ui.showClock(true); ui.hideWin();
    if (from === 0) setHood(0);
    setStep(from);
  }
  /** прервать всё, что крутится (свап посреди ТО, выход в меню) */
  function cancel() {
    S.gen++; tw.clear(); S.busy = false; S.pouring = false; S.draining = false; S.coolDraining = false; S.gbDraining = false; S.waitLift = null; hoistOn = null;
    drainStream.hide(); pourStream.hide(); coolStream.hide();
    if (flowDrain) flowDrain.stop(); if (flowPour) flowPour.stop(); flowDrain = flowPour = null;
    setHighlight(null); S.active = false; ui.gauge(false);
  }
  /** радиаторные детали «как с завода» */
  function resetRadParts() {
    for (const [obj, pos, q] of [[radCap, homeRad.capPos, homeRad.capQ], [radDrain, homeRad.drainPos, homeRad.drainQ]]) {
      if (obj.parent !== car.group) car.group.attach(obj);
      obj.position.copy(pos); obj.quaternion.copy(q); obj.visible = true; obj.scale.setScalar(1);
    }
    radHole.visible = false;
  }
  /** детали КПП, топливного и воздушного фильтров — «как с завода» */
  function resetGbParts() {
    if (gbPlug.parent !== car.group) car.group.attach(gbPlug);
    gbPlug.position.copy(homeGb.plugPos); gbPlug.quaternion.copy(homeGb.plugQ); gbPlug.visible = true; gbPlug.scale.setScalar(1);
    gbHole.visible = false;
    if (fuelOld.parent !== car.group) car.group.attach(fuelOld);
    fuelOld.position.copy(FUEL_POS); fuelOld.rotation.set(0, 0, 0); fuelOld.visible = true; fuelOld.userData.action = null;
    fuelNew.visible = false; fuelNew.position.copy(FUEL_POS); fuelNew.rotation.set(0, 0, 0);
  }
  function resetFilterParts() {
    if (airOK && airLid) {
      if (airLid.parent !== car.group) car.group.attach(airLid);
      airLid.position.copy(airHome.lidPos); airLid.quaternion.copy(airHome.lidQ); airLid.visible = true; airLid.scale.setScalar(1);
      if (airOld.parent !== car.group) car.group.attach(airOld);
      airOld.position.copy(airHome.oldPos); airOld.rotation.set(0, 0, 0); airOld.visible = false; airOld.userData.action = null;
      if (airNew.parent !== car.group) car.group.attach(airNew);
      airNew.position.copy(airHome.oldPos); airNew.rotation.set(0, 0, 0); airNew.visible = false;
    }
    for (const c of [airCarton, fuelCarton]) {
      c.userData.open = false; c.userData.part.visible = false; c.userData.lid.rotation.x = 0;
    }
  }

  function run() {
    S.busy = true;
    const id = curId(), gen = S.gen, p = parts();
    const ok = (fn) => () => { if (gen === S.gen) fn(); };
    switch (id) {

      case 'hood_open':
        audio.ratchet(0.7);
        tw.add(1.1, (k) => setHood(k), ok(() => { ui.toast('Капот открыт — доступ к двигателю получен'); next(); }));
        break;

      case 'hood_close':
        audio.ratchet(0.7);
        tw.add(1.1, (k) => setHood(1 - k), ok(() => { audio.thunk(); next(); }));
        break;

      case 'cap_off': {
        audio.ratchet(0.6);
        const cap = p.oilCap, ry = cap.rotation.y, y0 = home.cap.y;
        const top = cartTop(-0.2, -0.05).add(V(0, 0.014, 0));
        tw.add(0.7, (k) => { cap.rotation.y = ry + k * 14; cap.position.y = y0 + k * 0.03; }, ok(() => {
          p.fillerHole.visible = true;
          detach(cap);
          fly(cap, top, 1.0, 0.5, ok(() => { ui.toast('Крышка на тележке — система «дышит», масло сольётся ровно'); next(); }), new THREE.Quaternion());
        }));
        break;
      }

      case 'lift':
        audio.click(); ui.hint('Подъёмник поднимает…');
        garage.api.setLift(LIFT_H); S.waitLift = LIFT_H;
        break;

      case 'lower':
        audio.click(); ui.hint('Подъёмник опускается…');
        garage.api.setLift(0); S.waitLift = 0;
        break;

      case 'pan':
      case 'pan_away': {
        audio.clunk();
        const to = id === 'pan' ? V(plugWorld().x, 0, plugWorld().z) : PAN_HOME.clone();
        const from = pan.position.clone();
        tw.add(1.1, (k) => pan.position.lerpVectors(from, to, k), ok(() => next()));
        break;
      }

      case 'drain': {
        audio.ratchet(0.8);
        const plug = p.drainPlug, ry = plug.rotation.y, y0 = home.plug.y;
        tw.add(0.8, (k) => { plug.rotation.y = ry + k * 12; plug.position.y = y0 - k * 0.04; }, ok(() => {
          p.drainHole.visible = true;
          detach(plug);
          const from = plug.position.clone();
          const land = pan.position.clone().add(V(0.1, 0.035, 0.06));
          tw.add(0.45, (k) => plug.position.lerpVectors(from, land, k), ok(() => plug.rotation.set(0, 0, Math.PI / 2)), easeOut);
          drainStream.set(plugWorld(), pan.position.clone().add(V(0, pan.userData.surfaceY, 0)), 1);
          drainStream.rate = 60;
          flowDrain = audio.flow('drain');
          S.drainT0 = performance.now(); S.draining = true;
          next();
        }));
        break;
      }

      case 'bolt_on': {
        const plug = p.drainPlug;
        fly(plug, plugWorld(), 0.8, 0.25, ok(() => {
          reattach(plug); plug.position.copy(home.plug); plug.quaternion.copy(home.plugQ);
          const ry = plug.rotation.y;
          audio.ratchet(0.7);
          tw.add(0.7, (k) => { plug.rotation.y = ry + k * 12; plug.position.y = home.plug.y - 0.02 * (1 - k); },
            ok(() => { p.drainHole.visible = false; audio.ding(); ui.toast('Пробка на месте: от руки плюс четверть оборота'); next(); }));
        }), null, easeOut);
        break;
      }

      case 'filter_off': {
        audio.ratchet(0.9);
        const f = p.oilFilter, out = p.filterOut.clone().normalize();
        let prev = 0;
        tw.add(0.9, (k) => { const d = k - prev; prev = k; f.rotateOnAxis(out, d * 14); }, ok(() => {
          p.filterHole.visible = true;
          detach(f);
          const w0 = f.getWorldPosition(new THREE.Vector3());
          const dir = out.clone().applyQuaternion(rigGroup().getWorldQuaternion(new THREE.Quaternion()));
          const w1 = w0.clone().addScaledVector(dir, 0.3);
          tw.add(0.5, (k) => f.position.lerpVectors(w0, w1, k), ok(() => {
            fly(f, cartTop(0.2, -0.1), 1.1, 0.6, ok(() => { audio.thunk(); ui.toast('Старый фильтр — в утиль на тележку'); next(); }), new THREE.Quaternion());
          }));
        }));
        break;
      }

      case 'filter_on': {
        const nf = p.newFilter, out = p.filterOut.clone().normalize();
        const qRig = rigGroup().getWorldQuaternion(new THREE.Quaternion());
        const wHome = world(home.filter);
        const wApproach = wHome.clone().addScaledVector(out.clone().applyQuaternion(qRig), 0.3);
        const qHome = qRig.clone().multiply(home.filterQ);
        audio.click();
        fly(nf, wApproach, 1.1, 0.6, ok(() => {
          tw.add(0.6, (k) => nf.position.lerpVectors(wApproach, wHome, k), ok(() => {
            reattach(nf); nf.position.copy(home.filter); nf.quaternion.copy(home.filterQ);
            p.filterHole.visible = false;
            audio.ding(); ui.toast('Новый фильтр на месте, уплотнительное кольцо смазано');
            next();
          }), easeOut);
        }), qHome);
        break;
      }

      case 'take_can': {
        const can = cans[S.canIdx];
        canPoseAboveFiller(can);
        const to = can.position.clone(), q1 = can.quaternion.clone();
        putCanOnShelf(S.canIdx);
        audio.click();
        fly(can, to, 1.2, 0.45, ok(() => { can.userData.baseY = can.position.y; ui.toast('Держи ЛКМ — масло льётся в двигатель'); next(); }), q1);
        break;
      }

      case 'pour':
        ui.toast('Зажми и удерживай левую кнопку мыши на канистре');
        S.busy = false;
        break;

      case 'stick': {
        const d = p.dipstick, y0 = home.stick.y, r0 = d.rotation.z;
        audio.click();
        tw.add(0.5, (k) => { d.position.y = y0 + k * 0.22; d.rotation.z = r0 + k * 0.5; }, ok(() => {
          ui.toast('Щуп вынут: уровень между MIN и MAX ✅'); audio.ding();
          tw.add(0.9, () => {}, ok(() => {
            tw.add(0.5, (k) => { d.position.y = y0 + 0.22 * (1 - k); d.rotation.z = r0 + 0.5 * (1 - k); }, ok(() => next()));
          }));
        }));
        break;
      }

      case 'cap_on': {
        const cap = p.oilCap, f = fillerWorld();
        fly(cap, f.clone().add(V(0, 0.05, 0)), 1.0, 0.5, ok(() => {
          reattach(cap); cap.position.copy(home.cap); cap.quaternion.copy(home.capQ);
          const ry = cap.rotation.y;
          audio.ratchet(0.6);
          tw.add(0.6, (k) => { cap.rotation.y = ry + k * 14; cap.position.y = home.cap.y + 0.02 * (1 - k); },
            ok(() => { p.fillerHole.visible = false; audio.ding(); ui.toast('Крышка закручена'); next(); }));
        }), new THREE.Quaternion());
        break;
      }

      /* ---------- антифриз ---------- */
      case 'rad_cap_off': {
        audio.ratchet(0.5);
        const cap = radCap;
        const top = cartTop(0.24, -0.14).add(V(0, 0.017, 0));
        tw.add(0.55, (k) => { cap.rotation.y = k * 10; cap.position.y = homeRad.capPos.y + k * 0.02; }, ok(() => {
          radHole.visible = true;
          detach(cap);
          fly(cap, top, 0.9, 0.4, ok(() => { ui.toast('Система охлаждения открыта — без крышки антифриз зальётся до горла'); next(); }), new THREE.Quaternion());
        }));
        break;
      }

      case 'rad_cap_on': {
        const cap = radCap, r = radTopWorld();
        fly(cap, r.clone().add(V(0, 0.05, 0)), 0.9, 0.4, ok(() => {
          car.group.attach(cap); cap.position.copy(homeRad.capPos); cap.quaternion.copy(homeRad.capQ);
          const ry = cap.rotation.y;
          audio.ratchet(0.5);
          tw.add(0.55, (k) => { cap.rotation.y = ry + k * 10; cap.position.y = homeRad.capPos.y + 0.015 * (1 - k); },
            ok(() => { radHole.visible = false; audio.ding(); ui.toast('Радиатор закрыт — работа завершена'); next(); }));
        }), new THREE.Quaternion());
        break;
      }

      case 'pan2': {
        audio.clunk();
        const b = radBotWorld(), to = V(b.x, 0, b.z), from = pan.position.clone();
        tw.add(1.1, (k) => pan.position.lerpVectors(from, to, k), ok(() => next()));
        break;
      }

      case 'cool_drain': {
        audio.ratchet(0.5);
        const pc = radDrain, ry = pc.rotation.y;
        tw.add(0.55, (k) => { pc.rotation.y = ry + k * 10; pc.position.y = homeRad.drainPos.y - k * 0.03; }, ok(() => {
          detach(pc);                                   // остаётся видимым — лежит в ёмкости, шаг «закрой краник» вернёт его
          const from = pc.position.clone();
          const land = pan.position.clone().add(V(-0.08, 0.035, -0.05));
          tw.add(0.4, (k) => pc.position.lerpVectors(from, land, k), ok(() => pc.rotation.set(0, 0, Math.PI / 2)), easeOut);
          coolStream.set(radBotWorld(), pan.position.clone().add(V(0, pan.userData.surfaceY, 0)), 0.9);
          coolStream.rate = 45;
          flowDrain = audio.flow('drain');
          S.coolDrainT0 = performance.now(); S.coolDraining = true;
          next();
        }));
        break;
      }

      case 'cool_close': {
        const pc = radDrain;
        fly(pc, radBotWorld(), 0.7, 0.2, ok(() => {
          car.group.attach(pc); pc.position.copy(homeRad.drainPos); pc.quaternion.copy(homeRad.drainQ);
          const ry = pc.rotation.y;
          audio.ratchet(0.5);
          tw.add(0.55, (k) => { pc.rotation.y = ry + k * 10; pc.position.y = homeRad.drainPos.y - 0.02 * (1 - k); },
            ok(() => { audio.ding(); ui.toast('Краник закрыт — заливаем свежий антифриз'); next(); }));
        }), null, easeOut);
        break;
      }

      case 'cool_take': {
        const can = coolCans[S.coolCanIdx];
        poseAbove(can, radTopWorld());
        const to = can.position.clone(), q1 = can.quaternion.clone();
        can.position.copy(cartTop(0, -0.14)); can.rotation.set(0, Math.PI / 2, 0);
        audio.click();
        fly(can, to, 1.2, 0.45, ok(() => { can.userData.baseY = can.position.y; ui.toast('Держи ЛКМ — антифриз идёт в радиатор'); next(); }), q1);
        break;
      }

      case 'cool_pour':
        ui.toast('Зажми и удерживай левую кнопку мыши на канистре');
        S.busy = false;
        break;

      /* ---------- масло в КПП ---------- */
      case 'gb_pan': {
        audio.clunk();
        const b = gbDrainWorld(), to = V(b.x, 0, b.z), from = pan.position.clone();
        tw.add(1.1, (k) => pan.position.lerpVectors(from, to, k), ok(() => next()));
        break;
      }

      case 'gb_drain': {
        audio.ratchet(0.6);
        const plug = gbPlug, ry = plug.rotation.y;
        tw.add(0.6, (k) => { plug.rotation.y = ry + k * 12; plug.position.y = homeGb.plugPos.y - k * 0.04; }, ok(() => {
          gbHole.visible = true;
          detach(plug);
          const from = plug.position.clone();
          const land = pan.position.clone().add(V(-0.06, 0.035, -0.04));
          tw.add(0.4, (k) => plug.position.lerpVectors(from, land, k), ok(() => plug.rotation.set(0, 0, Math.PI / 2)), easeOut);
          drainStream.set(gbDrainWorld(), pan.position.clone().add(V(0, pan.userData.surfaceY, 0)), 0.8);
          drainStream.rate = 35;
          flowDrain = audio.flow('drain');
          S.gbDrainT0 = performance.now(); S.gbDraining = true;
          next();
        }));
        break;
      }

      case 'gb_close': {
        const plug = gbPlug;
        fly(plug, gbDrainWorld(), 0.7, 0.2, ok(() => {
          car.group.attach(plug); plug.position.copy(homeGb.plugPos); plug.quaternion.copy(homeGb.plugQ);
          const ry = plug.rotation.y;
          audio.ratchet(0.6);
          tw.add(0.6, (k) => { plug.rotation.y = ry + k * 12; plug.position.y = homeGb.plugPos.y - 0.02 * (1 - k); },
            ok(() => { gbHole.visible = false; audio.ding(); ui.toast('Пробка КПП на месте — заливаем свежее масло'); next(); }));
        }), null, easeOut);
        break;
      }

      case 'gb_take': {
        const can = gbCans[S.gbCanIdx];
        poseAbove(can, gbFillWorld());
        const to = can.position.clone(), q1 = can.quaternion.clone();
        can.position.copy(cartTop(0, -0.14)); can.rotation.set(0, Math.PI / 2, 0);
        audio.click();
        fly(can, to, 1.2, 0.45, ok(() => { can.userData.baseY = can.position.y; ui.toast('Держи ЛКМ — масло идёт в заливную трубку КПП'); next(); }), q1);
        break;
      }

      case 'gb_pour':
        ui.toast('Зажми и удерживай левую кнопку мыши на канистре');
        S.busy = false;
        break;

      /* ---------- фильтры из картонных коробок ---------- */
      case 'take_air': case 'take_fuel': {
        const c = id === 'take_air' ? airCarton : fuelCarton;
        tw.add(0.3, () => {}, ok(() => { openCarton(c); audio.ding(); next(); }));
        break;
      }

      case 'air_lid': {
        audio.click();
        tw.add(0.7, (k) => { airLid.rotation.x = -1.9 * k; }, ok(() => {
          S.airLidOpen = true; airOld.visible = true;
          ui.toast('Старый элемент на виду — вынимаем');
          next();
        }));
        break;
      }

      case 'air_old': {
        audio.click();
        detach(airOld);
        const w0 = airOld.position.clone();
        const wCart = airCarton.position.clone().add(V(0, 0.3, 0));
        tw.add(0.5, (k) => airOld.position.lerpVectors(w0, wCart, k), ok(() => { airOld.visible = false; airOld.userData.action = 'done'; }), easeOut);
        airNew.visible = true;
        const n0 = airNew.position.clone();
        tw.add(0.6, (k) => { airNew.position.y = n0.y + (1 - k) * 0.25; }, ok(() => {
          tw.add(0.5, (k) => { airLid.rotation.x = -1.9 * (1 - k); }, ok(() => {
            S.airLidOpen = false;
            audio.ding(); ui.toast('Новый воздушный фильтр стоит — крышка на месте');
            next();
          }));
        }));
        break;
      }

      case 'fb_pan': {
        audio.clunk();
        const f = fuelWorld(), to = V(f.x, 0, f.z), from = pan.position.clone();
        tw.add(1.1, (k) => pan.position.lerpVectors(from, to, k), ok(() => next()));
        break;
      }

      case 'fuel_old': {
        audio.click();
        detach(fuelOld);
        const w0 = fuelOld.position.clone();
        const wCart = fuelCarton.position.clone().add(V(0, 0.3, 0));
        tw.add(0.5, (k) => fuelOld.position.lerpVectors(w0, wCart, k), ok(() => { fuelOld.visible = false; fuelOld.userData.action = 'done'; }), easeOut);
        fuelNew.visible = true;
        const n0 = fuelNew.position.clone();
        tw.add(0.6, (k) => { fuelNew.position.y = n0.y + (1 - k) * 0.3; }, ok(() => {
          audio.ding(); ui.toast('Топливный фильтр заменён, хомуты затянуты');
          next();
        }));
        break;
      }
    }
  }

  function endCoolDrain() {
    S.coolDraining = false;
    coolStream.hide();
    if (flowDrain) flowDrain.stop(); flowDrain = null;
    audio.ding();
    ui.toast('Старый антифриз в ёмкости — закрой краник');
    next();
  }

  function endGbDrain() {
    S.gbDraining = false;
    drainStream.hide();
    if (flowDrain) flowDrain.stop(); flowDrain = null;
    audio.ding();
    ui.toast('Старое масло из КПП в ёмкости — закрой пробку');
    next();
  }

  function endDrain() {
    S.draining = false;
    drainStream.hide();
    if (flowDrain) flowDrain.stop(); flowDrain = null;
    S.rig.oilFilled = false;                              // масло слито — пока не зальём, ехать нельзя
    audio.ding();
    ui.toast(`${S.rig.spec.oilLiters.toFixed(1)} л отработки в ёмкости — теперь фильтр`);
    next();
  }

  /* заливка: удержание ЛКМ; id шага — 'pour' | 'cool_pour' | 'gb_pour' */
  function press() {
    const id = curId();
    if ((id !== 'pour' && id !== 'cool_pour' && id !== 'gb_pour') || S.busy) return false;
    if (id === 'pour' && S.full) return false;
    if (id === 'cool_pour' && S.coolFull) return false;
    if (id === 'gb_pour' && S.gbFull) return false;
    S.pouring = true; flowPour = audio.flow('pour');
    return true;
  }
  function release() {
    if (!S.pouring) return;
    S.pouring = false; pourStream.hide();
    if (flowPour) flowPour.stop(); flowPour = null;
  }
  function finishCan(kind) {
    release(); S.busy = true;
    const list = kind === 'cool' ? coolCans : kind === 'gear' ? gbCans : cans;
    const idx = kind === 'cool' ? S.coolCanIdx : kind === 'gear' ? S.gbCanIdx : S.canIdx;
    const done = list[idx];
    const qShelf = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI / 2, 0));
    const home_ = kind === 'oil' ? shelfPos(idx) : cartTop(0, -0.14);
    const target = () => (kind === 'cool' ? radTopWorld() : kind === 'gear' ? gbFillWorld() : fillerWorld());
    fly(done, home_, 0.9, 0.4, () => {
      done.rotation.set(0, Math.PI / 2, 0);
      if (idx + 1 < list.length) {
        if (kind === 'cool') { S.coolCanIdx++; refreshCoolPick(); }
        else if (kind === 'gear') { S.gbCanIdx++; refreshGbPick(); }
        else { S.canIdx++; refreshCanPick(); }
        const n = list[kind === 'cool' ? S.coolCanIdx : kind === 'gear' ? S.gbCanIdx : S.canIdx];
        poseAbove(n, target());
        const to = n.position.clone(), q1 = n.quaternion.clone();
        if (kind === 'oil') putCanOnShelf(S.canIdx);
        else { n.position.copy(cartTop(0, -0.14)); n.rotation.set(0, Math.PI / 2, 0); }
        fly(n, to, 1.0, 0.45, () => { n.userData.baseY = n.position.y; setStep(S.idx, true); }, q1);
      } else if (kind === 'cool') {
        S.coolFull = true; audio.ding();
        ui.toast('Антифриз залит по уровню — закрути крышку радиатора');
        next();
      } else if (kind === 'gear') {
        S.gbFull = true; audio.ding();
        ui.toast('Масло в КПП залито по уровню заливной трубки');
        next();
      } else {
        S.full = true; S.rig.oilFilled = true; audio.ding();
        ui.toast('Масло залито по норме — проверь уровень щупом');
        next();
      }
    }, qShelf);
  }

  function finish() {
    S.done = true; S.active = false;
    ui.markAllDone(); ui.hint(''); ui.showClock(false); ui.gauge(false);
    setHighlight(null);
    const time = S.elapsed, stars = time < 300 ? 3 : time < 480 ? 2 : 1;
    onDone({ time, stars, engine: S.rig.spec, fluids: Math.round(S.fluids), jobKind: S.job.kind });
  }

  /* ============================ СВАП ============================ */
  /** Свап: старый мотор уезжает на поддон, новый опускается в отсек. place(rig, liftY) монтирует мотор с подъёмом liftY. after — что делать после установки (по умолчанию сразу наряд по маслу с выбором масла). */
  function swap(rigNew, place, after) {
    cancel();
    const old = S.rig, g = old.group;
    S.busy = true;
    ui.showSteps(false); ui.showClock(false);
    ui.hint('<b>Свап двигателя</b> — кран-балка вынимает старый мотор…');
    hoist.show(true);
    hoistOn = () => world(V(0, 0.42, 0));
    const y0 = g.position.y;
    tw.add(0.5, () => {}, () => {
      tw.add(1.6, (k) => { g.position.y = y0 + 1.35 * k; }, () => {
        scene.attach(g);
        const slot = storedCount++ % pallets.length;
        if (stored[slot]) stored[slot].group.visible = false;
        const from = g.position.clone(), to = V(hoist.x, 0.36, PALLET_Z[slot]);
        pallets[slot].visible = true;
        tw.add(1.5, (k) => { g.position.z = lerp(from.z, to.z, k); }, () => {
          tw.add(1.2, (k) => { g.position.y = lerp(from.y, to.y, k); }, () => {
            stored[slot] = old;
            hoistOn = null;
            ui.fadeTo(1, 250).then(() => {
              place(rigNew, 1.35);
              setEngine(rigNew);
              hoistOn = () => world(V(0, 0.42, 0));
              return ui.fadeTo(0, 250);
            }).then(() => {
              ui.hint('Новый мотор опускается в отсек…');
              const gn = rigNew.group, yn = gn.position.y;
              tw.add(1.6, (k) => { gn.position.y = lerp(yn, 0, k); }, () => {
                hoistOn = null; hoist.show(false);
                audio.clunk();
                ui.toast(`${rigNew.spec.name} установлен. Мотор с разборки — масло заливаем заново`);
                S.busy = false;
                if (after) after(); else start(1, 'oil');
              });
            });
          });
        });
      });
    });
  }

  /* ============================ КАДР ============================ */
  function update(dt, now) {
    tw.update(now);
    drainStream.update(dt); pourStream.update(dt); coolStream.update(dt);
    if (S.waitLift != null && Math.abs(garage.api.liftH - S.waitLift) < 0.012) { S.waitLift = null; audio.clunk(); next(); }
    const id = curId();
    if (id === 'wait' && S.draining) {
      const p = Math.min(1, (now - S.drainT0) / DRAIN_MS);
      drainStream.thickness = 1 - 0.8 * p;
      drainStream.rate = 60 * (1 - p * 0.7);
      const s = Math.max(0.001, 0.15 + 0.85 * p);
      pan.userData.pool.scale.set(s, 0.72 * s, 1);
      if (p >= 1) endDrain();
    }
    if (id === 'cool_wait' && S.coolDraining) {
      const p = Math.min(1, (now - S.coolDrainT0) / COOL_DRAIN_MS);
      coolStream.thickness = 0.9 - 0.7 * p;
      coolStream.rate = 45 * (1 - p * 0.7);
      if (p >= 1) endCoolDrain();
    }
    if (id === 'gb_wait' && S.gbDraining) {
      const p = Math.min(1, (now - S.gbDrainT0) / GB_DRAIN_MS);
      drainStream.thickness = 0.8 - 0.6 * p;
      drainStream.rate = 35 * (1 - p * 0.7);
      if (p >= 1) endGbDrain();
    }
    if ((id === 'pour' || id === 'cool_pour' || id === 'gb_pour') && S.pouring && !S.busy) {
      const isCool = id === 'cool_pour', isGb = id === 'gb_pour';
      const total = isCool ? COOLANT_LITERS : isGb ? S.job.boxFluid.liters : S.rig.spec.oilLiters;
      const price = (isCool ? S.job.coolant : isGb ? S.job.boxFluid : S.job.oil).price;
      if (isCool) S.cool = Math.min(total, S.cool + dt * POUR_RATE);
      else if (isGb) S.gb = Math.min(total, S.gb + dt * POUR_RATE);
      else S.oil = Math.min(total, S.oil + dt * POUR_RATE);
      S.fluids += dt * POUR_RATE * price;
      ui.gauge(true, isCool ? S.cool : isGb ? S.gb : S.oil, total, isCool ? 'Антифриз' : isGb ? 'Масло КПП' : 'Свежее масло');
      const list = isCool ? coolCans : isGb ? gbCans : cans;
      const idx = isCool ? S.coolCanIdx : isGb ? S.gbCanIdx : S.canIdx;
      const can = list[idx];
      can.position.y = can.userData.baseY + Math.sin(now / 120) * 0.004;   // руки чуть дрожат
      can.updateMatrixWorld(true);
      const target = isCool ? radTopWorld() : isGb ? gbFillWorld() : fillerWorld();
      pourStream.set(can.userData.spout.getWorldPosition(new THREE.Vector3()), target, 0.75);
      pourStream.rate = 25;
      if ((isCool ? S.cool : isGb ? S.gb : S.oil) >= cumCapacity(list, idx) - 1e-3) finishCan(isCool ? 'cool' : isGb ? 'gear' : 'oil');
    }
    if (S.active && !S.done) { S.elapsed = (now - S.t0) / 1000; ui.clock(fmt(S.elapsed)); }
    if (hl && S.active && !S.busy) {
      const s = 0.5 + 0.5 * Math.sin(now / 150);
      hl.mats.forEach((m) => (m.emissiveIntensity = (0.3 + 0.5 * s) * hl.max));
      hl.focus.getWorldPosition(marker.position); marker.visible = true;
      marker.quaternion.copy(camera.quaternion); marker.scale.setScalar(0.8 + 0.3 * s);
    } else marker.visible = false;
    if (hoistOn) hoist.follow(hoistOn());
  }

  return {
    setEngine, start, cancel, swap, pick, click, press, release, update, setHood,
    /** мотор снова ставят в машину — убрать его из «склада» на поддонах */
    forget(r) { const i = stored.indexOf(r); if (i >= 0) stored[i] = null; },
    get busy() { return S.busy; }, get active() { return S.active; }, get done() { return S.done; },
    /** можно ли ехать: масло залито в этот двигатель (переживает антифризные работы) */
    get full() { return !!(S.rig && S.rig.oilFilled); },
    get hoodT() { return S.hoodT; }, get oil() { return S.oil; }, get stepIndex() { return S.idx; }, get stepId() { return curId(); },
    get spec() { return S.rig && S.rig.spec; }, get cans() { return cans; },
    get fluids() { return Math.round(S.fluids); }, get jobKind() { return S.job && S.job.kind; },
    /** мировая точка текущей цели (центр маркера) — для сквозной проверки реальными кликами */
    focusWorld() { return hl && hl.focus ? hl.focus.getWorldPosition(new THREE.Vector3()) : null; },
    get stepIds() { return (S.steps || buildSteps(S.job || { includeCoolant: false })).map((s) => s[0]); },
  };
}
