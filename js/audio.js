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
}
