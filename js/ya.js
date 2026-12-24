// js/ya.js — обёртка Яндекс Игр: облако-сейвы, реклама, Loading/Gameplay API.
//
// Работает в двух режимах:
//  • на доменах Яндекс Игр — настоящий SDK (/sdk.js → YaGames.init());
//  • локально/GitHub — заглушки с тем же API (сейвы в память сессии, реклама сразу «показана»).
// Локальная страница 404-ит /sdk.js — это нормально, init() ловит и включает заглушку.

const IS_YANDEX = /(^|\.)yandex\./i.test(location.hostname) || /games\.s3\.yandex\.net/i.test(location.hostname) ||
  /(^|\.)wh\.so/i.test(location.hostname);                        // черновые домены Яндекса

export function createYa() {
  let ysdk = null;             // настоящий SDK после init на Яндексе
  let player = null;           // ysdk.getPlayer()
  let mockSave = null;         // локальная заглушка сейва
  let lastSticky = 0;          // время последней sticky-рекламы
  const STICKY_COOLDOWN = 180; // секунд между полноэкранными показами
  const mock = () => !ysdk || !player;

  /** Подгружаем /sdk.js (есть только на Яндексе) и инициализируем. Таймаут 5 с. */
  function loadSdkScript() {
    return new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = '/sdk.js';
      s.onload = res; s.onerror = () => rej(new Error('sdk.js недоступен (не на Яндексе)'));
      document.head.appendChild(s);
      setTimeout(() => rej(new Error('sdk.js: таймаут')), 5000);
    });
  }

  /** init() — дождаться SDK. Не бросает исключений: офлайн/локально — заглушки. */
  async function init() {
    if (!IS_YANDEX) return;
    try {
      await loadSdkScript();
      if (!window.YaGames) throw new Error('YaGames не появился');
      ysdk = await window.YaGames.init();
      try { player = await ysdk.getPlayer({ scopes: false }); } catch (e) { player = null; }
    } catch (e) {
      ysdk = null; player = null;   // локальный режим
    }
  }
  const isYandex = () => !!ysdk;

  /* ---------- сейвы: облако на Яндексе, заглушка локально ---------- */
  async function load() {
    if (mock()) return mockSave;
    try { return (await player.getData(['save'])).save || null; } catch (e) { return null; }
  }
  async function saveData(obj) {
    if (mock()) { mockSave = obj; return; }
    try { await player.setData({ save: obj }); } catch (e) { /* сеть мигнула — сейв остался локальным */ }
  }

  /* ---------- Loading/Gameplay API — обязательные флаги Яндекса ---------- */
  function ready() { try { ysdk?.features?.LoadingAPI?.ready(); } catch (e) { /* не на Яндексе */ } }
  function gameplayStart() { try { ysdk?.features?.GameplayAPI?.start(); } catch (e) {} }
  function gameplayStop() { try { ysdk?.features?.GameplayAPI?.stop(); } catch (e) {} }

  /* ---------- реклама ---------- */
  /**
   * Полноэкранная (межуровневая) реклама. cb: { onOpen, onClose } — mute/пауза игры.
   * Резолвится true, если реклама реально показана. Соблюдает кулдаун Яндекса.
   */
  async function showSticky(cb = {}) {
    if (mock()) { cb.onOpen?.(); cb.onClose?.(true); return true; }
    const now = Date.now();
    if (now - lastSticky < STICKY_COOLDOWN * 1000) return false;
    return new Promise((res) => {
      let settled = false;
      const done = (v) => { if (!settled) { settled = true; lastSticky = Date.now(); res(v); } };
      try {
        ysdk.adv.showFullscreenAdv({ callbacks: {
          onOpen: () => cb.onOpen?.(),
          onClose: (wasShown) => { cb.onClose?.(wasShown); done(!!wasShown); },
          onError: () => { cb.onClose?.(false); done(false); },
        }});
      } catch (e) { cb.onClose?.(false); done(false); }
    });
  }
  /** Реклама за вознаграждение. Резолвится true, если награду заработали. */
  async function showRewarded(cb = {}) {
    if (mock()) { cb.onOpen?.(); cb.onRewarded?.(); cb.onClose?.(true); return true; }
    return new Promise((res) => {
      let rewarded = false, settled = false;
      const done = () => { if (!settled) { settled = true; res(rewarded); } };
      try {
        ysdk.adv.showRewardedVideo({ callbacks: {
          onOpen: () => cb.onOpen?.(),
          onRewarded: () => { rewarded = true; cb.onRewarded?.(); },
          onClose: () => { cb.onClose?.(rewarded); done(); },
          onError: () => { cb.onClose?.(false); done(); },
        }});
      } catch (e) { cb.onClose?.(false); done(); }
    });
  }

  return { init, isYandex, load, saveData, ready, gameplayStart, gameplayStop, showSticky, showRewarded };
}
