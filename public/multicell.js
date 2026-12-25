'use strict';
/* Loaded before everything else. Charts 2-8 of a multi-chart layout are this same page in a frame (/?cell=N). Frames share
   localStorage, so the keys that belong to ONE chart (its symbol, indicators, appearance, scale, replay) get an "@N"
   suffix there. Every page also reports its writes, so multichart-ui.js can sync symbol, interval and drawings. */
(() => {
  const n = +new URLSearchParams(location.search).get('cell');
  window.__CELL = window.parent !== window && Number.isInteger(n) && n > 0 && n < 8 ? n : 0;
  const own = /^(fx|ap|ind|asc|wlui|otui|tree|sync\.dirty|rp(\..+)?)$/;
  const P = Storage.prototype, { getItem, setItem, removeItem } = P;
  const map = (k) => (window.__CELL && own.test(k) ? `${k}@${window.__CELL}` : k);
  P.getItem = function (k) { return getItem.call(this, map(k)); };
  P.removeItem = function (k) { removeItem.call(this, map(k)); };
  P.setItem = function (k, v) {
    const old = getItem.call(this, map(k));
    setItem.call(this, map(k), v);
    if (old !== String(v)) window.__onStore?.(k);
  };
})();
