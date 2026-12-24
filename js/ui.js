// js/ui.js — HUD, меню и оверлеи «Моё баварское лето»
const $ = (id) => document.getElementById(id);
const fmtTime = (t) => { const m = Math.floor(t / 60), s = Math.floor(t % 60); return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0'); };
const rub = (n) => `${Math.round(n).toLocaleString('ru-RU')} ₽`;

const CSS = `
:root{--acc:#ff9d2e;--panel:rgba(14,16,20,.84);--line:rgba(255,255,255,.09);--blau:#2f74b9}
*{box-sizing:border-box;margin:0}
html,body{height:100%;overflow:hidden;background:#0b0d11;font-family:"Segoe UI",system-ui,Roboto,Arial,sans-serif;color:#e8e6e0}
canvas#c{display:block;position:fixed;inset:0}
#hud{position:fixed;inset:0;pointer-events:none;z-index:5}
.panel{position:absolute;background:var(--panel);border:1px solid var(--line);border-radius:14px;backdrop-filter:blur(10px);box-shadow:0 8px 28px rgba(0,0,0,.35)}
#brand{left:16px;top:16px;padding:10px 16px 11px}
#brand .bav{height:6px;width:150px;border-radius:3px;margin-bottom:7px;background:
  linear-gradient(45deg,transparent 0 6px,var(--blau) 6px 12px,transparent 12px 18px,var(--blau) 18px 24px,transparent 24px 30px,var(--blau) 30px 36px,transparent 36px),
  linear-gradient(-45deg,#fff 0 6px,transparent 6px 12px,#fff 12px 18px,transparent 18px 24px,#fff 24px 30px,transparent 30px 36px,#fff 36px 42px,transparent 42px)}
#brand b{display:block;font-size:15px;letter-spacing:1.6px;color:#fff}
#brand span{display:block;font-size:11px;opacity:.65;margin-top:2px;letter-spacing:.4px}
#engineBadge{left:16px;top:98px;padding:8px 16px}
#engineBadge b{color:var(--acc);font-size:14px;margin-right:6px}
#engineBadge span{font-size:12px;opacity:.7}
#stepsWrap{left:16px;top:146px;padding:10px 12px;width:272px;max-height:calc(100vh - 250px);overflow:auto}
#stepsWrap .cap{font-size:11px;letter-spacing:1px;text-transform:uppercase;opacity:.55;margin:0 6px 6px}
#steps{list-style:none;padding:0;font-size:12.5px;line-height:1.45}
#steps li{padding:4px 6px 4px 24px;border-radius:8px;position:relative;color:#9aa;opacity:.5}
#steps li.done{opacity:.45;text-decoration:line-through;color:#7fbf8f}
#steps li.done::before{content:"✓";position:absolute;left:7px;color:#4caf6d}
#steps li.cur{opacity:1;color:#fff;background:rgba(255,157,46,.14);outline:1px solid rgba(255,157,46,.35);text-decoration:none}
#steps li.cur::before{content:"▶";position:absolute;left:7px;color:var(--acc);font-size:10px;top:7px}
#toolbar{right:16px;top:16px;padding:8px 10px;display:flex;gap:8px;align-items:center;flex-wrap:wrap;max-width:min(720px,calc(100vw - 32px));justify-content:flex-end}
#clock{font-variant-numeric:tabular-nums;font-size:15px;padding:0 8px;color:#fff}
.tb{pointer-events:auto;cursor:pointer;border:1px solid var(--line);background:rgba(255,255,255,.05);color:#e8e6e0;font-size:12.5px;padding:7px 12px;border-radius:9px;font-family:inherit;transition:.15s}
.tb:hover{background:rgba(255,157,46,.18);border-color:rgba(255,157,46,.5)}
.tb.disabled{opacity:.4;cursor:not-allowed}
.tb-sep{width:1px;height:22px;background:var(--line);flex:none;margin:0 2px}
.tb.gold{border-color:rgba(255,207,94,.55);color:#ffcf5e}
.tb.gold:hover{background:rgba(255,207,94,.15)}
.tb-group{display:inline-flex;gap:8px;align-items:center}
#hint{left:50%;bottom:18px;transform:translateX(-50%);padding:10px 18px;font-size:14px;max-width:min(760px,92vw);text-align:center;display:none}
#hint b{color:var(--acc)}
#toast{left:50%;bottom:66px;transform:translateX(-50%) translateY(12px);padding:9px 16px;font-size:13.5px;color:#ffd9a0;opacity:0;transition:.25s;max-width:min(680px,92vw);text-align:center}
#toast.show{opacity:1;transform:translateX(-50%) translateY(0)}
#gauge{left:50%;bottom:116px;transform:translateX(-50%);width:300px;padding:8px 12px 10px;display:none}
#gauge small{font-size:11px;opacity:.7}#gauge b{float:right;font-size:12px}
#gauge .bar{height:10px;background:#22262c;border-radius:6px;overflow:hidden;margin-top:6px;clear:both}
#gauge .fill{height:100%;width:0;background:linear-gradient(90deg,#c98a1e,#ffcf5e);border-radius:6px;transition:width .08s linear}
#crosshair{display:none;position:absolute;left:50%;top:50%;width:14px;height:14px;transform:translate(-50%,-50%);border:2px solid rgba(255,255,255,.75);border-radius:50%}
#fade{position:fixed;inset:0;background:#000;opacity:0;pointer-events:none;z-index:30}
.overlay{position:fixed;inset:0;background:rgba(6,8,12,.72);display:flex;align-items:center;justify-content:center;z-index:20;backdrop-filter:blur(6px)}
.card{background:#14161b;border:1px solid var(--line);border-radius:18px;padding:32px 40px;max-width:560px;width:min(560px,94vw);text-align:center;box-shadow:0 24px 70px rgba(0,0,0,.55)}
.card.wide{max-width:780px;width:min(780px,94vw);text-align:left}
.card h1{font-size:30px;color:#fff;letter-spacing:1.5px;margin:10px 0 6px}
.card h2{font-size:22px;color:var(--acc);margin-bottom:8px}
.card p{font-size:14px;opacity:.85;line-height:1.6;margin:8px 0}
.card .keys{font-size:12.5px;opacity:.62;margin:14px 0;line-height:1.8}
.card .bav{height:8px;border-radius:4px;margin:0 auto;width:220px;background:
  linear-gradient(45deg,transparent 0 8px,var(--blau) 8px 16px,transparent 16px 24px,var(--blau) 24px 32px,transparent 32px 40px,var(--blau) 40px 48px,transparent 48px),
  linear-gradient(-45deg,#fff 0 8px,transparent 8px 16px,#fff 16px 24px,transparent 24px 32px,#fff 32px 40px,transparent 40px 48px,#fff 48px 56px,transparent 56px)}
button.big{cursor:pointer;border:none;background:var(--acc);color:#191006;font-weight:700;font-size:15px;padding:12px 34px;border-radius:11px;font-family:inherit;margin:10px 6px 0;transition:.15s}
button.big:hover{filter:brightness(1.12)}
button.big.sm{font-size:13px;padding:8px 16px;margin:0}
button.big.ghost{background:rgba(255,255,255,.08);color:#e8e6e0}
button.big[disabled]{opacity:.4;cursor:not-allowed;filter:none}
.stars{font-size:26px;letter-spacing:5px;color:#ffcf5e;margin:10px 0 4px}
#swapList{max-height:58vh;overflow:auto;display:flex;flex-direction:column;gap:10px;margin:12px 0}
.eng{border:1px solid var(--line);border-radius:12px;padding:12px 14px;background:rgba(255,255,255,.025)}
.eng.current{border-color:rgba(255,157,46,.6)}
.eng-h{display:flex;align-items:baseline;gap:10px}
.eng-h b{font-size:15px;color:#fff}
.eng-h .tag{font-size:11.5px;color:var(--acc)}
.eng-d{font-size:12.5px;opacity:.7;margin:4px 0 8px}
.eng-s{display:flex;flex-wrap:wrap;gap:6px 16px;font-size:12px;opacity:.85}
.eng-s i{font-style:normal;font-weight:700;color:#fff;margin-right:4px}
.eng-f{display:flex;justify-content:space-between;align-items:center;margin-top:8px}
.eng-f .price{font-size:12.5px;color:#9fd39f}
.tabs{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px}
.tab{cursor:pointer;border:1px solid var(--line);background:rgba(255,255,255,.04);color:#cfcac2;font-size:12.5px;padding:7px 14px;border-radius:9px;font-family:inherit}
.tab.on{background:rgba(255,157,46,.18);border-color:rgba(255,157,46,.55);color:#fff}
#swapNote{font-size:12.5px;opacity:.6;text-align:right}
`;

const HTML = `
<div id="hud">
  <div class="panel" id="brand"><div class="bav"></div><b>МОЁ БАВАРСКОЕ ЛЕТО</b><span>E36 Coupe · гаражный симулятор</span></div>
  <div class="panel" id="engineBadge"></div>
  <div class="panel" id="stepsWrap" style="display:none"><div class="cap">Чек-лист ТО</div><ol id="steps"></ol></div>
  <div class="panel" id="toolbar"><span id="clock" style="display:none">00:00</span>
    <span class="tb-group" id="grpJobs" style="display:none">
      <button id="btnOil" class="tb" title="Наряд: замена масла">🛢 Масло</button>
      <button id="btnCool" class="tb" title="Наряд: замена антифриза">🧪 Антифриз</button>
      <button id="btnGear" class="tb" title="Наряд: масло в КПП">⚙ КПП</button>
      <button id="btnFilters" class="tb" title="Наряд: фильтры">🌀 Фильтры</button>
    </span>
    <span class="tb-sep" id="sep1" style="display:none"></span>
    <span class="tb-group" id="grpGarage" style="display:none">
      <button id="btnDoors" class="tb" aria-pressed="false" title="Открыть/закрыть двери">Двери</button>
      <button id="btnSwap" class="tb" title="Моторы, коробки, шины, жидкости">🛒 Магазин</button>
      <button id="btnDrive" class="tb" title="Сесть за руль и выехать">🚗 За руль</button>
    </span>
    <span class="tb-sep"></span>
    <span class="tb-group">
      <button id="btnAd" class="tb gold" style="display:none" title="Посмотреть рекламу и заработать">💰 +25 000 ₽</button>
      <button id="btnSeason" class="tb" title="Лето / зима">☀ Лето</button>
      <button id="btnMute" class="tb" title="Звук">🔊</button>
    </span></div>
  <div class="panel" id="gauge"><small id="gaugeLabel">Свежее масло</small><b id="gaugeVal"></b><div class="bar"><div class="fill" id="gaugeFill"></div></div></div>
  <div class="panel" id="toast"></div>
  <div class="panel" id="hint"></div>
  <div id="crosshair"></div>
</div>
<div class="overlay" id="start"><div class="card"><div class="bav"></div><h1>МОЁ БАВАРСКОЕ ЛЕТО</h1>
  <p>Твой гараж, твоя <b>E36</b> и целое лето впереди. Поменяй масло по регламенту, свапни мотор посерьёзнее — и выезжай из ворот: за ними деревня с главной улицей, лесом, прудом и холмами.</p>
  <div class="keys">🖱 ЛКМ — вращать камеру, колесо — зум · клик по оранжевому маркеру — действие<br>🛢 На шаге заливки — <b>зажми и держи</b> ЛКМ на канистре<br>🚗 За рулём: W/S — газ и тормоз, A/D — руль, Shift/Ctrl — передачи, Space — ручник, E — стартер, C — камера, R — на дорогу, M — карта<br>🎵 Наведи курсор на магнитолу и кликни — вставишь диск</div>
  <p id="startNote"></p><button class="big" id="startBtn">Открыть гараж</button></div></div>
<div class="overlay" id="win" style="display:none"><div class="card"><h2>✅ Работа сдана!</h2><div class="stars" id="winStars"></div><p id="winText"></p>
  <button class="big" id="winDrive">🚗 За руль!</button><button class="big ghost" id="winStay">Остаться в гараже</button></div></div>
<div class="overlay" id="swap" style="display:none"><div class="card wide"><h2>Гаражный магазин</h2><div class="tabs" id="swapTabs"></div><p id="swapNote"></p><div id="swapList"></div>
  <button class="big ghost sm" id="swapClose">Закрыть</button></div></div>
<div class="overlay" id="pick" style="display:none"><div class="card" style="max-width:460px;width:min(460px,94vw);text-align:left"><h2 id="pickTitle"></h2><div id="pickList" style="max-height:46vh;overflow:auto;display:flex;flex-direction:column;gap:8px;margin:10px 0"></div>
  <button class="big ghost sm" id="pickCancel">Позже</button></div></div>
<div id="fade"></div>`;

/** Создаёт весь DOM и стили игры (страница — только <canvas id="c">). */
export function mountHUD() {
  if ($('hud')) return;
  document.head.insertAdjacentHTML('beforeend', `<style>${CSS}</style>`);
  document.body.insertAdjacentHTML('beforeend', HTML);
}

export function createUI() {
  const el = {
    start: $('start'), startBtn: $('startBtn'), startNote: $('startNote'),
    win: $('win'), winStars: $('winStars'), winText: $('winText'), winDrive: $('winDrive'), winStay: $('winStay'),
    swap: $('swap'), swapList: $('swapList'), swapClose: $('swapClose'), swapNote: $('swapNote'), swapTabs: $('swapTabs'),
    engineBadge: $('engineBadge'), stepsWrap: $('stepsWrap'), steps: $('steps'),
    clock: $('clock'), btnDoors: $('btnDoors'), btnSwap: $('btnSwap'), btnDrive: $('btnDrive'), btnMute: $('btnMute'), btnOil: $('btnOil'), btnCool: $('btnCool'),
    btnGear: $('btnGear'), btnFilters: $('btnFilters'), btnSeason: $('btnSeason'), btnAd: $('btnAd'),
    grpJobs: $('grpJobs'), grpGarage: $('grpGarage'), sep1: $('sep1'),
    pick: $('pick'), pickTitle: $('pickTitle'), pickList: $('pickList'), pickCancel: $('pickCancel'),
    hint: $('hint'), toast: $('toast'), gauge: $('gauge'), gaugeLabel: $('gaugeLabel'), gaugeVal: $('gaugeVal'), gaugeFill: $('gaugeFill'),
    fade: $('fade'), crosshair: $('crosshair'),
  };
  let toastTimer = null, fadeTimer = null;

  const ui = {
    /* ---- стартовый экран ---- */
    showStart(note = '') { el.startNote.innerHTML = note; el.start.style.display = 'flex'; el.win.style.display = 'none'; el.swap.style.display = 'none'; },
    hideStart() { el.start.style.display = 'none'; },
    onStart(fn) { el.startBtn.onclick = fn; },
    /* ---- экран «работа сдана» ---- */
    showWin({ stars, time, engine, pay, fluids }) {
      el.winStars.textContent = '★'.repeat(stars) + '☆'.repeat(3 - stars);
      const spend = fluids ? ` Расходники: −${rub(fluids)}.` : '';
      el.winText.textContent = `${engine}: работа выполнена за ${fmtTime(time)}. Заплатили ${rub(pay)}.${spend} За воротами ждёт дорога.`;
      el.win.style.display = 'flex';
    },
    hideWin() { el.win.style.display = 'none'; },
    onWinDrive(fn) { el.winDrive.onclick = fn; },
    onWinStay(fn) { el.winStay.onclick = fn; },
    /* ---- шапка ---- */
    setEngine(spec) { el.engineBadge.innerHTML = `<b>${spec.name}</b><span>${spec.layout} · ${spec.disp.toFixed(1)} л · ${spec.powerHp} л.с. · ${spec.torqueNm} Нм</span>`; },
    /* ---- чек-лист шагов ---- */
    showSteps(show) { el.stepsWrap.style.display = show ? 'block' : 'none'; },
    setSteps(list, current) {
      el.steps.innerHTML = '';
      list.forEach((text, i) => {
        const li = document.createElement('li');
        li.textContent = text; li.className = i < current ? 'done' : i === current ? 'cur' : '';
        el.steps.appendChild(li);
      });
      const cur = el.steps.children[current];
      if (cur) cur.scrollIntoView({ block: 'nearest' });
    },
    markAllDone() { [...el.steps.children].forEach((li) => (li.className = 'done')); },
    hint(html) { el.hint.innerHTML = html; el.hint.style.display = html ? 'block' : 'none'; },
    toast(msg, ms = 2600) {
      el.toast.textContent = msg; el.toast.classList.add('show');
      clearTimeout(toastTimer); toastTimer = setTimeout(() => el.toast.classList.remove('show'), ms);
    },
    /* ---- таймер и шкала масла ---- */
    clock(text) { el.clock.textContent = text; },
    showClock(show) { el.clock.style.display = show ? 'inline-block' : 'none'; },
    gauge(show, liters, total, label = 'Свежее масло') {
      el.gauge.style.display = show ? 'block' : 'none';
      if (!show) return;
      el.gaugeLabel.textContent = label;
      el.gaugeVal.textContent = `${liters.toFixed(1)} / ${total.toFixed(1)} л`;
      el.gaugeFill.style.width = `${Math.min(100, (liters / total) * 100)}%`;
    },
    /* ---- магазин: вкладки-категории (двигатели, коробки, шины, расходники) ---- */
    openStore({ wallet, busy, cats, installed, onPick }) {
      let cur = 0;
      const render = () => {
        el.swapTabs.innerHTML = '';
        cats.forEach((c, i) => {
          const b = document.createElement('button');
          b.className = 'tab' + (i === cur ? ' on' : '');
          b.textContent = c.name;
          b.onclick = () => { cur = i; render(); };
          el.swapTabs.appendChild(b);
        });
        const cat = cats[cur];
        el.swapList.innerHTML = '';
        for (const it of cat.items) {
          const row = document.createElement('div');
          row.className = 'eng' + (it.selected ? ' current' : '');
          const state = it.selected ? (cat.selectable ? 'выбрано' : 'установлено')
            : it.owned ? (cat.selectable ? 'куплено — можно выбрать' : 'в гараже')
            : it.price > 0 ? rub(it.price) : 'бесплатно';
          row.innerHTML = `
            <div class="eng-h"><b>${it.name}</b><span class="tag">${it.tag || ''}</span></div>
            <div class="eng-d">${it.desc || ''}</div>
            <div class="eng-s">${(it.stats || []).map(([k, v]) => `<span><i>${v}</i>${k}</span>`).join('')}</div>
            <div class="eng-f"><span class="price">${state}</span></div>`;
          if (!it.selected && !busy) {
            const b = document.createElement('button');
            const afford = it.owned || it.price === 0 || wallet >= it.price;
            b.className = 'big sm' + (afford ? '' : ' ghost');
            b.textContent = it.owned ? (cat.selectable ? 'Выбрать' : 'Поставить') : afford ? 'Купить' : `Не хватает ${rub(it.price - wallet)}`;
            b.disabled = !afford;
            b.onclick = () => { ui.closeSwap(); onPick(cat.id, it); };
            row.querySelector('.eng-f').appendChild(b);
          }
          el.swapList.appendChild(row);
        }
        el.swapNote.textContent = (busy ? 'Сначала закончи текущую работу. ' : '')
          + `Кошелёк: ${rub(wallet)} · выбрано — КПП: ${installed.boxName}, шины: ${installed.tireName}, масло: ${installed.oilName}, антифриз: ${installed.coolantName}`;
      };
      render();
      el.swap.style.display = 'flex';
    },
    closeSwap() { el.swap.style.display = 'none'; },
    onCloseSwap(fn) { el.swapClose.onclick = fn; },
    get swapOpen() { return el.swap.style.display === 'flex'; },
    /* ---- кнопки ---- */
    onDoors(fn) { el.btnDoors.onclick = fn; },
    showDoorsOpen(open) {
      el.btnDoors.textContent = open ? 'Закрыть двери' : 'Открыть двери';
      el.btnDoors.setAttribute('aria-pressed', String(open));
    },
    onSwap(fn) { el.btnSwap.onclick = fn; },
    onOil(fn) { el.btnOil.onclick = fn; },
    onCool(fn) { el.btnCool.onclick = fn; },
    onGear(fn) { el.btnGear.onclick = fn; },
    onFilters(fn) { el.btnFilters.onclick = fn; },
    onAd(fn) { el.btnAd.onclick = fn; },
    setAdEnabled(on) { el.btnAd.style.display = on ? 'inline-block' : 'none'; },
    onSeason(fn) { el.btnSeason.onclick = fn; },
    setSeason(s) { el.btnSeason.textContent = s === 'winter' ? '❄ Зима' : '☀ Лето'; },
    onDrive(fn) { el.btnDrive.onclick = fn; },
    onMute(fn) { el.btnMute.onclick = fn; },
    setMuted(m) { el.btnMute.textContent = m ? '🔇' : '🔊'; },
    setGarageTools(show) {
      for (const id of ['grpJobs', 'sep1', 'grpGarage']) $(id).style.display = show ? 'inline-flex' : 'none';
      el.btnDoors.style.display = el.btnSwap.style.display = el.btnDrive.style.display = show ? 'inline-block' : 'none';
    },
    /** подсветить кнопки работ, пока механизм занят */
    setJobsEnabled(on, reason) {
      for (const b of [el.btnOil, el.btnCool, el.btnGear, el.btnFilters]) {
        b.classList.toggle('disabled', !on);
        b.title = on ? '' : reason;
      }
    },
    /* ---- быстрый выбор жидкости перед нарядом (масло / антифриз / масло КПП) ---- */
    pickFluid(title, items, selectedId, cb) {
      el.pickTitle.textContent = title;
      el.pickList.innerHTML = '';
      for (const it of items) {
        const row = document.createElement('div');
        row.className = 'eng' + (it.id === selectedId ? ' current' : '');
        row.innerHTML = `
          <div class="eng-h"><b>${it.name}</b><span class="tag">${it.price} ₽/л${it.cold ? ' · 0W — для зимы' : ''}</span></div>
          <div class="eng-d">${it.desc || ''}</div>`;
        row.style.cursor = 'pointer';
        row.onclick = () => { el.pick.style.display = 'none'; cb(it); };
        el.pickList.appendChild(row);
      }
      el.pickCancel.onclick = () => { el.pick.style.display = 'none'; cb(null); };
      el.pick.style.display = 'flex';
    },
    setDriveReady(ready, reason) {
      el.btnDrive.classList.toggle('disabled', !ready);
      el.btnDrive.title = ready ? 'Сесть за руль' : reason;
    },
    /* ---- прицел для режима езды ---- */
    crosshair(show) { el.crosshair.style.display = show ? 'block' : 'none'; },
    /* ---- затемнение-переход ---- */
    fadeTo(opacity, ms = 350) {
      clearTimeout(fadeTimer);
      el.fade.style.transition = `opacity ${ms}ms ease`;
      el.fade.style.opacity = opacity;
      return new Promise((res) => (fadeTimer = setTimeout(res, ms + 20)));
    },
  };
  return ui;
}
