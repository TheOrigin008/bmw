// js/driving.js — езда от первого лица: аркадная физика, камеры, HUD.
//
// ПОТОК: enter() → камера летит к двери водителя и внутрь (дверь открывается/закрывается)
// → «E — завести двигатель» → стартер → холостые, ворота открываются, onEvent('engine-on')
// → ездим → вернулись в бокс и встали → «G — заглушить и выйти» → onEvent('parked'),
// главный код зовёт exit() (HUD убирается, onEvent('engine-off')).
//
// ФИЗИКА: велосипед — yawRate = v/L·tan(руль); скорость в системе машины (vF вперёд, vR вбок),
// поворот руля перепроецирует скорость (машина повернулась — вектор запаздывает), боковое
// сцепление гасит vR; ручник рыхлит сцепление → занос. Кузов — капсула из двух окружностей.
import * as THREE from 'three';
import { clamp, lerp, smoothstep } from './util.js?v=19a';

// Габариты гаража (интерьер) — те же константы, что у модуля гаража
export const GAR = { minX: -5.6, maxX: 3.0, minZ: -4.2, maxZ: 4.2, gateHalf: 1.8, gateH: 2.7, wall: 0.4 };
const WORLD = 520;      // граница мира, м
const WHEEL_R = 0.32;   // радиус колеса, м
const WHEELBASE = 2.7;  // база, м
const CAR_R = 0.85;     // радиус «колеса» капсулы столкновений
const AXLE = 1.25;      // капсула: окружности на ±AXLE вдоль носа
const TRACTION = 7.0;   // предел сцепления, м/с²
const RPM_DOWN = 1800;  // автомат: вниз ниже этих оборотов
const FLY_TIME = 1.6;   // облёт камеры в enter(), с

/** Стены гаража как AABB (в плоскости XZ) */
const WALLS = [
  { x1: GAR.minX - GAR.wall, x2: GAR.minX, z1: GAR.minZ - GAR.wall, z2: GAR.maxZ + GAR.wall }, // задняя
  { x1: GAR.minX - GAR.wall, x2: GAR.maxX + GAR.wall, z1: GAR.maxZ, z2: GAR.maxZ + GAR.wall }, // стена +Z
  { x1: GAR.minX - GAR.wall, x2: GAR.maxX + GAR.wall, z1: GAR.minZ - GAR.wall, z2: GAR.minZ }, // стена −Z
  { x1: GAR.maxX, x2: GAR.maxX + GAR.wall, z1: GAR.minZ, z2: -GAR.gateHalf }, // простенок слева от ворот
  { x1: GAR.maxX, x2: GAR.maxX + GAR.wall, z1: GAR.gateHalf, z2: GAR.maxZ },  // простенок справа
];
const GATE = { x1: GAR.maxX, x2: GAR.maxX + GAR.wall, z1: -GAR.gateHalf, z2: GAR.gateHalf }; // проём до подъёма нижней секции выше крыши

/** Движение к цели с ограничением скорости шага (плавный ввод руля) */
function approach(cur, target, maxStep) {
  const d = target - cur;
  return Math.abs(d) <= maxStep ? target : cur + Math.sign(d) * maxStep;
}

export function createDriving(ctx) {
  const { scene, camera, car, garage, audio, onEvent } = ctx;
  const seasonFn = ctx.seasonFn || (() => 'summer');   // 'summer' | 'winter' — для замерзания масла

  // ---- состояние (оно же наружу как state) ----
  const S = {
    active: false,
    phase: 'off',        // off | fly | inside | starting | drive
    spec: null, rig: null,
    flyT: 0,
    engineOn: false, parked: false,
    x: 0, z: 0, heading: 0,       // поза машины (пишется в car.group)
    vF: 0, vR: 0,                 // скорость в системе машины: вперёд/вбок, м/с
    steer: 0, rpm: 0, gear: 1, reverse: false, shiftT: 0,
    throttle: 0, brakeIn: 0, load: 0, acc: 0,
    handbrake: false, lights: false, sport: false, freezeMsg: '',
    camMode: 0,          // 0 салон, 1 капот, 2 сзади
    pitch: 0, roll: 0, accSm: 0,
    camPos: new THREE.Vector3(), camSnap: true,
    hornT: 0, hitCd: 0, time: 0,
    keys: Object.create(null),
  };
  const rig = () => (S.rig || car);
  const emit = (type) => { if (typeof onEvent === 'function') onEvent(type); };
  const speed = () => Math.abs(S.vF);
  const insideBox = () => S.x < 2.4 && Math.abs(S.z) < 1.4;

  // ---- клавиши: слушаем только пока active ----
  const PREVENT = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
  const KEY = (c) => !!S.keys[c];
  function onKeyDown(e) {
    if (!S.active) return;
    if (PREVENT.has(e.code)) e.preventDefault();
    S.keys[e.code] = true;
    switch (e.code) {
      case 'KeyC': S.camMode = (S.camMode + 1) % 3; S.camSnap = true; audio.click(); break;
      case 'KeyN': // спорт-режим АКПП: позже переключается, живее реагирует
        if (S.spec && S.spec._auto) { S.sport = !S.sport; audio.blip(S.sport ? 720 : 420, 0.1); }
        else audio.blip(180, 0.1, 'square', 0.08);   // у механики спорт — правая нога
        break;
      case 'KeyE': tryStart(); break;
      case 'KeyG': tryPark(); break;
      case 'KeyR': resetCar(); break;
      case 'KeyL': S.lights = !S.lights; audio.click(); rig().api.setLights(S.lights); break;
      // KeyH (сигнал) — удержание, обрабатывается в update
    }
  }
  function onKeyUp(e) { S.keys[e.code] = false; }
  // потеря фокуса — сбрасываем зажатые клавиши, иначе машина «уедет сама»
  function onBlur() { S.keys = Object.create(null); }

  // ---- E: стартер → двигатель, ворота, событие. Зимой 5W/10W не прокачивается — нужен 0W.
  function tryStart() {
    if (S.phase !== 'inside' || S.engineOn) return;
    S.phase = 'starting';
    audio.starter(() => {
      if (!S.active || S.phase !== 'starting') return;
      if (seasonFn() === 'winter' && S.spec && S.spec._oilCold === false) {
        // масло загустело: стартер крутит, но вспышек нет — остаёмся в салоне, E можно повторить
        S.phase = 'inside'; S.engineOn = false;
        S.freezeMsg = '❄ Двигатель не завёлся: масло ' + (S.spec.oilLabel || '5W') + ' замёрзло. Залей 0W-масло или дождись лета';
        audio.clunk();
        return;
      }
      S.engineOn = true; S.phase = 'drive';
      S.freezeMsg = '';
      audio.engine.start(S.spec);
      audio.ding();
      if (garage && garage.api) garage.api.setDoor(1); // ворота открываются
      emit('engine-on');
    });
  }
  // ---- G: заглушиться и выйти (только если вернулись в бокс и встали) ----
  function tryPark() {
    if (!S.engineOn || S.parked) return;
    if (!(insideBox() && speed() < 0.5)) return;
    S.parked = true;
    S.engineOn = false;
    audio.engine.stop();
    audio.clunk();
    emit('parked'); // главный код вызовет exit()
  }
  // ---- R: телепорт перед воротами, носом к гаражу ----
  function resetCar() {
    if (!S.active) return;
    S.x = 6; S.z = 0; S.heading = Math.PI;
    S.vF = 0; S.vR = 0; S.steer = 0; S.gear = 1; S.reverse = false; S.shiftT = 0;
    S.camSnap = true;
    audio.thunk();
  }

  // ================== ФИЗИКА ==================
  function physics(dt) {
    const spec = S.spec;
    const throttle = KEY('KeyW') || KEY('ArrowUp') ? 1 : 0;
    const braking = KEY('KeyS') || KEY('ArrowDown') ? 1 : 0;
    const steerIn = (KEY('KeyA') || KEY('ArrowLeft') ? 1 : 0) - (KEY('KeyD') || KEY('ArrowRight') ? 1 : 0);
    S.handbrake = KEY('Space');
    S.throttle = throttle; S.brakeIn = braking;

    // -- руль: максимум 0.55 рад на месте → 0.08 на скорости; плавный ввод, быстрый самовозврат
    const spd = speed();
    const maxSteer = lerp(0.55, 0.08, smoothstep(spd / 28));
    const rate = steerIn !== 0 ? lerp(2.4, 1.4, smoothstep(spd / 30)) : 3.4;
    S.steer = approach(S.steer, steerIn * maxSteer, rate * dt);

    // -- задний ход: на малой скорости S включает «R», W возвращает «D»
    if (spd < 0.35) {
      if (throttle) S.reverse = false;
      if (braking) S.reverse = true;
    }
    const fwdThrottle = throttle && !S.reverse ? 1 : 0;
    const revThrottle = braking && S.reverse ? 1 : 0;
    const brakePedal = (throttle && S.vF < -0.35) || (braking && S.vF > 0.35) ? 1 : 0;
    S.load = Math.max(fwdThrottle, revThrottle);

    // -- коробка: механика режет момент на переключении; автомат — плавно; S-режим позже и резче
    const gears = spec.gears;
    const auto = !!spec._auto;
    const upAt = spec.redline * (auto ? (S.sport ? 1.0 : 0.92) : 0.97);
    const downAt = auto ? (RPM_DOWN + (S.sport ? 1400 : 400)) : RPM_DOWN;
    const shiftDur = auto ? (S.sport ? 0.3 : 0.4) : 0.22;
    const aRatio = Math.abs(S.reverse ? gears[0] * 0.9 : gears[clamp(S.gear, 1, gears.length) - 1] * spec.finalDrive);
    const wheelRpm = spd / WHEEL_R * aRatio * 60 / (2 * Math.PI);
    if (!S.reverse) {
      if (S.gear < gears.length && wheelRpm > upAt) { S.gear++; S.shiftT = shiftDur; audio.click(); }
      else if (S.gear > 1 && wheelRpm < downAt) { S.gear--; S.shiftT = shiftDur; audio.click(); }
    }
    if (S.shiftT > 0) S.shiftT = Math.max(0, S.shiftT - dt);

    // -- обороты: от колёс, на малом ходу — «сцепление» (свободное ревение; у автомата скромнее)
    const freeRev = S.load && spd < 2 ? lerp(spec.idle, spec.idle + (auto ? 1300 : 2600), S.load) : 0;
    const rpmTarget = clamp(Math.max(spec.idle, wheelRpm, freeRev), spec.idle, spec.redline + 300);
    S.rpm = lerp(S.rpm, rpmTarget, 1 - Math.exp(-dt * 7));

    // -- момент: парабола с пиком torqueNm на NmRpm, отсечка на redline
    const s = (S.rpm - spec.NmRpm) / (spec.NmRpm * 1.6);
    const T = Math.abs(s) >= 1 || S.rpm > spec.redline ? 0 : spec.torqueNm * (1 - s * s);
    let F = 0;
    if (S.load) {
      F = (revThrottle ? -1 : 1) * T * aRatio * 0.85 / WHEEL_R;
      if (auto) F *= lerp(1.9, 1, smoothstep(spd / 2.6));            // гидротрансформатор: тягa с низов
      if (auto && S.sport) F *= 1.06;                                // спорт-режим отвечает резче
      F *= S.shiftT > 0 ? (auto ? smoothstep(1 - S.shiftT / shiftDur) : 0) : 1;  // переключение
      const tract = spec.massKg * TRACTION * (spec._tireGrip ?? 1);  // сцепление зависит от шин
      F = clamp(F, -tract, tract);
    }
    // -- сопротивления: воздух 0.5·ρ·CdA·v², качение 0.015·m·g
    const drag = 0.5 * 1.2 * 0.66 * S.vF * S.vF;
    const roll = 0.015 * spec.massKg * 9.81;
    // -- тормоз (до 8 м/с²) и ручник
    let Fbrake = 0;
    if (brakePedal) Fbrake += spec.massKg * 8;
    if (S.handbrake) Fbrake += spec.massKg * 5;
    Fbrake = Math.min(Fbrake, spd * spec.massKg / Math.max(dt, 1e-4)); // не тормозить «в минус»
    const vPrev = S.vF;
    const a = (F - Math.sign(S.vF) * (drag + roll + Fbrake)) / spec.massKg;
    const vNew = S.vF + a * dt;
    // сопротивления не должны «переезжать» ноль
    S.vF = (Math.sign(vNew) !== Math.sign(S.vF) && !S.load) ? 0 : vNew;
    S.acc = (S.vF - vPrev) / Math.max(dt, 1e-4); // для клевка камеры

    // -- велосипед: поворот, затем перепроецирование скорости в повернутую систему
    const yawRate = S.vF / WHEELBASE * Math.tan(S.steer) * (S.handbrake ? 1.2 : 1);
    S.heading += yawRate * dt;
    const dth = yawRate * dt, cd = Math.cos(dth), sd = Math.sin(dth);
    const nF = S.vF * cd + S.vR * sd;
    const nR = S.vF * sd + S.vR * cd;
    S.vF = nF; S.vR = nR;
    // боковое сцепление: ручник сильно рыхлит зад → занос; шины задают предел
    const grip = (S.handbrake ? 2.0 : 7.5) * (spec._tireGrip ?? 1);
    S.vR *= Math.exp(-grip * dt);

    // -- позиция: вперёд (cos, −sin), вбок — право (sin, cos)
    const ch = Math.cos(S.heading), sh = Math.sin(S.heading);
    S.x += (ch * S.vF + sh * S.vR) * dt;
    S.z += (-sh * S.vF + ch * S.vR) * dt;
    collide();
  }

  /** Капсула из двух окружностей против AABB стен и ворот + границы мира */
  function collide() {
    const ch = Math.cos(S.heading), sh = Math.sin(S.heading);
    const clearance = garage?.api?.clearance ?? (garage?.api?.doorT ?? 1) * GAR.gateH;
    const boxes = clearance < 1.46 ? WALLS.concat([GATE]) : WALLS;
    for (const end of [AXLE, -AXLE]) {
      let cx = S.x + ch * end, cz = S.z - sh * end;
      for (const b of boxes) {
        const nx = clamp(cx, b.x1, b.x2), nz = clamp(cz, b.z1, b.z2);
        let dx = cx - nx, dz = cz - nz;
        const d2 = dx * dx + dz * dz;
        if (d2 >= CAR_R * CAR_R) continue;
        let d = Math.sqrt(d2), px, pz;
        if (d < 1e-5) { // центр внутри бокса — выталкиваем по минимальной оси
          const l = cx - b.x1, r = b.x2 - cx, t = cz - b.z1, bo = b.z2 - cz;
          const m = Math.min(l, r, t, bo);
          px = m === l ? -1 : m === r ? 1 : 0;
          pz = m === t ? -1 : m === bo ? 1 : 0;
        } else { px = dx / d; pz = dz / d; }
        const push = CAR_R - Math.min(d, CAR_R);
        cx += px * push; cz += pz * push;
        // гасим нормальную составляющую скорости (30% отскока), стук по силе удара
        const vx = ch * S.vF + sh * S.vR, vz = -sh * S.vF + ch * S.vR;
        const vn = vx * px + vz * pz;
        if (vn < 0) {
          const nvx = vx - px * vn * 1.3, nvz = vz - pz * vn * 1.3;
          S.vF = nvx * ch - nvz * sh;
          S.vR = nvx * sh + nvz * ch;
          const impact = -vn;
          if (impact > 1.2 && S.hitCd <= 0) { audio.thunk(); S.hitCd = 0.3; }
          else if (impact > 0.5 && S.hitCd <= 0) { audio.clunk(); S.hitCd = 0.3; }
        }
      }
      S.x = cx - ch * end;
      S.z = cz - sh * end;
    }
    // границы мира ±520
    const lim = WORLD - 2;
    if (Math.abs(S.x) > lim) { S.x = clamp(S.x, -lim, lim); S.vF *= 0.2; S.vR *= 0.2; }
    if (Math.abs(S.z) > lim) { S.z = clamp(S.z, -lim, lim); S.vF *= 0.2; S.vR *= 0.2; }
  }

  // ================== КАМЕРЫ ==================
  const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler();
  const DOOR_OUT = new THREE.Vector3(-.12, 1.14, -1.14); // снаружи у двери водителя (локально)
  const HOOD = new THREE.Vector3(.84, 1.096, 0);
  const REAR = new THREE.Vector3(-5.5, 2.2, 0);

  /** Кватернион «как в салоне»: yaw по курсу + клевок и крен */
  function cockpitQuat() {
    _e.set(S.pitch - (S.camMode === 0 ? .236 : .055), S.heading - Math.PI / 2, S.roll, 'YXZ');
    return _q.setFromEuler(_e);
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
    camera.position.copy(door).lerp(eye, smoothstep((t-.35)/.62));
    camera.lookAt(eye);
    // в конце подмешиваем салонную ориентацию, чтобы без рывка сесть в cockpit
    if (t > .44) camera.quaternion.slerp(cockpitQuat(), smoothstep((t - .44) / .49));
    // дверь водителя: открылась (0.12..0.42) и закрылась (0.74..1.0)
    const dT = t < 0.5 ? smoothstep((t - 0.12) / 0.3) : 1 - smoothstep((t - 0.74) / 0.26);
    rig().api.setDoor('FL', clamp(dT, 0, 1));
    if (S.flyT >= FLY_TIME) {
      S.phase = 'inside'; S.camSnap = true;
      rig().api.setDoor('FL', 0);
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
    const local = S.camMode === 1 ? HOOD : S.camMode === 2 ? REAR : rig().driverEye;
    const world = localToWorld(local, _v);
    const ch = Math.cos(S.heading), sh = Math.sin(S.heading);
    if (S.camMode === 2) {
      // сзади: позиция со сглаживанием, взгляд на машину
      if (S.camSnap) { S.camPos.copy(world); S.camSnap = false; }
      else S.camPos.lerp(world, 1 - Math.exp(-dt * 6));
      camera.position.copy(S.camPos);
      camera.lookAt(_v2.set(S.x + ch * 3.5, 1.1, S.z - sh * 3.5));
      return;
    }
    // салон/капот: жёстко на точке + вибрация от rpm и скорости
    const rn = S.spec ? S.rpm / Math.max(1, S.spec.redline) : 0;
    const vib = S.engineOn ? 0.0035 * rn + 0.002 * Math.min(spdCache / 30, 1) : 0;
    const px = (Math.sin(S.time * 61) + 0.6 * Math.sin(S.time * 47.3)) * vib;
    const py = Math.sin(S.time * 83.7) * vib * 0.8;
    camera.position.set(world.x + sh * px, world.y + py, world.z + ch * px);
    camera.quaternion.copy(cockpitQuat());
  }

  // ================== HUD ==================
  let hud = null, hudHint = '';
  const HINT_IN = '<b>E</b> — завести двигатель';
  const HINT_PARK = '<b>G</b> — заглушить и выйти &nbsp;·&nbsp; W/S — газ и тормоз · A/D — руль · Space — ручник';
  const HINT_DRIVE = 'W/S — газ и тормоз · A/D — руль · Space — ручник · C — камера · N — спорт (АКПП) · L — фары · H — сигнал · R — если застрял';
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
    if (!hud || !S.spec) return;
    hud.speed.textContent = Math.round(spdCache * 3.6);
    hud.gear.textContent = (S.reverse ? 'R' : (spdCache < 0.3 && !S.engineOn ? 'N' : String(S.gear))) + (S.sport && S.spec && S.spec._auto && S.engineOn ? ' S' : '');
    hud.rpm.style.width = clamp(S.rpm / (S.spec.redline * 1.08) * 100, 0, 100) + '%';
    hud.rpm.style.background = S.rpm > S.spec.redline * 0.93 ? '#ff5040' : '#ff9d2e';
    if (S.phase === 'starting') setHint('Стартер...');
    else if (!S.engineOn) setHint(S.freezeMsg || HINT_IN);
    else if (insideBox() && spdCache < 0.5) setHint(HINT_PARK);
    else setHint(HINT_DRIVE);
  }

  // ================== ГЛАВНЫЙ ЦИКЛ ==================
  let spdCache = 0; // |vF| последнего кадра — для камеры/HUD
  function update(dt) {
    if (!S.active) return;
    dt = clamp(dt, 0.0001, 0.05);
    S.time += dt;
    S.hitCd = Math.max(0, S.hitCd - dt);

    if (S.phase === 'fly') {
      updateCamera(dt);
      updateHUD();
      return;
    }
    if (S.engineOn && S.phase === 'drive') physics(dt);
    else { S.throttle = 0; S.brakeIn = 0; S.load = 0; }

    spdCache = speed();
    // поза машины — в группу
    const g = rig().group;
    g.position.x = S.x; g.position.z = S.z;
    g.rotation.y = S.heading;
    // колёса, руль, стрелки, свет
    const api = rig().api;
    api.setSteer(S.steer);
    api.setSteeringWheel(-S.steer * 14);
    api.spin(S.vF * dt);
    api.setGauges(spdCache * 3.6, S.rpm, 0.8, 0.5);
    api.setBrake(S.engineOn && (S.brakeIn && S.vF > 0.35 || S.handbrake));
    api.setReverse(S.engineOn && S.reverse && spdCache > 0.05);
    // звук двигателя
    if (audio && audio.engine) audio.engine.update(S.rpm, S.load, dt);
    // сигнал — держим H, пищим с интервалом
    if (KEY('KeyH')) {
      S.hornT -= dt;
      if (S.hornT <= 0) {
        S.hornT = 0.24;
        audio.blip(400, 0.2, 'square', 0.16);
        audio.blip(505, 0.2, 'square', 0.12);
      }
    } else S.hornT = 0;

    updateCamera(dt);
    updateHUD();
  }

  // ================== ВХОД/ВЫХОД ==================
  function enter({ spec, rig: r } = {}) {
    if (S.active) return;
    S.active = true;
    S.spec = spec || null;
    S.rig = r || car;
    S.phase = 'fly'; S.flyT = 0;
    // стартуем из текущей позы машины (главный код уже поставил её в гараж)
    const g = S.rig.group;
    S.x = g.position.x; S.z = g.position.z; S.heading = g.rotation.y;
    S.vF = 0; S.vR = 0; S.steer = 0; S.rpm = 0; S.gear = 1; S.reverse = false; S.shiftT = 0;
    S.engineOn = false; S.parked = false; S.sport = false; S.freezeMsg = '';
    S.camMode = 0; S.camSnap = true; S.pitch = 0; S.roll = 0;
    S.keys = Object.create(null);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    buildHUD();
    setHint('Подходим к машине...');
  }

  function exit() {
    if (!S.active) return;
    S.active = false;
    S.phase = 'off';
    setFov(garageFov);
    S.engineOn = false;
    audio.engine.stop();
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', onBlur);
    removeHUD();
    const api = rig().api;
    if (api) {
      api.setBrake(false); api.setReverse(false);
      api.setSteer(0); api.setSteeringWheel(0);
      try { api.setDoor('FL', 0); } catch (e) { /* заглушка без дверей */ }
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
