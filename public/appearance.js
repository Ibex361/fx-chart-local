/* Chart appearance settings: pure functions, no DOM. The page loads it as a plain script (globalThis.Appearance)
   and the tests import it in Node. Names, groups and defaults follow TradingView (mainSeriesProperties.*,
   paneProperties.*, scalesProperties.*). Colours are '#rrggbb' or '#rrggbbaa'. */
(() => {
  const DEFAULTS = Object.freeze({
    /* Symbol */
    prevClose: false,
    body: true, up: '#089981', down: '#f23645',
    borders: true, borderUp: '#089981', borderDown: '#f23645',
    wick: true, wickUp: '#089981', wickDown: '#f23645',
    precision: 'default', timezone: 'local',
    /* Status line */
    logo: true, titleMode: 'description', marketStatus: true, lastDay: true, barChange: true, statusVolume: false,
    indTitles: true, indArgs: true, indValues: true,
    statusBg: true, statusBgTransparency: 50,
    /* Scales and lines */
    noOverlap: true,
    symbolLabel: true, priceLine: true, priceLineColor: '', priceLineWidth: 1, priceLineStyle: 2,
    countdown: true,
    prevDay: false, prevDayColor: '#787b86', prevDayWidth: 1, prevDayStyle: 1,
    highLow: false, highLowColor: '#787b86', highLowWidth: 1, highLowStyle: 1,
    bidAsk: false, bidColor: '#2962ff', askColor: '#f7525f', bidAskWidth: 1, bidAskStyle: 1,
    dayOfWeek: true, dateFormat: 'dd MMM \'yy', hours: '24',
    /* Canvas */
    bgType: 'solid', bg: '#0f0f0f', bg2: '#0f0f0f',
    grid: 'both', vertGrid: '#f2f2f20f', horzGrid: '#f2f2f20f',
    separator: '#2e2e2e',
    crossColor: '#9598a1', crossWidth: 1, crossStyle: 2,
    watermark: false, watermarkColor: '#9598a126',
    textColor: '#dbdbdb', fontSize: 12, lineColor: '#f2f2f200',
    navButtons: 'always',
    /* Events */
    econEvents: true,
    /* Alerts */
    alertLines: true, alertColor: '#f5a623', alertsOnlyActive: true, alertVolume: 50, alertAutoHide: true,
    marginTop: 10, marginBottom: 8, rightBars: 10,
  });

  const DATE_FORMATS = ['dd MMM \'yy', 'MMM dd, yyyy', 'MMM dd', 'dd MMM', 'yyyy-MM-dd', 'yy-MM-dd', 'yy/MM/dd', 'yyyy/MM/dd', 'dd-MM-yyyy', 'dd-MM-yy', 'dd/MM/yy', 'dd/MM/yyyy', 'MM/dd/yy', 'MM/dd/yyyy'];
  const TIMEZONES = [
    'local', 'UTC', 'Pacific/Honolulu', 'America/Anchorage', 'America/Los_Angeles', 'America/Phoenix', 'America/Denver', 'America/Chicago',
    'America/New_York', 'America/Toronto', 'America/Caracas', 'America/Halifax', 'America/Sao_Paulo', 'America/Argentina/Buenos_Aires',
    'Europe/London', 'Europe/Berlin', 'Europe/Paris', 'Europe/Zurich', 'Africa/Johannesburg', 'Africa/Cairo', 'Europe/Athens',
    'Africa/Nairobi', 'Africa/Addis_Ababa', 'Europe/Istanbul', 'Europe/Moscow', 'Asia/Riyadh', 'Asia/Tehran', 'Asia/Dubai', 'Asia/Kolkata',
    'Asia/Bangkok', 'Asia/Jakarta', 'Asia/Hong_Kong', 'Asia/Shanghai', 'Asia/Singapore', 'Australia/Perth', 'Asia/Seoul', 'Asia/Tokyo',
    'Australia/Adelaide', 'Australia/Sydney', 'Pacific/Auckland',
  ];
  const ENUMS = {
    titleMode: ['description', 'ticker', 'both'], precision: ['default', '0', '1', '2', '3', '4', '5', '6', '7', '8'], timezone: TIMEZONES,
    dateFormat: DATE_FORMATS, hours: ['24', '12'], bgType: ['solid', 'gradient'], grid: ['both', 'vert', 'horz', 'none'],
    navButtons: ['always', 'hover', 'never'], fontSize: [10, 11, 12, 14, 16, 20, 24],
    priceLineStyle: [0, 1, 2], prevDayStyle: [0, 1, 2], highLowStyle: [0, 1, 2], bidAskStyle: [0, 1, 2], crossStyle: [0, 1, 2],
  };
  const RANGES = {
    priceLineWidth: [1, 4], prevDayWidth: [1, 4], highLowWidth: [1, 4], bidAskWidth: [1, 4], crossWidth: [1, 4],
    statusBgTransparency: [0, 100], alertVolume: [0, 100], marginTop: [0, 45], marginBottom: [0, 45], rightBars: [0, 200],
  };
  const HEX = /^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i;

  /* Any stored or imported object -> a complete, valid settings object. Unknown keys are dropped. */
  function sanitize(o) {
    const out = { ...DEFAULTS };
    if (!o || typeof o !== 'object') return out;
    for (const k of Object.keys(DEFAULTS)) {
      const v = o[k], d = DEFAULTS[k];
      if (v === undefined || v === null) continue;
      if (ENUMS[k]) { if (ENUMS[k].includes(v)) out[k] = v; continue; }
      if (RANGES[k]) { if (typeof v === 'number' && Number.isFinite(v)) out[k] = Math.round(Math.min(RANGES[k][1], Math.max(RANGES[k][0], v))); continue; }
      if (typeof d === 'boolean') { if (typeof v === 'boolean') out[k] = v; continue; }
      if (k === 'priceLineColor' && v === '') { out[k] = ''; continue; } // '' = the last bar's colour
      if (typeof v === 'string' && HEX.test(v)) out[k] = v.toLowerCase();
    }
    return out;
  }

  /* ---------- colours ---------- */
  const split = (c) => ({ hex: c.slice(0, 7), a: c.length === 9 ? parseInt(c.slice(7), 16) / 255 : 1 });
  const join = (hex, a = 1) => (a >= 1 ? hex.slice(0, 7) : hex.slice(0, 7) + Math.round(Math.max(0, a) * 255).toString(16).padStart(2, '0'));
  const fade = (c, f) => { const { hex, a } = split(c); return join(hex, a * f); };
  const isLight = (c) => { const n = parseInt(c.slice(1, 7), 16); return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 140; };

  /* ---------- bars ---------- */
  /* Up or down: by the bar's own open, or with "Color bars based on previous close" by the close before it. */
  const isUp = (s, c, prev) => c.close >= (s.prevClose && prev ? prev.close : c.open);
  const CLEAR = '#00000000';
  /* The one colour that stands for a bar (legend, countdown tag, volume): its body, else its border, else its wick. */
  const barColor = (s, up) => (s.body || (!s.borders && !s.wick) ? (up ? s.up : s.down) : s.borders ? (up ? s.borderUp : s.borderDown) : (up ? s.wickUp : s.wickDown));
  /* The data point of one bar. Colours are set on the point only when the series options cannot express them
     (previous-close colouring, borrowed history drawn muted). */
  function point(s, c, prev) {
    if (!s.prevClose && !c.x) return c;
    const up = isUp(s, c, prev), f = c.x === 2 ? 0.33 : c.x ? 0.6 : 1;
    return {
      time: c.time, open: c.open, high: c.high, low: c.low, close: c.close,
      color: s.body ? fade(up ? s.up : s.down, f) : CLEAR,
      borderColor: fade(up ? s.borderUp : s.borderDown, f),
      wickColor: fade(up ? s.wickUp : s.wickDown, f),
    };
  }
  const seriesOptions = (s) => ({
    upColor: s.body ? s.up : CLEAR, downColor: s.body ? s.down : CLEAR,
    borderVisible: s.borders, borderUpColor: s.borderUp, borderDownColor: s.borderDown,
    wickVisible: s.wick, wickUpColor: s.wickUp, wickDownColor: s.wickDown,
    lastValueVisible: s.symbolLabel, priceLineVisible: s.priceLine, priceLineWidth: s.priceLineWidth, priceLineStyle: s.priceLineStyle,
  });

  function chartOptions(s) {
    const light = isLight(s.bg), label = light ? '#131722' : '#363a45';
    const cross = { color: s.crossColor, width: s.crossWidth, style: s.crossStyle, labelBackgroundColor: label };
    return {
      layout: {
        background: s.bgType === 'gradient' ? { type: 'gradient', topColor: s.bg, bottomColor: s.bg2 } : { type: 'solid', color: s.bg },
        textColor: s.textColor, fontSize: s.fontSize,
        panes: { separatorColor: s.separator, separatorHoverColor: light ? '#0000001a' : '#ffffff1a' },
      },
      grid: {
        vertLines: { color: s.vertGrid, visible: s.grid === 'both' || s.grid === 'vert' },
        horzLines: { color: s.horzGrid, visible: s.grid === 'both' || s.grid === 'horz' },
      },
      crosshair: { vertLine: { ...cross }, horzLine: { ...cross } },
      rightPriceScale: { borderColor: s.lineColor, alignLabels: s.noOverlap },
      timeScale: { borderColor: s.lineColor },
    };
  }

  /* ---------- time ---------- */
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const cache = new Map();
  /* The wall-clock fields of a time (s) in a zone. */
  function parts(t, zone) {
    let f = cache.get(zone);
    if (!f) {
      const o = { year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' };
      if (zone !== 'local') o.timeZone = zone;
      cache.set(zone, (f = new Intl.DateTimeFormat('en-US', o)));
    }
    const p = {};
    for (const x of f.formatToParts(t * 1000)) p[x.type] = +x.value;
    return { y: p.year, m: p.month, d: p.day, h: p.hour % 24, min: p.minute, s: p.second, wd: new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay() };
  }
  const z = (n) => String(n).padStart(2, '0');
  function date(p, fmt, dayOfWeek) {
    const tok = { yyyy: p.y, yy: z(p.y % 100), MMM: MONTHS[p.m - 1], MM: z(p.m), dd: z(p.d) };
    const out = fmt.replace(/yyyy|yy|MMM|MM|dd/g, (k) => tok[k]);
    return dayOfWeek ? `${DAYS[p.wd]} ${out}` : out;
  }
  const clock = (p, hours) => (hours === '12' ? `${p.h % 12 || 12}:${z(p.min)} ${p.h < 12 ? 'AM' : 'PM'}` : `${z(p.h)}:${z(p.min)}`);
  /* Daily and longer bars show their trading date, which no timezone moves: the date 12 hours after the bar opens
     (a day that opens at 17:00 New York belongs to the next date). */
  const tradingDay = (t) => parts(t + 43200, 'UTC');
  /* The crosshair's time label. */
  const timeLabel = (s, t, span) => (span >= 86400
    ? date(tradingDay(t), s.dateFormat, s.dayOfWeek)
    : (() => { const p = parts(t, s.timezone); return `${date(p, s.dateFormat, s.dayOfWeek)}  ${clock(p, s.hours)}`; })());
  /* A tick on the time axis. type: 0 year, 1 month, 2 day of month, 3 time, 4 time with seconds (Lightweight Charts). */
  function tickLabel(s, t, type, span) {
    const p = span >= 86400 ? tradingDay(t) : parts(t, s.timezone);
    return type === 0 ? String(p.y) : type === 1 ? MONTHS[p.m - 1] : type === 2 ? String(p.d) : clock(p, s.hours);
  }
  /* "(UTC+3)" for a zone at a moment. */
  function offsetLabel(zone, t) {
    const p = parts(t, zone), min = Math.round((Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s) / 1000 - Math.floor(t)) / 60), a = Math.abs(min);
    return `(UTC${min < 0 ? '−' : min > 0 ? '+' : ''}${min ? Math.floor(a / 60) + (a % 60 ? ':' + z(a % 60) : '') : ''})`;
  }

  globalThis.Appearance = { DEFAULTS, DATE_FORMATS, TIMEZONES, sanitize, split, join, fade, isLight, isUp, barColor, point, seriesOptions, chartOptions, parts, date, clock, timeLabel, tickLabel, offsetLabel };
})();
