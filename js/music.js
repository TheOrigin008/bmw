// js/music.js — магнитола E36 от первого лица: навёл курсор -> вставил диск -> играет музыка.
//
// ПОТОК: createMusic({ audio, rig, camera, renderer, ui }) -> music.
//   rig.radio (из createE36) даёт hit-бокс, якорь щели (slot, +X — наружу) и setDisplay/keyOn.
//   music.hover(on) — подсветка панели, music.hint() — подсказка, music.click() — вставить/извлечь,
//   music.wheel(dy) — громкость, music.power(on) — зажигание, music.update(dt) — каждый кадр.
//   Вставка ≈ 2 c: диск «Лада Пломбир» сам (без руки) выплывает справа снизу наклейкой к водителю,
//   по мягкой дуге подплывает к щели и по дороге переворачивается плашмя — ребром к щели, наклейкой
//   вверх (как в щелевой магнитоле); короткая доводка по оси вставки — и диск задвигается в щель
//   строго прямо, исчезая в корпусе; display 'load' + mechWhir + discIn, через ≈0.8 c стартует
//   трек. Извлечение: диск выезжает из щели ребром, замирает и уходит вправо-вниз, по пути
//   поворачиваясь наклейкой к водителю. Руки нет — виден только диск. Диск живёт в системе камеры:
//   устье щели пересчитывается в координаты камеры каждый кадр (корректно при кренах/клевках
//   машины), вне фаз диск невидим.
//   Трек: assets/audio/plombir.{mp3,ogg,m4a} (опц. манифест tracks.json); нет файла —
//   встроенный синтез-демо из audio.js + тост (раз за сессию). Никакой музыки не скачиваем.
import * as THREE from 'three';
import { clamp, lerp, easeInOut, smoothstep, canvasTex, mat } from './util.js';
import { DEMO_TITLE } from './audio.js';

const DEFAULT_TITLE = 'Лада Пломбир';
const DEMO_TOAST = 'Файла plombir.mp3 нет в assets/audio — играет демо-трек. Кинь туда свой mp3.';
const AUDIO_DIR = new URL('../assets/audio/', import.meta.url);          // как body.js — от модуля
const TRACK_FILES = ['plombir.mp3', 'plombir.ogg', 'plombir.m4a'];
// Тайминги вставки: подлёт с разворотом, доводка у щели, задвигание, «читает диск», старт трека
const IN = { rise: 0.70, aim: 0.95, pushEnd: 1.35, play: 1.75, gone: 2.05 };
const EJ = { out: 0.50, hold: 0.65, gone: 1.45 };                        // извлечение: щель -> пауза -> ушла
const VOL_STEP = 0.05, VOL_SHOW = 1.5;
const DISC_R = 0.06;                                                     // радиус CD, м
const MOUTH = 0.042;                                                    // вынос устья: диск держится в 4 см от щели
const IN_DEPTH = 0.035;                                                  // насколько диск заходит внутрь корпуса
const START_D = 0.36;                                                    // старт: у правого края кадра, в 36 см от глаз
const ARC_BULGE = 0.05;                                                  // лёгкая дуга, чтобы путь не нырял в панель
const TURN = [0.10, 0.50];                                               // разворот «наклейкой к водителю» -> «ребром» в эти секунды

/** Печать на диске: серебро, цветные сектора, надпись */
function discLabelTex() {
  return canvasTex(256, 256, (g, W) => {
    const c = W / 2;
    g.fillStyle = '#e9e3d7'; g.beginPath(); g.arc(c, c, c, 0, 7); g.fill();
    g.fillStyle = '#d24a3a'; g.beginPath(); g.moveTo(c, c); g.arc(c, c, c - 8, -0.4, 1.2); g.closePath(); g.fill();
    g.fillStyle = '#2f6fc2'; g.beginPath(); g.moveTo(c, c); g.arc(c, c, c - 8, 2.7, 4.3); g.closePath(); g.fill();
    g.fillStyle = '#e9b23a'; g.beginPath(); g.arc(c, c, 44, 0, 7); g.fill();
    g.fillStyle = '#f2f4f6'; g.beginPath(); g.arc(c, c, 36, 0, 7); g.fill();
    g.fillStyle = '#17191c'; g.beginPath(); g.arc(c, c, 13, 0, 7); g.fill();
    g.fillStyle = '#7c848c'; g.beginPath(); g.arc(c, c, 5, 0, 7); g.fill();
    g.fillStyle = '#c23b2e'; g.font = 'bold 27px Arial'; g.textAlign = 'center';
    g.fillText('ЛАДА', c, c - 52);
    g.fillStyle = '#24507e'; g.font = 'bold 27px Arial';
    g.fillText('ПЛОМБИР', c, c - 22);
    g.fillStyle = '#8a8f94'; g.font = '16px Arial';
    g.fillText('AUDIO CD · 1998', c, c + 78);
  });
}

export function createMusic({ audio, rig, camera, renderer, ui } = {}) {
  /* ---------- диск (живёт в системе камеры, руки по ТЗ нет) ---------- */
  const mirrorM = mat('#ccd6de', { roughness: 0.07, metalness: 1 });       // зеркальная рабочая сторона
  const edgeM = mat('#aeb6bd', { roughness: 0.4, metalness: 0.6 });
  const labelM = mat('#ffffff', { map: discLabelTex(), roughness: 0.5 });  // печать «Лада Пломбир»
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(DISC_R, DISC_R, 0.0013, 44), [edgeM, labelM, mirrorM]);
  disc.castShadow = false; disc.receiveShadow = false;
  disc.visible = false;
  camera.add(disc);

  /* ---------- состояние ---------- */
  const S = {
    phase: 'empty',            // 'empty' | 'inserting' | 'in' | 'ejecting'
    t: 0, powered: false, hover: false,
    vol: audio && audio.music ? audio.music._volume : 0.75,
    volShow: 0, dispT: 0,
    prefetched: false, loadPromise: null, fileOk: null, demoToasted: false,
    title: DEFAULT_TITLE, lastSig: '',
  };
  const busy = () => S.phase === 'inserting' || S.phase === 'ejecting';
  const fmt = (t) => { t = Math.max(0, t | 0); return ((t / 60) | 0) + ':' + String(t % 60).padStart(2, '0'); };
  const radio = rig.radio;

  /* ---------- дисплей ---------- */
  function refreshDisplay() {
    if (!audio || !audio.music) return;
    const playing = audio.music.playing && S.powered;
    if (playing) {
      radio.setDisplay({
        mode: 'play', title: S.title,
        time: fmt(audio.music.time), duration: fmt(audio.music.duration),
        vol: S.volShow > 0 ? S.vol : undefined,
      });
    } else if (S.powered) radio.setDisplay({ mode: 'clock' });
    else radio.setDisplay({ mode: 'off' });
  }

  /* ---------- info для HUD ---------- */
  function info() {
    const m = audio && audio.music;
    return {
      loaded: S.phase === 'in' || S.phase === 'ejecting' ? 'disc' : 'empty',
      playing: !!(m && m.playing),
      title: S.phase === 'empty' ? '' : S.title,
      kind: m ? m.kind : null,
      time: m ? m.time : 0,
      duration: m ? m.duration : 0,
      volume: S.vol,
      busy: busy(),
    };
  }
  const sig = () => [S.phase, audio.music.playing, Math.floor(audio.music.time), S.vol.toFixed(2), S.volShow > 0].join('|');
  function fireInfo() { S.lastSig = sig(); if (music.onInfo) music.onInfo(info()); }

  /* ---------- геометрия кадра: щель в координатах камеры ---------- */
  const _v = new THREE.Vector3(), _dir = new THREE.Vector3(), _N = new THREE.Vector3(), _slotUp = new THREE.Vector3(), _start = new THREE.Vector3(); // устье, внутрь, нормаль лица, вертикаль щели, старт диска
  const _pv = new THREE.Vector3(), _pv2 = new THREE.Vector3(), _pv3 = new THREE.Vector3();
  const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3();
  const _q = new THREE.Quaternion(), _qi = new THREE.Quaternion(), _m4 = new THREE.Matrix4();
  const _qFace = new THREE.Quaternion(), _qSlot = new THREE.Quaternion(), _qWob = new THREE.Quaternion();
  const UP = new THREE.Vector3(0, 1, 0);
  function slotCam() {
    radio.slot.updateWorldMatrix(true, false);
    camera.updateMatrixWorld();
    radio.slot.getWorldPosition(_v);
    camera.worldToLocal(_v);                 // устье в системе камеры
    // старт диска: на высоте щели, но у правого края кадра (как будто несут от пассажира) — всегда в поле зрения
    const th = Math.tan(camera.fov * Math.PI / 360), hw = START_D * th * camera.aspect;
    _start.set(Math.min(_v.x * START_D / -_v.z + 0.30, hw - 0.09), clamp(_v.y * START_D / -_v.z - 0.04, -START_D * th * 0.8, START_D * th * 0.8), -START_D);
    radio.slot.getWorldQuaternion(_q);
    _N.set(1, 0, 0).applyQuaternion(_q);     // нормаль лица наружу (мир)
    _dir.set(-1, 0, 0).applyQuaternion(_q);  // «внутрь магнитолы» (мир)
    _slotUp.set(0, 1, 0).applyQuaternion(_q);// вертикаль щели (мир): щель повёрнута вместе с магнитолой
    camera.getWorldQuaternion(_qi).invert();
    _N.applyQuaternion(_qi); _dir.applyQuaternion(_qi); _slotUp.applyQuaternion(_qi);  // всё — в систему камеры
  }
  /** кватернион диска: ось Y = normal, плоскость диска содержит ref (ось вставки) */
  function quatFor(normal, ref, out) {
    _y.copy(normal);
    _z.copy(ref).addScaledVector(_y, -_y.dot(ref));
    if (_z.lengthSq() < 1e-8) _z.set(0, 0, 1).addScaledVector(_y, -_y.z);
    _z.normalize();
    _x.crossVectors(_y, _z);
    _m4.makeBasis(_x, _y, _z);
    return out.setFromRotationMatrix(_m4);
  }
  /** позиция + ориентация диска для этого кадра; k — 0 «ребром к щели, наклейкой вверх» … 1 «наклейкой к водителю» */
  function discPose(pos, k, wob) {
    disc.position.copy(pos);
    disc.quaternion.slerpQuaternions(_qSlot, _qFace, clamp(k, 0, 1));
    if (wob) {                                               // доводка у щели: микро-поворот вокруг своей оси
      _qWob.setFromAxisAngle(UP, Math.sin(S.t * 34) * wob);
      disc.quaternion.multiply(_qWob);
    }
  }
  const mouthPos = (out) => out.copy(_v).addScaledVector(_dir, -MOUTH);

  /* ---------- фазы ---------- */
  function startInsert() {
    if (S.powered === false || busy() || S.phase !== 'empty') return;
    S.phase = 'inserting'; S.t = 0;
    slotCam();
    disc.visible = true;
    fireInfo();
  }
  function startEject() {
    if (S.powered === false || busy() || S.phase !== 'in') return;
    S.phase = 'ejecting'; S.t = 0;
    slotCam();
    if (audio.music.playing) audio.music.pause();
    audio.discOut();
    radio.setDisplay({ mode: 'eject' });
    disc.visible = true;
    fireInfo();
  }
  function startTrack() {
    const begin = () => {
      // Анимация могла успеть дойти до конца, пока грузился файл — отменяем только
      // если диск вынули или выключили зажигание, а не по фазе 'inserting'.
      if (S.phase === 'empty' || S.phase === 'ejecting' || !S.powered) return;
      if (S.fileOk === false && !S.demoToasted) {              // нет файла — демо, тост раз за сессию
        S.demoToasted = true;
        if (ui && ui.toast) ui.toast(DEMO_TOAST);
      }
      audio.music.play();
      refreshDisplay();
      fireInfo();
    };
    (S.loadPromise || Promise.resolve()).then(begin, begin);
  }
  function finishInsert() {
    S.phase = 'in'; disc.visible = false;
    refreshDisplay();
    fireInfo();
  }
  function finishEject() {
    S.phase = 'empty'; disc.visible = false;
    refreshDisplay();
    fireInfo();
  }

  /* ---------- prefetch файла при включении зажигания ---------- */
  function prefetch() {
    if (S.prefetched || !audio || !audio.music) return;
    S.prefetched = true;
    S.loadPromise = fetch(new URL('tracks.json', AUDIO_DIR))
      .then((r) => (r.ok && r.status !== 204 ? r.json() : null))
      .catch(() => null)
      .then((m) => {
        let files = TRACK_FILES, title = DEFAULT_TITLE;
        if (Array.isArray(m) && m.length && m[0] && m[0].file) {
          files = [String(m[0].file)];
          if (m[0].title) title = String(m[0].title);
        }
        S.title = title;
        return audio.music.loadFile(files.map((f) => new URL(f, AUDIO_DIR).href));
      })
      .then((ok) => {
        S.fileOk = ok;
        if (ok) audio.music.title = S.title;
        else { audio.music.useDemo(); audio.music.title = DEMO_TITLE; S.title = DEMO_TITLE; }
        return ok;
      });
  }

  /* ---------- публичный API ---------- */
  const music = {
    onInfo: null,
    hitObjects: [radio.hit],
    hover(on) {
      on = !!on;
      if (S.hover === on) return;
      S.hover = on;
      radio.setHighlight(on);
    },
    hint() {
      if (busy()) return '';
      if (!S.powered) return 'Заведи двигатель — магнитола питается от зажигания';
      if (S.phase === 'empty') return 'ЛКМ — вставить диск';
      if (S.phase === 'in') return 'ЛКМ — извлечь диск · колесо — громкость';
      return '';
    },
    click() {
      if (!audio || !audio.music) return;
      if (S.phase === 'empty' && S.powered) startInsert();
      else if (S.phase === 'in' && !busy() && S.powered) startEject();
    },
    wheel(dy) {
      if (!S.powered || S.phase !== 'in' || !audio) return;
      S.vol = clamp(S.vol + (dy > 0 ? -1 : 1) * VOL_STEP, 0, 1);   // колесо вниз — тише
      audio.music.setVolume(S.vol);
      S.volShow = VOL_SHOW;
      refreshDisplay();
      fireInfo();
    },
    power(on) {
      on = !!on;
      if (S.powered === on) return;
      S.powered = on;
      radio.keyOn(on);
      if (!on) {
        if (audio.music.playing) { audio.music.pause(); }          // диск остаётся внутри
        refreshDisplay();
      } else prefetch();
      fireInfo();
    },
    setOutside(b) { if (audio && audio.music) audio.music.setOutside(b); },
    update(dt) {
      dt = Math.min(dt || 0, 0.1);
      const m = audio.music;
      // ---- анимация диска ----
      if (busy()) {
        S.t += dt;
        slotCam();
        quatFor(_slotUp, _dir, _qSlot);                          // ребром к щели: плоскость диска = плоскость щели, наклейкой вверх
        quatFor(_N, UP, _qFace);                                 // наклейкой к водителю, текст «Лада Пломбир» читается
        const p = S.t - dt;                                      // момент прошлого кадра
        if (S.phase === 'inserting') {
          const t = S.t;
          if (t < IN.rise) {                                     // дуга справа-снизу к щели; в пути переворачивается ребром
            const k = easeInOut(t / IN.rise);
            _pv2.copy(_start);
            mouthPos(_pv3);
            _pv.lerpVectors(_pv2, _pv3, k);
            _pv.y += ARC_BULGE * Math.sin(Math.PI * k);
            discPose(_pv, 1 - smoothstep((t - TURN[0]) / (TURN[1] - TURN[0])), 0);
          } else if (t < IN.aim) {                               // у щели: доводка по оси вставки, диск уже ребром
            const w = Math.sin((t - IN.rise) / (IN.aim - IN.rise) * Math.PI * 2);
            _pv.copy(_v).addScaledVector(_dir, -MOUTH - 0.006 * (1 - w) / 2);
            discPose(_pv, 0, 0.02 * w);
          } else if (t < IN.pushEnd) {                           // строго прямо в щель
            if (p < IN.aim) {
              audio.discIn();
              audio.mechWhir(IN.play - IN.aim);                  // ≈0.8 c раскрутки
              radio.setDisplay({ mode: 'load' });
            }
            const k = easeInOut((t - IN.aim) / (IN.pushEnd - IN.aim));
            _pv.copy(_v).addScaledVector(_dir, lerp(-MOUTH, IN_DEPTH, k));
            discPose(_pv, 0, 0);
          } else {                                               // диск скрылся, ждём раскрутку
            if (p < IN.pushEnd) disc.visible = false;
            if (p < IN.play && t >= IN.play) startTrack();
            if (t >= IN.gone) finishInsert();
          }
        } else {                                                 // ejecting
          const t = S.t;
          if (t < EJ.out) {                                      // выезжает из щели ребром
            const k = easeInOut(t / EJ.out);
            _pv.copy(_v).addScaledVector(_dir, lerp(IN_DEPTH, -MOUTH, k));
            discPose(_pv, 0, 0);
          } else if (t < EJ.hold) {                              // пауза у щели
            mouthPos(_pv);
            discPose(_pv, 0, 0);
          } else if (t < EJ.gone) {                              // уходит вправо-вниз, поворачиваясь наклейкой к водителю
            const k = easeInOut((t - EJ.hold) / (EJ.gone - EJ.hold));
            _pv2.copy(_start);
            mouthPos(_pv3);
            _pv.lerpVectors(_pv3, _pv2, k);
            _pv.y += ARC_BULGE * Math.sin(Math.PI * k);
            discPose(_pv, smoothstep(k / 0.6), 0);
          } else finishEject();
        }
      }
      // ---- полоса громкости ----
      if (S.volShow > 0) {
        S.volShow -= dt;
        if (S.volShow <= 0) { S.volShow = 0; refreshDisplay(); }
      }
      // ---- время на дисплее и бегущая строка ----
      if (m.playing && S.powered) {
        S.dispT += dt;
        if (S.dispT >= 0.25) { S.dispT = 0; refreshDisplay(); }
      }
      // ---- HUD ----
      if (sig() !== S.lastSig) fireInfo();
    },
    info,
    stop() {                                                       // уходим из машины: пауза, диск спрятан
      if (audio.music.playing) audio.music.pause();
      disc.visible = false;
      if (S.hover) { S.hover = false; radio.setHighlight(false); }
      refreshDisplay();
      fireInfo();
    },
  };
  return music;
}
