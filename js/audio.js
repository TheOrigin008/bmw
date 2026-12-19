// js/audio.js — синтез звука без сэмплов: WebAudio, всё генерируется на лету.
//
// ПРАВИЛО: любой вызов безопасен ДО unlock() — контекста ещё нет, метод просто ничего не делает.
// ЕДИНСТВЕННОЕ исключение — starter(onDone): до unlock() звука нет, но колбэк всё равно
// сработает через setTimeout, чтобы игровая логика (ход двигателя) не зависла.
import { clamp, lerp, smoothstep } from './util.js?v=19a';

/** Белошумный буфер — общий источник для льющейся жидкости, стартёра и ударов */
function noiseBuffer(c, sec = 1.2) {
  const buf = c.createBuffer(1, Math.max(1, Math.floor(c.sampleRate * sec)), c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}

/** Характер двигателя: тембровые пресеты по компоновке */
const LAYOUTS = {
  //          пила  квадрат  саб  АМ(рокот) шум  фильтр: база/верх  громкость
  I4: { saw: 0.50, sq: 0.26, sub: 0.00, am: 0.10, noise: 0.12, cutBase: 900, cutTop: 5200, vol: 0.30 }, // дзынщий
  I6: { saw: 0.34, sq: 0.10, sub: 0.05, am: 0.05, noise: 0.08, cutBase: 700, cutTop: 4300, vol: 0.26 }, // ровный шелест
  V8: { saw: 0.44, sq: 0.10, sub: 0.55, am: 0.32, noise: 0.16, cutBase: 420, cutTop: 2900, vol: 0.34 }, // густой рокот
};
function layoutFor(spec) {
  const key = (spec && spec.layout) || { 4: 'I4', 6: 'I6', 8: 'V8' }[(spec && spec.cylinders) || 6] || 'I6';
  return LAYOUTS[key] || LAYOUTS.I6;
}

/**
 * EngineSound — параметрический двигатель: пила на частоте вспышек + гармоника + саб,
 * lowpass открывается нагрузкой, шум впуска, АМ-рокот. Частота вспышек = rpm/60 × cyl / 2.
 */
export class EngineSound {
  constructor(sys) {
    this.sys = sys;
    this._on = false;
    this.spec = null;
    this._lay = null;
  }
  /** Собрать граф под spec { cylinders, layout, redline } */
  start(spec) {
    const c = this.sys && this.sys.ctx;
    if (!c || this._on) return;
    this.spec = spec || { cylinders: 6, redline: 6500 };
    this._lay = layoutFor(this.spec);
    const out = c.createGain(); out.gain.value = 0.0001;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass';
    lp.frequency.value = this._lay.cutBase; lp.Q.value = 0.7;
    lp.connect(out); out.connect(this.sys.master);
    const mk = (type, gain) => {
      const o = c.createOscillator(); o.type = type;
      const g = c.createGain(); g.gain.value = gain;
      o.connect(g); g.connect(lp); o.start();
      return o;
    };
    this._o1 = mk('sawtooth', this._lay.saw);           // основной тон (вспышки)
    this._o2 = mk('square', this._lay.sq);              // верхняя гармоника (жёсткость)
    this._o3 = mk('sine', this._lay.sub);               // «половинка» — густота (V8)
    // шум впуска/механики — растёт с нагрузкой
    const ns = c.createBufferSource(); ns.buffer = noiseBuffer(c); ns.loop = true;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 800; bp.Q.value = 0.8;
    const ng = c.createGain(); ng.gain.value = 0.0001;
    ns.connect(bp); bp.connect(ng); ng.connect(out); ns.start();
    this._ns = ns; this._bp = bp; this._ng = ng;
    // рокот — амплитудная модуляция громкости
    const lfo = c.createOscillator(); lfo.type = 'sine'; lfo.frequency.value = 22;
    const lg = c.createGain(); lg.gain.value = this._lay.am * 0.5;
    lfo.connect(lg); lg.connect(out.gain); lfo.start();
    this._lfo = lfo;
    this._lp = lp; this._out = out;
    this._on = true;
  }
  /** Заглушить: мягко увести громкость в ноль и остановить осцилляторы */
  stop() {
    const c = this.sys && this.sys.ctx;
    if (!c || !this._on) return;
    const t = c.currentTime;
    this._out.gain.cancelScheduledValues(t);
    this._out.gain.setTargetAtTime(0.0001, t, 0.06);
    for (const o of [this._o1, this._o2, this._o3, this._lfo, this._ns]) {
      try { o.stop(t + 0.45); } catch (e) { /* уже остановлен */ }
    }
    this._on = false;
  }
  /** rpm 0..12000, load 0..1. rpm < 500 — тишина. Всё через setTargetAtTime, чтобы без щелчков. */
  update(rpm, load = 0, dt = 0) {
    if (!this._on) return;
    const c = this.sys.ctx; if (!c) return;
    rpm = clamp(+rpm || 0, 0, 12000); load = clamp(+load || 0, 0, 1);
    const t = c.currentTime, L = this._lay, spec = this.spec;
    const cyl = Math.max(1, spec.cylinders || 4);
    const f = Math.max(10, (rpm / 60) * cyl / 2); // частота вспышек, Гц
    this._o1.frequency.setTargetAtTime(f, t, 0.03);
    this._o2.frequency.setTargetAtTime(f * 2, t, 0.03);
    this._o3.frequency.setTargetAtTime(Math.max(8, f * 0.5), t, 0.04);
    this._lfo.frequency.setTargetAtTime(Math.max(4, f * (spec.layout === 'V8' ? 0.25 : 0.5)), t, 0.05);
    const rn = clamp(rpm / Math.max(1, spec.redline || 6000), 0, 1.1);
    // нагрузка открывает фильтр и добавляет громкость; обороты помогают
    const cut = lerp(L.cutBase, L.cutTop, (0.15 + 0.85 * smoothstep(load)) * (0.3 + 0.7 * rn));
    this._lp.frequency.setTargetAtTime(cut, t, 0.06);
    const vol = rpm < 500 ? 0.0001 : L.vol * (0.35 + 0.5 * load + 0.3 * rn);
    this._out.gain.setTargetAtTime(vol, t, 0.08);
    this._ng.gain.setTargetAtTime(rpm < 500 ? 0.0001 : L.noise * (0.15 + 0.85 * load) * (0.3 + 0.7 * rn), t, 0.09);
    this._bp.frequency.setTargetAtTime(500 + 2600 * load * rn, t, 0.1);
  }
}

/** AudioSys — точечные звуки + движок. См. шапку файла про поведение до unlock(). */
export class AudioSys {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.engine = new EngineSound(this);
    this.drive = new DriveSound(this);
    this.music = new MusicPlayer(this);
    this._muted = false;
    this._noise = null; // ленивый общий буфер шума
  }
  /** По первому клику: создать и/или разбудить AudioContext */
  unlock() {
    const AC = (typeof window !== 'undefined') && (window.AudioContext || window.webkitAudioContext);
    if (!AC) return;
    if (!this.ctx) {
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this._muted ? 0 : 1;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => { /* жест не был доверенным — ждём следующий */ });
    if (this.music) this.music._onUnlock();   // доиграть отложенные до unlock() вызовы музыки
  }
  get muted() { return this._muted; }
  set muted(v) {
    this._muted = !!v;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(this._muted ? 0 : 1, this.ctx.currentTime, 0.02);
  }
  _buf() { if (!this._noise && this.ctx) this._noise = noiseBuffer(this.ctx); return this._noise; }

  /** Один тон: осциллятор + огибающая. when — задержка от текущего момента, с */
  _tone({ freq = 440, dur = 0.1, type = 'triangle', vol = 0.2, when = 0, slideTo = 0, attack = 0.004 }) {
    const c = this.ctx; if (!c) return;
    const t = c.currentTime + when;
    const v = Math.max(0.0001, vol);
    const o = c.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(Math.max(20, freq), t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(v, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(this.master);
    o.start(t); o.stop(t + dur + 0.05);
  }
  /** Всплеск шума через фильтр — для металла, щелчков, жидкости */
  _burst({ dur = 0.1, vol = 0.2, when = 0, freq = 800, type = 'lowpass', q = 0.8 }) {
    const c = this.ctx; if (!c) return;
    const t = c.currentTime + when;
    const s = c.createBufferSource(); s.buffer = this._buf();
    s.loop = true; s.playbackRate.value = 0.9 + Math.random() * 0.2;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(Math.max(0.0001, vol), t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(this.master);
    s.start(t); s.stop(t + dur + 0.05);
  }

  blip(freq = 520, dur = 0.08, type = 'triangle', vol = 0.2) {
    if (!this.ctx) return;
    this._tone({ freq, dur, type, vol });
  }
  /** Трещотка ключа: серия коротких щелчков */
  ratchet(durSec = 0.5) {
    if (!this.ctx) return;
    const n = Math.max(1, Math.round((durSec || 0.1) / 0.05));
    for (let i = 0; i < n; i++) this._burst({ dur: 0.03, vol: 0.13, when: i * 0.05, freq: 2400, type: 'highpass', q: 0.7 });
  }
  click() {
    if (!this.ctx) return;
    this._tone({ freq: 1500, dur: 0.035, type: 'square', vol: 0.1 });
    this._burst({ dur: 0.03, vol: 0.08, freq: 3000, type: 'highpass' });
  }
  /** Глухой металлический стук (ключ об раму) */
  clunk() {
    if (!this.ctx) return;
    this._tone({ freq: 210, dur: 0.1, type: 'triangle', vol: 0.3, slideTo: 120 });
    this._burst({ dur: 0.07, vol: 0.16, freq: 900 });
  }
  /** Тяжёлый удар (деталь упала) */
  thunk() {
    if (!this.ctx) return;
    this._tone({ freq: 110, dur: 0.2, type: 'sine', vol: 0.42, slideTo: 55 });
    this._burst({ dur: 0.12, vol: 0.2, freq: 420 });
  }
  /** Хлопок дверью: шум + низкий удар + звонкий прищёлк */
  doorSlam() {
    if (!this.ctx) return;
    this._burst({ dur: 0.16, vol: 0.3, freq: 320, q: 0.6 });
    this._tone({ freq: 150, dur: 0.16, type: 'sine', vol: 0.3, slideTo: 80, when: 0.01 });
    this._burst({ dur: 0.05, vol: 0.12, freq: 2500, type: 'highpass', when: 0.02 });
  }
  /** Стартер ~1 с: пила 42→72 Гц через lowpass с АМ ~11 Гц («ву-ву-ву»), в конце «схватился» */
  starter(onDone) {
    const c = this.ctx;
    if (!c) { if (onDone) setTimeout(onDone, 950); return; }
    const t = c.currentTime;
    const o = c.createOscillator(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(42, t);
    o.frequency.linearRampToValueAtTime(72, t + 0.55);
    o.frequency.linearRampToValueAtTime(58, t + 0.9);
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 480;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.32, t + 0.06);
    g.gain.setValueAtTime(0.32, t + 0.8);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.98);
    const lfo = c.createOscillator(); lfo.type = 'square'; lfo.frequency.value = 11;
    const lg = c.createGain(); lg.gain.value = 0.16;
    lfo.connect(lg); lg.connect(g.gain);
    o.connect(lp); lp.connect(g); g.connect(this.master);
    o.start(t); lfo.start(t); o.stop(t + 1.0); lfo.stop(t + 1.0);
    this._tone({ freq: 190, dur: 0.14, type: 'triangle', vol: 0.25, slideTo: 110, when: 0.92 });
    if (onDone) setTimeout(onDone, 950);
  }
  /** Льющаяся жидкость: 'drain' — бульканье внизу, 'pour' — струя повыше. Возвращает { stop() } */
  flow(kind = 'pour') {
    const c = this.ctx;
    if (!c) return { stop() {} };
    const drain = kind === 'drain';
    const s = c.createBufferSource(); s.buffer = this._buf(); s.loop = true;
    const f = c.createBiquadFilter(); f.type = 'bandpass';
    f.frequency.value = drain ? 430 : 1150; f.Q.value = drain ? 0.7 : 1.1;
    const g = c.createGain(); const t = c.currentTime;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(drain ? 0.26 : 0.2, t + 0.08);
    // «бульканье» — ЛФО водит частоту фильтра
    const lfo = c.createOscillator(); lfo.type = 'sine'; lfo.frequency.value = drain ? 1.7 : 5.5;
    const lg = c.createGain(); lg.gain.value = drain ? 190 : 380;
    lfo.connect(lg); lg.connect(f.frequency);
    s.connect(f); f.connect(g); g.connect(this.master);
    s.start(t); lfo.start(t);
    let done = false;
    return {
      stop() {
        if (done) return; done = true;
        const tt = c.currentTime;
        g.gain.cancelScheduledValues(tt);
        g.gain.setTargetAtTime(0.0001, tt, 0.07);
        try { s.stop(tt + 0.3); lfo.stop(tt + 0.3); } catch (e) { /* уже тихо */ }
      },
    };
  }
  /** Успех шага: двухтоновый звоночек */
  ding() {
    if (!this.ctx) return;
    this._tone({ freq: 880, dur: 0.12, type: 'triangle', vol: 0.16 });
    this._tone({ freq: 1318.5, dur: 0.3, type: 'triangle', vol: 0.14, when: 0.09 });
  }

  /* ---------- магнитола: CD-механика ---------- */
  /** вставка диска: короткий щелчок + мягкий шелест протяжки + щелчок захвата */
  discIn() {
    if (!this.ctx) return;
    this._burst({ dur: 0.03, vol: 0.14, freq: 2800, type: 'highpass', q: 0.7 });
    this._burst({ dur: 0.22, vol: 0.07, freq: 1100, type: 'bandpass', q: 2 });
    this._burst({ dur: 0.025, vol: 0.1, freq: 3200, type: 'highpass', q: 0.7, when: 0.22 });
  }
  /** выброс диска: шелест протяжки, в конце щелчок */
  discOut() {
    if (!this.ctx) return;
    this._burst({ dur: 0.26, vol: 0.07, freq: 900, type: 'bandpass', q: 2 });
    this._burst({ dur: 0.03, vol: 0.13, freq: 2600, type: 'highpass', q: 0.7, when: 0.26 });
  }
  /** мотор привода: раскрутка/загрузка диска ~seconds секунд, в конце «диск схвачен» */
  mechWhir(seconds = 0.8) {
    if (!this.ctx) return;
    const d = Math.max(0.15, seconds || 0.8);
    this._burst({ dur: d, vol: 0.06, freq: 1250, type: 'bandpass', q: 1.6 });
    this._tone({ freq: 170, dur: d, type: 'sawtooth', vol: 0.035, slideTo: 235 });
    this._burst({ dur: 0.025, vol: 0.08, freq: 3000, type: 'highpass', q: 0.7, when: d });
  }
  /** глухой удар о бордюр */
  curbHit() {
    if (!this.ctx) return;
    this._tone({ freq: 95, dur: 0.16, type: 'sine', vol: 0.4, slideTo: 50 });
    this._burst({ dur: 0.1, vol: 0.22, freq: 300 });
  }
  /** короткий лязг кулисы при переключении передач */
  gearLash() {
    if (!this.ctx) return;
    this._tone({ freq: 260, dur: 0.06, type: 'triangle', vol: 0.2, slideTo: 150 });
    this._burst({ dur: 0.05, vol: 0.16, freq: 1400 });
    this._burst({ dur: 0.04, vol: 0.07, freq: 3200, type: 'highpass', q: 0.7, when: 0.02 });
  }
}

/**
 * DriveSound — непрерывные «дорожные» звуки, всё синтез. Граф строится лениво при первом
 * update() после unlock(); до unlock() всё — тихий no-op. stop() гасит граф; следующий
 * update() при необходимости соберёт его заново. Всё через setTargetAtTime — без щелчков.
 * Поверхности (SURF): 0 асфальт, 1 бетон, 2 брусчатка, 3 гравий, 4 грунт, 5 трава, 6 песок.
 * Параметр rain зарезервирован (пока всегда 0).
 */
const SURF = [ // гул покрытия: громкость и частота lowpass
  { vol: 0.00, cut: 0 },    // асфальт — гула нет, есть лёгкий ропот шин
  { vol: 0.14, cut: 130 },  // бетон
  { vol: 0.20, cut: 260 },  // брусчатка
  { vol: 0.55, cut: 330 },  // гравий
  { vol: 0.58, cut: 270 },  // грунт
  { vol: 0.46, cut: 210 },  // трава
  { vol: 0.44, cut: 170 },  // песок
];
export class DriveSound {
  constructor(sys) { this.sys = sys; this._on = false; this._t = 0; }
  _start() {
    const c = this.sys && this.sys.ctx;
    if (!c || this._on) return;
    const out = c.createGain(); out.gain.value = 1; out.connect(this.sys.master);
    const src = c.createBufferSource(); src.buffer = this.sys._buf(); src.loop = true;
    const chain = (type, freq, q) => {
      const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
      const g = c.createGain(); g.gain.value = 0.0001;
      src.connect(f); f.connect(g); g.connect(out);
      return { f, g };
    };
    this._squeal = chain('bandpass', 1200, 4);   // визг шин при пробуксовке
    this._rumble = chain('lowpass', 300, 0.6);   // гул покрытия
    this._wind = chain('lowpass', 500, 0.4);     // ветер
    this._roar = chain('lowpass', 190, 0.5);     // ропот шин на асфальте
    src.start();
    this._src = src; this._out = out;
    this._on = true;
  }
  /** dt сек, o = { speed м/с, slip 0..1.5, surface, airborne, rain } */
  update(dt, o = {}) {
    const c = this.sys && this.sys.ctx;
    if (!c) return;
    if (!this._on) this._start();
    if (!this._on) return;
    const t = c.currentTime;
    this._t += Math.max(0, dt || 0);
    const speed = Math.max(0, +o.speed || 0);
    const slip = Math.max(0, +o.slip || 0);
    const surf = SURF[clamp(o.surface | 0, 0, SURF.length - 1)];
    const air = o.airborne ? 0.12 : 1;
    // визг: слышен только выше порога скольжения, громче с ним; частота слегка плавает
    const sq = clamp((slip - 0.22) / 1.0, 0, 1) * (0.35 + 0.65 * Math.min(speed / 22, 1)) * air;
    this._squeal.g.gain.setTargetAtTime(sq * 0.34, t, 0.08);
    this._squeal.f.frequency.setTargetAtTime(950 + 480 * Math.min(slip, 1) + 60 * Math.sin(this._t * 7.3), t, 0.1);
    // гул покрытия — на рыхлых поверхностях
    const sp = Math.min(speed / 26, 1);
    this._rumble.g.gain.setTargetAtTime(surf.vol * Math.pow(sp, 1.3) * air, t, 0.09);
    if (surf.cut) this._rumble.f.frequency.setTargetAtTime(surf.cut * (0.8 + 0.5 * sp), t, 0.12);
    // ветер — слабее 15 м/с почти неслышен, растёт примерно как скорость²
    this._wind.g.gain.setTargetAtTime(0.22 * Math.pow(clamp((speed - 12) / 38, 0, 1), 2), t, 0.15);
    // ропот шин: заметен на асфальте, в остальном перекрыт гулом
    this._roar.g.gain.setTargetAtTime((surf.cut === 0 ? 0.09 : 0.02) * Math.min(speed / 33, 1) * air, t, 0.12);
  }
  stop() {
    const c = this.sys && this.sys.ctx;
    if (!c || !this._on) return;
    const t = c.currentTime;
    for (const ch of [this._squeal, this._rumble, this._wind, this._roar]) {
      ch.g.gain.cancelScheduledValues(t);
      ch.g.gain.setTargetAtTime(0.0001, t, 0.05);
    }
    try { this._src.stop(t + 0.35); } catch (e) { /* уже остановлен */ }
    try { this._out.disconnect(t + 0.4); } catch (e) { /* уже отключён */ }
    this._on = false;
  }
}

/* ====================== музыка в салоне ====================== */
// Демо-трек — ОРИГИНАЛЬНАЯ зацикленная композиция (~110 с, 105 BPM, Am F C G), сочинена кодом:
// бочка в долю, снейр на 2 и 4, офф-битные хэты, синкопированный бас, тёплые пилы-стабы через
// lowpass и простая запоминающаяся мелодия. Лёгкое, летнее, чуть глуповатое — заглушка вместо
// коммерческой песни (её в репозиторий класть нельзя, см. assets/audio/README.md).

export const DEMO_TITLE = 'Демо-трек (синтез)';
const SPB = 60 / 105;                              // секунд на долю
const DEMO_BARS = 48;                              // 48 тактов ≈ 110 c, луп без шва
const DEMO_LEN = DEMO_BARS * 4 * SPB;
const OUT_CUT = 1800, OUT_GAIN = Math.pow(10, -7 / 20);   // «снаружи/за стеклом»: 1.8 кГц и −7 дБ
const midiF = (m) => 440 * Math.pow(2, (m - 69) / 12);
const CHORDS = [[57, 60, 64], [53, 57, 60], [52, 55, 60], [55, 59, 62]]; // Am F C G
const ROOTS = [33, 29, 36, 31];
// две оригинальные фразы лида по 4 такта: [доля от начала фразы, midi, длительность в долях]
const LEAD_P1 = [[0, 76, .75], [1.5, 72, .5], [2, 74, .5], [3, 76, 1], [4, 81, 1.5], [6, 79, .5], [7, 76, 1], [8, 79, .75], [9.5, 76, .5], [10, 74, .5], [11, 72, 1], [12, 74, .5], [13, 76, .5], [14, 79, .5], [15, 81, 1]];
const LEAD_P2 = [[0, 76, .75], [1.5, 72, .5], [2, 74, .5], [3, 76, 1], [4, 81, 1.5], [6, 84, .5], [7, 81, 1], [8, 79, .75], [9.5, 76, .5], [10, 74, .5], [11, 72, 1], [12, 84, .75], [13.5, 81, .5], [14, 79, .5], [15, 76, 1]];
// аранжировка: 0–3 вступление, 4–35 полный грув, 36–39 брейк (без бочки), 40–47 снова полный
const demoSection = (bar) => bar < 4 ? 'intro' : bar < 36 ? 'main' : bar < 40 ? 'break' : 'main';

/**
 * MusicPlayer — трек в магнитоле: файл (fetch + decodeAudioData) или встроенный синтез-демо.
 * Граф: источник -> track gain -> lowpass (20 кГц «в салоне» / 1.8 кГц и −7 дБ «снаружи») -> master.
 * ДО unlock() всё помнит вызовы (play/pause/stop/seek/setVolume/setOutside/useDemo/loadFile)
 * и доигрывает их по unlock() — вызывать повторно не нужно.
 */
export class MusicPlayer {
  constructor(sys) {
    this.sys = sys;
    this.onEnd = null;                       // файловый трек дошёл до конца
    this._gain = null; this._lp = null;      // ленивая цепочка громкость->фильтр->master
    this._src = null; this._buffer = null; this._startedAt = 0;
    this._dGain = null; this._dTimer = null; this._d0 = 0; this._dOff = 0; this._nextBar = 0;
    this._kind = null; this._title = ''; this._off = 0;
    this._playing = false; this._volume = 0.75; this._outside = false;
    this._ops = null; this._pendingUrls = null; this._pendingRes = null;
  }
  /* ----- служебное ----- */
  _chain() {
    const c = this.sys && this.sys.ctx;
    if (!c || this._gain) return;
    this._gain = c.createGain(); this._gain.gain.value = this._volume * (this._outside ? OUT_GAIN : 1);
    this._lp = c.createBiquadFilter(); this._lp.type = 'lowpass';
    this._lp.frequency.value = this._outside ? OUT_CUT : 19500; this._lp.Q.value = 0.5;
    this._gain.connect(this._lp); this._lp.connect(this.sys.master);
  }
  _queue(op, arg) { (this._ops = this._ops || []).push([op, arg]); }
  _applyOps() {
    const ops = this._ops; this._ops = null;
    if (ops) for (const [op, arg] of ops) this[op](arg);
  }
  /** вызывается из AudioSys.unlock() */
  _onUnlock() {
    this._chain();
    if (this._pendingUrls) {
      const u = this._pendingUrls, res = this._pendingRes;
      this._pendingUrls = null; this._pendingRes = null;
      this._load(u).then((ok) => { if (res) res(ok); });
    }
    this._applyOps();
  }
  /* ----- загрузка ----- */
  /** пробует ссылки по порядку; false — ни одна не загрузилась (или ещё нечем) */
  loadFile(urls) {
    const list = (urls || []).filter(Boolean);
    if (!this.sys || !this.sys.ctx) {
      return new Promise((res) => { this._pendingUrls = list; this._pendingRes = res; });
    }
    return this._load(list);
  }
  _load(list) {
    const c = this.sys && this.sys.ctx;
    if (!c || !list.length) return Promise.resolve(false);
    const tryOne = (i) => {
      if (i >= list.length) return Promise.resolve(false);
      return fetch(list[i])
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error('HTTP ' + r.status))))
        .then((ab) => c.decodeAudioData(ab))
        .then((buf) => { this._chain(); this._buffer = buf; this._kind = 'file'; this._off = 0; return true; })
        .catch(() => tryOne(i + 1));
    };
    return tryOne(0);
  }
  /** встроенный синтез-демо вместо файла */
  useDemo() {
    const c = this.sys && this.sys.ctx;
    if (!c) { this._queue('useDemo'); return; }
    if (this._playing) this.pause();
    this._kind = 'demo'; this._buffer = null; this._off = 0; this._title = DEMO_TITLE;
  }
  /* ----- демо-секвенсор (планировщик с lookahead) ----- */
  _dStart() {
    const c = this.sys && this.sys.ctx;
    if (!c || this._dTimer !== null) return;
    this._chain();
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, c.currentTime);
    g.gain.setTargetAtTime(1, c.currentTime, 0.02);
    g.connect(this._gain);
    this._dGain = g;
    this._d0 = c.currentTime + 0.08;
    this._dOff = this._off;
    this._nextBar = Math.max(0, Math.ceil((this._off - 1e-6) / (4 * SPB)));
    this._dTick();
    this._dTimer = setInterval(() => this._dTick(), 100);
  }
  _dStop() {
    if (this._dTimer !== null) { clearInterval(this._dTimer); this._dTimer = null; }
    const c = this.sys && this.sys.ctx;
    if (this._dGain && c) {
      const g = this._dGain; this._dGain = null;
      g.gain.setTargetAtTime(0.0001, c.currentTime, 0.02);   // плавно, без щелчка
      setTimeout(() => { try { g.disconnect(); } catch (e) { /* уже */ } }, 200);
    }
  }
  _dTick() {
    const c = this.sys && this.sys.ctx;
    if (!c || !this._dGain) return;
    const horizon = c.currentTime + 0.45;
    let b = this._nextBar;
    while (this._d0 + b * 4 * SPB - this._dOff < horizon) {
      const a = this._d0 + b * 4 * SPB - this._dOff;
      if (a >= c.currentTime - 0.02) this._dBar(((b % DEMO_BARS) + DEMO_BARS) % DEMO_BARS, a);
      b++;
    }
    this._nextBar = b;
  }
  /* инструменты демо: t — абсолютное время */
  _dOsc(t, f0, type, vol, dur, lpF) {
    const c = this.sys.ctx;
    const o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(Math.max(20, f0), t);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.001, t + Math.max(0.05, dur));
    if (lpF) { const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = lpF; o.connect(lp); lp.connect(g); }
    else o.connect(g);
    g.connect(this._dGain);
    o.start(t); o.stop(t + Math.max(0.05, dur) + 0.05);
  }
  _dNoise(t, dur, freq, type, q, vol) {
    const c = this.sys.ctx;
    const s = c.createBufferSource(); s.buffer = this.sys._buf(); s.loop = true;
    s.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f); f.connect(g); g.connect(this._dGain);
    s.start(t); s.stop(t + dur + 0.03);
  }
  _dKick(t) {
    const c = this.sys.ctx;
    const o = c.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(150, t);
    o.frequency.exponentialRampToValueAtTime(46, t + 0.14);
    const g = c.createGain();
    g.gain.setValueAtTime(0.9, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.19);
    o.connect(g); g.connect(this._dGain);
    o.start(t); o.stop(t + 0.22);
  }
  _dSnare(t) { this._dNoise(t, 0.13, 1800, 'bandpass', 0.9, 0.3); this._dOsc(t, 195, 'triangle', 0.16, 0.08); }
  _dHat(t, open) { this._dNoise(t, open ? 0.14 : 0.035, 7500, 'highpass', 0.7, open ? 0.11 : 0.08); }
  _dBass(t, m, len) { this._dOsc(t, midiF(m), 'sawtooth', 0.26, Math.max(0.12, len), 620); }
  _dStab(t, notes, len, lpF = 1500) { for (const m of notes) this._dOsc(t, midiF(m), 'sawtooth', 0.055, len, lpF); }
  _dLead(t, m, len) { this._dOsc(t, midiF(m), 'square', 0.05, len * 0.92, 2400); }
  /** расписать такт b (0..DEMO_BARS-1 в лупе), t0 — абсолютное время первой доли */
  _dBar(b, t0) {
    const ch = b % 4, sec = demoSection(b);
    for (let i = 0; i < 4; i++) {
      const t = t0 + i * SPB;
      if (sec !== 'break') this._dKick(t);                            // бочка в долю
      if (i === 1 || i === 3) this._dSnare(t);                        // снейр на 2 и 4
      this._dHat(t + SPB / 2, sec === 'main' && i === 3 && b % 8 === 7); // хэты офф-битом
      if (sec === 'intro') { if (i === 0) this._dBass(t, ROOTS[ch], SPB * 3.5); }
      else {                                                          // бас синкопами по восьмым
        this._dBass(t0, ROOTS[ch], SPB * 0.9);
        this._dBass(t0 + 1.5 * SPB, ROOTS[ch], SPB * 0.4);
        this._dBass(t0 + 3 * SPB, ROOTS[ch] + 7, SPB * 0.4);
        if (sec === 'main') this._dBass(t0 + 3.5 * SPB, ROOTS[ch] + 12, SPB * 0.45);
      }
    }
    if (sec === 'intro') {                                            // во вступлении — длинные аккорды
      if (b % 2 === 0) this._dStab(t0, CHORDS[ch], SPB * 3.6, 900);
    } else {                                                          // стабы офф-битом — «тёплая пила»
      for (let i = 0; i < 4; i++) this._dStab(t0 + i * SPB + SPB / 2, CHORDS[ch], 0.24);
    }
    if (sec === 'main' || sec === 'break') {                          // лид: фразы по 4 такта
      const phrase = ((b >> 3) & 1) ? LEAD_P2 : LEAD_P1;
      for (const [bo, m, len] of phrase) {
        if (Math.floor(bo / 4) === b % 4) this._dLead(t0 + (bo % 4) * SPB, m, len * SPB);
      }
    }
  }
  /* ----- файловый источник ----- */
  _startFile() {
    const c = this.sys && this.sys.ctx;
    if (!c || !this._buffer) return;
    const s = c.createBufferSource();
    s.buffer = this._buffer;
    s.connect(this._gain);
    s.onended = () => {                 // естественный конец трека (не после stop/pause)
      if (this._src !== s) return;
      this._src = null; this._playing = false; this._off = 0;
      if (this.onEnd) this.onEnd();
    };
    s.start(0, clamp(this._off, 0, Math.max(0, this._buffer.duration - 0.01)));
    this._src = s; this._startedAt = c.currentTime;
    this._playing = true;
  }
  _killSrc() {
    if (!this._src) return;
    const s = this._src; this._src = null;
    s.onended = null;
    try { s.stop(); } catch (e) { /* ещё не начался */ }
  }
  /* ----- публичное ----- */
  play() {
    const c = this.sys && this.sys.ctx;
    if (!c) { this._queue('play'); return false; }
    if (this._playing || !this._kind) return this._playing;
    this._chain();
    if (this._kind === 'file' && this._buffer) this._startFile();
    else if (this._kind === 'demo') { this._dStart(); this._playing = true; }
    return this._playing;
  }
  pause() {
    const c = this.sys && this.sys.ctx;
    if (!c) { this._queue('pause'); return; }
    if (!this._playing) return;
    this._off = this.time;
    if (this._kind === 'file') this._killSrc(); else this._dStop();
    this._playing = false;
  }
  stop() {
    const c = this.sys && this.sys.ctx;
    if (!c) { this._queue('stop'); return; }
    if (this._kind === 'file') this._killSrc(); else this._dStop();
    this._playing = false; this._off = 0;
  }
  seek(t) {
    const c = this.sys && this.sys.ctx;
    if (!c) { this._queue('seek', t); return; }
    const d = this.duration;
    this._off = clamp(t || 0, 0, Math.max(0, d - 0.05));
    if (this._playing) {
      if (this._kind === 'file') { this._killSrc(); this._startFile(); }
      else { this._dStop(); this._dStart(); }
    }
  }
  setVolume(v) {
    this._volume = clamp(+v || 0, 0, 1);
    const c = this.sys && this.sys.ctx;
    if (this._gain && c) this._gain.gain.setTargetAtTime(this._volume * (this._outside ? OUT_GAIN : 1), c.currentTime, 0.03);
  }
  setOutside(b) {
    this._outside = !!b;
    const c = this.sys && this.sys.ctx;
    if (!c) return;
    if (this._lp) this._lp.frequency.setTargetAtTime(this._outside ? OUT_CUT : 19500, c.currentTime, 0.06);
    if (this._gain) this._gain.gain.setTargetAtTime(this._volume * (this._outside ? OUT_GAIN : 1), c.currentTime, 0.03);
  }
  get playing() { return this._playing; }
  get kind() { return this._kind; }
  get title() { return this._title; }
  set title(v) { this._title = v == null ? '' : String(v); }
  get duration() {
    if (this._kind === 'file' && this._buffer) return this._buffer.duration;
    if (this._kind === 'demo') return DEMO_LEN;
    return 0;
  }
  get time() {
    const c = this.sys && this.sys.ctx;
    const d = this.duration;
    if (!c || !this._playing) return Math.min(this._off, d);
    if (this._kind === 'file') return Math.min(d, this._off + c.currentTime - this._startedAt);
    if (this._kind === 'demo') return d ? ((this._off + c.currentTime - this._d0) % d + d) % d : 0;
    return 0;
  }
}
