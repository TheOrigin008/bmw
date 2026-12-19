// js/driving.js — езда от первого лица: жёсткое тело из js/vehicle.js, камеры, HUD, клавиши.
//
// ПОТОК: enter() → камера летит к двери водителя и внутрь (дверь открывается/закрывается)
// → «E — завести двигатель» → стартер → холостые, ворота открываются, onEvent('engine-on')
// → ездим → вернулись в бокс и встали → «G — заглушить и выйти» → onEvent('parked'),
// главный код зовёт exit() (HUD убирается, onEvent('engine-off')).
//
// ФИЗИКА: аркадный «велосипед» выпилен — машину двигает симулятор из js/vehicle.js:
// задний привод, открытый дифференциал, сцепление, пробуксовка, блокировка колёс,
// перенос веса, занос, ручник на заднюю ось, глохнущий мотор — без ABS и стабилизации.
// Порядок кадра: ввод → veh.advance(dt) фиксированными шагами 240 Гц (frame dt клампится
// до 8 подшагов — просадка кадра не взрывает симуляцию; интерполяция позы между прошлым
// и текущим шагом уже внутри vehicle) → state.pos/quat пишутся в car.group. Симуляция
// крутится всегда, пока режим активен: и в облёте камеры, и с заглушенным мотором —
// тогда газ на нуле и педаль тормоза удерживается, чтобы машина не катилась.
//
// МИР (всё необязательное; тестовые стенды живут на запасных путях):
//   ground { heightAt(x, z, yMax), typeAt(x, z) } — иначе плоская земля y = 0;
//   statics { query(x, z, r), add, remove } — город даёт свой индекс (стены гаража и
//     ворота там уже есть и переключаются им самим); БЕЗ statics строим свой
//     createStaticIndex() с garageShapes(GAR), и ворота держим фигурой, пока проём
//     ниже 1.46 м (дверь открылась — фигуру сняли, можно выехать);
//   roads { nearestDrivable(x, z, maxR) } — иначе R телепортирует к (6, 0), носом к гаражу;
//   music — головное устройство: в салоне наведение курсором (raycast по music.hitObjects),
//     клик — вставить/извлечь диск, колесо — громкость, power по зажиганию.
import * as THREE from 'three';
import { clamp, lerp, smoothstep } from './util.js';
import { createVehicle, VEHICLE_STEP, VEHICLE_TUNING } from './vehicle.js';
import { createStaticIndex, garageShapes } from './city/static.js';

// Габариты гаража (интерьер) — те же константы, что у модуля гаража
export const GAR = { minX: -5.6, maxX: 3.0, minZ: -4.2, maxZ: 4.2, gateHalf: 1.8, gateH: 2.7, wall: 0.4 };

const TIRE_R = 0.322;                   // радиус колеса, м (CAR.tireR = DIMS.tireR в vehicle.js)
const FLY_TIME = 1.6;                   // облёт камеры в enter(), с
const MAX_FRAME_DT = VEHICLE_STEP * 8;  // не более 8 подшагов физики за кадр
const GATE_OPEN_M = 1.46;               // проём, выше которого ворота не мешают выезду
const LOOK_YAW = 150 * Math.PI / 180;   // предел свободного обзора по горизонтали, рад
const LOOK_PITCH = 1.05;                // …и по вертикали, рад
const STEER_RATIO = VEHICLE_TUNING.steerRatio; // руль→колёса, для визуализации руля
// Запасной spec, если enter() вызвали без характеристики (стенды)
const DEFAULT_SPEC = {
  name: 'M52B28', layout: 'I6', cylinders: 6, torqueNm: 280, NmRpm: 3950,
  redline: 6200, idle: 800, gears: [3.55, 2.16, 1.37, 1.0, 0.81], finalDrive: 2.93, massKg: 174,
};

/** Движение к цели с ограничением скорости шага (плавный ввод руля) */
function approach(cur, target, maxStep) {
  const d = target - cur;
  return Math.abs(d) <= maxStep ? target : cur + Math.sign(d) * maxStep;
}

/** Разница углов, приведённая к [−π, π] */
function angDiff(a, b) {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

/** секунды трека → «м:сс» */
const fmtT = (t) => { t = Math.max(0, t | 0); return ((t / 60) | 0) + ':' + String(t % 60).padStart(2, '0'); };

export function createDriving(ctx) {
  const { scene, camera, renderer, car, garage, audio, onEvent } = ctx;
  const seasonFn = ctx.seasonFn || (() => 'summer');   // 'summer' | 'winter' — зимой 5W не стартует
  const music = ctx.music || null;
  const canvas = renderer && renderer.domElement ? renderer.domElement : null;
  const emit = (type) => { if (typeof onEvent === 'function') onEvent(type); };

  // ---- мир: земля/статику/дороги даёт city.js, в стендах — запасные варианты ----
  const ground = ctx.ground || { heightAt: () => 0, typeAt: () => 0 };
  const roads = ctx.roads || null;
  let statics = ctx.statics || null;   // city.js кладёт стены гаража и ворота сам
  let fbIndex = null, gateShape = null;
  if (!statics) {
    // Запасной путь (стенды): свой индекс со стенами гаража; ворота переключаем сами
    fbIndex = createStaticIndex();
    const shapes = garageShapes(GAR);
    for (const b of shapes.boxes) fbIndex.add(b);
    gateShape = shapes.gate;
    statics = fbIndex;
  }

  // ---- состояние (оно же наружу как state) ----
  const S = {
    active: false,
    phase: 'off',          // off | fly | inside | drive
    spec: null, rig: null,
    flyT: 0,
    veh: null,             // инстанс js/vehicle.js
    engineOn: false, cranking: false, stalled: false, parked: false,
    rpm: 0, gear: 0, speed: 0,       // м/с — модуль продольной скорости
    throttle: 0, brake: 0, handbrake: false, lights: false,
    camMode: 0,            // 0 салон, 1 капот, 2 сзади
    camPos: new THREE.Vector3(), camSnap: true,
    lookYaw: 0, lookPitch: 0, lookYawT: 0, lookPitchT: 0, lookDrag: false,
    muHover: false, down: null, lastX: 0, lastY: 0,
    sag: 0,                // статический прогиб подвески — пересчёт travel для api.setTravel
    hornT: 0, hitCd: 0, bumpCd: 0, time: 0,
    keys: Object.create(null),
  };
  const rig = () => (S.rig || car);
  const insideBox = () => veh.state.pos.x < 2.4 && Math.abs(veh.state.pos.z) < 1.4;

  let veh = null; // создаётся в enter()

  /** Поза машины из симулятора в группу модели (origin на земле между осями) */
  function writePose() {
    const g = rig().group;
    g.position.copy(veh.state.pos);
    g.quaternion.copy(veh.state.quat);
  }

  // ================== ВВОД: КЛАВИШИ ==================
  const PREVENT = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
    'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyE', 'KeyG', 'KeyR', 'KeyL', 'KeyM', 'KeyC',
    'KeyX', 'KeyZ', 'KeyH', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight']);
  const KEY = (c) => !!S.keys[c];
  function onKeyDown(e) {
    if (!S.active) return;
    if (PREVENT.has(e.code)) e.preventDefault(); // и Space/стрелки, и Ctrl+клавиша (Ctrl+S и пр.)
    S.keys[e.code] = true;
    if (e.repeat) return; // разовые действия по автоповтору не дёргаем
    switch (e.code) {
      case 'KeyC': S.camMode = (S.camMode + 1) % 3; S.camSnap = true; if (audio) audio.click(); break;
      case 'KeyN': // спорт-режим АКПП: резче отклик и +тяга
        if (S.spec && S.spec._auto && veh && veh.setSport) { S.sport = !S.sport; veh.setSport(S.sport); if (audio) audio.blip(S.sport ? 720 : 420, 0.1); }
        else if (audio) audio.blip(180, 0.1, 'square', 0.08);
        break;
      case 'KeyE': tryStart(); break;
      case 'KeyG': tryPark(); break;
      case 'KeyR': pushToRoad(); break;
      case 'KeyL': S.lights = !S.lights; if (audio) audio.click(); rig().api.setLights?.(S.lights); break;
      case 'KeyM': emit('minimap'); break; // карту ведёт main.js
      case 'KeyX': case 'ShiftLeft': case 'ShiftRight': if (veh) veh.shift(1); break;
      case 'KeyZ': case 'ControlLeft': case 'ControlRight': if (veh) veh.shift(-1); break;
      // KeyH (сигнал) — удержание, обрабатывается в update
    }
  }
  function onKeyUp(e) { S.keys[e.code] = false; }
  // потеря фокуса — сбрасываем зажатые клавиши, иначе машина «уедет сама»
  function onBlur() {
    S.keys = Object.create(null);
    S.lookDrag = false;
    S.down = null;
  }

  /** Клавиши → входы симулятора; без мотора газ на нуле и тормоз удержан */
  function mapInput(dt) {
    const drive = S.engineOn && !S.parked;
    const thr = drive && (KEY('KeyW') || KEY('ArrowUp')) ? 1 : 0;
    const brk = drive && (KEY('KeyS') || KEY('ArrowDown')) ? 1 : 0;
    veh.input.throttle = thr;
    veh.input.brake = drive ? brk : 1;
    veh.input.handbrake = S.parked ? true : KEY('Space');
    S.throttle = thr; S.brake = brk; S.handbrake = veh.input.handbrake;

    // руль: рампный ввод с быстрым самовозвратом; максимум ввода слегка падает
    // со скоростью (ограничение рук водителя, не стабилизация)
    const spd = S.speed;
    const steerIn = (KEY('KeyA') || KEY('ArrowLeft') ? 1 : 0) - (KEY('KeyD') || KEY('ArrowRight') ? 1 : 0);
    const maxIn = lerp(1, 0.45, smoothstep(spd / 38));
    const rate = steerIn !== 0 ? lerp(2.6, 1.3, smoothstep(spd / 40)) : 3.6;
    veh.input.steer = approach(veh.input.steer, steerIn * maxIn, rate * dt);
  }

  // ================== ПОТОК: СТАРТ / ОСТАНОВКА / ДОРОГА ==================
  // E: стартер (звук) + motor crank в vehicle; ловим момент «схватился» опросом
  function tryStart() {
    if (S.phase === 'fly' || S.engineOn || S.cranking) return;
    S.cranking = true;
    S.stalled = false;
    // зима: загустевшее 5W/10W — мотор крутит, но не схватится (перехват в update)
    S.freezeNoStart = (seasonFn() === 'winter' && S.spec && S.spec._oilCold === false);
    if (audio) audio.starter();
    veh.engineStart();
  }
  // мотор завёлся: звук двигателя, ворота, музыка, событие
  function finishEngineOn() {
    S.phase = 'drive';
    if (audio) {
      audio.engine.start(S.spec);
      audio.ding();
    }
    if (garage && garage.api) garage.api.setDoor(1);
    if (music) music.power(true);
    emit('engine-on');
  }
  // мотор заглох (событие 'stall' из vehicle или переход engineOn→false)
  function onEngineDied() {
    if (audio) {
      audio.engine.stop();
      audio.clunk();
    }
    if (music) music.power(false);
  }
  // G: заглушиться и выйти (только если вернулись в бокс и встали)
  function tryPark() {
    if (S.phase === 'fly' || !S.engineOn || S.parked) return;
    if (!(insideBox() && S.speed < 0.5)) return;
    S.parked = true;
    S.cranking = false;
    veh.engineStop();
    if (audio) {
      audio.engine.stop();
      audio.clunk();
    }
    if (music) music.power(false);
    emit('parked'); // главный код вызовет exit()
  }
  // R: вытащить машину на ближайшую дорогу (или перед воротами на запасном пути)
  function pushToRoad() {
    if (S.phase === 'fly') return;
    const pos = veh.state.pos;
    const fwd = _v3.set(1, 0, 0).applyQuaternion(veh.state.quat);
    const yaw = Math.atan2(-fwd.z, fwd.x);
    let tx = 6, tz = 0, th = Math.PI;
    let ty = ground.heightAt(tx, tz, 1e9);
    if (roads && typeof roads.nearestDrivable === 'function') {
      const r = roads.nearestDrivable(pos.x, pos.z, 150);
      if (r) {
        // курс вдоль дороги или против — что ближе к текущему
        const hA = Math.atan2(-r.dz, r.dx);
        const hB = Math.atan2(r.dz, -r.dx);
        th = Math.abs(angDiff(hA, yaw)) <= Math.abs(angDiff(hB, yaw)) ? hA : hB;
        tx = r.x; tz = r.z;
        ty = ground.heightAt(r.x, r.z, 1e9);
      }
    }
    if (!Number.isFinite(ty) || ty < -1e7) ty = 0;
    veh.teleport(tx, ty, tz, th);
    S.camSnap = true;
    if (audio) audio.thunk();
  }

  // ================== СОБЫТИЯ СИМУЛЯТОРА → ЗВУК ==================
  function vehEvent(type) {
    if (!S.active) return;
    switch (type) {
      case 'impact': // удар кузовом
        if (S.hitCd <= 0) { if (audio) audio.thunk(); S.hitCd = 0.25; }
        break;
      case 'bump': // пробой подвески / бордюр
        if (S.bumpCd <= 0) {
          if (audio) (audio.curbHit ? audio.curbHit() : audio.clunk());
          S.bumpCd = 0.3;
        }
        break;
      case 'land': if (audio) audio.clunk(); break;
      case 'shift': if (audio) (audio.gearLash ? audio.gearLash() : audio.click()); break;
      case 'stall': S.stalled = true; onEngineDied(); break;
    }
  }

  // ================== КАМЕРЫ ==================
  const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
  const _q = new THREE.Quaternion(), _qy = new THREE.Quaternion(), _qp = new THREE.Quaternion();
  const _f = new THREE.Vector3(), _u = new THREE.Vector3(), _r = new THREE.Vector3();
  const AXIS_Y = new THREE.Vector3(0, 1, 0), AXIS_X = new THREE.Vector3(1, 0, 0);
  const DOOR_OUT = new THREE.Vector3(-.12, 1.14, -1.14); // снаружи у двери водителя (локально)
  const HOOD = new THREE.Vector3(.84, 1.096, 0);
  const REAR = new THREE.Vector3(-5.5, 2.2, 0);
  const FRONT = new THREE.Vector3(3.5, 1.1, 0);

  /** Базис кузова из интерполированного кватерниона (для вибрации камеры) */
  function carAxes() {
    const q = veh.state.quat;
    _f.set(1, 0, 0).applyQuaternion(q);
    _u.set(0, 1, 0).applyQuaternion(q);
    _r.set(0, 0, 1).applyQuaternion(q);
  }
  /** Кватернион «как в салоне»: полный крен/клевок машины + базовый разворот на нос + свободный обзор */
  function cockpitQuat(out) {
    const trim = S.camMode === 0 ? -0.09 : -0.055; // лёгкий «взгляд на капот»
    _qy.setFromAxisAngle(AXIS_Y, -Math.PI / 2 + S.lookYaw);
    _qp.setFromAxisAngle(AXIS_X, trim + S.lookPitch);
    return (out || _q).copy(veh.state.quat).multiply(_qy).multiply(_qp);
  }
  /** Мировая точка локального крепления камеры */
  function localToWorld(local, out) {
    return out.copy(local).applyMatrix4(rig().group.matrixWorld);
  }

  function flyCamera(dt) {
    S.flyT += dt;
    const g = rig().group;
    g.updateMatrixWorld(true);
    const t = clamp(S.flyT / FLY_TIME, 0, 1);

    const door = localToWorld(DOOR_OUT, _v2);
    const eye = localToWorld(rig().driverEye, _v);
    // Под затемнением переходим к водительской стороне, заходим через проём.
    camera.position.copy(door).lerp(eye, smoothstep((t - .35) / .62));
    camera.lookAt(eye);
    // в конце подмешиваем салонную ориентацию, чтобы без рывка сесть в cockpit
    if (t > .44) camera.quaternion.slerp(cockpitQuat(_q), smoothstep((t - .44) / .49));
    // дверь водителя: открылась (0.12..0.42) и закрылась (0.74..1.0)
    const dT = t < 0.5 ? smoothstep((t - 0.12) / 0.3) : 1 - smoothstep((t - 0.74) / 0.26);
    rig().api.setDoor?.('FL', clamp(dT, 0, 1));
    if (S.flyT >= FLY_TIME) {
      S.phase = 'inside'; S.camSnap = true;
      rig().api.setDoor?.('FL', 0);
    }
  }

  const garageFov = camera.fov;
  function setFov(fov) {
    if (camera.fov === fov) return;
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
  function updateCamera(dt) {
    setFov(S.camMode === 0 ? Math.max(72, Math.min(87, 85 / camera.aspect)) : 56);
    rig().group.updateMatrixWorld(true);
    if (S.phase === 'fly') { flyCamera(dt); return; }
    carAxes();
    if (S.camMode === 2) {
      // сзади: позиция со сглаживанием, взгляд на машину; не проваливаемся под землю
      const world = localToWorld(REAR, _v);
      if (S.camSnap) { S.camPos.copy(world); S.camSnap = false; }
      else S.camPos.lerp(world, 1 - Math.exp(-dt * 6));
      camera.position.copy(S.camPos);
      const minY = ground.heightAt(S.camPos.x, S.camPos.z, 1e9) + 0.4;
      if (camera.position.y < minY) camera.position.y = minY;
      camera.lookAt(localToWorld(FRONT, _v2));
      return;
    }
    // свободный обзор: цель → значение при отпускании плавно возвращается в ноль
    if (S.lookDrag) {
      S.lookYaw = S.lookYawT;
      S.lookPitch = S.lookPitchT;
    } else {
      const k = 1 - Math.exp(-dt * 7);
      S.lookYaw += (0 - S.lookYaw) * k;
      S.lookPitch += (0 - S.lookPitch) * k;
      S.lookYawT = S.lookYaw;
      S.lookPitchT = S.lookPitch;
    }
    // салон/капот: жёстко на точке кузова (крен и клевок видны) + вибрация от rpm и скорости
    const world = localToWorld(S.camMode === 1 ? HOOD : rig().driverEye, _v);
    const rn = S.engineOn && S.spec ? S.rpm / Math.max(1, S.spec.redline) : 0;
    const vib = S.engineOn ? 0.0035 * rn + 0.002 * Math.min(S.speed / 30, 1) : 0;
    const px = (Math.sin(S.time * 61) + 0.6 * Math.sin(S.time * 47.3)) * vib;
    const py = Math.sin(S.time * 83.7) * vib * 0.8;
    camera.position.set(
      world.x + _r.x * px + _u.x * py,
      world.y + _r.y * px + _u.y * py,
      world.z + _r.z * px + _u.z * py,
    );
    camera.quaternion.copy(cockpitQuat(_q));
  }

  // ================== МЫШЬ: СВОБОДНЫЙ ОБЗОР + ГОЛОВНОЕ УСТРОЙСТВО ==================
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  function setCursor(cur) {
    if (canvas) canvas.style.cursor = cur || '';
  }
  function setHover(on) {
    if (S.muHover === on) return;
    S.muHover = on;
    if (music) music.hover(on);
    setCursor(on ? 'pointer' : '');
  }
  /** Наведение на головное устройство — только в салоне и после облёта */
  function hoverCheck(e) {
    if (!music || S.camMode !== 0 || S.phase === 'fly') { setHover(false); return; }
    rig().group.updateMatrixWorld(true);
    camera.updateMatrixWorld();
    const w = canvas && canvas.clientWidth || 1280;
    const h = canvas && canvas.clientHeight || 720;
    ndc.set((e.clientX / w) * 2 - 1, -(e.clientY / h) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hit = ray.intersectObjects(music.hitObjects, true);
    setHover(hit.length > 0);
  }
  function onPointerDown(e) {
    if (!S.active) return;
    if (e.button === 2) { // правая — свободный обзор
      S.lookDrag = true;
      S.lastX = e.clientX; S.lastY = e.clientY;
      return;
    }
    if (e.button === 0) S.down = { x: e.clientX, y: e.clientY }; // левая — клик по магнитоле
  }
  function onPointerMove(e) {
    if (!S.active) return;
    if (S.lookDrag) {
      S.lookYawT = clamp(S.lookYawT - (e.clientX - S.lastX) * 0.0031, -LOOK_YAW, LOOK_YAW);
      S.lookPitchT = clamp(S.lookPitchT - (e.clientY - S.lastY) * 0.0031, -LOOK_PITCH, LOOK_PITCH);
    }
    S.lastX = e.clientX; S.lastY = e.clientY;
    hoverCheck(e);
  }
  function onPointerUp(e) {
    if (!S.active) return;
    if (e.button === 2) { S.lookDrag = false; return; }
    if (e.button === 0 && S.down) {
      const moved = (e.clientX - S.down.x) ** 2 + (e.clientY - S.down.y) ** 2;
      if (moved < 49 && S.muHover && music) music.click();
      S.down = null;
    }
  }
  function onWheel(e) {
    if (!S.active) return;
    if (S.muHover && music) music.wheel(e.deltaY);
  }
  function onContextMenu(e) { e.preventDefault(); }

  // ================== HUD ==================
  let hud = null, hudHint = '';
  const HINT_IN = '<b>E</b> — завести двигатель';
  const HINT_PARK = '<b>G</b> — заглушить и выйти &nbsp;·&nbsp; W/S — газ и тормоз · A/D — руль · Space — ручник';
  const HINT_DRIVE = 'W/S — газ и тормоз · A/D — руль · Shift/X — вверх · Ctrl/Z — вниз · Space — ручник · C — камера · N — спорт (АКПП) · L — фары · H — сигнал · R — на дорогу · M — карта · G — выйти в боксе';
  function buildHUD() {
    const style = document.createElement('style');
    style.id = 'drive-hud-style';
    style.textContent = `
#drive-hud{position:fixed;inset:0;pointer-events:none;z-index:15;font-family:"Segoe UI",system-ui,Roboto,Arial,sans-serif;color:#e8e6e0}
#drive-hud .dh-panel{position:absolute;background:rgba(16,18,22,.84);border:1px solid rgba(255,255,255,.09);border-radius:12px;backdrop-filter:blur(8px)}
#drive-hud .dh-main{left:18px;top:18px;padding:12px 18px;display:flex;gap:16px;align-items:center}
#drive-hud .dh-speed{font-size:44px;font-weight:700;line-height:1;color:#ff9d2e;min-width:76px;text-align:right}
#drive-hud .dh-speed small{font-size:14px;font-weight:400;color:#b9b4aa;margin-left:5px}
#drive-hud .dh-gear{font-size:34px;font-weight:700;border-left:1px solid rgba(255,255,255,.09);padding-left:16px;color:#e8e6e0}
#drive-hud .dh-col{display:flex;flex-direction:column;gap:7px}
#drive-hud .dh-rpm{width:150px;height:10px;border-radius:5px;background:rgba(255,255,255,.08);overflow:hidden;position:relative}
#drive-hud .dh-rpmfill{height:100%;width:0%;background:#ff9d2e;border-radius:5px}
#drive-hud .dh-tick{position:absolute;top:0;bottom:0;width:2px;background:rgba(255,80,60,.95)}
#drive-hud .dh-name{font-size:12px;color:#b9b4aa;letter-spacing:.4px}
#drive-hud .dh-stall{left:50%;top:16%;transform:translateX(-50%);padding:10px 22px;font-size:18px;font-weight:600;background:rgba(122,26,18,.9);border:1px solid rgba(255,90,70,.45);border-radius:12px;display:none}
#drive-hud .dh-stall b{color:#ffb08f}
#drive-hud .dh-music{right:18px;bottom:64px;padding:6px 14px;font-size:13px;color:#d8d4cb;display:none;white-space:nowrap}
#drive-hud .dh-hint{right:18px;bottom:18px;max-width:calc(100vw - 72px);padding:10px 18px;font-size:14px;color:#d8d4cb;white-space:normal}
#drive-hud .dh-hint b{color:#ff9d2e}
`;
    const el = document.createElement('div');
    el.id = 'drive-hud';
    el.innerHTML = `
<div class="dh-panel dh-main">
  <div class="dh-speed"><span id="dh-speed">0</span><small>км/ч</small></div>
  <div class="dh-gear" id="dh-gear">N</div>
  <div class="dh-col">
    <div class="dh-rpm"><div class="dh-rpmfill" id="dh-rpmfill"></div><i class="dh-tick" id="dh-tick"></i></div>
    <div class="dh-name" id="dh-name"></div>
  </div>
</div>
<div class="dh-panel dh-stall" id="dh-stall">Заглох! <b>E</b> — завести</div>
<div class="dh-panel dh-music" id="dh-music"></div>
<div class="dh-panel dh-hint" id="dh-hint"></div>`;
    document.body.appendChild(style);
    document.body.appendChild(el);
    hud = {
      style, el,
      speed: el.querySelector('#dh-speed'),
      gear: el.querySelector('#dh-gear'),
      rpm: el.querySelector('#dh-rpmfill'),
      tick: el.querySelector('#dh-tick'),
      name: el.querySelector('#dh-name'),
      stall: el.querySelector('#dh-stall'),
      musicLine: el.querySelector('#dh-music'),
      hint: el.querySelector('#dh-hint'),
    };
    hud.name.textContent = (S.spec && S.spec.name) || '';
    if (S.spec) hud.tick.style.left = (S.spec.redline / (S.spec.redline * 1.08) * 100) + '%';
    hudHint = ''; hud.hint.innerHTML = '';
  }
  function removeHUD() {
    if (!hud) return;
    hud.style.remove(); hud.el.remove();
    hud = null;
  }
  function setHint(html) {
    if (!hud || hudHint === html) return;
    hudHint = html;
    hud.hint.innerHTML = html;
  }
  function updateHUD() {
    if (!hud) return;
    hud.speed.textContent = Math.round(S.speed * 3.6);
    hud.gear.textContent = (S.gear === -1 ? 'R' : S.gear === 0 ? 'N' : String(S.gear)) + (S.sport && S.spec && S.spec._auto && S.engineOn ? ' S' : '');
    const redline = (S.spec && S.spec.redline) || 6500;
    hud.rpm.style.width = clamp(S.rpm / (redline * 1.08) * 100, 0, 100) + '%';
    hud.rpm.style.background = S.rpm > redline * 0.93 ? '#ff5040' : '#ff9d2e';
    hud.stall.style.display = S.stalled ? 'block' : 'none';
    // строка магнитолы: название и время, пока диск внутри
    if (music && music.info) {
      const mi = music.info();
      if (mi.loaded === 'disc' && mi.title) {
        hud.musicLine.style.display = 'block';
        hud.musicLine.textContent = mi.title + ' · ' + fmtT(mi.time) + ' / ' + fmtT(mi.duration) + (mi.playing ? '' : ' (пауза)');
      } else hud.musicLine.style.display = 'none';
    }
    // подсказки по приоритету: стартер → глохнуть → магнитола под курсором → парковка → помощь
    let hint;
    if (S.cranking) hint = 'Стартер...';
    else if (S.freezeMsg && !S.engineOn) hint = S.freezeMsg;
    else if (S.stalled) hint = '<b>E</b> — завести';
    else if (!S.engineOn) hint = HINT_IN;
    else if (S.muHover && music && music.hint()) hint = music.hint();
    else if (insideBox() && S.speed < 0.5) hint = HINT_PARK;
    else hint = HINT_DRIVE;
    setHint(hint);
  }

  // ================== ВИЗУАЛ И ЗВУК КАЖДЫЙ КАДР ==================
  function visuals(dt) {
    const vs = veh.state;
    const api = rig().api;
    // руль: дорожные углы с Аккерманом (рад, + влево) и руль в кабине (то же направление, что раньше)
    if (api.setSteer) api.setSteer(vs.steerL, vs.steerR);
    if (api.setSteeringWheel) api.setSteeringWheel(-(vs.steerL + vs.steerR) * 0.5 * STEER_RATIO);
    // колёса: спин и ход подвески — пробуксовка и блокировка видны
    if (api.spinWheel) {
      for (let i = 0; i < 4; i++) api.spinWheel(i, vs.wheels[i].spinRate * TIRE_R * dt);
    } else if (api.spin) api.spin(vs.speed * dt);
    if (api.setTravel) {
      for (let i = 0; i < 4; i++) api.setTravel(i, clamp(vs.wheels[i].travel - S.sag, -0.26, 0.26));
    }
    if (api.setGauges) api.setGauges(S.speed * 3.6, S.rpm, 0.8, 0.5);
    if (api.setBrake) api.setBrake(S.engineOn && (vs.brake > 0.05 || vs.handbrake));
    if (api.setReverse) api.setReverse(vs.gear === -1);
  }
  function sound(dt) {
    if (!audio) return;
    if (S.engineOn && audio.engine) audio.engine.update(S.rpm, veh.state.load, dt);
    if (audio.drive) {
      // скольжение — максимум по колёсам на земле; покрытие — с любого стоящего колеса
      let slip = 0, surf = -1;
      const ws = veh.state.wheels;
      for (let i = 0; i < 4; i++) {
        if (!ws[i].onGround) continue;
        if (ws[i].slip > slip) slip = ws[i].slip;
        if (surf < 0) surf = ws[i].surface;
      }
      if (surf < 0) surf = ground.typeAt(veh.state.pos.x, veh.state.pos.z) | 0;
      audio.drive.update(dt, { speed: S.speed, slip, surface: surf, airborne: veh.state.airborne });
    }
    // сигнал — держим H, пищим с интервалом
    if (KEY('KeyH')) {
      S.hornT -= dt;
      if (S.hornT <= 0) {
        S.hornT = 0.24;
        audio.blip(400, 0.2, 'square', 0.16);
        audio.blip(505, 0.2, 'square', 0.12);
      }
    } else S.hornT = 0;
  }
  // ================== ГЛАВНЫЙ ЦИКЛ ==================
  function update(dt) {
    if (!S.active || !veh) return;
    dt = clamp(dt, 0.0001, 0.05);
    S.time += dt;
    S.hitCd = Math.max(0, S.hitCd - dt);
    S.bumpCd = Math.max(0, S.bumpCd - dt);

    mapInput(dt);
    // фиксированный шаг 240 Гц; dt кадра клампим до 8 подшагов — спираль смерти невозможна
    veh.advance(Math.min(dt, MAX_FRAME_DT));

    // зеркало состояния симулятора (main.js каждый кадр читает rpm и engineOn)
    const wasOn = S.engineOn;
    S.engineOn = veh.engineOn;
    if (S.freezeNoStart && S.engineOn) {   // вспыхнул на замёрзшем масле — глушим сразу
      S.freezeNoStart = false;
      S.freezeMsg = '❄ Двигатель не завёлся: масло ' + ((S.spec && S.spec.oilLabel) || '5W') + ' замёрзло. Залей 0W-масло или переключи лето';
      S.cranking = false;
      veh.engineStop();
      S.engineOn = false;
      S.stalled = true;
      if (audio) audio.clunk();
    }
    if (S.cranking && S.engineOn) { S.cranking = false; finishEngineOn(); }
    if (wasOn && !S.engineOn && !S.parked && !S.cranking) { S.stalled = true; onEngineDied(); }
    S.rpm = veh.state.rpm;
    S.gear = veh.state.gear;
    S.stalled = veh.state.stalled;
    S.speed = Math.abs(veh.state.speed);

    syncGate();   // запасные ворота гаража (только без ctx.statics)
    writePose();  // поза машины → car.group (интерполированная)
    visuals(dt);
    sound(dt);
    if (music) {
      music.update(dt);
      music.setOutside(S.camMode !== 0);
      if (S.camMode !== 0 && S.muHover) setHover(false);
    }
    updateCamera(dt);
    updateHUD();
  }

  /** Ворота на запасном пути: фигура стоит, пока проём ниже 1.46 м */
  function syncGate() {
    if (!fbIndex || !gateShape) return;
    const clearance = garage?.api?.clearance ?? (garage?.api?.doorT ?? 1) * GAR.gateH;
    const need = clearance < GATE_OPEN_M;
    if (need && !gateShape._keys) fbIndex.add(gateShape);
    else if (!need && gateShape._keys) fbIndex.remove(gateShape);
  }

  // ================== ВХОД/ВЫХОД ==================
  function enter({ spec, rig: r } = {}) {
    if (S.active) return;
    S.active = true;
    S.spec = spec || DEFAULT_SPEC;
    S.rig = r || car;
    S.phase = 'fly'; S.flyT = 0;
    // статический прогиб — та же формула, что в vehicle.js (для api.setTravel)
    S.sag = (VEHICLE_TUNING.baseMassKg + (S.spec.massKg || 150)) * VEHICLE_TUNING.gravity
      / 4 / VEHICLE_TUNING.springK;
    // стартуем из текущей позы машины (главный код уже поставил её в гараж)
    const g = S.rig.group;
    veh = createVehicle({
      spec: S.spec,
      ground,
      world: statics,
      onEvent: vehEvent,
    });
    veh.teleport(g.position.x, g.position.y, g.position.z, g.rotation.y);
    S.veh = veh;
    S.engineOn = false; S.cranking = false; S.stalled = false; S.parked = false; S.sport = false; S.freezeNoStart = false; S.freezeMsg = '';
    S.rpm = 0; S.gear = 0; S.speed = 0;
    S.camMode = 0; S.camSnap = true;
    S.lookYaw = 0; S.lookPitch = 0; S.lookYawT = 0; S.lookPitchT = 0; S.lookDrag = false;
    S.muHover = false; S.down = null;
    S.keys = Object.create(null);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    if (canvas) {
      canvas.addEventListener('pointerdown', onPointerDown);
      canvas.addEventListener('pointermove', onPointerMove);
      canvas.addEventListener('wheel', onWheel);
      canvas.addEventListener('contextmenu', onContextMenu);
    }
    window.addEventListener('pointerup', onPointerUp);
    buildHUD();
    setHint('Подходим к машине...');
  }

  function exit() {
    if (!S.active) return;
    S.active = false;
    S.phase = 'off';
    setFov(garageFov);
    S.cranking = false;
    S.engineOn = false;
    if (veh) {
      veh.engineStop();
      veh.input.throttle = 0; veh.input.brake = 0; veh.input.steer = 0; veh.input.handbrake = false;
    }
    if (audio) {
      audio.engine.stop();
      if (audio.drive) audio.drive.stop();
    }
    if (music) {
      music.power(false);
      music.stop();
    }
    setHover(false);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', onBlur);
    window.removeEventListener('pointerup', onPointerUp);
    if (canvas) {
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('contextmenu', onContextMenu);
      canvas.style.cursor = '';
    }
    removeHUD();
    const api = rig().api;
    if (api) {
      api.setBrake?.(false); api.setReverse?.(false);
      api.setSteer?.(0); api.setSteeringWheel?.(0);
      if (api.setTravel) for (let i = 0; i < 4; i++) api.setTravel(i, 0);
      try { api.setDoor?.('FL', 0); } catch (e) { /* заглушка без дверей */ }
    }
    // камера всё время была детью scene — просто перестаём её вести
    emit('engine-off');
  }

  return {
    get active() { return S.active; },
    enter,
    exit,
    update,
    state: S,
  };
}
