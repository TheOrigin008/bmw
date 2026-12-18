// js/city/minimap.js — миникарта в углу экрана: дороги вокруг машины, стрелка машины, метка гаража,
// название улицы. Рисуется из индекса дорог (city.roads), север сверху (−Z), восток справа (+X).
// Если у карты есть атрибуция (выпечка из OpenStreetMap) — подпись в углу карты.
import { ROAD, RF } from './defs.js';

const STYLE = {
  main: { color: '#f3dcae', w: 4 },      // трассы, основные
  street: { color: '#e4e4e2', w: 2.6 },  // обычные улицы
  lane: { color: '#bdbdb8', w: 1.6 },   // проезды, дворовые
  path: { color: '#8d9484', w: 1 },      // тропинки, тротуары
};
function styleOf(p) {
  if (p.f & RF.RAISED) return STYLE.path;
  if (p.c <= ROAD.SECONDARY) return STYLE.main;
  if (p.c <= ROAD.TERTIARY) return STYLE.street;
  if (p.c <= ROAD.SERVICE) return STYLE.lane;
  return STYLE.path;
}

export function createMinimap(city, o = {}) {
  const size = o.size || 200, range = o.range || 260, dpr = Math.min(2, globalThis.devicePixelRatio || 1);
  const wrap = document.createElement('div');
  wrap.id = 'minimap';
  const cv = document.createElement('canvas');
  cv.width = cv.height = Math.round(size * dpr);
  cv.style.width = cv.style.height = size + 'px';
  const street = document.createElement('div'); street.className = 'mm-street';
  const note = document.createElement('div'); note.className = 'mm-note';
  const attr = document.createElement('div'); attr.className = 'mm-attr';
  const credit = city.attribution && city.attribution[0];
  attr.textContent = credit || '';
  if (!credit) attr.style.display = 'none';
  wrap.append(cv, street, note, attr);
  document.body.appendChild(wrap);
  const style = document.createElement('style');
  style.textContent = `
#minimap{position:fixed;right:18px;bottom:18px;width:${size}px;height:${size}px;z-index:16;pointer-events:none;font-family:"Segoe UI",system-ui,Roboto,Arial,sans-serif;transition:opacity .25s}
#minimap.off{opacity:0}
#minimap canvas{position:absolute;inset:0;border-radius:50%;box-shadow:0 6px 24px rgba(0,0,0,.45)}
#minimap .mm-street{position:absolute;left:50%;top:-26px;transform:translateX(-50%);white-space:nowrap;font-size:13px;color:#e8e6e0;background:rgba(16,18,22,.8);padding:3px 10px;border-radius:9px}
#minimap .mm-note{position:absolute;left:50%;bottom:-22px;transform:translateX(-50%);white-space:nowrap;font-size:12px;color:#d8d4cb;text-shadow:0 1px 3px #000}
#minimap .mm-attr{position:absolute;right:6px;bottom:4px;font-size:9px;color:rgba(255,255,255,.62);text-shadow:0 1px 2px #000}
/* подсказка и строка музыки в HUD езды уходят левее, чтобы не залезать под карту */
body.has-minimap #drive-hud .dh-hint,body.has-minimap #drive-hud .dh-music{right:${size + 36}px}
`;
  document.head.appendChild(style);
  const g = cv.getContext('2d');
  g.scale(dpr, dpr);
  let visible = true, acc = 1;

  function draw(x, z, heading) {
    const c = size / 2, R = c - 2, k = R / range;
    g.clearRect(0, 0, size, size);
    g.beginPath(); g.arc(c, c, R, 0, Math.PI * 2); g.fillStyle = 'rgba(14,16,20,.82)'; g.fill();
    g.save();
    g.beginPath(); g.arc(c, c, R, 0, Math.PI * 2); g.clip();
    const P = (wx, wz) => [c + (wx - x) * k, c + (wz - z) * k];
    g.lineCap = 'round'; g.lineJoin = 'round';
    const segs = city.roads.segments(x, z, range);
    // сначала мелкое, чтобы магистрали лежали сверху
    const order = [STYLE.path, STYLE.lane, STYLE.street, STYLE.main];
    for (const st of order) {
      g.strokeStyle = st.color; g.lineWidth = st.w;
      g.beginPath();
      for (let i = 0; i < segs.length; i++) {
        const s = segs[i];
        if (styleOf(s.p) !== st) continue;
        const a = P(s.ax, s.az), b = P(s.bx, s.bz);
        g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]);
      }
      g.stroke();
    }
    // гараж: метка в круге или стрелка на краю с расстоянием
    const dx = -x, dz = -z, dg = Math.hypot(dx, dz);
    g.fillStyle = '#ff9d2e'; g.strokeStyle = '#1a1c20'; g.lineWidth = 1.5;
    if (dg <= range) {
      const p = P(0, 0);
      g.fillRect(p[0] - 5, p[1] - 5, 10, 10); g.strokeRect(p[0] - 5, p[1] - 5, 10, 10);
    } else {
      const ux = dx / dg, uz = dz / dg, px = c + ux * (R - 11), pz = c + uz * (R - 11);
      g.save(); g.translate(px, pz); g.rotate(Math.atan2(uz, ux));
      g.beginPath(); g.moveTo(9, 0); g.lineTo(-6, -6); g.lineTo(-3, 0); g.lineTo(-6, 6); g.closePath(); g.fill(); g.stroke();
      g.restore();
      note.textContent = `до гаража ${(dg / 1000).toFixed(1)} км`;
    }
    if (dg <= range) note.textContent = '';
    // машина
    g.save(); g.translate(c, c); g.rotate(-heading);
    g.fillStyle = '#ff9d2e'; g.strokeStyle = '#1a1c20'; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(10, 0); g.lineTo(-7, -6); g.lineTo(-4, 0); g.lineTo(-7, 6); g.closePath();
    g.fill(); g.stroke();
    g.restore();
    g.restore();
    g.beginPath(); g.arc(c, c, R, 0, Math.PI * 2); g.strokeStyle = 'rgba(255,255,255,.14)'; g.lineWidth = 1.5; g.stroke();
    // улица под машиной: сначала проезжая часть, потом любая
    const u = city.roads.under(x, z, 14);
    let title = '';
    if (u) {
      let best = null, bestScore = Infinity;
      for (const s of city.roads.segments(x, z, 14)) {
        if (s.p.name < 0 || (s.p.f & RF.RAISED)) continue;
        const ax = s.bx - s.ax, az = s.bz - s.az, L2 = ax * ax + az * az || 1e-9;
        let t = ((x - s.ax) * ax + (z - s.az) * az) / L2; t = t < 0 ? 0 : t > 1 ? 1 : t;
        const d = Math.hypot(x - (s.ax + ax * t), z - (s.az + az * t));
        const score = (s.p.c > 8 ? 100 : 0) + Math.max(0, d - s.p.w);
        if (score < bestScore) { bestScore = score; best = s.p.name; }
      }
      title = city.name(best ?? u.piece.name);
    }
    street.textContent = title;
    street.style.display = title ? '' : 'none';
  }

  return {
    el: wrap,
    get visible() { return visible; },
    setVisible(v) { visible = !!v; wrap.classList.toggle('off', !visible); document.body.classList.toggle('has-minimap', visible); acc = 1; },
    update(dt, x, z, heading) {
      if (!visible) return;
      acc += dt;
      if (acc < 0.1) return;        // 10 раз в секунду достаточно
      acc = 0;
      draw(x, z, heading);
    },
    draw,
  };
}
