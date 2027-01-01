import { computeAnalysis } from '/shared/indicators.js';
import { getMeta, DEFAULT_STOCK_WATCH, DEFAULT_CRYPTO_WATCH, DEFAULT_SWAP_WATCH } from '/shared/market-meta.js';

/* ==========================================================================
   访问口令：所有 /api 请求自动携带 X-QT-Pin；401 时弹出输入框并自动重试
   ========================================================================== */
(function setupPinFetch() {
  const PIN_KEY = 'qingtian_pin';
  const orig = window.fetch.bind(window);
  window.qtGetPin = () => localStorage.getItem(PIN_KEY) || '';
  window.qtAskPin = () => {
    const v = window.prompt('请输入访问口令（配置在电脑 data/config.json 的 access.pin）', localStorage.getItem(PIN_KEY) || '');
    if (v != null && String(v).trim()) {
      localStorage.setItem(PIN_KEY, String(v).trim());
      return localStorage.getItem(PIN_KEY);
    }
    return null;
  };
  window.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    const isApi = url.startsWith('/api') || url.startsWith('./api');
    if (!isApi) return orig(input, init);
    const pin = localStorage.getItem(PIN_KEY) || '';
    const headers = new Headers(init && init.headers ? init.headers : (input && input.headers) || undefined);
    if (pin) headers.set('X-QT-Pin', pin);
    const res = await orig(input, { ...init, headers });
    if (res.status === 401) {
      let needPin = false;
      try {
        const j = await res.clone().json();
        needPin = j && j.code === 'PIN_REQUIRED';
      } catch { /* ignore */ }
      if (needPin) {
        const entered = window.qtAskPin();
        if (entered) {
          const headers2 = new Headers(init && init.headers ? init.headers : undefined);
          headers2.set('X-QT-Pin', entered);
          return orig(input, { ...init, headers: headers2 });
        }
      }
    }
    return res;
  };
})();

const L = window.LightweightCharts;
const { ColorType, CrosshairMode, LineStyle } = L;

/* ==========================================================================
   常量
   ========================================================================== */

const UP = '#f6465d';
const DOWN = '#0ecb81';
const GOLD = '#f7b500';
const ICE = '#4c94ff';
const VIOLET = '#b07cff';
const CYAN = '#2bd6d6';

const BAR_META = {
  '1m': { label: '1分', long: '1 分钟', intraday: true },
  '5m': { label: '5分', long: '5 分钟', intraday: true },
  '15m': { label: '15分', long: '15 分钟', intraday: true },
  '1H': { label: '1时', long: '1 小时', intraday: true },
  '4H': { label: '4时', long: '4 小时', intraday: true },
  '1D': { label: '日线', long: '日线', intraday: false },
  '1W': { label: '周线', long: '周线', intraday: false }
};
const TAB_ORDER = ['swap', 'stocks', 'crypto', 'custom'];
const PANE_ORDER = ['ai', 'book', 'quant', 'account'];
const INDICATORS = ['macd', 'rsi', 'kdj', 'atr'];
const DEFAULT_QUESTION = '实时研判当前标的：第一行先给【方向】做多/做空/观望、【置信度】、【风险】低/中/高；然后直接列出——上方目标（涨到哪里会受阻）、下方目标（跌到哪里有支撑）、震荡区间、做多还是做空的操作建议（入场/止损/目标）、失效条件。简短直接给数字，别写长篇大论。';
const SCAN_QUESTION = '全市场永续扫描：扫描全部 USDT 永续合约，从候选池里选出估计胜率最高的前三个机会（做多或做空不限）';
const LS_UI = 'qingtian_ui_v2';
const LS_ALERTS = 'qingtian_alerts_v1';
const LS_CUSTOM = 'qingtian_watch_v1';
const LS_CHAT = 'qingtian_chat_v1';
const LS_AUTOTRADE = 'qingtian_autotrade_v1';
const LS_AUTOSCAN = 'qingtian_autoscan_v1';
const INST_RE = /^[A-Z0-9]{2,16}-[A-Z0-9]{2,10}(?:-SWAP)?$/;

const AI_PRESETS = [
  { id: 'deepseek', name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  { id: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  { id: 'qwen', name: '通义千问', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
  { id: 'kimi', name: 'Kimi', baseUrl: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k' },
  { id: 'zhipu', name: 'GLM-4.7-Flash', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4.7-flash' },
  { id: 'zhipu45', name: 'GLM-4.5-Flash', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4.5-flash' },
  { id: 'zhipu4', name: 'GLM-4-Flash', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash-250414' },
  { id: 'siliconflow', name: '硅基流动', baseUrl: 'https://api.siliconflow.cn/v1', model: 'deepseek-ai/DeepSeek-V3' }
];

const AUTO_REFRESH_OPTIONS = [1000, 3000, 5000, 10000, 0];

const ICON = {
  star: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 3.6l2.6 5.3 5.8.85-4.2 4.1 1 5.75L12 16.9l-5.2 2.7 1-5.75-4.2-4.1 5.8-.85L12 3.6z"/></svg>',
  starFill: '<svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round"><path d="M12 3.2l2.8 5.6 6.2.9-4.5 4.4 1.06 6.2L12 17.4l-5.56 2.9L7.5 14.1 3 9.7l6.2-.9L12 3.2z"/></svg>',
  speak: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9.5h3l4.5-4v13l-4.5-4H4z"/><path d="M15.5 9a4.2 4.2 0 0 1 0 6"/><path d="M18 6.5a7.6 7.6 0 0 1 0 11"/></svg>',
  copy: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2.5"/><path d="M5 15V6.5A2.5 2.5 0 0 1 7.5 4H15"/></svg>',
  refresh: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 0 0-14.3-4.9L4 8"/><path d="M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.3 4.9L20 16"/><path d="M20 20v-4h-4"/></svg>',
  wallet: '<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8.5A2.5 2.5 0 0 1 6.5 6H18a2 2 0 0 1 2 2v9.5a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5v-9z"/><path d="M4 9.5h13.5A1.5 1.5 0 0 1 19 11v2.5a1.5 1.5 0 0 1-1.5 1.5H4"/><circle cx="15.5" cy="12.2" r=".9" fill="currentColor" stroke="none"/></svg>',
  send: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5"/><path d="M6 11l6-6 6 6"/></svg>',
  stop: '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2.5"/></svg>',
  arrowUp: '<span style="font-family:var(--font-num);font-weight:700">↗</span>',
  arrowDown: '<span style="font-family:var(--font-num);font-weight:700">↘</span>',
  dash: '<span style="font-family:var(--font-num);font-weight:700">◆</span>'
};

/* ==========================================================================
   基础工具
   ========================================================================== */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition || null;

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function isValidInst(v) {
  return typeof v === 'string' && INST_RE.test(v);
}

function digitsFor(ref) {
  const v = Math.abs(Number(ref) || 0);
  if (v >= 10) return 2;
  if (v >= 1) return 4;
  if (v >= 0.01) return 6;
  return 8;
}

function fmtPrice(v, ref) {
  if (v == null || !Number.isFinite(Number(v))) return '—';
  const n = Number(v);
  const d = digitsFor(ref ?? n);
  let s = n.toFixed(d).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
  let [ip, fp = ''] = s.split('.');
  if (fp.length < 2) fp = fp.padEnd(2, '0');
  ip = ip.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${ip}.${fp}`;
}

function trimZeros(s) {
  return s.indexOf('.') >= 0 ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
}

function fmtNum(v, digits = 2) {
  if (v == null || !Number.isFinite(Number(v))) return '—';
  return trimZeros(Number(v).toFixed(digits));
}

function fmtOsc(v) {
  if (v == null || !Number.isFinite(Number(v))) return '—';
  const n = Number(v);
  if (n === 0) return '0.00';
  const a = Math.abs(n);
  const d = a >= 100 ? 2 : a >= 1 ? 3 : 5;
  return trimZeros(n.toFixed(d));
}

function fmtPct(v, digits = 2) {
  if (v == null || !Number.isFinite(Number(v))) return '—';
  const n = Number(v);
  return `${n > 0 ? '+' : ''}${n.toFixed(digits)}%`;
}

function fmtCompact(v, digits = 2) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  const a = Math.abs(n);
  if (a >= 1e8) return `${trimZeros((n / 1e8).toFixed(digits))}亿`;
  if (a >= 1e4) return `${trimZeros((n / 1e4).toFixed(digits))}万`;
  if (a >= 1000) return n.toLocaleString('en-US', { maximumFractionDigits: 0 });
  if (a >= 1) return n.toFixed(digits);
  if (a === 0) return '0';
  return Number(n.toPrecision(3)).toString();
}

function fmtSize(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  const a = Math.abs(n);
  if (a >= 1000) return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (a >= 1) return trimZeros(n.toFixed(3));
  if (a === 0) return '0';
  return Number(n.toPrecision(4)).toString();
}

function fmtUsd(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '$ —';
  return `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtSigned(n) {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  const v = Number(n);
  return `${v > 0 ? '+' : ''}${v}`;
}

function pctClass(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n === 0) return 'flat';
  return n > 0 ? 'up' : 'down';
}

function bjIso(ts) {
  return new Date(Number(ts) + 8 * 3600 * 1000).toISOString();
}

function fmtTime(ts, pattern = 'clock') {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return '—';
  const iso = bjIso(n);
  if (pattern === 'clock') return iso.slice(11, 19);
  if (pattern === 'short') return `${iso.slice(5, 10)} ${iso.slice(11, 16)}`;
  return `${iso.slice(0, 10)} ${iso.slice(11, 19)}`;
}

// 本地时间（按用户电脑所在时区），AI 分析时间直接用这个
function fmtLocalTime(ts, pattern = 'clock') {
  const d = new Date(Number(ts));
  if (!Number.isFinite(d.getTime())) return '—';
  const p = (n) => String(n).padStart(2, '0');
  const date = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  const clock = `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  if (pattern === 'clock') return clock;
  if (pattern === 'short') return `${date.slice(5)} ${clock.slice(0, 5)}`;
  return `${date} ${clock}`;
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function hexToRgba(hex, alpha) {
  const h = String(hex).replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = parseInt(full, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

function glyphFor(meta) {
  const special = { BTC: '₿', ETH: 'Ξ', XAUT: 'Au' };
  if (meta.kind === 'crypto' || meta.kind === 'commodity') return special[meta.base] || meta.ticker.slice(0, 1);
  return meta.ticker.slice(0, 1);
}

function coinHtml(meta, extra = '') {
  return `<span class="coin${extra ? ` ${extra}` : ''}" style="--a:${meta.colorA};--b:${meta.colorB}"><span class="coin__glyph">${escapeHtml(glyphFor(meta))}</span><img src="${escapeHtml(meta.icon || '')}" alt="" loading="lazy" onerror="this.remove()"></span>`;
}

function glyphForCcy(ccy) {
  const special = { BTC: '₿', ETH: 'Ξ', USDT: '₮', USDC: '$', XAUT: 'Au' };
  return special[ccy] || String(ccy).slice(0, 1);
}

function ccyName(ccy) {
  const map = {
    USDT: '泰达币', USDC: 'USD Coin', BTC: '比特币', ETH: '以太坊', SOL: 'Solana', XRP: '瑞波币', DOGE: '狗狗币',
    OKB: 'OKB', BNB: 'BNB', XAUT: '黄金代币', USD: '美元', EUR: '欧元'
  };
  return map[ccy] || '';
}

function toChartTime(ts) {
  return Math.floor(Number(ts) / 1000);
}

function barLabel(bar) {
  return (BAR_META[bar] || { long: bar }).long;
}

function makeReactor(soft = false) {
  return `<div class="reactor${soft ? ' is-soft' : ''}"><img src="/assets/qingtian.jpg" alt="情天"></div>`;
}

function toast(message, type = 'info', ms = 3600) {
  const stack = $('#toastStack');
  if (!stack) return;
  const el = document.createElement('div');
  el.className = `toast toast--${type}`;
  const ico = type === 'success' ? '✓' : type === 'error' ? '!' : 'i';
  el.innerHTML = `<span class="toast__ico">${ico}</span><span>${escapeHtml(message)}</span>`;
  stack.appendChild(el);
  while (stack.children.length > 4) stack.firstElementChild.remove();
  setTimeout(() => {
    el.classList.add('is-leaving');
    setTimeout(() => el.remove(), 260);
  }, ms);
}

/* ==========================================================================
   状态与本地偏好
   ========================================================================== */

function defaultSettings() {
  return {
    okx: { configured: false, apiKeyMasked: '', secretKeyMasked: '', passphraseMasked: '', demo: false },
    ai: { configured: false, baseUrl: AI_PRESETS[0].baseUrl, model: AI_PRESETS[0].model, temperature: 0.4, thinking: false, apiKeyMasked: '' },
    configPath: 'data/config.json'
  };
}

const state = {
  instId: 'BTC-USDT-SWAP',
  bar: '1H',
  tab: 'swap',
  pane: 'ai',
  aiWide: true,
  readPaper: false,
  wallOn: true,
  wallOpacity: 55,
  custom: [],
  overlay: { ma: true, boll: false, vol: true },
  indicator: 'macd',
  settings: defaultSettings(),
  meta: null,
  ticker: null,
  candles: [],
  analytics: null,
  contract: null,
  depth: { asks: [], bids: [], ts: 0 },
  trades: [],
  timeToIndex: new Map(),
  loading: false,
  snapshotLoaded: false,
  snapshotReqId: 0,
  chartError: null,
  chart: null,
  candleSeries: null,
  volumeSeries: null,
  maSeries: {},
  bollSeries: {},
  hoverIndex: null,
  indCtx: null,
  resizeRaf: 0,
  priceFlashTimer: 0,
  bookRaf: 0,
  bookDirty: false,
  pendingTradeIds: [],
  tradesDirty: false,
  lastWsErrToast: 0,
  ws: null,
  wsStatus: 'connecting',
  autoRefreshMs: 1000,
  lastFallbackAt: 0,
  watchRaf: 0,
  watchPending: null,
  alerts: [],
  alertDir: 'above',
  alertOpen: false,
  wsRetry: 0,
  wsReconnectTimer: null,
  wsPingTimer: null,
  wsEverConnected: false,
  watchCache: new Map(),
  overviewTimer: null,
  overviewWatchIds: [],
  watchReqId: 0,
  watchLoadedOnce: false,
  ai: {
    streaming: false,
    content: '',
    error: null,
    question: '',
    model: '',
    history: [],
    controller: null,
    runId: 0,
    autoEnabled: false,
    autoTimer: null,
    lastRunAt: null,
    stopped: false,
    meta: null,
    reasoning: '',
    renderRaf: 0,
    copyText: '',
    verdict: null,
    statusText: '',
    source: 'user',
    mode: 'analyze',
    scan: null,
    scanTop: [],
    scanExtra: [],
    scanSig: '',
    startedAt: 0,
    pendingQuestion: null
  },
  search: { items: [], index: -1, reqId: 0, open: false, debounce: null, q: '' },
  account: { loading: false, loaded: false, data: null, error: null, at: 0 },
  modalOpen: false,
  chat: {
    open: false,
    msgs: [],
    streaming: false,
    controller: null,
    model: '',
    renderTimer: 0,
    clearArm: 0,
    voice: { listening: false, recog: null }
  },
  autoTrade: { enabled: true, running: false, lastSig: '', lastTs: 0 },
  scanAuto: { enabled: true, timer: null, firing: false },
  guardian: { data: null, loadedAt: 0 },
  voice: {
    listening: false,
    ending: false,
    action: 'keep',
    recog: null,
    base: '',
    finalText: '',
    interim: '',
    restarts: 0,
    stopTimer: 0,
    speaking: false,
    speakLeft: 0,
    speakTimer: 0
  }
};

function loadPrefs() {
  try {
    const raw = JSON.parse(localStorage.getItem(LS_UI) || '{}') || {};
    if (isValidInst(String(raw.instId || '').toUpperCase())) state.instId = String(raw.instId).toUpperCase();
    if (BAR_META[raw.bar]) state.bar = raw.bar;
    if (TAB_ORDER.includes(raw.tab)) state.tab = raw.tab;
    if (raw.overlay && typeof raw.overlay === 'object') {
      for (const k of ['ma', 'boll', 'vol']) {
        if (typeof raw.overlay[k] === 'boolean') state.overlay[k] = raw.overlay[k];
      }
    }
    if (INDICATORS.includes(raw.indicator)) state.indicator = raw.indicator;
    if (AUTO_REFRESH_OPTIONS.includes(raw.autoRefreshMs)) state.autoRefreshMs = raw.autoRefreshMs;
    if (typeof raw.aiWide === 'boolean') state.aiWide = raw.aiWide;
    if (raw.readPaper === true) state.readPaper = true;
    if (raw.wallOn === false) state.wallOn = false;
    if (typeof raw.wallOpacity === 'number' && Number.isFinite(raw.wallOpacity)) {
      state.wallOpacity = Math.max(0, Math.min(100, Math.round(raw.wallOpacity)));
    }
    state.ai.autoEnabled = Boolean(raw.autoAnalyze);
  } catch {
    // 忽略损坏的本地配置
  }
  try {
    const arr = JSON.parse(localStorage.getItem(LS_CUSTOM) || '[]');
    if (Array.isArray(arr)) {
      const seen = new Set();
      state.custom = arr.map((x) => String(x).toUpperCase()).filter((x) => {
        if (!isValidInst(x) || seen.has(x)) return false;
        seen.add(x);
        return true;
      }).slice(0, 30);
    }
  } catch {
    state.custom = [];
  }
  try {
    const rawAlerts = JSON.parse(localStorage.getItem(LS_ALERTS) || '[]');
    if (Array.isArray(rawAlerts)) {
      const seen = new Set();
      state.alerts = rawAlerts.map((a) => {
        if (!a || typeof a !== 'object') return null;
        const instId = String(a.instId || '').toUpperCase();
        const dir = a.dir === 'below' ? 'below' : 'above';
        const price = Number(a.price);
        if (!isValidInst(instId) || !Number.isFinite(price) || price <= 0) return null;
        const id = String(a.id || `${instId}-${dir}-${price}`);
        if (seen.has(id)) return null;
        seen.add(id);
        return { id, instId, dir, price, createdAt: Number(a.createdAt) || Date.now() };
      }).filter(Boolean).slice(0, 40);
    }
  } catch {
    state.alerts = [];
  }
}

function persistUi() {
  try {
    localStorage.setItem(LS_UI, JSON.stringify({
      instId: state.instId,
      bar: state.bar,
      tab: state.tab,
      overlay: state.overlay,
      indicator: state.indicator,
      autoRefreshMs: state.autoRefreshMs,
      aiWide: state.aiWide,
      readPaper: Boolean(state.readPaper),
      wallOn: state.wallOn !== false,
      wallOpacity: state.wallOpacity,
      autoAnalyze: state.ai.autoEnabled
    }));
  } catch {
    // 忽略存储失败
  }
}

function persistCustom() {
  try {
    localStorage.setItem(LS_CUSTOM, JSON.stringify(state.custom));
  } catch {
    // 忽略存储失败
  }
}

function tabIds(tab) {
  if (tab === 'swap') return DEFAULT_SWAP_WATCH.slice();
  if (tab === 'stocks') return DEFAULT_STOCK_WATCH.slice();
  if (tab === 'crypto') return DEFAULT_CRYPTO_WATCH.slice();
  return state.custom.slice();
}

function isAiReady() {
  return Boolean(state.settings?.ai?.configured);
}

function isOkxReady() {
  return Boolean(state.settings?.okx?.configured);
}

/* ==========================================================================
   行情数据规范化
   ========================================================================== */

function normalizeWsTicker(d) {
  const last = Number(d.last) || 0;
  const open = Number(d.open24h) || 0;
  return {
    instId: d.instId,
    last,
    open24h: open,
    high24h: Number(d.high24h) || 0,
    low24h: Number(d.low24h) || 0,
    bidPx: Number(d.bidPx) || 0,
    bidSz: Number(d.bidSz) || 0,
    askPx: Number(d.askPx) || 0,
    askSz: Number(d.askSz) || 0,
    vol24h: Number(d.vol24h) || 0,
    volCcy24h: Number(d.volCcy24h) || 0,
    change24h: last - open,
    changePct24h: open > 0 ? ((last - open) / open) * 100 : 0,
    ts: Number(d.ts) || Date.now()
  };
}

function parseCandleRow(r) {
  if (!Array.isArray(r) || r.length < 6) return null;
  const c = {
    ts: Number(r[0]) || 0,
    open: Number(r[1]) || 0,
    high: Number(r[2]) || 0,
    low: Number(r[3]) || 0,
    close: Number(r[4]) || 0,
    vol: Number(r[5]) || 0,
    volQuote: Number(r[7] ?? r[6]) || 0,
    confirm: r[8] === undefined ? '1' : String(r[8])
  };
  if (!c.ts || c.close <= 0) return null;
  return c;
}

function normalizeWsTrade(t) {
  return {
    tradeId: String(t.tradeId ?? ''),
    px: Number(t.px) || 0,
    sz: Number(t.sz) || 0,
    side: t.side === 'sell' ? 'sell' : 'buy',
    ts: Number(t.ts) || Date.now()
  };
}

/* ==========================================================================
   Markdown 渲染（先转义，再生成安全 HTML）
   ========================================================================== */

function inlineMd(text) {
  let t = escapeHtml(text);
  t = t.replace(/`([^`]+)`/g, '<code>$1</code>');
  t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  t = t.replace(/__([^_]+)__/g, '<strong>$1</strong>');
  t = t.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  return t;
}

function renderMarkdown(md) {
  const src = String(md || '').replace(/\r\n?/g, '\n').replace(/\u0000/g, '');
  const lines = src.split('\n');
  let html = '';
  let i = 0;
  let h2Count = 0;

  const isTableSep = (l) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(String(l).trim());
  const splitRow = (l) => String(l).trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((s) => s.trim());

  while (i < lines.length) {
    const raw = lines[i];
    const line = raw.trim();
    if (!line) {
      i++;
      continue;
    }

    if (/^```/.test(line)) {
      i++;
      const buf = [];
      while (i < lines.length && !/^```/.test(lines[i].trim())) {
        buf.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      html += `<pre class="md-code"><code>${escapeHtml(buf.join('\n'))}</code></pre>`;
      continue;
    }

    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) {
      const level = h[1].length;
      if (level <= 2) {
        h2Count++;
        html += `<h2><span class="md-idx">${String(h2Count).padStart(2, '0')}</span>${inlineMd(h[2])}</h2>`;
      } else {
        html += `<h3>${inlineMd(h[2])}</h3>`;
      }
      i++;
      continue;
    }

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line)) {
      html += '<hr>';
      i++;
      continue;
    }

    if (line.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      const head = splitRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        rows.push(splitRow(lines[i]));
        i++;
      }
      html += `<div class="md-table-wrap"><table><thead><tr>${head.map((c) => `<th>${inlineMd(c)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${head.map((_, ci) => `<td>${inlineMd(r[ci] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
      continue;
    }

    if (/^>\s?/.test(line)) {
      const buf = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        buf.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      html += `<blockquote>${inlineMd(buf.join(' '))}</blockquote>`;
      continue;
    }

    if (/^([-*+•]|\d+[.)、])\s+/.test(line)) {
      const ordered = /^\d+[.)、]\s+/.test(line);
      const items = [];
      while (i < lines.length) {
        const m = lines[i].trim().match(/^([-*+•]|\d+[.)、])\s+(.*)$/);
        if (!m) break;
        items.push(m[2]);
        i++;
      }
      html += ordered ? `<ol>${items.map((t) => `<li>${inlineMd(t)}</li>`).join('')}</ol>` : `<ul>${items.map((t) => `<li>${inlineMd(t)}</li>`).join('')}</ul>`;
      continue;
    }

    const buf = [line];
    i++;
    while (i < lines.length) {
      const l = lines[i].trim();
      if (!l || /^(#{1,4}\s|```|>\s?|([-*+•]|\d+[.)、])\s+)/.test(l) || /^(-{3,}|\*{3,}|_{3,})$/.test(l)) break;
      if (l.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) break;
      buf.push(l);
      i++;
    }
    html += `<p>${inlineMd(buf.join(' '))}</p>`;
  }

  return html;
}

/* ==========================================================================
   图表初始化与绘制
   ========================================================================== */

function initChart() {
  const container = $('#mainChart');
  const rect = container.getBoundingClientRect();
  const chart = L.createChart(container, {
    width: Math.max(200, rect.width),
    height: Math.max(260, rect.height),
    layout: {
      background: { type: ColorType.Solid, color: 'transparent' },
      textColor: '#6f7885',
      fontFamily: '"OKX Sans", "Segoe UI", "Microsoft YaHei", sans-serif',
      fontSize: 11,
      attributionLogo: false
    },
    grid: {
      vertLines: { color: 'rgba(255,255,255,0.032)' },
      horzLines: { color: 'rgba(255,255,255,0.042)' }
    },
    crosshair: {
      mode: CrosshairMode.Normal,
      vertLine: { color: 'rgba(140,150,165,0.34)', width: 1, style: LineStyle.Dashed, labelBackgroundColor: '#262a33' },
      horzLine: { color: 'rgba(140,150,165,0.28)', width: 1, style: LineStyle.Dashed, labelBackgroundColor: '#262a33' }
    },
    rightPriceScale: {
      borderColor: 'rgba(255,255,255,0.06)',
      entireTextOnly: true
    },
    timeScale: {
      borderColor: 'rgba(255,255,255,0.06)',
      timeVisible: true,
      secondsVisible: false,
      rightOffset: 6,
      barSpacing: 8,
      minBarSpacing: 1.2,
      lockVisibleTimeRangeOnResize: true
    },
    handleScale: { mouseWheel: true, pinch: true, axisPressedMouseMove: true },
    handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
    localization: {
      locale: 'zh-CN',
      priceFormatter: (p) => fmtPrice(p, state.ticker?.last ?? p)
    }
  });
  state.chart = chart;

  state.candleSeries = chart.addCandlestickSeries({
    upColor: UP,
    downColor: DOWN,
    wickUpColor: UP,
    wickDownColor: DOWN,
    borderVisible: false,
    priceLineVisible: true,
    priceLineColor: 'rgba(160,170,185,0.42)',
    priceLineStyle: LineStyle.Dotted,
    lastValueVisible: true
  });
  state.candleSeries.priceScale().applyOptions({ scaleMargins: { top: 0.105, bottom: 0.25 } });

  state.volumeSeries = chart.addHistogramSeries({
    priceScaleId: 'volume',
    priceFormat: { type: 'volume' },
    priceLineVisible: false,
    lastValueVisible: false
  });
  chart.priceScale('volume').applyOptions({ scaleMargins: { top: 0.82, bottom: 0.02 }, borderVisible: false });

  const maColors = { 5: GOLD, 10: ICE, 20: VIOLET, 60: CYAN };
  for (const k of [5, 10, 20, 60]) {
    state.maSeries[k] = chart.addLineSeries({
      color: maColors[k],
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
      crosshairMarkerRadius: 0
    });
  }

  state.bollSeries.upper = chart.addLineSeries({ color: 'rgba(76,148,255,0.55)', lineWidth: 1, lineStyle: LineStyle.Dashed, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, crosshairMarkerRadius: 0 });
  state.bollSeries.mid = chart.addLineSeries({ color: 'rgba(170,180,196,0.45)', lineWidth: 1, lineStyle: LineStyle.Dotted, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, crosshairMarkerRadius: 0 });
  state.bollSeries.lower = chart.addLineSeries({ color: 'rgba(76,148,255,0.55)', lineWidth: 1, lineStyle: LineStyle.Dashed, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, crosshairMarkerRadius: 0 });

  chart.subscribeCrosshairMove((param) => {
    let idx = null;
    if (param && param.time && param.point && param.point.x >= 0 && param.point.y >= 0) {
      const found = state.timeToIndex.get(param.time);
      if (found != null) idx = found;
    }
    state.hoverIndex = idx;
    const targetIdx = idx == null ? state.candles.length - 1 : idx;
    updateLegend(targetIdx);
    scheduleIndicatorDraw();
  });

  chart.timeScale().subscribeVisibleLogicalRangeChange(() => {
    scheduleIndicatorDraw();
  });

  const ro = new ResizeObserver(() => {
    cancelAnimationFrame(state.resizeRaf);
    state.resizeRaf = requestAnimationFrame(() => {
      if (!state.chart) return;
      const r = container.getBoundingClientRect();
      const w = Math.floor(r.width);
      const h = Math.floor(r.height);
      if (w > 0 && h > 0) state.chart.applyOptions({ width: w, height: h });
      resizeIndicatorCanvas();
      drawHeroSpark();
      scheduleIndicatorDraw();
    });
  });
  ro.observe(container);

  initIndicatorCanvas();
}

function initIndicatorCanvas() {
  const stage = $('#indicatorStage');
  resizeIndicatorCanvas();
  const ro = new ResizeObserver(() => {
    resizeIndicatorCanvas();
    scheduleIndicatorDraw();
  });
  ro.observe(stage);
}

function resizeIndicatorCanvas() {
  const stage = $('#indicatorStage');
  const canvas = $('#indicatorCanvas');
  const w = Math.max(10, stage.clientWidth);
  const h = Math.max(10, stage.clientHeight);
  const dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  state.indCtx = { ctx: canvas.getContext('2d'), w, h, dpr };
}

function rebuildTimeIndex() {
  const map = new Map();
  for (let i = 0; i < state.candles.length; i++) map.set(toChartTime(state.candles[i].ts), i);
  state.timeToIndex = map;
}

function lineDataFrom(arr) {
  const out = [];
  if (!arr) return out;
  const len = Math.min(arr.length, state.candles.length);
  for (let i = 0; i < len; i++) {
    const v = arr[i];
    if (v != null && Number.isFinite(Number(v))) {
      out.push({ time: toChartTime(state.candles[i].ts), value: Number(v) });
    }
  }
  return out;
}

function volumeDataFrom(candles) {
  return candles.map((c) => ({
    time: toChartTime(c.ts),
    value: c.volQuote,
    color: c.close >= c.open ? 'rgba(246,70,93,0.5)' : 'rgba(14,203,129,0.45)'
  }));
}

function setOverlaySeriesData() {
  const a = state.analytics;
  if (!a || !state.chart) return;
  const maOn = state.overlay.ma;
  const bollOn = state.overlay.boll;
  for (const k of [5, 10, 20, 60]) {
    state.maSeries[k].setData(maOn ? lineDataFrom(a.series.ma[k]) : []);
  }
  state.bollSeries.upper.setData(bollOn ? lineDataFrom(a.series.boll.upper) : []);
  state.bollSeries.mid.setData(bollOn ? lineDataFrom(a.series.boll.mid) : []);
  state.bollSeries.lower.setData(bollOn ? lineDataFrom(a.series.boll.lower) : []);
  state.volumeSeries.setData(state.overlay.vol ? volumeDataFrom(state.candles) : []);
}

function applyVisibleRange() {
  if (!state.chart || !state.candles.length) return;
  const n = state.candles.length;
  if (n > 135) state.chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, n - 112), to: n - 1 });
  else state.chart.timeScale().fitContent();
}

function applyChartData({ fit = false } = {}) {
  if (!state.chart || !state.candles.length || !state.analytics) return;
  const c = state.candles;
  state.candleSeries.setData(c.map((x) => ({ time: toChartTime(x.ts), open: x.open, high: x.high, low: x.low, close: x.close })));
  setOverlaySeriesData();
  state.chart.applyOptions({
    localization: {
      locale: 'zh-CN',
      priceFormatter: (p) => fmtPrice(p, state.ticker?.last ?? p)
    }
  });
  state.chart.timeScale().applyOptions({ timeVisible: Boolean(BAR_META[state.bar]?.intraday), secondsVisible: false });
  const lastIdx = c.length - 1;
  updateLegend(lastIdx);
  if (fit) {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        applyVisibleRange();
        drawIndicator();
      });
    });
  } else {
    scheduleIndicatorDraw();
  }
}

function resetChartView() {
  if (!state.chart || !state.candles.length) return;
  applyVisibleRange();
  scheduleIndicatorDraw();
}

/* ---------- 图例 ---------- */

function updateLegend(index) {
  const legend = $('#chartLegend');
  const a = state.analytics;
  if (!legend) return;
  if (!a || !state.candles.length) {
    legend.innerHTML = '';
    return;
  }
  const idx = clamp(index == null ? state.candles.length - 1 : index, 0, state.candles.length - 1);
  const c = state.candles[idx];
  const ref = state.ticker?.last ?? c.close;
  const dirColor = c.close >= c.open ? UP : DOWN;
  let html = `<span class="legend-ohlc"><span><i>开</i><b style="color:${dirColor}">${fmtPrice(c.open, ref)}</b></span><span><i>高</i><b style="color:${dirColor}">${fmtPrice(c.high, ref)}</b></span><span><i>低</i><b style="color:${dirColor}">${fmtPrice(c.low, ref)}</b></span><span><i>收</i><b style="color:${dirColor}">${fmtPrice(c.close, ref)}</b></span><span><i>额</i><b>${fmtCompact(c.volQuote)}</b></span></span>`;
  const item = (label, val, color) => `<span class="legend-item"><i class="legend-dot" style="--c:${color}"></i>${label} <b>${val}</b></span>`;
  if (state.overlay.ma) {
    for (const k of [5, 10, 20, 60]) {
      const v = a.series.ma[k]?.[idx];
      if (v != null) html += item(`MA${k}`, fmtPrice(v, ref), { 5: GOLD, 10: ICE, 20: VIOLET, 60: CYAN }[k]);
    }
  }
  if (state.overlay.boll) {
    const up = a.series.boll.upper?.[idx];
    const mid = a.series.boll.mid?.[idx];
    const lo = a.series.boll.lower?.[idx];
    if (up != null) html += item('BOLL', `${fmtPrice(up, ref)} / ${fmtPrice(mid, ref)} / ${fmtPrice(lo, ref)}`, '#4c94ff');
  }
  legend.innerHTML = html;
}

/* ---------- 副图指标画布 ---------- */

function scheduleIndicatorDraw() {
  if (state.indRaf) return;
  state.indRaf = requestAnimationFrame(() => {
    state.indRaf = 0;
    drawIndicator();
  });
}

function indicatorValues(indicator, a, idx) {
  const s = a.series;
  if (indicator === 'macd') {
    return [
      { k: 'DIF', v: fmtOsc(s.macd.dif[idx]), c: GOLD },
      { k: 'DEA', v: fmtOsc(s.macd.dea[idx]), c: ICE },
      { k: 'MACD', v: fmtOsc(s.macd.hist[idx]), c: VIOLET }
    ];
  }
  if (indicator === 'rsi') {
    return [
      { k: 'RSI6', v: fmtNum(s.rsi[6][idx], 2), c: GOLD },
      { k: 'RSI12', v: fmtNum(s.rsi[12][idx], 2), c: ICE },
      { k: 'RSI24', v: fmtNum(s.rsi[24][idx], 2), c: VIOLET }
    ];
  }
  if (indicator === 'kdj') {
    return [
      { k: 'K', v: fmtNum(s.kdj.k[idx], 2), c: GOLD },
      { k: 'D', v: fmtNum(s.kdj.d[idx], 2), c: ICE },
      { k: 'J', v: fmtNum(s.kdj.j[idx], 2), c: VIOLET }
    ];
  }
  return [{ k: 'ATR(14)', v: fmtPrice(s.atr[idx], state.ticker?.last), c: ICE }];
}

function drawIndicator() {
  const ctxInfo = state.indCtx;
  const canvas = $('#indicatorCanvas');
  if (!ctxInfo || !canvas) return;
  const { ctx, w, h, dpr } = ctxInfo;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const a = state.analytics;
  const c = state.candles;
  const n = c.length;
  const hi = state.hoverIndex != null && state.hoverIndex >= 0 && state.hoverIndex < n ? state.hoverIndex : null;
  const readoutEl = $('#indReadout');

  if (!a || !n || !state.chart) {
    if (readoutEl) readoutEl.innerHTML = '';
    return;
  }

  const idxForReadout = hi == null ? n - 1 : hi;
  const valsReadout = indicatorValues(state.indicator, a, idxForReadout);
  if (readoutEl) {
    readoutEl.innerHTML = valsReadout.map((x) => `<span class="ind-val"><i style="--c:${x.c}"></i>${x.k} <b>${x.v}</b></span>`).join('');
  }

  const rightPad = Math.max(54, state.chart.priceScale('right').width() + 4);
  const plotL = 4;
  const plotR = w - rightPad - 6;
  const top = 10;
  const bottom = h - 10;
  const plotH = Math.max(20, bottom - top);
  if (plotR <= plotL + 20) return;

  const ts = state.chart.timeScale();
  const range = ts.getVisibleLogicalRange();
  let from = range ? Math.max(0, Math.floor(range.from) - 2) : 0;
  let to = range ? Math.min(n - 1, Math.ceil(range.to) + 2) : n - 1;
  if (to < from) {
    from = 0;
    to = n - 1;
  }

  const s = a.series;
  const ind = state.indicator;
  let min = 0;
  let max = 100;
  const scan = (arr) => {
    for (let i = from; i <= to; i++) {
      const v = arr?.[i];
      if (v != null && Number.isFinite(v)) {
        if (v < min) min = v;
        if (v > max) max = v;
      }
    }
  };

  if (ind === 'macd') {
    min = Infinity;
    max = -Infinity;
    scan(s.macd.dif);
    scan(s.macd.dea);
    scan(s.macd.hist);
    if (!Number.isFinite(min) || !Number.isFinite(max)) {
      min = -1;
      max = 1;
    }
    const span = Math.max(max - min, Math.abs(max), Math.abs(min), 1e-9);
    min -= span * 0.14;
    max += span * 0.14;
  } else if (ind === 'rsi') {
    min = 0;
    max = 100;
  } else if (ind === 'kdj') {
    min = 0;
    max = 100;
    scan(s.kdj.k);
    scan(s.kdj.d);
    scan(s.kdj.j);
    min = Math.min(min, 15);
    max = Math.max(max, 85);
    const pad = (max - min) * 0.06;
    min -= pad;
    max += pad;
  } else {
    min = Infinity;
    max = -Infinity;
    scan(s.atr);
    if (!Number.isFinite(min) || !Number.isFinite(max)) {
      min = 0;
      max = 1;
    }
    const span = Math.max(max - min, max * 0.05, 1e-9);
    min = Math.max(0, min - span * 0.35);
    max += span * 0.12;
  }
  if (max - min < 1e-12) {
    max += 1;
    min -= 1;
  }

  const yOf = (v) => top + ((max - v) / (max - min)) * plotH;
  const xOf = (i) => ts.timeToCoordinate(toChartTime(c[i].ts));

  ctx.font = '10px Bahnschrift, "Segoe UI", sans-serif';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  const gridLine = (val, label, color = 'rgba(255,255,255,0.07)', dashed = false) => {
    const y = yOf(val);
    if (y < top - 2 || y > bottom + 2) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    if (dashed) ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.moveTo(plotL, Math.round(y) + 0.5);
    ctx.lineTo(plotR + 4, Math.round(y) + 0.5);
    ctx.stroke();
    ctx.restore();
    ctx.fillStyle = '#5a626e';
    ctx.fillText(label, plotR + 9, y);
  };

  if (ind === 'rsi') {
    ctx.fillStyle = 'rgba(116,167,255,0.045)';
    ctx.fillRect(plotL, yOf(70), plotR - plotL + 4, Math.max(1, yOf(30) - yOf(70)));
    gridLine(70, '70', 'rgba(255,92,114,0.28)', true);
    gridLine(50, '50', 'rgba(255,255,255,0.07)', false);
    gridLine(30, '30', 'rgba(26,216,166,0.28)', true);
  } else if (ind === 'kdj') {
    gridLine(80, '80', 'rgba(255,92,114,0.24)', true);
    gridLine(50, '50', 'rgba(255,255,255,0.06)', false);
    gridLine(20, '20', 'rgba(26,216,166,0.24)', true);
  } else if (ind === 'macd') {
    gridLine(0, '0', 'rgba(255,255,255,0.12)', true);
    gridLine(max, fmtOsc(max), 'rgba(255,255,255,0.055)', false);
    gridLine(min, fmtOsc(min), 'rgba(255,255,255,0.055)', false);
  } else {
    gridLine(max, fmtPrice(max, state.ticker?.last), 'rgba(255,255,255,0.06)', false);
    const mid = (max + min) / 2;
    gridLine(mid, fmtPrice(mid, state.ticker?.last), 'rgba(255,255,255,0.055)', false);
    gridLine(min, fmtPrice(min, state.ticker?.last), 'rgba(255,255,255,0.06)', false);
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, plotR + 5, h);
  ctx.clip();

  const drawLine = (arr, color, width = 1.35) => {
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    let started = false;
    for (let i = from; i <= to; i++) {
      const v = arr?.[i];
      const x = xOf(i);
      if (v == null || x == null || !Number.isFinite(v)) {
        started = false;
        continue;
      }
      const y = yOf(v);
      if (!started) {
        ctx.moveTo(x, y);
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
    }
    ctx.stroke();
  };

  const dot = (arr, color, i) => {
    const v = arr?.[i];
    if (v == null || !Number.isFinite(v)) return;
    const x = xOf(i);
    if (x == null) return;
    ctx.beginPath();
    ctx.arc(x, yOf(v), 2.6, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = '#101115';
    ctx.stroke();
  };

  if (ind === 'macd') {
    const y0 = yOf(0);
    const sampleA = xOf(Math.max(from, Math.min(to, to - 1)));
    const sampleB = xOf(to);
    const spacing = sampleA != null && sampleB != null ? Math.abs(sampleB - sampleA) / Math.max(1, Math.min(to - from, 1)) : 6;
    const colSpacing = to > from ? Math.abs((sampleB ?? plotR) - (xOf(from) ?? plotL)) / (to - from) : 6;
    const bw = Math.max(1.4, Math.min(8, (Number.isFinite(colSpacing) ? colSpacing : 6) * 0.56));
    for (let i = from; i <= to; i++) {
      const v = s.macd.hist?.[i];
      const x = xOf(i);
      if (v == null || x == null || !Number.isFinite(v)) continue;
      const y = yOf(v);
      ctx.fillStyle = v >= 0 ? 'rgba(246,70,93,0.85)' : 'rgba(14,203,129,0.8)';
      ctx.fillRect(x - bw / 2, Math.min(y0, y), bw, Math.max(1, Math.abs(y - y0)));
    }
    drawLine(s.macd.dif, GOLD, 1.4);
    drawLine(s.macd.dea, ICE, 1.4);
    if (hi != null) {
      dot(s.macd.dif, GOLD, hi);
      dot(s.macd.dea, ICE, hi);
    }
  } else if (ind === 'rsi') {
    drawLine(s.rsi[6], GOLD, 1.4);
    drawLine(s.rsi[12], ICE, 1.25);
    drawLine(s.rsi[24], VIOLET, 1.25);
    if (hi != null) {
      dot(s.rsi[6], GOLD, hi);
      dot(s.rsi[12], ICE, hi);
      dot(s.rsi[24], VIOLET, hi);
    }
  } else if (ind === 'kdj') {
    drawLine(s.kdj.k, GOLD, 1.35);
    drawLine(s.kdj.d, ICE, 1.3);
    drawLine(s.kdj.j, VIOLET, 1.15);
    if (hi != null) {
      dot(s.kdj.k, GOLD, hi);
      dot(s.kdj.d, ICE, hi);
      dot(s.kdj.j, VIOLET, hi);
    }
  } else {
    // ATR 面积 + 曲线
    let started = false;
    let firstX = null;
    let lastX = null;
    ctx.beginPath();
    for (let i = from; i <= to; i++) {
      const v = s.atr?.[i];
      const x = xOf(i);
      if (v == null || x == null || !Number.isFinite(v)) continue;
      const y = yOf(v);
      if (!started) {
        ctx.moveTo(x, y);
        firstX = x;
        started = true;
      } else {
        ctx.lineTo(x, y);
      }
      lastX = x;
    }
    if (started && firstX != null && lastX != null) {
      ctx.lineTo(lastX, bottom);
      ctx.lineTo(firstX, bottom);
      ctx.closePath();
      const g = ctx.createLinearGradient(0, top, 0, bottom);
      g.addColorStop(0, 'rgba(76,148,255,0.2)');
      g.addColorStop(1, 'rgba(76,148,255,0)');
      ctx.fillStyle = g;
      ctx.fill();
    }
    drawLine(s.atr, ICE, 1.5);
    if (hi != null) dot(s.atr, ICE, hi);
  }

  if (hi != null) {
    const x = xOf(hi);
    if (x != null && x >= plotL - 2 && x <= plotR + 6) {
      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(x, 2);
      ctx.lineTo(x, h - 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  ctx.restore();
}

/* ---------- 迷你走势 ---------- */

function drawSparkline(canvas, closes, w = 76, h = 18, colorOverride = null) {
  if (!canvas) return;
  const dpr = 2;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  if (!Array.isArray(closes) || closes.length < 2) {
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(1, h / 2);
    ctx.lineTo(w - 1, h / 2);
    ctx.stroke();
    return;
  }
  const min = Math.min(...closes);
  const max = Math.max(...closes);
  const span = max - min;
  const padX = 1.5;
  const padY = 2.5;
  const xOf = (i) => padX + (i / (closes.length - 1)) * (w - padX * 2);
  const yOf = (v) => (span === 0 ? h / 2 : padY + ((max - v) / span) * (h - padY * 2));
  const color = colorOverride || (closes[closes.length - 1] >= closes[0] ? UP : DOWN);
  const fill = ctx.createLinearGradient(0, 0, 0, h);
  fill.addColorStop(0, hexToRgba(color, 0.18));
  fill.addColorStop(1, hexToRgba(color, 0));
  ctx.beginPath();
  closes.forEach((v, i) => {
    const x = xOf(i);
    const y = yOf(v);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.lineTo(xOf(closes.length - 1), h);
  ctx.lineTo(xOf(0), h);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.beginPath();
  closes.forEach((v, i) => {
    const x = xOf(i);
    const y = yOf(v);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.35;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(xOf(closes.length - 1), yOf(closes[closes.length - 1]), 1.8, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
}

function drawHeroSpark() {
  const canvas = $('#heroSpark');
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  const w = Math.round(rect.width) || 112;
  const h = 34;
  const closes = state.candles.slice(-24).map((c) => c.close);
  drawSparkline(canvas, closes, w, h, state.ticker && state.ticker.changePct24h < 0 ? DOWN : state.ticker && state.ticker.changePct24h > 0 ? UP : null);
}

/* ==========================================================================
   Hero 渲染
   ========================================================================== */

function clearHeroData() {
  const priceEl = $('#lastPrice');
  priceEl.textContent = '—';
  delete priceEl.dataset.value;
  priceEl.classList.remove('flash-up', 'flash-down');
  const pill = $('#chgPill');
  pill.className = 'chg-pill flat';
  pill.textContent = '—';
  $('#chgAbs').textContent = '—';
  $('#chgAbs').className = 'chg-abs';
  for (const id of ['#statHigh', '#statLow', '#statOpen', '#statVol', '#statVolCcy']) {
    const el = $(id);
    el.textContent = '—';
    el.removeAttribute('title');
  }
  drawSparkline($('#heroSpark'), [], 112, 34);
}

function applyMeta() {
  const meta = getMeta(state.instId);
  state.meta = meta;
  const logo = $('#assetLogo');
  if (logo) {
    logo.style.setProperty('--a', meta.colorA);
    logo.style.setProperty('--b', meta.colorB);
    logo.innerHTML = `<span class="coin__glyph">${escapeHtml(glyphFor(meta))}</span><img src="${escapeHtml(meta.icon || '')}" alt="" onerror="this.remove()">`;
  }
  $('#assetName').textContent = meta.name;
  $('#assetTicker').textContent = meta.ticker;
  $('#assetKind').textContent = meta.label;
  $('#assetInst').textContent = `${meta.instId} · ${meta.swap ? 'OKX 永续' : 'OKX 现货'}`;
  $('#assetSector').textContent = meta.sector;
  updateStarButton();
  updateAlertButton();
  renderContract();
  renderAiQuote(false);
}

function updateStarButton() {
  const btn = $('#btnStar');
  if (!btn) return;
  const on = state.custom.includes(state.instId);
  btn.innerHTML = on ? ICON.starFill : ICON.star;
  btn.classList.toggle('is-on', on);
  btn.title = on ? '移出自选' : '加入自选';
  btn.setAttribute('aria-label', on ? '移出自选' : '加入自选');
}

function renderContract() {
  const el = $('#contractStrip');
  if (!el) return;
  const c = state.contract;
  const meta = state.meta;
  const ref = state.ticker?.last ?? 0;
  if (!meta?.swap || !c) {
    el.hidden = true;
    el.innerHTML = '';
    return;
  }
  el.hidden = false;
  const fr = Number(c.fundingRate) || 0;
  const frPct = Number.isFinite(fr) ? (fr * 100).toFixed(4).replace(/\.?0+$/, '') || '0' : '—';
  const frCls = fr > 0 ? 'up' : fr < 0 ? 'down' : '';
  const next = c.nextFundingTime ? fmtTime(c.nextFundingTime, 'clock') : '—';
  const intervalH = Number(c.fundingIntervalH) > 0 ? Number(c.fundingIntervalH) : 8;
  const intervalLabel = Number.isInteger(intervalH) ? String(intervalH) : intervalH.toFixed(1);
  el.innerHTML = `
    <div class="cstat"><span>资金费率</span><b class="${frCls}">${fr > 0 ? '+' : ''}${frPct}%</b><small>每 ${intervalLabel} 小时结算一次</small></div>
    <div class="cstat"><span>下次结算</span><b class="cstat__count"><i id="fundingCountdown" data-ts="${Number(c.nextFundingTime) || 0}">${next}</i></b><small>${next} 北京时间</small></div>
    <div class="cstat"><span>标记价格</span><b>${fmtPrice(c.markPx || ref, ref)}</b><small>强平与资金费参考价</small></div>
    <div class="cstat"><span>持仓量</span><b>${fmtCompact(c.oi)} <em>张</em></b><small>≈ ${fmtCompact(c.oiUsd)} ${escapeHtml(meta.quote)} · ${fmtCompact(c.oiCcy)} ${escapeHtml(meta.base)}</small></div>
    <div class="cstat cstat--note"><span>合约类型</span><b>USDT 永续</b><small>${escapeHtml(meta.instId)} · 无到期日</small></div>`;
}

/* 当前标的的永续持仓（同一标的有多笔时取名义价值最大的一笔） */
function currentPosition() {
  const list = state.account?.data?.positions;
  if (!Array.isArray(list) || !state.instId) return null;
  const id = String(state.instId).toUpperCase();
  let best = null;
  for (const p of list) {
    if (!p || String(p.instId || '').toUpperCase() !== id) continue;
    if (!(Math.abs(Number(p.pos)) > 0)) continue;
    const score = Math.abs(Number(p.notionalUsd) || 0) || Math.abs(Number(p.pos));
    if (!best || score > best.score) best = { p, score };
  }
  return best ? best.p : null;
}

/* 浮动盈亏实时估算：以账户快照中的 upl 为基准，按当前最新价相对快照标记价的变化等比换算 */
function livePositionPnl(p) {
  const uplRaw = Number(p.upl) || 0;
  const ratioRaw = Number(p.uplRatio) || 0;
  const avg = Number(p.avgPx) || 0;
  const base = Number(p.markPx) || Number(p.last) || 0;
  const now = Number(state.ticker?.last) || 0;
  if (!(avg > 0) || !(base > 0) || !(now > 0)) return { upl: uplRaw, ratio: ratioRaw, live: false };
  const relBase = (base - avg) / avg;
  const relNow = (now - avg) / avg;
  // 快照标记价几乎等于开仓均价时（盈亏≈0）等比换算误差大，直接用账户原始值
  if (Math.abs(relBase) < 0.0004) return { upl: uplRaw, ratio: ratioRaw, live: false };
  const k = relNow / relBase;
  if (!Number.isFinite(k) || k < 0.05 || k > 20) return { upl: uplRaw, ratio: ratioRaw, live: false };
  return { upl: uplRaw * k, ratio: ratioRaw * k, live: true };
}

/* 实时价左侧：当前持仓的浮动盈亏 + 开仓均价（无持仓 / 未读取账户时给出对应状态） */
function renderAiQuotePos() {
  const el = $('#aiQuotePos');
  if (!el) return;
  const wrap = $('#aiQuotePosition');
  const pnlEl = $('#aiQuotePnl');
  if (!isOkxReady() || !state.account.loaded || !state.account.data) {
    if (wrap) wrap.hidden = true;
    el.hidden = true;
    el.innerHTML = '';
    el.dataset.sig = '';
    if (pnlEl) { pnlEl.hidden = true; pnlEl.innerHTML = ''; pnlEl.dataset.sig = ''; }
    return;
  }
  if (wrap) wrap.hidden = false;
  const p = currentPosition();
  const ref = Number(p?.markPx) || Number(p?.avgPx) || Number(state.ticker?.last) || 0;
  if (p) {
    const side = p.side === 'short' ? 'short' : 'long';
    const avg = Number(p.avgPx) || 0;
    const lev = String(p.lever || '').replace(/[^\d.]/g, '');
    const tag = `${side === 'short' ? '空' : '多'}${lev ? ` ${lev}x` : ''}`;
    const { upl, ratio, live } = livePositionPnl(p);
    const mode = p.mgnMode === 'isolated' ? '逐仓' : p.mgnMode === 'cross' ? '全仓' : '';
    const pnlCls = upl > 0 ? 'up' : upl < 0 ? 'down' : 'flat';
    const pnlTxt = `${upl >= 0 ? '+' : '-'}$${Math.abs(upl).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const pctAbs = Math.abs(ratio) * 100;
    const pctTxt = `${ratio >= 0 ? '+' : '-'}${pctAbs >= 100 ? pctAbs.toFixed(0) : pctAbs >= 1 ? pctAbs.toFixed(1) : pctAbs.toFixed(2)}%`;
    // —— 浮动盈亏块（位于开仓均价左侧）
    if (pnlEl) {
      const pnlSig = `pnl|${pnlCls}|${pnlTxt}|${pctTxt}`;
      if (pnlEl.dataset.sig !== pnlSig) {
        pnlEl.dataset.sig = pnlSig;
        pnlEl.className = `ai-quote__pnl has-pos is-${pnlCls}`;
        pnlEl.innerHTML = `<small>浮动盈亏</small><span class="ai-quote__pnl-line"><b>${pnlTxt}</b><i>${pctTxt}</i></span>`;
      }
      pnlEl.title = `浮动盈亏 ${pnlTxt}（保证金收益率 ${pctTxt}）${live ? ' · 按最新价实时估算，每 15 秒与 OKX 账户核对' : ' · 读取自 OKX 账户'}`;
      pnlEl.setAttribute('aria-label', `当前持仓浮动盈亏 ${pnlTxt}，${pctTxt}`);
      pnlEl.hidden = false;
    }
    // —— 开仓均价块
    const sig = `p|${side}|${avg}|${tag}|${p.pos}|${Number(p.upl) || 0}|${p.liqPx}|${p.mgnMode}`;
    if (el.dataset.sig !== sig) {
      el.dataset.sig = sig;
      el.classList.remove('is-empty');
      el.classList.add('has-pos');
      el.innerHTML = `<span class="ai-quote__side is-${side}">${escapeHtml(tag)}</span><span class="ai-quote__posnum"><small>开仓均价</small><b>${avg > 0 ? fmtPrice(avg, ref) : '—'}</b></span>`;
    }
    el.title = `持仓 ${fmtSize(Math.abs(Number(p.pos) || 0))} 张 · ${tag}${mode ? ` · ${mode}` : ''} · 浮动盈亏 ${pnlTxt}（${pctTxt}）${Number(p.liqPx) > 0 ? ` · 强平价 ${fmtPrice(p.liqPx, ref)}` : ''}`;
    el.setAttribute('aria-label', `当前持仓 ${tag}，开仓均价 ${fmtPrice(avg, ref)}`);
    el.hidden = false;
  } else {
    if (pnlEl) { pnlEl.hidden = true; pnlEl.innerHTML = ''; pnlEl.dataset.sig = ''; }
    if (el.dataset.sig !== 'none') {
      el.dataset.sig = 'none';
      el.classList.remove('has-pos');
      el.classList.add('is-empty');
      el.innerHTML = '<span class="ai-quote__posnone">无持仓</span>';
    }
    el.title = '当前标的没有持仓（读取自 OKX 账户）';
    el.setAttribute('aria-label', '当前标的无持仓');
    el.hidden = false;
  }
}

function renderAiQuote(flash = false) {
  const meta = state.meta;
  const t = state.ticker;
  const c = state.contract;
  const coin = $('#aiQuoteCoin');
  if (coin && meta && coin.dataset.inst !== meta.instId) {
    coin.dataset.inst = meta.instId;
    coin.innerHTML = coinHtml(meta);
  }
  const nameEl = $('#aiQuoteName');
  if (nameEl && meta) nameEl.innerHTML = `${escapeHtml(meta.ticker)} <em>${escapeHtml(meta.label)}</em>`;
  const instEl = $('#aiQuoteInst');
  if (instEl && meta) instEl.textContent = `${meta.name} · ${meta.instId}`;
  const priceEl = $('#aiQuotePrice');
  if (priceEl) {
    if (t) {
      const ref = t.last;
      const prevRaw = priceEl.dataset.value;
      const prev = prevRaw != null && prevRaw !== '' ? Number(prevRaw) : NaN;
      priceEl.textContent = fmtPrice(t.last, ref);
      priceEl.dataset.value = String(t.last);
      if (flash && Number.isFinite(prev) && Math.abs(t.last - prev) > 1e-12) {
        priceEl.classList.remove('flash-up', 'flash-down');
        void priceEl.offsetWidth;
        priceEl.classList.add(t.last > prev ? 'flash-up' : 'flash-down');
        clearTimeout(state.quoteFlashTimer);
        state.quoteFlashTimer = setTimeout(() => priceEl.classList.remove('flash-up', 'flash-down'), 720);
      }
    } else {
      priceEl.textContent = '—';
      delete priceEl.dataset.value;
      priceEl.classList.remove('flash-up', 'flash-down');
    }
  }
  const chgEl = $('#aiQuoteChg');
  if (chgEl) {
    const cls = t ? pctClass(t.changePct24h) : 'flat';
    const tri = cls === 'up' ? '▲' : cls === 'down' ? '▼' : '•';
    chgEl.className = `ai-quote__chg ${cls}`;
    chgEl.textContent = t ? `${tri} ${fmtPct(t.changePct24h)}` : '—';
  }
  const swap = Boolean(meta && meta.swap);
  const markWrap = $('#aiQuoteMarkWrap');
  const fundWrap = $('#aiQuoteFundWrap');
  if (markWrap) markWrap.hidden = !swap;
  if (fundWrap) fundWrap.hidden = !swap;
  const markEl = $('#aiQuoteMark');
  if (markEl) markEl.textContent = swap && c ? fmtPrice(c.markPx || t?.last || 0, t?.last) : '—';
  const fundEl = $('#aiQuoteFund');
  if (fundEl) {
    const fr = Number(c && c.fundingRate) || 0;
    const pct = (fr * 100).toFixed(4).replace(/\.?0+$/, '') || '0';
    fundEl.textContent = swap && c ? `${fr > 0 ? '+' : ''}${pct}%` : '—';
    fundEl.className = fr > 0 ? 'up' : fr < 0 ? 'down' : '';
  }
  const highEl = $('#aiQuoteHigh');
  if (highEl) highEl.textContent = t ? fmtPrice(t.high24h, t.last) : '—';
  const lowEl = $('#aiQuoteLow');
  if (lowEl) lowEl.textContent = t ? fmtPrice(t.low24h, t.last) : '—';
  const timeEl = $('#aiQuoteTime');
  if (timeEl) timeEl.textContent = t ? `本地 ${fmtLocalTime(t.ts || Date.now(), 'clock')}` : '等待行情';
  renderAiQuotePos();
}

function renderHeroLive(flash = false) {
  const t = state.ticker;
  const meta = state.meta;
  if (!t || !meta) return;
  const ref = t.last;
  const priceEl = $('#lastPrice');
  const prevRaw = priceEl.dataset.value;
  const prev = prevRaw != null && prevRaw !== '' ? Number(prevRaw) : NaN;
  priceEl.textContent = fmtPrice(t.last, ref);
  priceEl.dataset.value = String(t.last);
  if (flash && Number.isFinite(prev) && Math.abs(t.last - prev) > 1e-12) {
    priceEl.classList.remove('flash-up', 'flash-down');
    void priceEl.offsetWidth;
    priceEl.classList.add(t.last > prev ? 'flash-up' : 'flash-down');
    clearTimeout(state.priceFlashTimer);
    state.priceFlashTimer = setTimeout(() => priceEl.classList.remove('flash-up', 'flash-down'), 720);
  }

  const pct = t.changePct24h;
  const cls = pctClass(pct);
  const pill = $('#chgPill');
  pill.className = `chg-pill ${cls}`;
  const tri = cls === 'up' ? '▲' : cls === 'down' ? '▼' : '•';
  pill.textContent = `${tri} ${fmtPct(pct)}`;
  const chgAbs = $('#chgAbs');
  chgAbs.className = `chg-abs ${cls}`;
  chgAbs.textContent = `${t.change24h > 0 ? '+' : ''}${fmtPrice(t.change24h, ref)}`;

  const setStat = (id, value, title) => {
    const el = $(id);
    el.textContent = value;
    if (title) el.title = title;
    else el.removeAttribute('title');
  };
  setStat('#statHigh', fmtPrice(t.high24h, ref), `24h 最高 ${fmtPrice(t.high24h, ref)}`);
  setStat('#statLow', fmtPrice(t.low24h, ref), `24h 最低 ${fmtPrice(t.low24h, ref)}`);
  setStat('#statOpen', fmtPrice(t.open24h, ref), `24h 开盘 ${fmtPrice(t.open24h, ref)}`);
  setStat('#statVol', `${fmtCompact(t.vol24h)} ${meta.base}`, `24h 成交量 ${fmtSize(t.vol24h)} ${meta.base}`);
  setStat('#statVolCcy', `${fmtCompact(t.volCcy24h)} ${meta.quote}`, `24h 成交额 ${fmtSize(t.volCcy24h)} ${meta.quote}`);
  document.title = `${fmtPrice(t.last, ref)} ${meta.ticker} ${fmtPct(pct)} · 情天 QingTian`;
}

/* ==========================================================================
   左侧自选
   ========================================================================== */

function syncWatchTabs() {
  const idx = Math.max(0, TAB_ORDER.indexOf(state.tab));
  const wrap = $('#watchTabs');
  wrap.style.setProperty('--idx', String(idx));
  $$('.seg__btn', wrap).forEach((b) => b.classList.toggle('is-active', b.dataset.tab === state.tab));
  $('#customCount').textContent = String(state.custom.length);
}

function buildWatchRow(id) {
  const meta = getMeta(id);
  const item = state.watchCache.get(id);
  const favorited = state.custom.includes(id);
  const row = document.createElement('div');
  row.className = `watch-row${id === state.instId ? ' is-active' : ''}`;
  row.dataset.inst = id;
  row.setAttribute('role', 'listitem');
  row.tabIndex = 0;
  row.innerHTML = `
    <div class="watch-logo-wrap">
      ${coinHtml(meta, 'watch-logo')}
      <button type="button" class="watch-star${favorited ? ' is-on' : ''}" data-star="${id}" title="${favorited ? '移出自选' : '加入自选'}" aria-label="${favorited ? '移出自选' : '加入自选'}">${favorited ? ICON.starFill : ICON.star}</button>
    </div>
    <div class="watch-body">
      <div class="watch-top">
        <div class="watch-id"><span class="watch-ticker">${escapeHtml(meta.ticker)}</span><span class="watch-name">${escapeHtml(meta.name)}</span></div>
        <span class="watch-price">—</span>
      </div>
      <div class="watch-bottom">
        <canvas class="watch-spark" aria-hidden="true"></canvas>
        <span class="watch-chg flat">—</span>
      </div>
    </div>`;
  fillWatchRow(row, id, state.watchCache.get(id));
  return row;
}

function fillWatchRow(row, id, item) {
  const meta = getMeta(id);
  const priceEl = row.querySelector('.watch-price');
  const chgEl = row.querySelector('.watch-chg');
  const canvas = row.querySelector('.watch-spark');
  const t = item?.ticker;
  if (t) {
    priceEl.textContent = fmtPrice(t.last, t.last);
    priceEl.title = `${meta.name} ${fmtPrice(t.last, t.last)} ${meta.quote}`;
    const cls = pctClass(t.changePct24h);
    chgEl.className = `watch-chg ${cls}`;
    chgEl.textContent = fmtPct(t.changePct24h);
    chgEl.title = `24h 涨跌 ${fmtPrice(t.change24h, t.last)} (${fmtPct(t.changePct24h)})`;
  } else {
    priceEl.textContent = '—';
    priceEl.removeAttribute('title');
    chgEl.className = 'watch-chg flat';
    chgEl.textContent = '—';
    chgEl.removeAttribute('title');
  }
  const closes = item?.spark || [];
  const color = t ? (t.changePct24h >= 0 ? UP : DOWN) : null;
  drawSparkline(canvas, closes, 76, 18, color);
}

function updateWatchRow(id, item) {
  const row = $(`.watch-row[data-inst="${id}"]`);
  if (!row) return;
  fillWatchRow(row, id, item);
}

/* ==========================================================================
   底部自选条 / 到价提醒
   ========================================================================== */

function renderSymbolStrip() {
  const el = $('#symbolStrip');
  if (!el) return;
  const ids = (state.overviewWatchIds || []).slice(0, 30);
  if (!ids.length) {
    el.innerHTML = '<span class="sym-strip__label">自选</span><span class="sym-strip__empty">当前分组暂无标的</span>';
    return;
  }
  el.innerHTML = '<span class="sym-strip__label">自选</span>' + ids.map((id) => {
    const meta = getMeta(id);
    const t = state.watchCache.get(id)?.ticker;
    const cls = t ? pctClass(t.changePct24h) : 'flat';
    return `<button type="button" class="sym-chip${id === state.instId ? ' is-active' : ''}" data-sym="${id}">${coinHtml(meta, 'sym-chip__coin')}<span class="sym-chip__id">${escapeHtml(meta.ticker)}<small>/${escapeHtml(meta.quote)}</small></span><span class="sym-chip__chg ${cls}">${t ? fmtPct(t.changePct24h) : '—'}</span></button>`;
  }).join('');
}

function updateSymbolChip(id) {
  const strip = $('#symbolStrip');
  if (!strip) return;
  const t = state.watchCache.get(id)?.ticker;
  if (!t) return;
  const chip = [...strip.querySelectorAll('.sym-chip')].find((c) => c.dataset.sym === id);
  if (!chip) return;
  const chg = chip.querySelector('.sym-chip__chg');
  if (!chg) return;
  chg.className = `sym-chip__chg ${pctClass(t.changePct24h)}`;
  chg.textContent = fmtPct(t.changePct24h);
}

function updateSymbolStripActive() {
  const strip = $('#symbolStrip');
  if (!strip) return;
  strip.querySelectorAll('.sym-chip').forEach((c) => c.classList.toggle('is-active', c.dataset.sym === state.instId));
  const active = strip.querySelector('.sym-chip.is-active');
  if (active && strip.scrollWidth > strip.clientWidth) {
    const sRect = strip.getBoundingClientRect();
    const aRect = active.getBoundingClientRect();
    const delta = (aRect.left - sRect.left) - (strip.clientWidth - aRect.width) / 2;
    strip.scrollTo({ left: strip.scrollLeft + delta, behavior: 'smooth' });
  }
}

function saveAlerts() {
  try {
    localStorage.setItem(LS_ALERTS, JSON.stringify(state.alerts.slice(0, 40)));
  } catch {
    // 忽略存储失败
  }
}

function alertsFor(instId) {
  return state.alerts.filter((a) => a.instId === instId);
}

function updateAlertButton() {
  const btn = $('#btnAlert');
  if (!btn) return;
  const n = alertsFor(state.instId).length;
  btn.classList.toggle('has-alert', n > 0);
  const count = btn.querySelector('.hero-act__badge');
  if (count) {
    count.textContent = n ? String(n) : '';
    count.hidden = !n;
  }
  btn.title = n ? `当前标的已有 ${n} 条到价提醒` : '设置到价提醒（响铃 + 桌面通知）';
  const bell = $('#btnQuoteAlert');
  if (bell) {
    bell.classList.toggle('has-alert', n > 0);
    bell.title = n ? `当前标的已有 ${n} 条到价提醒` : '设置到价提醒（响铃 + 桌面通知）';
  }
}

function playAlertBeep() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    const now = ctx.currentTime;
    const beep = (start, freq, dur) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.2, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start);
      osc.stop(start + dur + 0.03);
    };
    beep(now, 880, 0.24);
    beep(now + 0.3, 1174, 0.3);
    setTimeout(() => { try { ctx.close(); } catch { /* ignore */ } }, 1000);
  } catch {
    // 浏览器限制自动播放时忽略
  }
}

function notifyAlert(a, price) {
  const meta = getMeta(a.instId);
  const dirWord = a.dir === 'above' ? '涨破' : '跌破';
  const msg = `${meta.name} ${meta.ticker} ${dirWord} ${fmtPrice(a.price, a.price)}，现价 ${fmtPrice(price, price)}`;
  toast(`到价提醒：${msg}`, 'success', 9000);
  playAlertBeep();
  try {
    if ('Notification' in window && Notification.permission === 'granted') {
      const n = new Notification(`情天到价提醒 · ${meta.ticker}`, { body: msg, tag: `alert-${a.instId}`, icon: meta.icon || '/favicon.png' });
      n.onclick = () => { try { window.focus(); n.close(); } catch { /* ignore */ } };
    }
  } catch {
    // ignore
  }
}

function checkAlerts(instId, price) {
  if (!state.alerts.length || !Number.isFinite(price) || price <= 0) return;
  const hit = [];
  state.alerts = state.alerts.filter((a) => {
    if (a.instId !== instId) return true;
    const ok = a.dir === 'above' ? price >= a.price : price <= a.price;
    if (ok) { hit.push(a); return false; }
    return true;
  });
  if (!hit.length) return;
  saveAlerts();
  updateAlertButton();
  if (state.alertOpen) renderAlertModal();
  for (const a of hit) notifyAlert(a, price);
  subscribeWS();
}

function suggestAlertPrice(dir) {
  const last = state.ticker?.last;
  if (!last) return '';
  const step = state.bar === '1D' ? 0.03 : state.bar === '1H' ? 0.015 : 0.006;
  const raw = dir === 'above' ? last * (1 + step) : last * (1 - step);
  return fmtPrice(raw, last).replace(/,/g, '');
}

function renderAlertModal() {
  const list = $('#alertList');
  if (!list) return;
  const meta = state.meta || getMeta(state.instId);
  const last = state.ticker?.last;
  const sub = $('#alertSub');
  if (sub) sub.textContent = `${meta.name} ${meta.ticker} · ${meta.instId} · 现价 ${last ? fmtPrice(last, last) : '—'}`;
  const current = alertsFor(state.instId);
  if (!current.length) {
    list.innerHTML = '<div class="alert-empty">当前标的还没有提醒。设一个到价提醒，到点会自动弹窗、响铃，并在浏览器授权后发送桌面通知。</div>';
  } else {
    list.innerHTML = current.map((a) => {
      const dirText = a.dir === 'above' ? '高于' : '低于';
      const dist = last ? ((a.price - last) / last) * 100 : null;
      return `<div class="alert-row alert-row--${a.dir}"><span class="alert-row__dir">${dirText}</span><span class="alert-row__price">${fmtPrice(a.price, a.price)}</span><span class="alert-row__meta">${dist == null ? '' : `距现价 ${fmtPct(dist)}`}</span><button type="button" class="alert-row__del" data-alert-del="${escapeHtml(a.id)}" title="删除提醒" aria-label="删除提醒">删除</button></div>`;
    }).join('');
  }
  $$('#alertDir button[data-dir]').forEach((b) => b.classList.toggle('is-active', b.dataset.dir === state.alertDir));
}

function openAlertModal() {
  const modal = $('#alertModal');
  if (!modal || state.alertOpen) return;
  state.alertOpen = true;
  modal.hidden = false;
  document.body.classList.add('modal-open');
  const input = $('#alertPrice');
  if (input) {
    input.value = suggestAlertPrice(state.alertDir);
    input.placeholder = `触发价（现价 ${state.ticker?.last ? fmtPrice(state.ticker.last, state.ticker.last) : '—'}）`;
  }
  renderAlertModal();
  setTimeout(() => { input?.focus(); input?.select?.(); }, 60);
}

function closeAlertModal() {
  const modal = $('#alertModal');
  if (!modal || !state.alertOpen) return;
  state.alertOpen = false;
  modal.hidden = true;
  if (!state.modalOpen) document.body.classList.remove('modal-open');
}

function addAlertFromModal() {
  const input = $('#alertPrice');
  if (!input) return;
  const raw = input.value.replace(/,/g, '').trim();
  const price = Number(raw);
  const last = state.ticker?.last;
  if (!raw || !Number.isFinite(price) || price <= 0) {
    toast('请输入有效的触发价格', 'error', 2400);
    input.focus();
    return;
  }
  if (last && Math.abs(price - last) / last < 0.00005) {
    toast('触发价与现价几乎相同，请设置一个更远的价格', 'error', 2800);
    input.focus();
    return;
  }
  if (alertsFor(state.instId).length >= 12) {
    toast('当前标的提醒太多，请先删除一些', 'error', 2600);
    return;
  }
  const dir = state.alertDir;
  const a = { id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, instId: state.instId, dir, price, createdAt: Date.now() };
  state.alerts.push(a);
  saveAlerts();
  // 价格已经在目标一侧时立即提示，避免设完却永远不触发
  const alreadyHit = last && (dir === 'above' ? last >= price : last <= price);
  if (alreadyHit) {
    state.alerts = state.alerts.filter((x) => x.id !== a.id);
    saveAlerts();
    notifyAlert(a, last);
  } else {
    const meta = getMeta(state.instId);
    toast(`已设置提醒：${meta.ticker} ${dir === 'above' ? '高于' : '低于'} ${fmtPrice(price, price)}`, 'success', 2600);
  }
  if ('Notification' in window && Notification.permission === 'default') {
    try { Notification.requestPermission().catch(() => {}); } catch { /* ignore */ }
  }
  updateAlertButton();
  subscribeWS();
  renderAlertModal();
  input.value = suggestAlertPrice(dir);
}

function removeAlert(id) {
  const before = state.alerts.length;
  state.alerts = state.alerts.filter((a) => a.id !== id);
  if (state.alerts.length === before) return;
  saveAlerts();
  updateAlertButton();
  updateAlertButton();
  subscribeWS();
  renderAlertModal();
  toast('已删除该提醒', 'info', 1600);
}

function autoRefreshLabel(ms) {
  return ms ? `${ms >= 1000 ? ms / 1000 : ms}s` : '关';
}

function updateAutoRefreshUi() {
  const btn = $('#btnAutoRefresh');
  if (!btn) return;
  const ms = state.autoRefreshMs;
  btn.dataset.state = ms ? 'on' : 'off';
  btn.textContent = `自动刷新 · ${autoRefreshLabel(ms)}`;
  btn.title = '点击切换自动刷新频率：1s / 3s / 5s / 10s / 关闭';
  const foot = $('#footerLatency');
  if (foot) foot.textContent = ms ? `WS 实时推送 · 自选轮询 ${autoRefreshLabel(ms)}` : 'WS 实时推送 · 自动刷新已关';
}

function scheduleOverviewRefresh() {
  clearTimeout(state.overviewTimer);
  state.overviewTimer = null;
  const ms = state.autoRefreshMs;
  if (!ms) return;
  state.overviewTimer = setTimeout(async () => {
    state.overviewTimer = null;
    if (document.visibilityState === 'visible') {
      if (state.overviewWatchIds.length) await refreshOverview();
      const wsClosed = !state.ws || state.ws.readyState !== WebSocket.OPEN;
      const now = Date.now();
      if (wsClosed && state.snapshotLoaded && !state.loading && now - state.lastFallbackAt >= 5000) {
        state.lastFallbackAt = now;
        await loadSnapshot({ fit: false, silent: true });
      }
    }
    scheduleOverviewRefresh();
  }, ms);
}

function setAutoRefresh(ms) {
  state.autoRefreshMs = AUTO_REFRESH_OPTIONS.includes(ms) ? ms : 1000;
  persistUi();
  updateAutoRefreshUi();
  clearTimeout(state.overviewTimer);
  state.overviewTimer = null;
  if (!state.autoRefreshMs) return;
  if (state.overviewWatchIds.length) refreshOverview();
  scheduleOverviewRefresh();
}

async function refreshOverview(ids = state.overviewWatchIds) {
  if (!Array.isArray(ids) || !ids.length) return;
  const reqId = ++state.watchReqId;
  try {
    const res = await fetch(`/api/market/overview?instIds=${ids.map(encodeURIComponent).join(',')}`);
    const j = await res.json();
    if (!j.ok) throw new Error(j.error || '自选行情刷新失败');
    if (reqId !== state.watchReqId) return;
    for (const id of ids) {
      const item = j.items?.[id];
      if (!item || !item.ticker) continue;
      const prev = state.watchCache.get(id);
      const keepWs = prev?.ticker && Number(prev.ticker.ts) > Number(item.ticker.ts);
      const merged = { ticker: keepWs ? prev.ticker : item.ticker, spark: item.spark && item.spark.length >= 2 ? item.spark : (prev?.spark || []) };
      state.watchCache.set(id, merged);
      updateWatchRow(id, merged);
      updateSymbolChip(id);
      if (item.ticker?.last) checkAlerts(id, item.ticker.last);
    }
    state.watchLoadedOnce = true;
  } catch {
    // 保留上次缓存，静默失败
  }
}

function renderWatchlist() {
  const wrap = $('#watchlist');
  const ids = tabIds(state.tab);
  state.overviewWatchIds = ids;
  state.watchReqId++;
  syncWatchTabs();

  if (!ids.length) {
    wrap.innerHTML = `<div class="watchlist-empty"><div class="watchlist-empty__ico"><img src="/assets/qingtian.jpg" alt=""></div><b>自选列表还是空的</b><span>在「股票代币」或「加密现货」里点击标的角标星标，或直接在上方搜索任意交易对，即可加入自选。</span></div>`;
    renderSymbolStrip();
    return;
  }
  wrap.innerHTML = '';
  const frag = document.createDocumentFragment();
  for (const id of ids) frag.appendChild(buildWatchRow(id));
  wrap.appendChild(frag);
  renderSymbolStrip();
  refreshOverview(ids);
  subscribeWS();
}

function setTab(tab) {
  if (!TAB_ORDER.includes(tab)) return;
  state.tab = tab;
  persistUi();
  syncWatchTabs();
  renderWatchlist();
}

function updateTabActiveRow() {
  $$('.watch-row').forEach((row) => row.classList.toggle('is-active', row.dataset.inst === state.instId));
  $$('.watch-star').forEach((b) => {
    const on = state.custom.includes(b.dataset.star);
    b.classList.toggle('is-on', on);
    b.innerHTML = on ? ICON.starFill : ICON.star;
    b.title = on ? '移出自选' : '加入自选';
    b.setAttribute('aria-label', on ? '移出自选' : '加入自选');
  });
  updateSymbolStripActive();
}

function toggleCustom(id) {
  if (!isValidInst(id)) return;
  const idx = state.custom.indexOf(id);
  const adding = idx < 0;
  if (adding) state.custom.push(id);
  else state.custom.splice(idx, 1);
  persistCustom();
  updateStarButton();
  updateTabActiveRow();
  const meta = getMeta(id);
  toast(adding ? `已加入自选：${meta.name}（${meta.ticker}）` : `已移出自选：${meta.name}（${meta.ticker}）`, adding ? 'success' : 'info', 2200);
  if (state.tab === 'custom') renderWatchlist();
  else $('#customCount').textContent = String(state.custom.length);
}

function handleWatchTicker(t) {
  const cached = state.watchCache.get(t.instId);
  const merged = { ticker: t, spark: cached?.spark || [] };
  state.watchCache.set(t.instId, merged);
  if (!state.watchPending) state.watchPending = new Map();
  state.watchPending.set(t.instId, merged);
  if (state.watchRaf) return;
  state.watchRaf = requestAnimationFrame(() => {
    state.watchRaf = 0;
    const pend = state.watchPending;
    state.watchPending = null;
    if (!pend) return;
    for (const [id, item] of pend) {
      updateWatchRow(id, item);
      updateSymbolChip(id);
    }
  });
}

/* ==========================================================================
   技术面速览 / 关键价位 / 形态 / 研判面板
   ========================================================================== */

function setMetric(key, tone, tag, big, side, sub) {
  const card = $(`#mCard${key}`);
  if (!card) return;
  card.dataset.tone = tone || 'flat';
  $(`#mTag${key}`).textContent = tag || '—';
  $(`#mBig${key}`).textContent = big;
  $(`#mSide${key}`).textContent = side || '';
  $(`#mSub${key}`).textContent = sub || '';
}

function renderMetrics() {
  const a = state.analytics;
  if (!a || !a.latest) {
    for (const key of ['Rsi', 'Macd', 'Kdj', 'Boll', 'Vol', 'Summary']) {
      setMetric(key, 'flat', '—', '—', '', '等待行情数据…');
    }
    return;
  }
  const l = a.latest;
  const s = a.summary;
  const osc = Object.fromEntries(s.oscillators.map((o) => [o.key, o]));
  const ref = state.ticker?.last ?? l.close;

  setMetric('Rsi', osc.rsi?.tone, osc.rsi?.signal, l.rsi6 != null ? Number(l.rsi6).toFixed(1) : '—', `RSI12 ${fmtNum(l.rsi12, 1)} · RSI24 ${fmtNum(l.rsi24, 1)}`, '6 / 12 / 24 周期 · 50 为多空中轴');

  const histDir = l.hist != null && l.histPrev != null ? (l.hist > l.histPrev ? '红柱动能回升' : l.hist < l.histPrev ? '动能回落' : '动能持平') : '—';
  setMetric('Macd', osc.macd?.tone, osc.macd?.signal, fmtOsc(l.dif), `DEA ${fmtOsc(l.dea)}`, `柱 ${fmtOsc(l.hist)}（前值 ${fmtOsc(l.histPrev)}）· ${histDir}`);

  const jZone = l.j == null ? '—' : l.j > 100 ? 'J > 100 超买区' : l.j < 0 ? 'J < 0 超卖区' : l.j > 80 ? 'J 高位区' : l.j < 20 ? 'J 低位区' : 'J 中性区';
  setMetric('Kdj', osc.kdj?.tone, osc.kdj?.signal, l.k != null ? Number(l.k).toFixed(1) : '—', `D ${fmtNum(l.d, 1)} · J ${fmtNum(l.j, 1)}`, `${jZone} · K 上穿 D 为金叉`);

  const pctB = l.bollUpper != null && l.bollLower != null && l.bollUpper !== l.bollLower ? ((l.close - l.bollLower) / (l.bollUpper - l.bollLower)) * 100 : null;
  setMetric('Boll', osc.boll?.tone, osc.boll?.signal, pctB != null ? `%B ${fmtNum(pctB, 0)}%` : '—', `带宽 ${fmtNum(l.bollWidth, 2)}%`, `上 ${fmtPrice(l.bollUpper, ref)} · 中 ${fmtPrice(l.bollMid, ref)} · 下 ${fmtPrice(l.bollLower, ref)}`);

  const volRatio = l.volRatio != null ? `${Number(l.volRatio).toFixed(2)}×` : '—';
  setMetric('Vol', osc.vol?.tone, osc.vol?.signal, `量比 ${volRatio}`, `ATR ${fmtNum(l.atrPct, 2)}%`, `ATR(14) ${fmtPrice(l.atr, ref)} · 当前成交额 ${fmtCompact(l.volume)}`);

  const scoreTone = s.bias === 'bull' ? 'bull' : s.bias === 'bear' ? 'bear' : 'flat';
  setMetric('Summary', scoreTone, s.bias === 'bull' ? '多头倾向' : s.bias === 'bear' ? '空头倾向' : '多空均衡', `${s.score > 0 ? '+' : ''}${s.score}`, s.label, `置信度 ${s.confidence}% · 均线 / 动能 / 量能加权`);
  const meter = $('#mMeterSummary');
  if (meter) {
    meter.classList.toggle('is-neg', s.score < 0);
    meter.style.width = `${Math.min(50, Math.abs(s.score) / 2)}%`;
  }
  const qt = $('#quantTime');
  if (qt) qt.textContent = `规则引擎 · 更新 ${fmtTime(Date.now(), 'clock')}（北京）`;
}

function renderLevels() {
  const wrap = $('#levelsWrap');
  const a = state.analytics;
  const t = state.ticker;
  if (!wrap) return;
  if (!a?.levels || !t) {
    wrap.innerHTML = `<div class="patterns-empty">正在计算关键价位…</div>`;
    return;
  }
  const L = a.levels;
  const ref = t.last;
  const row = (x, type) => `<div class="ladder-row ladder-row--${type}"><span class="ladder-label"><i></i>${escapeHtml(x.label)}</span><span class="ladder-price">${fmtPrice(x.price, ref)}</span><span class="ladder-pct">${fmtPct(x.distancePct)}</span></div>`;
  const res = L.resistances.length
    ? [...L.resistances].reverse().map((x) => row(x, 'res')).join('')
    : `<div class="ladder-empty">上方临近区间高点，暂无历史阻力参照</div>`;
  const sup = L.supports.length
    ? L.supports.map((x) => row(x, 'sup')).join('')
    : `<div class="ladder-empty">下方临近区间低点，暂无历史支撑参照</div>`;
  const p = L.pivot || {};
  const pivots = [
    ['枢轴 P', p.p], ['R1 阻力', p.r1], ['R2 阻力', p.r2], ['S1 支撑', p.s1], ['S2 支撑', p.s2]
  ].map(([label, val]) => `<div class="pivot-item"><span>${label}</span><b title="${fmtPrice(val, ref)}">${fmtPrice(val, ref)}</b></div>`).join('');
  wrap.innerHTML = `<div class="ladder"><div class="ladder-side">${res}</div><div class="ladder-current"><span class="ladder-current__label"><i></i>现价</span><span class="ladder-current__price">${fmtPrice(ref, ref)}</span><span class="ladder-current__tag">多空分水岭</span></div><div class="ladder-side">${sup}</div></div><div class="pivot-strip">${pivots}</div>`;
}

function renderPatterns() {
  const wrap = $('#patternsWrap');
  const countEl = $('#patternCount');
  if (!wrap) return;
  const patterns = state.analytics?.patterns || [];
  if (countEl) countEl.textContent = `${patterns.length} 条`;
  if (!patterns.length) {
    wrap.innerHTML = `<div class="patterns-empty"><div class="patterns-empty__ico"><svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 15l4.2-4.2 3 3L16.5 8 20 11.5"/><path d="M4 20h16"/></svg></div><b>当前周期暂无显著形态信号</b><span>均线交叉、K 线反转、量能异动或突破形态出现后，会自动列在这里。</span></div>`;
    return;
  }
  const label = (type) => (type === 'bull' ? '偏多' : type === 'bear' ? '偏空' : '中性');
  const arrow = (d) => `<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
  const ico = (type) => (type === 'bull'
    ? arrow('M7 17L17 7M9 7h8v8')
    : type === 'bear'
      ? arrow('M7 7l10 10M9 17h8V9')
      : '<svg viewBox="0 0 24 24" width="10" height="10" fill="currentColor"><circle cx="12" cy="12" r="4"/></svg>');
  wrap.innerHTML = `<div class="patterns-list">${patterns.map((p) => `<div class="pattern-row pattern-row--${p.type}"><span class="pattern-ico">${ico(p.type)}</span><div class="pattern-body"><div class="pattern-top"><b>${escapeHtml(p.name)}</b><span class="tone-tag tone-${p.type}">${label(p.type)}</span></div><p class="pattern-desc">${escapeHtml(p.desc)}</p></div></div>`).join('')}</div>`;
}

function renderQuantPane() {
  const el = $('#quantPaneContent');
  if (!el) return;
  const a = state.analytics;
  if (!a?.latest) {
    el.innerHTML = `<div class="patterns-empty">正在计算技术指标…</div>`;
    return;
  }
  const s = a.summary;
  const score = Number(s.score) || 0;
  const toneClass = s.bias === 'bull' ? 'tone-bull' : s.bias === 'bear' ? 'tone-bear' : 'tone-flat';
  const biasWord = s.bias === 'bull' ? '偏多' : s.bias === 'bear' ? '偏空' : '震荡';
  const C = 2 * Math.PI * 54;
  const arc = C * (240 / 360);
  const frac = clamp((score + 100) / 200, 0, 1);
  const len = Math.max(0.01, arc * frac);
  const gcols = s.bias === 'bull' ? ['#ff8a95', '#f6465d', '#f6465d'] : s.bias === 'bear' ? ['#6fe6bf', '#0ecb81', '#0ecb81'] : ['#9ba4b2', '#c7ced8', '#eef1f5'];
  const dims = [
    ['趋势结构', s.dims.trend],
    ['动能强度', s.dims.momentum],
    ['量能确认', s.dims.volume]
  ].map(([name, val]) => {
    const v = clamp(Number(val) || 0, -100, 100);
    const w = Math.min(50, Math.abs(v) / 2);
    const cls = v >= 0 ? 'is-pos' : 'is-neg';
    const style = v >= 0 ? `left:50%;width:${w}%` : `right:50%;width:${w}%`;
    return `<div class="dim-row"><div class="dim-head"><span>${name}</span><b style="color:${v > 5 ? '#f6465d' : v < -5 ? '#0ecb81' : '#9aa2ae'}">${fmtSigned(v)}</b></div><div class="dim-track"><span class="dim-fill ${cls}" style="${style}"></span></div></div>`;
  }).join('');
  const osc = s.oscillators.map((o) => {
    const parts = String(o.name).split('（');
    const sub = parts[1] ? parts[1].replace(/）$/, '') : '';
    return `<div class="osc-row"><div class="osc-name">${escapeHtml(parts[0])}${sub ? `<small>${escapeHtml(sub)}</small>` : ''}</div><div class="osc-val">${escapeHtml(o.value)}</div><span class="tone-tag tone-${o.tone}">${escapeHtml(o.signal)}</span></div>`;
  }).join('');

  el.innerHTML = `
    <div class="quant-summary">
      <div class="gauge-wrap">
        <svg class="gauge" viewBox="0 0 140 140" role="img" aria-label="综合评分 ${score}">
          <defs><linearGradient id="gaugeGrad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${gcols[0]}"/><stop offset="0.5" stop-color="${gcols[1]}"/><stop offset="1" stop-color="${gcols[2]}"/></linearGradient></defs>
          <circle class="gauge__track" cx="70" cy="70" r="54" stroke-dasharray="${arc.toFixed(2)} ${C.toFixed(2)}" transform="rotate(150 70 70)"/>
          <circle class="gauge__value" cx="70" cy="70" r="54" stroke="url(#gaugeGrad)" stroke-dasharray="${len.toFixed(2)} ${C.toFixed(2)}" transform="rotate(150 70 70)"/>
          <text class="gauge__score" x="70" y="62">${score > 0 ? '+' : ''}${score}</text>
          <text class="gauge__unit" x="70" y="81">/ 100 评分</text>
          <text class="gauge__label" x="70" y="103">${escapeHtml(s.label)}</text>
        </svg>
      </div>
      <div class="quant-side">
        <div class="quant-bias ${toneClass}">${biasWord} · ${escapeHtml(s.label)}</div>
        <div class="quant-conf">规则置信度 <b>${s.confidence}%</b> · 周期 ${barLabel(state.bar)}</div>
        <div class="dim-list">${dims}</div>
      </div>
    </div>
    <div class="section-label"><span>指标信号矩阵</span><small>${s.oscillators.length} 项 · 实时</small></div>
    <div class="osc-list">${osc}</div>
    <div class="quant-note">综合评分由均线排列、MACD、RSI、KDJ、布林带与量能透明加权生成；AI 分析会同时引用该评分与原始行情、盘口数据。</div>`;
}

/* ==========================================================================
   盘口与成交
   ========================================================================== */

function bookRowHtml(side, label, x, maxNotional, ref) {
  const notional = x.price * x.size;
  const w = clamp((notional / maxNotional) * 100, 2, 100);
  return `<div class="book-row book-row--${side}" style="--w:${w.toFixed(1)}%"><span class="book-side">${label}</span><span class="book-px">${fmtPrice(x.price, ref)}</span><span class="book-sz">${fmtSize(x.size)}</span><span class="book-amt">${fmtCompact(notional)}</span></div>`;
}

function renderBook() {
  const asksEl = $('#asksRows');
  const bidsEl = $('#bidsRows');
  if (!asksEl || !bidsEl) return;
  const d = state.depth || { asks: [], bids: [], ts: 0 };
  const ref = state.ticker?.last ?? 0;
  const asks = (d.asks || []).slice(0, 5);
  const bids = (d.bids || []).slice(0, 5);
  const notionals = [...asks, ...bids].map((x) => x.price * x.size);
  const maxN = Math.max(1, ...notionals);

  if (!asks.length && !bids.length) {
    asksEl.innerHTML = `<div class="book-empty">等待盘口数据推送…</div>`;
    bidsEl.innerHTML = '';
  } else {
    asksEl.innerHTML = [...asks].reverse().map((x, i) => bookRowHtml('ask', `卖${asks.length - i}`, x, maxN, ref)).join('');
    bidsEl.innerHTML = bids.map((x, i) => bookRowHtml('bid', `买${i + 1}`, x, maxN, ref)).join('');
  }

  $('#bookLast').textContent = ref ? fmtPrice(ref, ref) : '—';
  const bestAsk = asks[0];
  const bestBid = bids[0];
  const spread = bestAsk && bestBid ? bestAsk.price - bestBid.price : null;
  $('#bookSpread').textContent = spread != null && ref ? `${fmtPrice(spread, ref)} · ${((spread / ref) * 100).toFixed(3)}%` : '—';
  $('#bookTime').textContent = d.ts ? `更新 ${fmtTime(d.ts, 'clock')}` : '等待数据';

  const bidNotional = bids.reduce((s, x) => s + x.price * x.size, 0);
  const askNotional = asks.reduce((s, x) => s + x.price * x.size, 0);
  const total = bidNotional + askNotional;
  const bidPct = total > 0 ? Math.round((bidNotional / total) * 100) : null;
  $('#bidPct').textContent = bidPct != null ? `${bidPct}%` : '—';
  $('#askPct').textContent = bidPct != null ? `${100 - bidPct}%` : '—';
  $('#bidBar').style.width = bidPct != null ? `${bidPct}%` : '0%';
  $('#askBar').style.width = bidPct != null ? `${100 - bidPct}%` : '0%';
}

function renderTrades(newIds = []) {
  const list = $('#tradesList');
  const countEl = $('#tradesCount');
  if (!list) return;
  const arr = state.trades.slice(0, 26);
  if (countEl) countEl.textContent = arr.length ? `最近 ${arr.length} 笔 · 实时` : '—';
  if (!arr.length) {
    list.innerHTML = `<div class="book-empty">暂无成交记录</div>`;
    return;
  }
  const newSet = new Set(newIds);
  const ref = state.ticker?.last ?? arr[0].px;
  list.innerHTML = arr.map((t) => `<div class="trade-row side-${t.side}${newSet.has(t.tradeId) ? ' is-new' : ''}"><span class="trade-time">${fmtTime(t.ts, 'clock')}</span><span class="trade-px">${fmtPrice(t.px, ref)}</span><span class="trade-sz">${fmtSize(t.sz)}</span><span class="trade-side">${t.side === 'buy' ? '买' : '卖'}</span></div>`).join('');
}

function flushBookPanels(force = false) {
  if (state.pane !== 'book' && !force) return;
  renderBook();
  if (state.tradesDirty || force) {
    const ids = state.pendingTradeIds.slice();
    state.pendingTradeIds = [];
    state.tradesDirty = false;
    renderTrades(ids);
  }
}

function scheduleBookPanels() {
  if (state.bookRaf) return;
  state.bookRaf = requestAnimationFrame(() => {
    state.bookRaf = 0;
    if (state.pane === 'book') flushBookPanels();
    else state.bookDirty = true;
  });
}

/* ==========================================================================
   行情加载 & 切换
   ========================================================================== */

function setChartLoading(loading, text = '') {
  state.loading = loading;
  const loader = $('#chartLoader');
  if (loader) loader.hidden = !loading;
  if (text) $('#chartLoaderText').textContent = text;
  if (loading) {
    const err = $('#chartError');
    if (err) err.hidden = true;
    state.chartError = null;
  }
}

function setChartError(message) {
  state.loading = false;
  state.chartError = message;
  $('#chartLoader').hidden = true;
  $('#chartError').hidden = false;
  $('#chartErrorText').textContent = message || '请稍后重试';
}

async function loadSnapshot({ fit = true, silent = false } = {}) {
  const reqId = ++state.snapshotReqId;
  const instId = state.instId;
  const bar = state.bar;
  if (!silent) setChartLoading(true, '正在接入 OKX 实时行情…');
  try {
    const res = await fetch(`/api/market/snapshot?instId=${encodeURIComponent(instId)}&bar=${encodeURIComponent(bar)}&limit=300`);
    let j = null;
    try {
      j = await res.json();
    } catch {
      j = null;
    }
    if (!res.ok || !j || !j.ok) throw new Error(j?.error || `行情接口返回错误（HTTP ${res.status}）`);
    if (reqId !== state.snapshotReqId || instId !== state.instId || bar !== state.bar) return;

    state.snapshotMeta = j.meta;
    state.ticker = j.ticker;
    state.candles = j.candles || [];
    state.analytics = j.analytics || computeAnalysis(state.candles, { dayHigh: j.ticker?.high24h, dayLow: j.ticker?.low24h });
    state.contract = j.contract || null;
    state.depth = j.depth || { asks: [], bids: [], ts: 0 };
    state.trades = j.trades || [];
    state.pendingTradeIds = [];
    state.tradesDirty = false;
    state.hoverIndex = null;
    state.snapshotLoaded = true;
    rebuildTimeIndex();

    applyMeta();
    renderContract();
    renderAiQuote(false);
    renderHeroLive(false);
    drawHeroSpark();
    applyChartData({ fit });
    renderMetrics();
    renderLevels();
    renderPatterns();
    renderQuantPane();
    renderAiMini();
    renderBook();
    renderTrades([]);
    setChartLoading(false);
    $('#chartError').hidden = true;

    if (!silent && state.ai.autoEnabled && isAiReady()) scheduleAuto(900);
  } catch (err) {
    if (reqId !== state.snapshotReqId) return;
    const msg = err?.message || '行情加载失败，请检查网络后重试';
    if (silent) {
      toast(msg, 'error', 3200);
    } else {
      setChartError(msg);
    }
  }
}

function cancelAuto() {
  if (state.ai.autoTimer) {
    clearTimeout(state.ai.autoTimer);
    state.ai.autoTimer = null;
  }
}

function cancelAiWork() {
  cancelAuto();
  state.ai.runId++;
  if (state.ai.controller) {
    try { state.ai.controller.abort(); } catch { /* ignore */ }
  }
  state.ai.streaming = false;
  state.ai.controller = null;
  if (state.ai.renderRaf) {
    cancelAnimationFrame(state.ai.renderRaf);
    state.ai.renderRaf = 0;
  }
}

function resetAiForAsset() {
  cancelAiWork();
  cancelVoice();
  stopSpeaking();
  Object.assign(state.ai, {
    streaming: false,
    content: '',
    error: null,
    question: '',
    model: '',
    history: [],
    lastRunAt: null,
    stopped: false,
    meta: null,
    reasoning: '',
    copyText: '',
    verdict: null,
    statusText: '',
    mode: 'analyze',
    scan: null,
    scanTop: [],
    scanExtra: [],
    scanSig: ''
  });
  showAiIdle();
  updateAiStreamingUi();
}

function resetAssetView(keepAi = false) {
  ++state.snapshotReqId;
  state.ticker = null;
  state.candles = [];
  state.analytics = null;
  state.contract = null;
  state.depth = { asks: [], bids: [], ts: 0 };
  state.trades = [];
  state.hoverIndex = null;
  state.snapshotLoaded = false;
  state.tradesDirty = false;
  state.pendingTradeIds = [];
  state.timeToIndex = new Map();
  // 从全市场扫描结果点击卡片切换标的时保留 AI 扫描报告
  if (!keepAi) resetAiForAsset();
  clearHeroData();
  renderMetrics();
  $('#levelsWrap').innerHTML = `<div class="patterns-empty">正在计算关键价位…</div>`;
  $('#patternsWrap').innerHTML = `<div class="patterns-empty">正在识别形态信号…</div>`;
  $('#patternCount').textContent = '—';
  $('#quantPaneContent').innerHTML = `<div class="patterns-empty">正在计算技术指标…</div>`;
  $('#aiMini').innerHTML = '';
  renderAiVerdict();
  renderBook();
  renderTrades([]);
  renderContract();
  renderAiQuote(false);
}

async function setAsset(instId, opts = {}) {
  const id = String(instId || '').toUpperCase();
  if (!isValidInst(id)) return;
  if (id === state.instId) {
    updateTabActiveRow();
    return;
  }
  state.instId = id;
  persistUi();
  applyMeta();
  resetAssetView(opts.keepAi === true);
  setChartLoading(true, `正在接入 ${state.meta.name} 实时行情…`);
  updateTabActiveRow();
  subscribeWS();
  await loadSnapshot({ fit: true });
  updateTabActiveRow();
  // 切换标的即析：60 秒节流，自动触发一次研判（深度思考跟随开关设置）
  if (!opts.keepAi && isAiReady() && !state.ai.streaming) {
    const now = Date.now();
    if (now - (state.ai.autoAnalyzeAt || 0) > 60 * 1000) {
      state.ai.autoAnalyzeAt = now;
      setTimeout(() => {
        if (state.instId === id && !state.ai.streaming && !state.chat.streaming) {
          startAnalysis(DEFAULT_QUESTION, { source: 'auto' });
        }
      }, 700);
    }
  }
}

async function setBar(bar) {
  if (!BAR_META[bar] || bar === state.bar) return;
  state.bar = bar;
  persistUi();
  syncBarButtons();
  resetAssetView();
  setChartLoading(true, `正在切换至 ${BAR_META[bar].long} 周期…`);
  subscribeWS();
  await loadSnapshot({ fit: true });
  updateTabActiveRow();
}

function syncBarButtons() {
  $$('#tfTabs button').forEach((b) => b.classList.toggle('is-active', b.dataset.bar === state.bar));
  if (state.chart) state.chart.timeScale().applyOptions({ timeVisible: Boolean(BAR_META[state.bar]?.intraday), secondsVisible: false });
}

function syncOverlayButtons() {
  $$('#overlayToggles .chip-toggle').forEach((b) => b.classList.toggle('is-on', Boolean(state.overlay[b.dataset.overlay])));
}

function toggleOverlay(name) {
  if (!(name in state.overlay)) return;
  state.overlay[name] = !state.overlay[name];
  persistUi();
  syncOverlayButtons();
  if (state.analytics) {
    setOverlaySeriesData();
    updateLegend(state.hoverIndex ?? state.candles.length - 1);
  }
}

function syncIndicatorTabs() {
  $$('#indTabs button').forEach((b) => b.classList.toggle('is-active', b.dataset.ind === state.indicator));
}

function setIndicator(ind) {
  if (!INDICATORS.includes(ind)) return;
  state.indicator = ind;
  persistUi();
  syncIndicatorTabs();
  scheduleIndicatorDraw();
}

/* ==========================================================================
   实时行情：WebSocket 会话
   ========================================================================== */

function setWsStatus(status) {
  state.wsStatus = status;
  const el = $('#wsStatus');
  if (!el) return;
  el.dataset.state = status;
  $('#wsStatusText').textContent = status === 'connected' ? '实时行情 · 已连接' : status === 'reconnecting' ? '行情重连中' : '连接行情…';
}

function subscribeWS() {
  const ws = state.ws;
  if (ws && ws.readyState === WebSocket.OPEN) {
    try {
      const watchIds = [...new Set([...(state.overviewWatchIds || []), ...(state.alerts || []).map((a) => a.instId)])].slice(0, 24);
      ws.send(JSON.stringify({ type: 'subscribe', instId: state.instId, bar: state.bar, watch: watchIds }));
    } catch { /* ignore */ }
  }
}

function cleanupWS() {
  clearTimeout(state.wsReconnectTimer);
  clearInterval(state.wsPingTimer);
  state.wsReconnectTimer = null;
  state.wsPingTimer = null;
  const ws = state.ws;
  state.ws = null;
  if (ws) {
    ws.onopen = null;
    ws.onmessage = null;
    ws.onclose = null;
    ws.onerror = null;
    try { ws.close(); } catch { /* ignore */ }
  }
}

function connectWS() {
  cleanupWS();
  if (!state.wsEverConnected) setWsStatus('connecting');
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  let ws;
  try {
    ws = new WebSocket(`${proto}//${location.host}/ws`);
  } catch {
    scheduleWsReconnect();
    return;
  }
  state.ws = ws;

  ws.onopen = () => {
    if (state.ws !== ws) return;
    state.wsRetry = 0;
    subscribeWS();
    clearInterval(state.wsPingTimer);
    state.wsPingTimer = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        try { ws.send(JSON.stringify({ type: 'ping' })); } catch { /* ignore */ }
      }
    }, 25000);
    const isReconnect = state.wsEverConnected;
    state.wsEverConnected = true;
    if (isReconnect) {
      setTimeout(() => {
        if (state.ws === ws && ws.readyState === WebSocket.OPEN && state.snapshotLoaded) loadSnapshot({ fit: false, silent: true });
      }, 900);
    }
  };

  ws.onmessage = (ev) => {
    if (state.ws !== ws) return;
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    handleWsMessage(msg);
  };

  ws.onclose = () => {
    if (state.ws !== ws) return;
    state.ws = null;
    clearInterval(state.wsPingTimer);
    state.wsPingTimer = null;
    ws.onopen = null;
    ws.onmessage = null;
    ws.onclose = null;
    ws.onerror = null;
    scheduleWsReconnect();
  };

  ws.onerror = () => { /* onclose 会接手重连 */ };
}

function scheduleWsReconnect() {
  if (state.wsEverConnected) setWsStatus('reconnecting');
  else setWsStatus('connecting');
  const delay = Math.min(5000, 1200 + state.wsRetry * 600);
  state.wsRetry++;
  clearTimeout(state.wsReconnectTimer);
  state.wsReconnectTimer = setTimeout(connectWS, delay);
}

function handleWsMessage(msg) {
  if (!msg || typeof msg !== 'object') return;
  switch (msg.type) {
    case 'status':
      setWsStatus(msg.okx === 'connected' ? 'connected' : state.wsEverConnected ? 'reconnecting' : 'connecting');
      break;
    case 'subscribed':
      break;
    case 'upstream-error':
      if (Date.now() - state.lastWsErrToast > 9000) {
        state.lastWsErrToast = Date.now();
        toast(`行情订阅提示：${msg.message || '上游返回错误'}`, 'error', 3000);
      }
      break;
    case 'ticker': {
      if (!msg.data) return;
      const t = normalizeWsTicker(msg.data);
      if (t.instId === state.instId && !state.loading && state.snapshotLoaded) {
        state.ticker = t;
        renderHeroLive(true);
        renderAiMini();
        renderAiQuote(true);
      }
      if (state.overviewWatchIds.includes(t.instId)) handleWatchTicker(t);
      checkAlerts(t.instId, t.last);
      break;
    }
    case 'trades': {
      if (state.loading || !state.snapshotLoaded || !Array.isArray(msg.data)) return;
      const list = msg.data.filter((x) => x.instId === state.instId).map(normalizeWsTrade);
      if (!list.length) return;
      mergeTrades(list);
      break;
    }
    case 'books': {
      if (state.loading || !state.snapshotLoaded || !msg.data) return;
      if (msg.instId && msg.instId !== state.instId) return;
      const d = msg.data;
      state.depth = {
        asks: (d.asks || []).slice(0, 5).map((a) => ({ price: Number(a[0]), size: Number(a[1]), orders: Number(a[3]) || 0 })),
        bids: (d.bids || []).slice(0, 5).map((b) => ({ price: Number(b[0]), size: Number(b[1]), orders: Number(b[3]) || 0 })),
        ts: Number(d.ts) || Date.now()
      };
      state.bookDirty = true;
      scheduleBookPanels();
      break;
    }
    case 'candle': {
      if (state.loading || !state.snapshotLoaded) return;
      if (msg.bar !== state.bar) return;
      if (msg.instId && msg.instId !== state.instId) return;
      const c = parseCandleRow(msg.data);
      if (c) applyRealtimeCandle(c);
      break;
    }
    default:
      break;
  }
}

function mergeTrades(list) {
  const existing = new Set(state.trades.map((t) => t.tradeId));
  const fresh = [];
  for (const t of list) {
    if (!t.tradeId || existing.has(t.tradeId)) continue;
    existing.add(t.tradeId);
    fresh.push(t);
  }
  if (!fresh.length) return;
  state.trades = [...fresh, ...state.trades].sort((a, b) => b.ts - a.ts || (b.tradeId > a.tradeId ? 1 : -1)).slice(0, 40);
  state.pendingTradeIds.push(...fresh.map((t) => t.tradeId).slice(0, 30));
  if (state.pendingTradeIds.length > 40) state.pendingTradeIds = state.pendingTradeIds.slice(-40);
  state.tradesDirty = true;
  scheduleBookPanels();
}

function applyRealtimeCandle(c) {
  const arr = state.candles;
  if (!arr.length) return;
  const last = arr[arr.length - 1];
  let isNewBar = false;
  const prevCount = arr.length;
  let atRight = true;

  if (c.ts === last.ts) {
    arr[arr.length - 1] = c;
  } else if (c.ts > last.ts) {
    const range = state.chart?.timeScale().getVisibleLogicalRange();
    atRight = !range || range.to >= prevCount - 1.6;
    arr.push(c);
    isNewBar = true;
    if (arr.length > 600) arr.splice(0, arr.length - 600);
  } else {
    return;
  }

  state.analytics = computeAnalysis(arr, { dayHigh: state.ticker?.high24h, dayLow: state.ticker?.low24h });
  rebuildTimeIndex();

  if (state.chart) {
    state.candleSeries.update({ time: toChartTime(c.ts), open: c.open, high: c.high, low: c.low, close: c.close });
    setOverlaySeriesData();
    if (isNewBar && atRight) {
      try { state.chart.timeScale().scrollToRealTime(); } catch { /* ignore */ }
    }
  }

  const targetIdx = state.hoverIndex == null ? arr.length - 1 : Math.min(state.hoverIndex, arr.length - 1);
  updateLegend(targetIdx);
  scheduleIndicatorDraw();
  renderMetrics();
  renderLevels();
  renderPatterns();
  renderQuantPane();
  renderAiMini();
  drawHeroSpark();

  if (isNewBar && state.ai.autoEnabled && isAiReady() && !state.ai.streaming) {
    // 新 K 线出现时若距上次分析已超过 90 秒，自动刷新一次
    if (!state.ai.lastRunAt || Date.now() - state.ai.lastRunAt > 90000) scheduleAuto(1200);
  }
}

/* ==========================================================================
   AI 面板
   ========================================================================== */

function aiEmptyHtml(mode) {
  if (mode === 'unconfigured') {
    return `<div class="ai-empty">${makeReactor(true)}<h3 class="ai-empty__title">AI 策略引擎未配置</h3><p class="ai-empty__desc">接入 DeepSeek、OpenAI、通义千问等大模型，让 AI 结合实时 K 线、技术指标与盘口深度，拆解走势结构与可执行的情景计划。</p><div class="ai-empty__actions"><button type="button" class="btn--ai" data-ai-action="configure">配置 AI 大模型</button><span class="ai-empty__note">约 30 秒完成 · 支持任意 OpenAI 兼容接口</span></div></div>`;
  }
  const deep = Boolean(state.settings.ai.thinking);
  const desc = deep
    ? '点击下方按钮，AI 将读取最新行情、指标、盘口与你的持仓，先深度推理再生成结构化研判。'
    : '点击下方按钮，AI 将读取最新行情、指标与盘口，快速生成结构化研判；需要更严谨的推理可在底部切到「深度思考」。';
  const cta = deep ? '启动深度分析' : '启动快速分析';
  const note = deep ? '先推理再出正文 · 约 1–2 分钟 · 流式输出 · 支持连续追问' : '约 2 秒开始出字 · 约 13 秒完成 · 支持连续追问';
  return `<div class="ai-empty">${makeReactor(false)}<h3 class="ai-empty__title">AI 策略引擎待命</h3><p class="ai-empty__desc">当前模型 <b style="color:#eef0f3">${escapeHtml(state.settings.ai.model)}</b> 已就绪。${desc}</p><div class="ai-empty__actions"><button type="button" class="btn--ai" data-ai-action="start">${cta}</button><button type="button" class="ai-empty__scan" data-ai-action="scan">全市场扫描 · 找出估计胜率最高的前三名</button><button type="button" class="ai-empty__scan ai-empty__chat" data-ai-action="chat">打开 AI 聊天室 · 记录长期保留 · 什么都能聊</button><span class="ai-empty__note">${note}</span></div></div>`;
}

function showAiIdle() {
  const out = $('#aiOutput');
  if (!out) return;
  out.innerHTML = aiEmptyHtml(isAiReady() ? 'idle' : 'unconfigured');
  state.ai.emptyShown = true;
  state.ai.verdict = null;
  $('.pane--ai')?.classList.remove('has-article');
  renderAiVerdict();
}

function showAiErrorState(message) {
  const out = $('#aiOutput');
  if (!out) return;
  out.innerHTML = `<div class="ai-error-state"><div class="ai-error-state__ico">!</div><h4>AI 分析未完成</h4><p>${escapeHtml(message)}</p><div class="ai-error-state__actions"><button type="button" class="btn btn--ai btn--sm" style="height:32px" data-ai-action="retry">重试本次分析</button>${isAiReady() ? '' : '<button type="button" class="btn btn--ghost btn--sm" data-ai-action="configure">配置 AI</button>'}</div></div>`;
}

function updateAiLiveBadge() {
  const badge = $('#aiLiveBadge');
  if (!badge) return;
  if (state.ai.streaming) {
    badge.dataset.state = 'live';
    badge.textContent = state.ai.reasoning && !state.ai.content ? 'THINKING' : 'LIVE';
  } else if (state.ai.error) {
    badge.dataset.state = 'error';
    badge.textContent = 'ERROR';
  } else if (state.ai.content || state.ai.lastRunAt) {
    badge.dataset.state = 'done';
    badge.textContent = state.ai.stopped ? 'STOPPED' : 'DONE';
  } else {
    badge.dataset.state = 'idle';
    badge.textContent = 'IDLE';
  }
}

function updateAiStreamingUi() {
  const streaming = Boolean(state.ai.streaming);
  const ready = isAiReady();
  const pane = $('.pane--ai');
  if (pane) pane.classList.toggle('is-streaming', streaming);
  const orb = $('#aiOrb');
  if (orb) orb.classList.toggle('is-thinking', streaming);
  const qsBtn = $('#btnQuickScan');
  if (qsBtn) qsBtn.classList.toggle('is-running', streaming && state.ai.mode === 'scan');
  updateAiLiveBadge();

  const chip = $('#aiStatusChip');
  if (chip) {
    chip.classList.toggle('is-ready', ready);
    chip.classList.toggle('is-streaming', streaming);
  }
  const chipText = $('#aiStatusText');
  if (chipText) {
    const m = state.settings.ai.model || '';
    chipText.textContent = streaming ? 'AI 分析中…' : ready ? `AI · ${m.length > 16 ? `${m.slice(0, 15)}…` : m}` : 'AI 待配置';
  }

  const modelLine = $('#aiModelLine');
  if (modelLine) {
    const elapsed = streaming && state.ai.startedAt ? Math.max(0, Math.floor((Date.now() - state.ai.startedAt) / 1000)) : 0;
    const livePhase = state.ai.statusText || (state.settings.ai.thinking && state.ai.reasoning && !state.ai.content
      ? `深度思考中… 已推理 ${state.ai.reasoning.length} 字`
      : '正在读取行情并生成…');
    modelLine.textContent = streaming
      ? `${state.ai.model || state.settings.ai.model} · ${livePhase}${elapsed >= 3 ? ` · 已用 ${elapsed} 秒` : ''}`
      : ready
        ? `${state.settings.ai.model} · ${state.settings.ai.thinking ? '深度思考已开 · 先推理再出正文（约 1–2 分钟）' : '快速模式 · 约 2 秒开始出字'}`
        : '未配置大模型 · 配置后开启实时分析';
  }

  const input = $('#aiInput');
  if (input) {
    input.readOnly = !ready;
    input.placeholder = ready ? '向 AI 追问，例如：现在适合进场吗？' : '配置 AI 大模型后即可向它追问…';
  }

  const send = $('#btnAiSend');
  if (send) {
    send.classList.toggle('is-stop', streaming);
    send.title = streaming ? '停止生成' : '发送';
    send.setAttribute('aria-label', streaming ? '停止生成' : '发送');
    send.innerHTML = streaming ? ICON.stop : ICON.send;
  }

  const newBtn = $('#btnNewAnalysis');
  if (newBtn) newBtn.disabled = streaming || !ready;

  const auto = $('#autoAnalyze');
  if (auto) {
    auto.disabled = !ready;
    auto.checked = ready && Boolean(state.ai.autoEnabled);
  }

  const thinkBtn = $('#btnThinkToggle');
  if (thinkBtn) {
    const on = Boolean(state.settings.ai.thinking);
    thinkBtn.classList.toggle('is-on', on);
    thinkBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    thinkBtn.textContent = on ? '深度思考' : '快速回答';
    thinkBtn.disabled = streaming;
  }

  const scanBtn = $('#btnScanSwaps');
  if (scanBtn) {
    scanBtn.disabled = streaming;
    scanBtn.classList.toggle('is-on', state.ai.mode === 'scan');
    scanBtn.title = streaming
      ? '全市场扫描进行中…'
      : '全市场永续扫描：量化初筛全市场 USDT 永续（约 10 秒），再由 AI 精挑估计胜率最高的前三个做多/做空机会（约 30–60 秒，扫描固定使用快速模式）';
  }
}

function parseAiVerdict(text) {
  const head = String(text || '').slice(0, 700);
  let dir = null;
  let conf = null;
  let risk = null;
  const m = head.match(/【方向】\s*[:：]?\s*(做多|做空|观望)/);
  if (m) dir = m[1];
  if (!dir) {
    const m2 = head.match(/(?:建议|倾向|操作|策略)\s*[:：]?\s*(做多|做空|观望)/);
    if (m2) dir = m2[1];
  }
  const c = head.match(/【置信度】\s*[:：]?\s*(\d{1,3})\s*%?/);
  if (c) conf = Math.max(0, Math.min(100, Number(c[1])));
  const rk = head.match(/【风险】\s*[:：]?\s*(低|中|高)/);
  if (rk) risk = rk[1];
  if (!dir) return null;
  return { dir, conf, risk, tone: dir === '做多' ? 'long' : dir === '做空' ? 'short' : 'wait' };
}

function ruleVerdict(sum) {
  if (!sum) return null;
  if (sum.score >= 15) return { dir: '做多', tone: 'long', note: sum.label };
  if (sum.score <= -15) return { dir: '做空', tone: 'short', note: sum.label };
  return { dir: '观望', tone: 'wait', note: sum.label };
}

/* 全市场扫描：从 AI 回答开头解析前五名（【第N】合约 做多 胜率 78%），以及额外推荐清单 */
function parseScanTop(text) {
  const lines = String(text || '').split(/\r?\n/).slice(0, 30);
  const rankMap = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5 };
  const found = new Map();
  for (const raw of lines) {
    const t = raw.replace(/[*`#]/g, '').trim();
    if (!t.startsWith('【')) continue;
    const hm = t.match(/^【\s*第\s*([一二三四五12345])\s*】\s*(.+)$/);
    if (!hm) continue;
    const rank = rankMap[hm[1]];
    if (!rank || found.has(rank)) continue;
    const rest = hm[2];
    const im = rest.match(/[A-Z0-9][A-Z0-9]*(?:-[A-Z0-9]+)+/);
    const dm = rest.match(/做多|做空/);
    if (!im || !dm) continue;
    const tail = rest.slice(dm.index + dm[0].length);
    const wm = tail.match(/(\d{1,3})\s*%/);
    found.set(rank, {
      rank,
      instId: im[0].toUpperCase(),
      dir: dm[0],
      win: wm ? Math.max(0, Math.min(100, Number(wm[1]))) : null
    });
  }
  return [...found.values()].sort((a, b) => a.rank - b.rank);
}

/* 解析「## 额外推荐」清单：- 合约instId | 方向 | 入场 XX | 止损 XX | 第一目标 XX | 理由 */
function parseScanExtra(text, topIds) {
  const src = String(text || '');
  const start = src.search(/^##\s*额外推荐/m);
  if (start < 0) return [];
  const after = src.slice(start);
  const end = after.slice(10).search(/^##\s/m);
  const section = end >= 0 ? after.slice(0, end + 10) : after;
  const out = [];
  const seen = new Set(topIds);
  for (const raw of section.split('\n')) {
    const t = raw.replace(/[*`#]/g, '').trim();
    if (!/^-\s/.test(t)) continue;
    const im = t.match(/[A-Z0-9][A-Z0-9]*(?:-[A-Z0-9]+)+/);
    if (!im) continue;
    const instId = im[0].toUpperCase();
    const dm = t.match(/做多|做空/);
    if (!dm || seen.has(instId)) continue;
    seen.add(instId);
    const parts = t.replace(/^-\s*/, '').split('|').map((x) => x.trim());
    const entry = parts.find((p) => /入场/.test(p))?.replace(/入场[:：]?/, '').trim() || '';
    const stop = parts.find((p) => /止损/.test(p))?.replace(/止损[:：]?/, '').trim() || '';
    const target = parts.find((p) => /目标/.test(p))?.replace(/第一目标[:：]?/, '').trim() || '';
    const reason = parts.length >= 5 ? parts[parts.length - 1] : (parts[parts.length - 1] || '');
    out.push({ instId, dir: dm[0], entry, stop, target, reason });
    if (out.length >= 12) break;
  }
  return out;
}

function renderScanPodium() {
  const el = $('#aiVerdict');
  if (!el) return;
  const scan = state.ai.scan;
  const top = Array.isArray(state.ai.scanTop) ? state.ai.scanTop : [];
  const streaming = Boolean(state.ai.streaming);
  if (!top.length) {
    if (!streaming && !state.ai.content) {
      el.innerHTML = '';
      return;
    }
    const note = state.ai.statusText || (state.ai.content
      ? '正在解析前三名…'
      : scan
        ? 'AI 正在从候选池里筛选并计算入场 / 止损 / 目标…'
        : '正在读取全市场永续合约行情…');
    const stat = scan
      ? `已量化初筛 ${scan.totalSwaps} 个 USDT 永续 · 深析 ${scan.analyzedCount} 个活跃合约 · 成交额覆盖 ${scan.volumeCoveragePct}%`
      : `扫描周期 ${barLabel(state.bar)}`;
    el.innerHTML = `<div class="scan-card scan-card--wait"><div class="scan-card__head"><span class="scan-card__title">全市场永续扫描</span><span class="scan-card__stat">${escapeHtml(stat)}</span></div><div class="scan-card__wait"><span class="stream-cursor"></span><span>${escapeHtml(note)}</span></div></div>`;
    return;
  }
  const cand = new Map((scan?.candidates || []).map((c) => [c.instId, c]));
  const cards = top.map((it) => {
    const c = cand.get(it.instId) || {};
    const meta = getMeta(it.instId);
    const ticker = meta.ticker || it.instId.split('-')[0];
    const showName = meta.name && meta.name !== meta.ticker && meta.name !== meta.base;
    const tone = it.dir === '做多' ? 'long' : 'short';
    const chgCls = pctClass(c.chg24h);
    const chgHtml = c.chg24h != null ? ` <i class="${chgCls}">${escapeHtml(fmtPct(c.chg24h))}</i>` : '';
    const heldBadge = c.held ? '<span class="scan-rank__held">★持仓</span>' : '';
    return `<button type="button" class="scan-rank scan-rank--${tone}" data-scan-inst="${escapeHtml(it.instId)}" title="${escapeHtml(it.instId)}${meta.name ? ` · ${escapeHtml(meta.name)}` : ''} · 点击切换到该合约图表">
      <span class="scan-rank__no">${it.rank}</span>
      <span class="scan-rank__main">
        <span class="scan-rank__sym">${escapeHtml(ticker)}${heldBadge}${showName ? `<small>${escapeHtml(meta.name)}</small>` : ''}</span>
        <span class="scan-rank__sub">${c.price != null ? escapeHtml(fmtPrice(c.price, c.price)) : escapeHtml(it.instId)}${chgHtml}</span>
      </span>
      <span class="scan-rank__side">
        <b class="scan-rank__dir scan-rank__dir--${tone}">${escapeHtml(it.dir)}</b>
        <em class="scan-rank__win">${it.win != null ? `估计胜率 ${it.win}%` : '估计胜率 —'}</em>
      </span>
    </button>`;
  }).join('');
  const metaLine = scan
    ? `扫描 ${scan.totalSwaps} 个 USDT 永续 · 深析 ${scan.analyzedCount} 个 · 成交额覆盖 ${scan.volumeCoveragePct}% · ${barLabel(scan.bar)}`
    : '';
  // AI 额外推荐（仔细推演后认为值得入场的机会，数量不限）
  const extra = Array.isArray(state.ai.scanExtra) ? state.ai.scanExtra : [];
  const extraHtml = extra.length
    ? `<div class="scan-extra">
        <div class="scan-extra__head"><span class="scan-extra__title">🧠 AI 深度推演 · 额外推荐（${extra.length} 个）</span><span class="scan-extra__note">除前五名外，AI 仔细分析后认为值得入场的机会</span></div>
        <div class="scan-extra__list">${extra.map((x) => `<button type="button" class="scan-extra__item scan-extra__item--${x.dir === '做多' ? 'long' : 'short'}" data-scan-inst="${escapeHtml(x.instId)}" title="${escapeHtml(x.instId)} · 点击切换到该合约图表">
          <b class="scan-extra__sym">${escapeHtml(x.instId.split('-')[0])}<small>${escapeHtml(x.dir)}</small></b>
          <span class="scan-extra__nums">${[x.entry && `入场 ${escapeHtml(x.entry)}`, x.stop && `止损 ${escapeHtml(x.stop)}`, x.target && `目标 ${escapeHtml(x.target)}`].filter(Boolean).join(' · ') || '—'}</span>
          <span class="scan-extra__reason">${escapeHtml(String(x.reason || '').slice(0, 60))}</span>
        </button>`).join('')}</div>
      </div>`
    : '';
  el.innerHTML = `<div class="scan-podium">
    <div class="scan-podium__head"><span class="scan-podium__title">全市场永续扫描 · 估计胜率前五</span><span class="scan-podium__meta">${escapeHtml(metaLine)}</span></div>
    <div class="scan-podium__grid">${cards}</div>
    ${extraHtml}
    <div class="scan-podium__foot">点击卡片可切换到该合约图表 · 胜率为 AI 综合评分、盈亏比、量能与资金费率后的估计值 · 自动下单已停用，仅作参考</div>
  </div>`;
}

function renderAiVerdict() {
  const el = $('#aiVerdict');
  if (!el) return;
  if (state.ai.mode === 'scan') {
    renderScanPodium();
    return;
  }
  const sum = state.analytics?.summary;
  const rv = sum ? ruleVerdict(sum) : null;
  const aiV = state.ai.verdict;
  if (!rv && !aiV && !state.ai.streaming) {
    el.innerHTML = '';
    return;
  }
  const ruleHtml = rv
    ? `<div class="vcard vcard--${rv.tone}">
        <span class="vcard__label">规则引擎 <small>评分 ${sum.score > 0 ? '+' : ''}${sum.score}</small></span>
        <b class="vcard__dir">${rv.dir}</b>
        <span class="vcard__sub">${escapeHtml(rv.note)} · 置信度 ${sum.confidence}%</span>
      </div>`
    : `<div class="vcard vcard--wait"><span class="vcard__label">规则引擎</span><b class="vcard__dir vcard__dir--wait">—</b><span class="vcard__sub">等待 K 线数据</span></div>`;
  let aiHtml;
  if (aiV) {
    const diff = rv && rv.dir !== '观望' && aiV.dir !== '观望' && rv.dir !== aiV.dir;
    const riskCls = aiV.risk === '高' ? 'risk-high' : aiV.risk === '中' ? 'risk-mid' : aiV.risk === '低' ? 'risk-low' : '';
    const riskTxt = aiV.risk ? ` · <span class="vcard__risk ${riskCls}">风险${aiV.risk}</span>` : '';
    const ps = state.ai.predStats;
    const learnTxt = ps && ps.total ? ` · <span class="vcard__learn" title="AI 从历史研判结算中学习：${ps.win} 对 ${ps.lose} 错，每次复盘的经验规则会强制注入后续分析">学习 ${state.ai.lessonsCount || 0} 课 · 胜率 ${ps.winRate}%</span>` : '';
    const weakTxt = state.ai.weakModel ? ' · <span class="vcard__risk risk-high" title="主力模型限流，本次由备用小模型回答，质量较低">备用小模型</span>' : '';
    aiHtml = `<div class="vcard vcard--${aiV.tone}">
        <span class="vcard__label">AI 分析 <small>${escapeHtml(state.ai.model || state.settings.ai.model || '')}</small></span>
        <b class="vcard__dir">${aiV.dir}</b>
        <span class="vcard__sub">${aiV.conf != null ? `置信度 ${aiV.conf}%` : '已给出方向'}${riskTxt}${learnTxt}${weakTxt}${diff ? ' · 与规则相反' : ''}</span>
      </div>`;
  } else if (state.ai.streaming) {
    aiHtml = `<div class="vcard vcard--wait"><span class="vcard__label">AI 分析</span><b class="vcard__dir vcard__dir--wait">…</b><span class="vcard__sub">${escapeHtml(state.ai.statusText || '正在分析，方向生成后立刻显示')}</span></div>`;
  } else {
    aiHtml = `<div class="vcard vcard--wait"><span class="vcard__label">AI 分析</span><b class="vcard__dir vcard__dir--wait">待分析</b><span class="vcard__sub">点右侧 AI 分析获取做多/做空建议</span></div>`;
  }
  el.innerHTML = `<div class="verdict-card">
    <div class="verdict-card__head"><span>当前操作倾向</span><span class="verdict-card__hint">做多 = 看涨开多 · 做空 = 看跌开空</span></div>
    <div class="verdict-card__grid">${ruleHtml}${aiHtml}</div>
  </div>`;
}

function updateAiFootNote(text) {
  const el = $('#aiFootNote');
  if (el && text != null) el.textContent = text;
}

function renderAiMini() {
  const el = $('#aiMini');
  renderAiVerdict();
  if (!el) return;
  const s = state.analytics?.summary;
  const t = state.ticker;
  if (!s || !t) {
    el.innerHTML = '';
    return;
  }
  const cls = s.bias === 'bull' ? 'is-bull' : s.bias === 'bear' ? 'is-bear' : 'is-flat';
  const pctCls = pctClass(t.changePct24h);
  const pctColor = pctCls === 'up' ? '#f6465d' : pctCls === 'down' ? '#0ecb81' : '#7b8491';
  el.innerHTML = `<div class="ai-mini__score ${cls}">${s.score > 0 ? '+' : ''}${s.score}<small>/100</small></div><div class="ai-mini__info"><b>${escapeHtml(s.label)} · 规则引擎评分</b><small>置信度 ${s.confidence}% · 趋势 ${fmtSigned(s.dims.trend)} / 动能 ${fmtSigned(s.dims.momentum)} / 量能 ${fmtSigned(s.dims.volume)}</small></div><div class="ai-mini__price">${fmtPrice(t.last, t.last)}<br><span style="color:${pctColor};font-size:10px">${fmtPct(t.changePct24h)}</span></div>`;
}

function isDefaultQuestion(q) {
  return String(q || '').trim() === DEFAULT_QUESTION;
}

function buildAiArticleShell(q, meta, mode = 'analyze') {
  const out = $('#aiOutput');
  if (!out) return;
  state.ai.emptyShown = false;
  $('.pane--ai')?.classList.add('has-article');
  const isScan = mode === 'scan';
  const assetChip = isScan
    ? `全市场永续扫描 · ${escapeHtml(barLabel(state.bar))}`
    : `${escapeHtml(state.meta?.ticker || '')} · ${escapeHtml(barLabel(state.bar))} · 规则评分 ${meta?.score != null ? meta.score : '—'}`;
  out.innerHTML = `<article class="ai-article" id="aiArticle">
    <div class="ai-article__head" id="aiArticleHead">
      <span class="ai-meta-chip" id="aiMetaAsset">${assetChip}</span>
      <span class="ai-meta-chip ai-meta-chip--model" id="aiMetaModel">模型 ${escapeHtml(state.settings.ai.model)}</span>
    </div>
    <div class="ai-question" id="aiQuestion"${!isScan && isDefaultQuestion(q) ? ' hidden' : ''}><b>ASK</b><span>${escapeHtml(q)}</span></div>
    <div class="ai-content" id="aiContent"><span class="stream-cursor"></span></div>
    <div id="aiErrorSlot"></div>
    <div class="ai-article__foot" id="aiArticleFoot"><span class="ai-foot-note" id="aiFootNote">正在读取最新行情并连接模型…</span></div>
  </article>`;
  out.scrollTop = 0;
}

function scheduleAiContentRender() {
  if (state.ai.renderRaf) return;
  state.ai.renderRaf = requestAnimationFrame(() => {
    state.ai.renderRaf = 0;
    const contentEl = $('#aiContent');
    const out = $('#aiOutput');
    if (!contentEl || !out) return;
    const nearBottom = out.scrollHeight - out.scrollTop - out.clientHeight < 90;
    const think = state.ai.reasoning
      ? (state.ai.content
        ? `<details class="ai-think"><summary>深度思考过程 · ${state.ai.reasoning.length} 字</summary><pre>${escapeHtml(state.ai.reasoning)}</pre></details>`
        : `<div class="ai-think ai-think--live"><div class="ai-think__head"><span class="stream-cursor"></span>深度思考中… 已推理 ${state.ai.reasoning.length} 字 · 正文稍后自动开始</div><div class="ai-think__tail">${escapeHtml(state.ai.reasoning.replace(/\s+/g, ' ').trim().slice(-170))}</div></div>`)
      : '';
    contentEl.innerHTML = think + renderMarkdown(state.ai.content) + (state.ai.streaming ? '<span class="stream-cursor"></span>' : '');
    if (state.ai.streaming && nearBottom) out.scrollTop = out.scrollHeight;
  });
}

function finalizeAiArticle() {
  if (state.ai.mode === 'scan') {
    const parsed = parseScanTop(state.ai.content);
    if (parsed.length) {
      state.ai.scanTop = parsed;
      state.ai.scanSig = parsed.map((x) => `${x.rank}:${x.instId}:${x.dir}:${x.win}`).join('|');
      // AI 额外推荐（数量不限）：从正文「## 额外推荐」节解析
      state.ai.scanExtra = parseScanExtra(state.ai.content, parsed.map((x) => x.instId));
    } else {
      state.ai.scanExtra = [];
    }
  } else {
    const finalVerdict = parseAiVerdict(state.ai.content);
    if (finalVerdict) state.ai.verdict = finalVerdict;
  }
  renderAiVerdict();
  const contentEl = $('#aiContent');
  if (contentEl) {
    const think = state.ai.reasoning
      ? `<details class="ai-think"><summary>深度思考过程 · ${state.ai.reasoning.length} 字</summary><pre>${escapeHtml(state.ai.reasoning)}</pre></details>`
      : '';
    contentEl.innerHTML = think + renderMarkdown(state.ai.content);
  }
  const errSlot = $('#aiErrorSlot');
  if (errSlot) {
    errSlot.innerHTML = state.ai.error
      ? `<div class="ai-error-box"><span>!</span><div><b>生成中断</b>${escapeHtml(state.ai.error)}<div style="margin-top:7px"><button type="button" class="btn btn--ghost btn--sm" data-ai-action="retry">重试本次分析</button></div></div></div>`
      : '';
  }
  const foot = $('#aiArticleFoot');
  if (foot) {
    const note = state.ai.error
      ? '输出不完整 · 可重试或换用其他模型'
      : state.ai.stopped
        ? '已手动停止生成 · 内容未完整'
        : `由 ${state.ai.model || state.settings.ai.model} 生成${state.ai.mode === 'scan' ? ' · 全市场扫描' : ''} · 本地时间 ${fmtLocalTime(Date.now(), 'clock')}`;
    foot.innerHTML = `<span class="ai-foot-note">${escapeHtml(note)}</span><span class="ai-article__tools"><button type="button" class="ai-copy-btn ai-speak-btn" id="btnAiSpeak" data-ai-action="speak">${ICON.speak}<span>朗读</span></button><button type="button" class="ai-copy-btn" data-ai-action="copy">${ICON.copy}<span>复制</span></button></span>`;
    updateSpeakBtn();
  }
  state.ai.copyText = state.ai.content;
}

function scheduleAuto(delay = 300000) {
  cancelAuto();
  if (!state.ai.autoEnabled || !isAiReady()) return;
  state.ai.autoTimer = setTimeout(() => {
    state.ai.autoTimer = null;
    if (state.ai.autoEnabled && isAiReady() && !state.ai.streaming) {
      startAnalysis(DEFAULT_QUESTION, { source: 'auto' });
    }
  }, delay);
}

async function startAnalysis(question = DEFAULT_QUESTION, opts = {}) {
  if (!isAiReady()) {
    openSettings();
    return;
  }
  const source = opts.source === 'auto' ? 'auto' : 'user';
  const mode = opts.mode === 'scan' ? 'scan' : 'analyze';
  if (state.ai.streaming) {
    if (source !== 'user') return;
    if (state.ai.source === 'auto') {
      // 后台自动分析正在跑：用户手动发起时抢占，终止自动分析并立即用这次的请求重新开始
      state.ai.pendingRun = { question: String(question || ''), mode };
      try { state.ai.controller?.abort(); } catch { /* ignore */ }
      return;
    }
    toast('上一条分析还在生成，可先点右下角停止按钮，或等它完成', 'info', 2400);
    return;
  }
  if (state.voice.listening) cancelVoice();
  stopSpeaking();

  cancelAuto();
  const fallbackQ = mode === 'scan' ? SCAN_QUESTION : DEFAULT_QUESTION;
  const q = String(question || fallbackQ).trim().slice(0, 2000) || fallbackQ;
  const runId = ++state.ai.runId;
  const controller = new AbortController();
  Object.assign(state.ai, {
    streaming: true,
    content: '',
    error: null,
    question: q,
    model: state.settings.ai.model,
    controller,
    source,
    mode,
    scan: null,
    scanTop: [],
    scanExtra: [],
    scanSig: '',
    startedAt: Date.now(),
    stopped: false,
    lastRunAt: null,
    meta: null,
    reasoning: '',
    copyText: '',
    verdict: null,
    statusText: ''
  });
  const isScan = mode === 'scan';
  // 全市场扫描报告信息量大：自动进入宽屏报告模式，避免在窄栏里往下滑看不全
  if (isScan && !state.aiWide) {
    state.aiWide = true;
    persistUi();
    applyAiWide();
    toast('已进入宽屏报告模式：领奖台与完整报告一目了然，看完可点右上角收起', 'info', 4200);
  }
  const history = isScan ? [] : state.ai.history.slice(-8);
  buildAiArticleShell(q, state.analytics?.summary, mode);
  updateAiStreamingUi();

  try {
    const res = await fetch(isScan ? '/api/ai/scan' : '/api/ai/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(isScan
        ? { bar: state.bar, question: q }
        : { instId: state.instId, bar: state.bar, question: q, history, thinking: opts.forceQuick === true ? false : undefined }),
      signal: controller.signal
    });
    if (runId !== state.ai.runId) return;
    if (!res.ok) {
      let msg = `AI 服务请求失败（HTTP ${res.status}）`;
      try {
        const j = await res.json();
        if (j?.error) msg = j.error;
      } catch { /* ignore */ }
      throw new Error(msg);
    }
    if (!res.body) throw new Error('当前浏览器不支持流式响应读取');

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';

    while (true) {
      let chunk;
      try {
        chunk = await reader.read();
      } catch (err) {
        if (err?.name === 'AbortError') throw err;
        throw new Error('读取 AI 输出时连接中断，请检查网络后重试');
      }
      if (chunk.done) break;
      if (runId !== state.ai.runId) {
        try { await reader.cancel(); } catch { /* ignore */ }
        return;
      }
      buffer += decoder.decode(chunk.value, { stream: true });
      let sep;
      while ((sep = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);
        const payload = block.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
        if (!payload) continue;
        let evt;
        try { evt = JSON.parse(payload); } catch { continue; }
        if (evt.type === 'meta') {
          state.ai.meta = evt;
          if (evt.model) state.ai.model = evt.model;
          const mEl = $('#aiMetaModel');
          if (mEl) mEl.textContent = `模型 ${state.ai.model || state.settings.ai.model}`;
          const aEl = $('#aiMetaAsset');
          if (evt.mode === 'scan' && evt.scan) {
            state.ai.scan = evt.scan;
            state.ai.mode = 'scan';
            if (aEl) {
              aEl.textContent = `全市场永续扫描 · 初筛 ${evt.scan.totalSwaps} 个 · 深析 ${evt.scan.analyzedCount} 个 · 成交额覆盖 ${evt.scan.volumeCoveragePct}%`;
            }
            const posNote = evt.accountIncluded
              ? `已量化初筛 ${evt.scan.totalSwaps} 个 USDT 永续（深析 ${evt.scan.analyzedCount} 个、覆盖成交额 ${evt.scan.volumeCoveragePct}%），已读取账户${Number(evt.positionCount) > 0 ? ` ${evt.positionCount} 个持仓` : '（空仓）'}，AI 正在从 ${evt.scan.candidates.length} 个候选里精选前三…`
              : `已量化初筛 ${evt.scan.totalSwaps} 个 USDT 永续（深析 ${evt.scan.analyzedCount} 个、覆盖成交额 ${evt.scan.volumeCoveragePct}%），AI 正在从 ${evt.scan.candidates.length} 个候选里精选前三…`;
            updateAiFootNote(posNote);
            updateAiStreamingUi();
            renderAiVerdict();
          } else {
            if (aEl) aEl.textContent = `${evt.ticker || state.meta?.ticker || ''} · ${barLabel(evt.bar || state.bar)} · 规则评分 ${evt.score ?? '—'}`;
            const posNote = evt.accountIncluded
              ? (Number(evt.positionCount) > 0
                ? `已读取账户持仓 ${evt.positionCount} 个${evt.hasCurrentPosition ? '（含当前标的）' : ''}，正在生成方向判断…`
                : '已读取账户（当前空仓），正在读取行情并生成方向判断…')
              : '模型已连接，正在读取行情并生成方向判断…';
            updateAiFootNote(posNote);
          }
        } else if (evt.type === 'scan') {
          if (typeof evt.note === 'string' && evt.note) {
            state.ai.statusText = evt.note;
            updateAiFootNote(evt.note);
            updateAiStreamingUi();
            renderAiVerdict();
          }
        } else if (evt.type === 'model') {
          if (evt.model) {
            state.ai.model = evt.model;
            state.ai.weakModel = /^glm-4-flash-250414$/i.test(evt.model);
            const mEl = $('#aiMetaModel');
            if (mEl) mEl.textContent = `模型 ${state.ai.model}${state.ai.weakModel ? '（备用小模型）' : ''}`;
            updateAiFootNote(evt.reason || `已切换模型 ${evt.model}`);
            updateAiStreamingUi();
            renderAiVerdict();
          }
        } else if (evt.type === 'status') {
          let note = '';
          if (evt.phase === 'queued') note = `前方有一条分析正在生成，已自动排队（第 ${(Number(evt.ahead) || 0) + 1} 位）…`;
          else if (evt.phase === 'fallback') note = `${evt.reason || '主模型限流'}，正在用备用模型继续…`;
          else if (evt.phase === 'retry') note = `${evt.reason || '模型服务限流'}，${Math.max(1, Math.round((Number(evt.wait) || 0) / 1000))} 秒后自动重试（第 ${evt.attempt} 次）…`;
          if (note) {
            state.ai.statusText = note;
            updateAiFootNote(note);
            updateAiStreamingUi();
            renderAiVerdict();
          }
        } else if (evt.type === 'reasoning') {
          if (typeof evt.content === 'string' && evt.content) {
            if (state.ai.statusText) {
              state.ai.statusText = '';
              updateAiFootNote('正在深度思考，推理完成后会自动开始生成正文…');
            }
            state.ai.reasoning += evt.content;
            updateAiLiveBadge();
            scheduleAiContentRender();
          }
        } else if (evt.type === 'delta') {
          if (typeof evt.content === 'string' && evt.content) {
            if (state.ai.statusText) {
              state.ai.statusText = '';
              updateAiFootNote('正在流式输出分析内容…');
            }
            state.ai.content += evt.content;
            if (state.ai.mode === 'scan') {
              const parsed = parseScanTop(state.ai.content);
              if (parsed.length) {
                const sig = parsed.map((x) => `${x.rank}:${x.instId}:${x.dir}:${x.win}`).join('|');
                if (sig !== state.ai.scanSig) {
                  state.ai.scanSig = sig;
                  state.ai.scanTop = parsed;
                  renderAiVerdict();
                }
              }
            } else {
              const v = parseAiVerdict(state.ai.content);
              if (v && (!state.ai.verdict || (v.conf != null && state.ai.verdict.conf == null))) {
                state.ai.verdict = v;
                renderAiVerdict();
              }
            }
            scheduleAiContentRender();
            updateAiLiveBadge();
          }
        } else if (evt.type === 'done') {
          if (evt.predStats) state.ai.predStats = evt.predStats;
          if (evt.lessonsCount != null) state.ai.lessonsCount = evt.lessonsCount;
        } else if (evt.type === 'error') {
          throw new Error(evt.message || 'AI 分析失败');
        }
      }
    }

    if (runId !== state.ai.runId) return;
    if (!state.ai.content.trim()) throw new Error('AI 模型没有返回任何内容，请稍后重试或检查模型配置');
    state.ai.error = null;
    state.ai.lastRunAt = Date.now();
    if (state.ai.mode !== 'scan') {
      state.ai.history.push({ role: 'user', content: q }, { role: 'assistant', content: state.ai.content });
      if (state.ai.history.length > 8) state.ai.history = state.ai.history.slice(-8);
    }
  } catch (err) {
    if (runId !== state.ai.runId) return;
    if (err?.name === 'AbortError' || controller.signal.aborted) {
      state.ai.stopped = Boolean(state.ai.content.trim());
      state.ai.error = null;
    } else {
      state.ai.error = err?.message || 'AI 分析失败，请稍后重试';
    }
  } finally {
    if (runId === state.ai.runId) {
      state.ai.streaming = false;
      state.ai.controller = null;
      if (state.ai.renderRaf) {
        cancelAnimationFrame(state.ai.renderRaf);
        state.ai.renderRaf = 0;
      }
      if (state.ai.content.trim()) {
        finalizeAiArticle();
      } else if (state.ai.error) {
        showAiErrorState(state.ai.error);
      } else {
        showAiIdle();
      }
      updateAiStreamingUi();
      if (state.ai.autoEnabled && isAiReady() && !state.ai.stopped && state.ai.mode !== 'scan') scheduleAuto(300000);
      const pendingRun = state.ai.pendingRun;
      state.ai.pendingRun = null;
      if (pendingRun) {
        setTimeout(() => startAnalysis(pendingRun.question || undefined, { source: 'user', mode: pendingRun.mode }), 40);
      }
    }
  }
}

/* ==========================================================================
   语音输入（Web Speech API）+ 语音朗读（SpeechSynthesis）
   ========================================================================== */

function plainTextForSpeech(md) {
  let s = String(md || '');
  s = s.replace(/```[\s\S]*?```/g, ' 。代码块略。 ');
  s = s.replace(/`([^`]+)`/g, '$1');
  s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, '');
  s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  s = s.replace(/<[^>]+>/g, '');
  s = s.replace(/^\s{0,3}#{1,6}\s+/gm, '');
  s = s.replace(/^\s{0,3}>\s?/gm, '');
  s = s.replace(/^\s*\|?[\s:|-]+\|?\s*$/gm, '');
  s = s.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/__([^_]+)__/g, '$1');
  s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1$2');
  s = s.replace(/\|/g, ' ，');
  s = s.replace(/^\s*[-*+]\s+/gm, '');
  s = s.replace(/^\s*(\d+)\.\s+/gm, '$1、');
  s = s.replace(/[ \t]{2,}/g, ' ');
  s = s.replace(/\n+/g, '。');
  s = s.replace(/[，、]\s*。/g, '。');
  s = s.replace(/。{2,}/g, '。');
  s = s.replace(/^[。\s]+|[。\s]+$/g, '');
  return s.trim();
}

function splitSpeechChunks(text, maxLen = 170) {
  const parts = [];
  const sentences = text.split(/(?<=[。！？!?；;])/);
  let buf = '';
  for (const raw of sentences) {
    const piece = raw.trim();
    if (!piece) continue;
    if (piece.length > maxLen) {
      if (buf) { parts.push(buf); buf = ''; }
      for (let i = 0; i < piece.length; i += maxLen) parts.push(piece.slice(i, i + maxLen));
      continue;
    }
    if ((buf + piece).length > maxLen) { parts.push(buf); buf = piece; }
    else buf += piece;
  }
  if (buf) parts.push(buf);
  return parts.filter(Boolean);
}

function updateSpeakBtn() {
  const btn = $('#btnAiSpeak');
  if (!btn) return;
  const on = Boolean(state.voice.speaking);
  btn.classList.toggle('is-on', on);
  const label = btn.querySelector('span');
  if (label) label.textContent = on ? '停止' : '朗读';
  btn.title = on ? '停止朗读' : '朗读这份分析（语音播报）';
}

function stopSpeaking() {
  const v = state.voice;
  v.speaking = false;
  v.speakLeft = 0;
  clearTimeout(v.speakTimer);
  try { if ('speechSynthesis' in window) window.speechSynthesis.cancel(); } catch { /* ignore */ }
  updateSpeakBtn();
}

function speakAiContent() {
  if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
    toast('当前浏览器不支持语音朗读，请用 Chrome 或 Edge', 'error', 3200);
    return;
  }
  const v = state.voice;
  if (v.speaking) { stopSpeaking(); return; }
  const text = plainTextForSpeech(state.ai.content || '');
  if (!text) { toast('还没有可朗读的分析内容', 'info', 2200); return; }
  const chunks = splitSpeechChunks(text, 170);
  if (!chunks.length) return;
  const synth = window.speechSynthesis;
  try { synth.cancel(); } catch { /* ignore */ }
  let zhVoice = null;
  try {
    const voices = synth.getVoices() || [];
    zhVoice = voices.find((x) => /^zh[-_]?(CN|Hans)/i.test(x.lang)) || voices.find((x) => /^zh/i.test(x.lang)) || null;
  } catch { /* ignore */ }
  v.speaking = true;
  v.speakLeft = chunks.length;
  updateSpeakBtn();
  const finishOne = (ok) => {
    if (!v.speaking) return;
    v.speakLeft -= 1;
    if (v.speakLeft <= 0 || !ok) {
      clearTimeout(v.speakTimer);
      v.speaking = false;
      v.speakLeft = 0;
      updateSpeakBtn();
    }
  };
  chunks.forEach((chunk) => {
    const u = new SpeechSynthesisUtterance(chunk);
    u.lang = 'zh-CN';
    u.rate = 1.05;
    u.pitch = 1;
    if (zhVoice) u.voice = zhVoice;
    u.onend = () => finishOne(true);
    u.onerror = () => finishOne(false);
    synth.speak(u);
  });
  // 兜底：个别浏览器不触发 onend，按语速估算超时后自动复位
  clearTimeout(v.speakTimer);
  const estMs = Math.max(15000, Math.round(text.length / 4) * 1000 + 30000);
  v.speakTimer = setTimeout(() => {
    if (!v.speaking) return;
    v.speaking = false;
    v.speakLeft = 0;
    updateSpeakBtn();
    try { synth.cancel(); } catch { /* ignore */ }
  }, estMs);
}

function voiceSetUi() {
  const btn = $('#btnAiMic');
  const input = $('#aiInput');
  const on = Boolean(state.voice.listening);
  if (btn) {
    btn.classList.toggle('is-listening', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.title = on ? '正在聆听… 点一下结束并发送' : '语音输入：点一下开始说话，再点一下结束并发送';
    btn.setAttribute('aria-label', btn.title);
  }
  if (input) {
    input.placeholder = on ? '正在聆听… 说完再点一下麦克风发送' : '向 AI 追问，或点左侧麦克风直接说话…';
  }
}

function voiceErrorText(code) {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return '麦克风权限被拒绝：请点浏览器地址栏左侧的图标，允许使用麦克风后再试';
    case 'audio-capture':
      return '没有检测到可用的麦克风设备';
    case 'network':
      return '语音识别需要联网（浏览器语音服务连接失败），可以先用打字输入';
    case 'language-not-supported':
      return '当前浏览器不支持中文语音识别';
    default:
      return '语音识别失败，请再试一次或直接打字';
  }
}

function buildVoiceRec() {
  const rec = new SpeechRec();
  rec.lang = 'zh-CN';
  rec.continuous = true;
  rec.interimResults = true;
  rec.maxAlternatives = 1;
  rec.onresult = (e) => {
    const v = state.voice;
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i += 1) {
      const r = e.results[i];
      const txt = (r && r[0] && r[0].transcript) || '';
      if (r.isFinal) {
        const piece = txt.trim();
        if (piece) {
          const needSpace = /[A-Za-z0-9]$/.test(v.finalText) && /^[A-Za-z0-9]/.test(piece);
          v.finalText += (needSpace ? ' ' : '') + piece;
        }
      } else {
        interim += txt;
      }
    }
    v.interim = interim;
    v.restarts = 0;
    const input = $('#aiInput');
    if (input) {
      input.value = `${v.base}${v.finalText}${v.interim}`;
      autoGrowInput();
    }
  };
  rec.onerror = (e) => {
    const code = (e && e.error) || '';
    if (code === 'aborted' || code === 'no-speech') return;
    const v = state.voice;
    v.listening = false;
    v.ending = true;
    v.action = 'keep';
    toast(voiceErrorText(code), 'error', 3800);
  };
  rec.onend = () => {
    const v = state.voice;
    if (v.recog !== rec) return;
    v.recog = null;
    if (v.listening) {
      v.restarts += 1;
      if (v.restarts > 16) {
        v.listening = false;
        v.ending = true;
        v.action = 'keep';
        toast('一直没有听到声音，已自动结束语音输入', 'info', 2600);
        finishVoice();
        return;
      }
      v.interim = '';
      try {
        const next = buildVoiceRec();
        v.recog = next;
        next.start();
        return;
      } catch { /* fallthrough */ }
    }
    if (v.ending) finishVoice();
  };
  return rec;
}

function startVoice() {
  const v = state.voice;
  const input = $('#aiInput');
  if (!input) return;
  if (!isAiReady()) { openSettings(); return; }
  if (state.ai.streaming) { toast('AI 正在回答，等它说完再语音提问', 'info', 2400); return; }
  if (!SpeechRec) {
    toast('当前浏览器不支持语音输入，请用 Chrome 或 Edge 打开本页面', 'error', 3800);
    return;
  }
  stopSpeaking();
  v.base = input.value.trim() ? `${input.value.replace(/\s+$/, '')} ` : '';
  v.finalText = '';
  v.interim = '';
  v.restarts = 0;
  v.action = 'send';
  v.ending = false;
  v.listening = true;
  try {
    const rec = buildVoiceRec();
    v.recog = rec;
    rec.start();
  } catch (err) {
    v.listening = false;
    v.ending = false;
    v.recog = null;
    voiceSetUi();
    toast('无法启动语音识别（麦克风可能被其他程序占用），请稍后再试', 'error', 3600);
    return;
  }
  voiceSetUi();
  toast('开始聆听… 说完再点一下麦克风即可发送', 'info', 2200);
}

function stopVoice(send) {
  const v = state.voice;
  if (!v.listening) return;
  v.listening = false;
  v.ending = true;
  v.action = send ? 'send' : 'cancel';
  const rec = v.recog;
  voiceSetUi();
  if (rec) {
    try { rec.stop(); } catch { try { rec.abort(); } catch { /* ignore */ } }
  }
  clearTimeout(v.stopTimer);
  v.stopTimer = setTimeout(() => { if (v.ending) finishVoice(); }, 1200);
}

function finishVoice() {
  const v = state.voice;
  if (!v.ending) return;
  v.ending = false;
  v.listening = false;
  clearTimeout(v.stopTimer);
  v.recog = null;
  v.interim = '';
  const input = $('#aiInput');
  const action = v.action;
  voiceSetUi();
  if (!input) return;
  if (action === 'cancel') {
    input.value = v.base.trim();
    autoGrowInput();
    return;
  }
  const text = input.value.trim();
  if (!text) {
    input.value = v.base.trim();
    autoGrowInput();
    if (action === 'send') toast('没有听清，请再点麦克风说一次', 'info', 2400);
    return;
  }
  if (action === 'send' && !state.ai.streaming) {
    onSendAi();
    return;
  }
  input.value = text;
  autoGrowInput();
  if (action === 'send') toast('已转成文字，等当前回答结束后点发送', 'info', 2600);
}

function toggleVoice() {
  if (state.voice.listening) stopVoice(true);
  else startVoice();
}

function cancelVoice() {
  const v = state.voice;
  if (!v.listening) return;
  v.listening = false;
  v.ending = false;
  v.action = 'cancel';
  clearTimeout(v.stopTimer);
  const rec = v.recog;
  v.recog = null;
  if (rec) { try { rec.abort(); } catch { /* ignore */ } }
  v.interim = '';
  const input = $('#aiInput');
  if (input && v.base) { input.value = v.base.trim(); autoGrowInput(); }
  voiceSetUi();
}

function stopAiGeneration() {
  if (!state.ai.streaming || !state.ai.controller) return;
  try { state.ai.controller.abort(); } catch { /* ignore */ }
}

function onSendAi() {
  if (state.ai.streaming) {
    stopAiGeneration();
    return;
  }
  const v = state.voice;
  if (v.listening) {
    v.listening = false;
    v.ending = false;
    v.action = 'keep';
    clearTimeout(v.stopTimer);
    const rec = v.recog;
    v.recog = null;
    if (rec) { try { rec.abort(); } catch { /* ignore */ } }
    v.interim = '';
    voiceSetUi();
  }
  if (!isAiReady()) {
    openSettings();
    return;
  }
  const input = $('#aiInput');
  const q = input.value.trim();
  if (!q) {
    if (state.ai.content && !state.ai.error) {
      input.focus();
      return;
    }
    startAnalysis(DEFAULT_QUESTION);
    return;
  }
  input.value = '';
  autoGrowInput();
  startAnalysis(q);
}

function autoGrowInput() {
  const input = $('#aiInput');
  if (!input) return;
  input.style.height = 'auto';
  input.style.height = `${Math.min(96, Math.max(29, input.scrollHeight))}px`;
}

/* ==========================================================================
   AI 聊天室：独立弹窗、记录长期保留（localStorage）、AI 全数据权限
   ========================================================================== */

const CHAT_WELCOME = [
  '我在的，随便聊 👋',
  '',
  '在这个聊天室里我拥有全部数据权限，随时可以：',
  '- 读**当前标的**的完整技术面（K 线、均线、MACD / RSI / KDJ / BOLL、支撑阻力、评分方向）',
  '- 读**全市场 558 个 USDT 永续**实时概况（涨跌榜、成交额榜、BTC / ETH 风向标）',
  '- 读**你的 OKX 账户**（持仓、开仓均价、浮盈亏、资产总估值）',
  '',
  '行情、交易、闲聊、写东西、算数、代码，什么都可以直接问。记录会一直存着，下次打开还在。'
].join('\n');

const CHAT_MSG_CAP = 300;

function loadChatHistory() {
  try {
    const arr = JSON.parse(localStorage.getItem(LS_CHAT) || '[]');
    if (Array.isArray(arr)) {
      state.chat.msgs = arr
        .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
        .slice(-CHAT_MSG_CAP)
        .map((m) => ({ role: m.role, content: m.content.slice(0, 20000), ts: Number(m.ts) || 0, error: Boolean(m.error) }));
    }
  } catch {
    state.chat.msgs = [];
  }
}

function saveChatHistory() {
  try {
    localStorage.setItem(LS_CHAT, JSON.stringify(state.chat.msgs.slice(-CHAT_MSG_CAP)));
  } catch {
    // 存储满时丢弃最早的 50 条再试一次
    try {
      state.chat.msgs = state.chat.msgs.slice(-50);
      localStorage.setItem(LS_CHAT, JSON.stringify(state.chat.msgs));
    } catch { /* ignore */ }
  }
}

function chatTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function chatScrollBottom() {
  const el = $('#chatMsgs');
  if (el) el.scrollTop = el.scrollHeight;
}

function chatSubText() {
  const bits = [`模型 ${state.chat.model || state.settings.ai.model || '—'}`];
  bits.push('实时行情 / 全市场永续 / 你的持仓与资产');
  bits.push(`已存 ${state.chat.msgs.length} 条记录`);
  return bits.join(' · ');
}

function buildChatBubble(m) {
  const wrap = document.createElement('div');
  wrap.className = `chat-msg chat-msg--${m.role}${m.error ? ' chat-msg--err' : ''}`;
  if (m.role === 'user') {
    wrap.innerHTML = `<div class="chat-bubble">${escapeHtml(m.content).replace(/\n/g, '<br>')}</div><div class="chat-meta">${escapeHtml(chatTime(m.ts))}</div>`;
    return wrap;
  }
  const avatar = '<img class="chat-msg__avatar" src="/assets/qingtian.jpg" alt="情天">';
  let inner;
  if (m.streaming) {
    inner = m.content
      ? `${renderMarkdown(m.content + ' ▍')}<div class="chat-meta">正在生成…</div>`
      : `<div class="chat-typing"><i></i><i></i><i></i></div><div class="chat-meta">正在读取行情与账户数据…</div>`;
  } else {
    inner = `${renderMarkdown(m.content)}<div class="chat-meta">${m.error ? '发送失败' : escapeHtml(chatTime(m.ts))}</div>`;
  }
  wrap.innerHTML = `${avatar}<div class="chat-bubble chat-bubble--ai"><div class="ai-content chat-md">${inner}</div></div>`;
  return wrap;
}

function renderChat() {
  const el = $('#chatMsgs');
  if (!el) return;
  el.innerHTML = '';
  const msgs = state.chat.msgs;
  if (!msgs.length) {
    el.innerHTML = '<div class="chat-hint">还没有聊天记录，从下面随便说点什么开始吧。</div>';
    return;
  }
  const frag = document.createDocumentFragment();
  for (const m of msgs) frag.appendChild(buildChatBubble(m));
  el.appendChild(frag);
  chatScrollBottom();
}

function updateChatStreamingBubble() {
  const el = $('#chatMsgs');
  if (!el) return;
  const last = state.chat.msgs[state.chat.msgs.length - 1];
  if (!last || last.role !== 'assistant' || !last.streaming) return;
  const lastNode = el.lastElementChild;
  const fresh = buildChatBubble(last);
  if (lastNode) el.replaceChild(fresh, lastNode);
  else el.appendChild(fresh);
  chatScrollBottom();
}

function openChatRoom() {
  const modal = $('#chatModal');
  if (!modal) return;
  state.chat.open = true;
  loadChatHistory();
  if (!state.chat.msgs.length) {
    state.chat.msgs.push({ role: 'assistant', content: CHAT_WELCOME, ts: Date.now() });
    saveChatHistory();
  }
  modal.hidden = false;
  $('#chatSub').textContent = chatSubText();
  renderChat();
  setTimeout(() => $('#chatInput')?.focus(), 60);
}

function closeChatRoom() {
  const modal = $('#chatModal');
  if (!modal) return;
  state.chat.open = false;
  modal.hidden = true;
}

function autoGrowChat() {
  const input = $('#chatInput');
  if (!input) return;
  input.style.height = 'auto';
  input.style.height = `${Math.min(110, Math.max(29, input.scrollHeight))}px`;
}

function chatSetUi() {
  const streaming = state.chat.streaming;
  $('#btnChatSend').hidden = streaming;
  $('#btnChatStop').hidden = !streaming;
  $('#chatModal')?.classList.toggle('is-streaming', streaming);
}

function stopChatGeneration() {
  if (!state.chat.streaming) return;
  try { state.chat.controller?.abort(); } catch { /* ignore */ }
}

function clearChatHistory() {
  const btn = $('#btnChatClear');
  if (Date.now() - state.chat.clearArm > 2600) {
    state.chat.clearArm = Date.now();
    btn?.classList.add('is-arm');
    toast('再点一次「清空」按钮，确认清空全部聊天记录', 'warn', 2600);
    setTimeout(() => btn?.classList.remove('is-arm'), 2700);
    return;
  }
  state.chat.clearArm = 0;
  btn?.classList.remove('is-arm');
  if (state.chat.streaming) stopChatGeneration();
  state.chat.msgs = [];
  saveChatHistory();
  renderChat();
  $('#chatSub').textContent = chatSubText();
  toast('聊天记录已清空', 'info', 2200);
}

async function sendChat() {
  const input = $('#chatInput');
  const text = String(input?.value || '').trim();
  if (!text) return;
  if (!isAiReady()) {
    openSettings();
    return;
  }
  if (state.chat.streaming) {
    toast('上一条还在生成，可以点停止按钮打断它', 'info', 2400);
    return;
  }
  const question = text.slice(0, 2000);
  if (input) input.value = '';
  autoGrowChat();
  state.voice.speaking && stopSpeaking();

  const history = state.chat.msgs
    .filter((m) => !m.error && m.content && !m.streaming)
    .slice(-16)
    .map((m) => ({ role: m.role, content: m.content }));

  const userMsg = { role: 'user', content: question, ts: Date.now() };
  const asst = { role: 'assistant', content: '', ts: 0, streaming: true };
  state.chat.msgs.push(userMsg, asst);
  saveChatHistory();
  const el = $('#chatMsgs');
  if (el) {
    el.querySelector('.chat-hint')?.remove();
    el.appendChild(buildChatBubble(userMsg));
    el.appendChild(buildChatBubble(asst));
    chatScrollBottom();
  }
  $('#chatSub').textContent = chatSubText();

  const controller = new AbortController();
  state.chat.streaming = true;
  state.chat.controller = controller;
  chatSetUi();

  let lastRender = 0;
  try {
    const res = await fetch('/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question,
        history,
        instId: state.instId,
        bar: state.bar,
        thinking: Boolean(state.settings.ai.thinking)
      }),
      signal: controller.signal
    });
    if (!res.ok) {
      let msg = `AI 服务请求失败（HTTP ${res.status}）`;
      try {
        const j = await res.json();
        if (j?.error) msg = j.error;
      } catch { /* ignore */ }
      throw new Error(msg);
    }
    if (!res.body) throw new Error('当前浏览器不支持流式响应读取');

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    while (true) {
      let chunk;
      try { chunk = await reader.read(); } catch (err) {
        if (err?.name === 'AbortError') throw err;
        throw new Error('读取 AI 输出时连接中断，请检查网络后重试');
      }
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      let sep;
      while ((sep = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);
        const payload = block.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
        if (!payload) continue;
        let evt;
        try { evt = JSON.parse(payload); } catch { continue; }
        if (evt.type === 'meta') {
          if (evt.model) state.chat.model = evt.model;
          const perm = [];
          if (evt.marketIncluded) perm.push(`全市场 ${evt.marketTotal} 个永续`);
          if (evt.snapshotIncluded) perm.push(`${evt.ticker || ''} 技术面`);
          perm.push(evt.accountIncluded ? (Number(evt.positionCount) > 0 ? `账户 ${evt.positionCount} 个持仓` : '账户（空仓）') : '账户未连接');
          asst.permNote = perm.join(' + ');
          $('#chatSub').textContent = chatSubText();
          const meta = el?.lastElementChild?.querySelector('.chat-meta');
          if (meta && asst.streaming) meta.textContent = `已读取：${asst.permNote} · 正在生成…`;
        } else if (evt.type === 'delta') {
          asst.content += evt.content || '';
          const now = performance.now();
          if (now - lastRender > 100) {
            lastRender = now;
            updateChatStreamingBubble();
          }
        } else if (evt.type === 'model') {
          state.chat.model = evt.model;
          toast(`AI 模型已切换为 ${evt.model}${evt.reason ? `（${evt.reason}）` : ''}`, 'info', 3200);
          $('#chatSub').textContent = chatSubText();
        } else if (evt.type === 'error') {
          throw new Error(evt.message || 'AI 聊天失败');
        }
      }
    }
    asst.streaming = false;
    asst.ts = Date.now();
    if (!asst.content) {
      asst.content = '（AI 没有返回内容，可重发一次）';
      asst.error = true;
    }
  } catch (err) {
    asst.streaming = false;
    if (err?.name === 'AbortError') {
      if (!asst.content) asst.content = '（已停止，本次没有输出）';
      else asst.content += '\n\n（已停止生成）';
    } else {
      asst.error = true;
      asst.content = asst.content ? `${asst.content}\n\n⚠️ ${err?.message || 'AI 聊天失败'}` : `⚠️ ${err?.message || 'AI 聊天失败'}`;
    }
  } finally {
    state.chat.streaming = false;
    state.chat.controller = null;
    asst.streaming = false;
    saveChatHistory();
    updateChatStreamingBubble();
    // 流结束后做一次完整渲染（去光标）
    const lastNode = $('#chatMsgs')?.lastElementChild;
    if (lastNode) lastNode.replaceWith(buildChatBubble(asst));
    chatScrollBottom();
    chatSetUi();
    $('#chatSub').textContent = chatSubText();
    if (state.chat.open) $('#chatInput')?.focus();
  }
}

function toggleChatVoice() {
  const v = state.chat.voice;
  const btn = $('#btnChatMic');
  if (v.listening) {
    try { v.recog?.stop(); } catch { /* ignore */ }
    return;
  }
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) {
    toast('当前浏览器不支持语音识别，建议用 Chrome / Edge', 'warn', 3200);
    return;
  }
  if (!isAiReady()) {
    openSettings();
    return;
  }
  const rec = new SR();
  rec.lang = 'zh-CN';
  rec.continuous = true;
  rec.interimResults = false;
  rec.onresult = (e) => {
    let add = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      if (e.results[i].isFinal) add += e.results[i][0].transcript;
    }
    add = add.trim();
    if (!add) return;
    const input = $('#chatInput');
    if (!input) return;
    input.value = `${input.value ? `${input.value} ` : ''}${add}`.slice(0, 2000);
    autoGrowChat();
  };
  rec.onend = () => {
    v.listening = false;
    v.recog = null;
    btn?.setAttribute('aria-pressed', 'false');
    btn?.classList.remove('is-listening');
  };
  rec.onerror = (e) => {
    v.listening = false;
    v.recog = null;
    btn?.setAttribute('aria-pressed', 'false');
    btn?.classList.remove('is-listening');
    if (e?.error !== 'aborted') toast('语音识别出错，请重试', 'warn', 2600);
  };
  v.recog = rec;
  v.listening = true;
  btn?.setAttribute('aria-pressed', 'true');
  btn?.classList.add('is-listening');
  toast('正在聆听，说话内容会填进输入框；点一下麦克风结束', 'info', 2600);
  try { rec.start(); } catch { /* ignore */ }
}

/* ==========================================================================
   扫描后自动开单：每次手动扫描完成后，把第一名（估计胜率最高）按参考计划真实入场
   ========================================================================== */

const AUTO_TRADE_MARGIN_PCT = 5;   // 保证金占总权益比例
const AUTO_TRADE_LEVERAGE = 5;     // 杠杆倍数

function loadAutoTradePref() {
  try {
    const raw = JSON.parse(localStorage.getItem(LS_AUTOTRADE) || '{}');
    if (typeof raw.enabled === 'boolean') state.autoTrade.enabled = raw.enabled;
  } catch { /* 默认开启 */ }
}

function saveAutoTradePref() {
  try { localStorage.setItem(LS_AUTOTRADE, JSON.stringify({ enabled: state.autoTrade.enabled })); } catch { /* ignore */ }
}

function syncAutoTradeUi() {
  const btn = $('#btnAutoTrade');
  if (!btn) return;
  btn.classList.toggle('is-on', Boolean(state.autoTrade.enabled));
  btn.setAttribute('aria-pressed', String(Boolean(state.autoTrade.enabled)));
  const span = btn.querySelector('span');
  if (span) span.textContent = state.autoTrade.enabled ? '自动开单·开' : '自动开单·关';
}

/* ==========================================================================
   15 分钟自动扫描机器人：页面开着时连轴执行全市场扫描全套（含自动开单）
   ========================================================================== */

const AUTO_SCAN_INTERVAL = 15 * 60 * 1000;

function loadAutoScanPref() {
  try {
    const raw = JSON.parse(localStorage.getItem(LS_AUTOSCAN) || '{}');
    if (typeof raw.enabled === 'boolean') state.scanAuto.enabled = raw.enabled;
  } catch { /* 默认开启 */ }
}

function saveAutoScanPref() {
  try { localStorage.setItem(LS_AUTOSCAN, JSON.stringify({ enabled: state.scanAuto.enabled })); } catch { /* ignore */ }
}

function syncAutoScanUi() {
  const btn = $('#btnAutoScan15');
  if (!btn) return;
  btn.classList.toggle('is-on', Boolean(state.scanAuto.enabled));
  btn.setAttribute('aria-pressed', String(Boolean(state.scanAuto.enabled)));
  const span = btn.querySelector('span');
  if (span) span.textContent = state.scanAuto.enabled ? '15分自动·开' : '15分自动·关';
}

function scheduleAutoScan(delay = AUTO_SCAN_INTERVAL) {
  clearTimeout(state.scanAuto.timer);
  if (!state.scanAuto.enabled) return;
  state.scanAuto.timer = setTimeout(fireAutoScan, delay);
}

function fireAutoScan() {
  scheduleAutoScan(); // 先排下一轮，保证连轴执行
  if (!state.scanAuto.enabled || !isAiReady()) return;
  if (state.ai.streaming || state.chat.streaming) return; // 有任务在跑，本轮跳过
  setPane('ai');
  startAnalysis(SCAN_QUESTION, { mode: 'scan', source: 'auto' });
  toast('15 分钟定时扫描启动：完成后按第一名计划自动开单（若自动开单为开）', 'info', 3800);
}

function atcFmt(x, d = 2) {
  const n = Number(x);
  return Number.isFinite(n) && n !== 0 ? n.toFixed(d) : '—';
}

function renderAutoTradeCard(r) {
  const out = $('#aiOutput');
  if (!out) return;
  const dirTxt = r.side === 'short' ? '做空' : '做多';
  let head;
  let rows = [];
  if (r.ok && r.dryRun) {
    head = `🧪 干跑验证通过 · ${r.instId} ${dirTxt}`;
    rows = [
      ['数量', `${r.szStr} 张（每张面值 ${atcFmt(r.ctVal, 4)}）`],
      ['保证金', `${atcFmt(r.margin, 2)} USDT × ${r.leverage} 倍杠杆`],
      ['名义价值', `${atcFmt(r.notional, 2)} USDT`],
      ['止损触发价', r.slTrigger ?? '—'],
      ['止盈触发价', r.tpTrigger ?? '—'],
      ['账户权益', `${atcFmt(r.totalEq, 2)} USDT`]
    ];
  } else if (r.ok) {
    head = `✅ 已按计划自动开单 · ${r.instId} ${dirTxt}`;
    rows = [
      ['订单状态', r.fill?.state === 'filled' ? '已成交' : (r.fill?.state === 'live' ? '已提交/部分成交' : '已提交')],
      ['成交均价', r.fill?.avgPx > 0 ? atcFmt(r.fill.avgPx, 6) : '市价单'],
      ['数量', `${r.sz} 张（每张面值 ${atcFmt(r.ctVal, 4)}）`],
      ['止损触发', r.slTrigger ?? '—'],
      ['止盈触发', r.tpTrigger ?? '—'],
      ['保证金', `${atcFmt(r.margin, 2)} USDT × ${r.leverage} 倍杠杆`],
      ['订单号', r.ordId || '—'],
      ['账户模式', r.demo ? '模拟盘' : '实盘']
    ];
  } else {
    head = `${r.skipped ? '⏭️ 自动开单已跳过' : '⚠️ 自动开单失败'} · ${r.instId || ''}`;
    rows = [
      ['方向', dirTxt],
      ['原因', r.error || '未知']
    ];
  }
  const rowsHtml = rows.map(([k, v]) => `<div class="atc__row"><span>${escapeHtml(String(k))}</span><b>${escapeHtml(String(v))}</b></div>`).join('');
  const tone = r.ok && !r.dryRun ? 'ok' : (r.ok ? 'dry' : 'err');
  out.insertAdjacentHTML('afterbegin', `<div class="auto-trade-card auto-trade-card--${tone}"><div class="atc__head">${escapeHtml(head)}</div><div class="atc__body">${rowsHtml}</div></div>`);
}

async function runAutoTradeForScan() {
  if (!state.autoTrade.enabled || state.autoTrade.running) return;
  const top = Array.isArray(state.ai.scanTop) ? state.ai.scanTop : [];
  if (top.length < 3) return;
  const sig = state.ai.scanSig;
  if (!sig || sig === state.autoTrade.lastSig) return;
  const pick = top.find((x) => x.rank === 1) || top[0];
  const side = pick.dir === '做空' ? 'short' : 'long';
  const cand = (state.ai.scan?.candidates || []).find((c) => c.instId === pick.instId);
  const plan = side === 'long' ? cand?.planLong : cand?.planShort;

  state.autoTrade.running = true;
  try {
    if (!cand || !plan || !(plan.stop > 0) || !(plan.t1 > 0)) {
      renderAutoTradeCard({ ok: false, skipped: true, reason: 'NO_PLAN', instId: pick.instId, side, error: 'AI 输出的第一名与候选池参考计划对不上，为安全起见已跳过本次自动开单' });
      return;
    }
    // 信心门槛：评分置信度太低的机会不开单（保证大概率盈利优先）
    if (Number(cand.confidence) < 55) {
      renderAutoTradeCard({ ok: false, skipped: true, reason: 'LOW_CONFIDENCE', instId: pick.instId, side, error: `第一名 ${pick.instId} 的规则置信度只有 ${cand.confidence}%（低于 55% 门槛），本次扫描信号不够强，自动开单已跳过` });
      return;
    }
    const res = await fetch('/api/trade/auto', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        instId: pick.instId,
        side,
        entry: cand.price,
        stop: plan.stop,
        t1: plan.t1,
        t2: plan.t2 || 0,
        marginPct: AUTO_TRADE_MARGIN_PCT,
        leverage: AUTO_TRADE_LEVERAGE
      }),
      signal: AbortSignal.timeout(30000)
    });
    const j = await res.json().catch(() => ({ ok: false, error: `服务返回 HTTP ${res.status}`, skipped: true, instId: third.instId, side }));
    renderAutoTradeCard(j);
    if (j.ok && !j.dryRun) toast(`已按第一名计划自动开单：${j.instId} ${j.side === 'short' ? '做空' : '做多'} ${j.sz} 张，止盈止损已挂上`, 'info', 5200);
    else if (j.skipped || !j.ok) toast(j.error || '自动开单未执行', j.skipped ? 'info' : 'warn', 5200);
  } catch (err) {
    renderAutoTradeCard({ ok: false, instId: pick.instId, side, error: err?.name === 'TimeoutError' || err?.name === 'AbortError' ? '开单请求超时（30 秒），请手动确认是否已成交' : (err?.message || '自动开单请求失败') });
    toast('自动开单请求失败，详情见扫描报告上方的开单卡片', 'warn', 4200);
  } finally {
    state.autoTrade.running = false;
    state.autoTrade.lastSig = sig;
    state.autoTrade.lastTs = Date.now();
  }
}

/* ==========================================================================
   持仓守护状态 + 外网隧道地址（页脚 + 账户页卡片）
   ========================================================================== */

function guardianCardHtml() {
  const g = state.guardian.data;
  if (!g || !g.ok) return '';
  const active = Array.isArray(g.active) ? g.active : [];
  const logs = (g.recentLog || []).slice(0, 5).map((e) => {
    const d = new Date(e.ts);
    const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const lvl = e.action === 'CLOSED' ? 'bad' : (e.action === 'CLOSE_FAIL' || e.action === 'TICK_ERROR' ? 'err' : 'ok');
    return `<div class="gc__log"><span>${hm}</span><b>${escapeHtml(e.instId || '—')}</b><i class="gc__lvl-${lvl}">${escapeHtml(String(e.reason || e.detail || '').slice(0, 60))}</i></div>`;
  }).join('');
  const flagList = (g.flagged || []).map((f) => `<div class="gc__flag gc__flag--${f.level === 'warn' ? 'warn' : 'info'}"><b>⚠ ${escapeHtml(f.instId)}</b><span>${f.side === 'long' ? '多' : '空'}单 · 浮盈亏 ${(Number(f.uplRatio) * 100).toFixed(1)}% · 评分 ${f.score} · ${f.level === 'warn' ? '评分已反转，建议立即在下面持仓卡上点「平仓」跑路' : '深亏但趋势未坏，注意这仓没有自动止损'}</span></div>`).join('');
  const posList = active.length
    ? `<div class="gc__list">${active.map((t) => `<div class="gc__pos"><b>${escapeHtml(t.instId)}</b><span>${t.side === 'long' ? '多' : '空'}单 · 入场 ${escapeHtml(String(t.entry))} · 计划止损 ${escapeHtml(String(t.stop))} · 盯到离场为止</span></div>`).join('')}</div>`
    : '<div class="gc__empty">当前没有机器人开出的仓位在跟踪（手动开的仓也在每轮检查范围内，有风险会在这里告警）</div>';
  const as = g.autoScan;
  const asTxt = as && as.enabled
    ? ` · 服务端每 ${as.intervalMin} 分钟自动扫描（已跑 ${as.count || 0} 轮）`
    : '';
  return `<div class="guardian-card"><div class="gc__head"><span class="gc__dot"></span>持仓守护运行中 · 每 75 秒盯一轮全部持仓${asTxt} · 已盯 <b>${active.length}</b> 个自动仓位${g.lastResult?.aiChecked ? ` · 本轮 AI 复查 ${g.lastResult.aiChecked} 次` : ''}</div>${flagList}${posList}${logs ? `<div class="gc__logs"><div class="gc__logtitle">最近守护动作（定时开单 / 评分反转平仓 / 保护跳过 / AI 复查）</div>${logs}</div>` : ''}</div>`;
}

function appendGuardianCard() {
  const el = $('#accountPane');
  if (!el || !state.guardian.data) return;
  if (el.querySelector('.guardian-card')) return;
  if (!el.querySelector('.asset-row') && !el.querySelector('.patterns-empty')) return;
  el.insertAdjacentHTML('afterbegin', guardianCardHtml());
}

async function refreshTunnelAndGuardian() {
  try {
    const t = await fetch('/api/tunnel').then((r) => r.json()).catch(() => null);
    const el = $('#tunnelUrl');
    if (el) {
      if (t && t.ok && t.url) {
        el.textContent = `🌐 ${t.url.replace('https://', '')}`;
        el.href = t.url;
        el.hidden = false;
        el.onclick = (e) => {
          e.preventDefault();
          if (navigator.clipboard) navigator.clipboard.writeText(t.url).catch(() => {});
          toast('外网隧道地址已复制，手机任何网络都能访问', 'info', 2600);
        };
      } else {
        el.hidden = true;
      }
    }
  } catch { /* ignore */ }
  try {
    const g = await fetch('/api/guardian/status').then((r) => r.json()).catch(() => null);
    if (g && g.ok) {
      state.guardian.data = g;
      state.guardian.loadedAt = Date.now();
      const chip = $('#guardianChip');
      if (chip) {
        chip.hidden = false;
        const lrn = g.learning;
        chip.textContent = g.autoScan && g.autoScan.enabled === false
          ? (lrn && lrn.stats ? `🛡 守护·暂停·胜率${lrn.stats.winRate}%` : '🛡 守护·暂停')
          : (lrn && lrn.stats ? `🛡 守护·${g.activeCount || 0}仓·胜率${lrn.stats.winRate}%` : `🛡 守护·${g.activeCount || 0}仓`);
        chip.onclick = (e) => {
          e.preventDefault();
          setPane('account');
          const pane = $('#accountPane');
          if (pane) pane.querySelector('.guardian-card')?.remove();
          pane?.insertAdjacentHTML('afterbegin', guardianCardHtml());
        };
      }
      // 新闻雷达 chip：显示最新一条影响判断
      const news = g.news;
      const newsChip = $('#newsChip');
      if (newsChip) {
        const store = news?.store || [];
        if (store.length) {
          const latest = store[0];
          newsChip.hidden = false;
          newsChip.textContent = `📰 ${latest.verdict}·${String(latest.title).slice(0, 14)}…`;
          newsChip.title = `新闻雷达（${news.lastNote || ''}）\n最新：${latest.title}\n${latest.verdict}：${latest.impact || ''}\n点击查看全部`;
          newsChip.onclick = (e) => {
            e.preventDefault();
            setPane('account');
            renderNewsCard();
          };
        } else {
          newsChip.hidden = false;
          newsChip.textContent = `📰 新闻·暂无新条目`;
          newsChip.title = `新闻雷达：${news?.lastNote || ''}`;
          newsChip.onclick = (e) => { e.preventDefault(); setPane('account'); };
        }
      }
      // 服务端暂停自动操作时，同步停掉页面里的 15 分钟定时扫描
      if (g.autoScan && g.autoScan.enabled === false && state.scanAuto.enabled) {
        state.scanAuto.enabled = false;
        saveAutoScanPref();
        syncAutoScanUi();
        clearTimeout(state.scanAuto.timer);
      }
      appendGuardianCard();
    }
  } catch { /* ignore */ }
}

/* 新闻雷达卡片：插入账户页顶部（新闻标题 + AI 影响判断） */
function renderNewsCard() {
  const el = $('#accountPane');
  if (!el) return;
  const g = state.guardian.data;
  const store = (g?.news?.store) || [];
  if (!store.length) return;
  const rows = store.map((n) => {
    const d = new Date(n.analyzedAt || n.ts);
    const when = `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const vCls = n.verdict === '利多' ? 'bull' : n.verdict === '利空' ? 'bear' : 'flat';
    return `<div class="news-row"><span class="news-verdict news-verdict--${vCls}">${escapeHtml(n.verdict)}</span><div class="news-main"><b>${escapeHtml(n.title)}</b><small>${escapeHtml(n.source || '')} · ${when} · ${escapeHtml(n.impact || '')}</small></div></div>`;
  }).join('');
  const lastNote = g?.news?.lastNote ? `<div class="news-foot">${escapeHtml(g.news.lastNote)} · 每 10 分钟自动抓取 CoinDesk / Cointelegraph / Odaily</div>` : '';
  el.querySelector('.news-card')?.remove();
  el.insertAdjacentHTML('afterbegin', `<div class="news-card"><div class="news-card__head">📰 新闻雷达 · AI 影响分析</div><div class="news-list">${rows}</div>${lastNote}</div>`);
}


async function copyAiContent() {
  const text = state.ai.content || '';
  if (!text) return;
  let ok = false;
  try {
    await navigator.clipboard.writeText(text);
    ok = true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      ok = document.execCommand('copy');
      ta.remove();
    } catch { ok = false; }
  }
  toast(ok ? '已复制分析内容' : '复制失败，请手动选择文本复制', ok ? 'success' : 'error', 2000);
}

/* ==========================================================================
   账户面板
   ========================================================================== */

function renderAccount() {
  const el = $('#accountPane');
  if (!el) return;
  const s = state.settings.okx;
  const acc = state.account;

  if (!s.configured) {
    const partial = Boolean(s.apiKeyMasked || s.secretKeyMasked);
    const needPass = partial && !s.passphraseMasked;
    const hint = needPass
      ? `<div class="account-saved-hint">已保存 <b>API Key</b> 与 <b>Secret Key</b>，还差 <b>Passphrase</b>。补齐后即可读取账户资产。</div>`
      : '';
    el.innerHTML = `<div class="account-empty"><div class="account-empty__icon">${ICON.wallet}</div><h3>连接 OKX 只读账户</h3><p>配置 API Key、Secret Key 与 Passphrase 后，可在这里查看资金余额与持仓折算。</p>${hint}<button type="button" class="btn--ai" data-account-action="settings">${needPass ? '补充 Passphrase' : partial ? '完善账户配置' : '配置账户 API'}</button></div>`;
    return;
  }

  if (acc.loading && !acc.data) {
    el.innerHTML = `<div class="account-skeleton"><div class="skeleton-row"></div><div class="skeleton-row"></div><div class="skeleton-row"></div><div class="skeleton-row"></div><div class="skeleton-row"></div></div>`;
    return;
  }

  if (acc.error && !acc.data) {
    el.innerHTML = `<div class="account-empty"><div class="account-empty__icon" style="color:#f6465d;border-color:rgba(246,70,93,.3);background:rgba(246,70,93,.08)">!</div><h3>账户数据读取失败</h3><p>${escapeHtml(acc.error)}</p><button type="button" class="btn--ai" data-account-action="retry">重新加载</button></div>`;
    return;
  }

  if (!acc.data) {
    el.innerHTML = '';
    return;
  }

  const d = acc.data;
  const details = Array.isArray(d.details) ? d.details : [];
  const maxUsd = Math.max(1, ...details.map((x) => Number(x.eqUsd) || 0));
  const rows = details.length
    ? details.map((x) => {
        const m = getMeta(`${x.ccy}-USDT`);
        const w = Math.max(3, Math.min(100, ((Number(x.eqUsd) || 0) / maxUsd) * 100));
        const name = ccyName(x.ccy);
        return `<div class="asset-row"><div class="asset-icon" style="--a:${m.colorA};--b:${m.colorB}">${escapeHtml(glyphForCcy(x.ccy))}</div><div class="asset-main"><div class="asset-name">${escapeHtml(x.ccy)}${name ? ` <em>${escapeHtml(name)}</em>` : ''}<span style="flex:1;min-width:24px;max-width:70px;height:3px;border-radius:99px;background:rgba(255,255,255,.06);overflow:hidden;display:inline-block;margin-left:2px"><i style="display:block;height:100%;width:${w.toFixed(1)}%;border-radius:99px;background:linear-gradient(90deg,${m.colorA},${m.colorB})"></i></span></div><div class="asset-sub">可用 ${fmtSize(x.avail)} · 冻结 ${fmtSize(x.frozen)}</div></div><div class="asset-right"><div class="asset-usd">${fmtUsd(x.eqUsd)}</div><div class="asset-amt">${fmtSize(x.bal)} ${escapeHtml(x.ccy)}</div></div></div>`;
      }).join('')
    : `<div class="patterns-empty">账户内暂无资产余额</div>`;

  const poss = Array.isArray(d.positions) ? d.positions : [];
  const flagged = new Map((state.guardian.data?.flagged || []).map((f) => [f.instId, f]));
  const ps = d.posSummary || { count: poss.length, upl: 0, margin: 0, notional: 0 };
  const uplCls = (Number(ps.upl) || 0) >= 0 ? 'up' : 'down';
  const fmtPnlUsd = (v) => {
    const n = Number(v) || 0;
    return `${n >= 0 ? '+' : '-'}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  };
  const posCards = poss.map((p) => {
    const meta = getMeta(p.instId);
    const isLong = p.side !== 'short';
    const pnlCls = (Number(p.upl) || 0) >= 0 ? 'up' : 'down';
    const ref = Number(p.markPx) || Number(p.avgPx) || 1;
    const lev = String(p.lever || '').replace(/x$/i, '');
    const mode = p.mgnMode === 'isolated' ? '逐仓' : p.mgnMode === 'cross' ? '全仓' : '';
    const liq = Number(p.liqPx) > 0 ? fmtPrice(p.liqPx, ref) : '—';
    const ratio = Number(p.uplRatio) || 0;
    const fl = flagged.get(p.instId);
    const closeBtn = `<button type="button" class="pos-close" data-close-inst="${escapeHtml(p.instId)}" title="市价平掉这个仓位（点一次后 2.6 秒内再点确认）">平仓</button>`;
    const flagBadge = fl ? `<span class="pos-flag pos-flag--${fl.level === 'warn' ? 'warn' : 'info'}" title="${escapeHtml(String(fl.kind) + '：评分 ' + fl.score)}">⚠ ${fl.level === 'warn' ? '守护告警' : '深亏关注'}</span>` : '';
    return `<div class="pos-card${fl ? ' pos-card--flagged' : ''}">
      <div class="pos-card__top">
        <span class="pos-side pos-side--${isLong ? 'long' : 'short'}">${isLong ? '多' : '空'}</span>
        ${coinHtml(meta, 'pos-coin')}
        <div class="pos-name"><b>${escapeHtml(meta.ticker)}<small>/${escapeHtml(meta.quote)} 永续</small></b><span>${lev ? `${escapeHtml(lev)}x` : ''}${mode ? ` · ${mode}` : ''}</span></div>
        <div class="pos-pnl ${pnlCls}"><b>${fmtPnlUsd(p.upl)}</b><small>${fmtPct(ratio * 100)}</small></div>
        ${closeBtn}
      </div>
      ${flagBadge}
      <div class="pos-grid">
        <div><span>持仓张数</span><b>${fmtSize(Math.abs(Number(p.pos) || 0))} 张</b></div>
        <div><span>开仓均价</span><b>${fmtPrice(p.avgPx, ref)}</b></div>
        <div><span>标记价格</span><b>${fmtPrice(p.markPx || p.last, ref)}</b></div>
        <div><span>强平价格</span><b>${liq}</b></div>
        <div><span>占用保证金</span><b>${fmtUsd(p.margin)}</b></div>
        <div><span>名义价值</span><b>${fmtUsd(Math.abs(Number(p.notionalUsd) || 0))}</b></div>
      </div>
    </div>`;
  }).join('');

  el.innerHTML = `<div class="account-top">
      <div class="account-top__row"><span class="account-total__label">账户总权益 · USD</span><div class="account-actions"><span class="account-badge${d.demo ? '' : ' is-real'}">${d.demo ? 'DEMO 模拟盘' : 'LIVE 实盘'}</span><button type="button" class="account-refresh${acc.loading ? ' is-loading' : ''}" data-account-action="refresh">${ICON.refresh}刷新</button></div></div>
      <div class="account-total__value">${fmtUsd(d.totalEq).replace('$', '$ ')}</div>
      <div class="account-total__sub">已折算为美元 · 数据时间 ${d.updateTime ? fmtTime(d.updateTime, 'date') : fmtTime(d.ts, 'date')}（北京时间）</div>
    </div>
    <div class="pos-overview">
      <div><span>永续持仓</span><b>${poss.length} 个</b></div>
      <div><span>未实现盈亏</span><b class="${uplCls}">${fmtPnlUsd(ps.upl)}</b></div>
      <div><span>占用保证金</span><b>${fmtUsd(ps.margin)}</b></div>
      <div><span>名义价值</span><b>${fmtUsd(ps.notional)}</b></div>
    </div>
    ${d.positionsError ? `<div class="account-error">持仓读取失败：${escapeHtml(d.positionsError)}</div>` : ''}
    <div class="pos-title-row"><h4>永续合约持仓</h4><span>${poss.length ? `${poss.length} 个` : '空仓'}</span></div>
    <div class="pos-list">${poss.length ? posCards : `<div class="patterns-empty">当前没有永续合约持仓</div>`}</div>
    <div class="pos-title-row pos-title-row--assets"><h4>资产余额</h4><span>${details.length} 个币种</span></div>
    <div class="asset-list">${rows}</div>
    ${acc.error ? `<div class="account-error">${escapeHtml(acc.error)}</div>` : ''}
    <div class="account-foot"><span>持仓守护已启用 · 机器人仓自动跑路 · 手动仓告警提示</span><span>OKX ${d.demo ? '模拟盘' : '实盘'}账户</span></div>`;
}

async function loadAccount() {
  if (!isOkxReady() || state.account.loading) return;
  state.account.loading = true;
  state.account.error = null;
  renderAccount();
  try {
    const res = await fetch('/api/account/balance');
    let j = null;
    try { j = await res.json(); } catch { j = null; }
    if (!res.ok || !j || !j.ok) throw new Error(j?.error || `账户接口返回错误（HTTP ${res.status}）`);
    state.account.data = j;
    state.account.loaded = true;
    state.account.at = Date.now();
    state.account.error = null;
  } catch (err) {
    state.account.error = err?.message || '读取账户失败，请稍后重试';
  } finally {
    state.account.loading = false;
    if (state.pane === 'account') renderAccount();
    renderAiQuote(false);
  }
}

/* ==========================================================================
   设置弹窗
   ========================================================================== */

function setFormResult(sel, message, ok) {
  const el = $(sel);
  if (!el) return;
  el.textContent = message || '';
  el.className = `form-result${message ? (ok ? ' is-ok' : ' is-err') : ''}`;
}

function updatePresetActive() {
  const url = ($('#aiBaseUrl')?.value || '').trim().replace(/\/+$/, '');
  const model = ($('#aiModel')?.value || '').trim();
  $$('#aiPresets .preset-chip').forEach((b) => {
    const p = AI_PRESETS.find((x) => x.id === b.dataset.preset);
    b.classList.toggle('is-active', Boolean(p && p.baseUrl === url && (!model || p.model === model)));
  });
}

function resetConfirmButton(btn, section) {
  if (!btn) return;
  clearTimeout(btn._confirmTimer);
  btn.dataset.confirm = '';
  btn.classList.remove('is-confirm');
  btn.textContent = section === 'okx' ? '清除 OKX 密钥' : '清除 AI 密钥';
}

function populateSettingsForm() {
  const s = state.settings;
  const okx = s.okx;
  const ai = s.ai;

  const okxKey = $('#okxApiKey');
  const okxSecret = $('#okxSecretKey');
  const okxPass = $('#okxPassphrase');
  okxKey.value = '';
  okxSecret.value = '';
  okxPass.value = '';
  okxKey.placeholder = okx.apiKeyMasked ? `已保存（${okx.apiKeyMasked}），留空保持不变` : '输入 OKX API Key';
  okxSecret.placeholder = okx.secretKeyMasked ? '已保存，留空保持不变' : '输入 Secret Key';
  okxPass.placeholder = okx.passphraseMasked ? '已保存，留空保持不变' : '创建 API 时设置的 Passphrase';
  $('#okxDemo').checked = Boolean(okx.demo);

  const okxPill = $('#okxStatePill');
  if (okx.configured) {
    okxPill.textContent = '已配置';
    okxPill.className = 'state-pill is-ready';
  } else if (okx.apiKeyMasked && okx.secretKeyMasked) {
    okxPill.textContent = '待补 Passphrase';
    okxPill.className = 'state-pill is-warn';
  } else {
    okxPill.textContent = '未配置';
    okxPill.className = 'state-pill';
  }

  const hint = $('#okxSavedHint');
  if (hint) {
    if (okx.configured) {
      hint.hidden = false;
      hint.innerHTML = `OKX 账户 API 已配置${okx.demo ? '（模拟盘）' : '（实盘）'}。点击「测试连接」可验证密钥是否有效。`;
    } else if (okx.apiKeyMasked && okx.secretKeyMasked) {
      hint.hidden = false;
      hint.innerHTML = `检测到已保存 <b>API Key</b>（${escapeHtml(okx.apiKeyMasked)}）与 <b>Secret Key</b>，请补充创建 API 时设置的 <b>Passphrase</b>，保存后即可读取账户资产。`;
    } else {
      hint.hidden = true;
      hint.innerHTML = '';
    }
  }

  $('#aiBaseUrl').value = ai.baseUrl;
  $('#aiKey').value = '';
  $('#aiKey').placeholder = ai.apiKeyMasked ? `已保存（${ai.apiKeyMasked}），留空保持不变` : 'sk-...';
  $('#aiModel').value = ai.model;
  $('#aiTemp').value = String(ai.temperature);
  $('#aiTempVal').textContent = Number(ai.temperature).toFixed(1);
  const aiThinkingEl = $('#aiThinking');
  if (aiThinkingEl) aiThinkingEl.checked = Boolean(ai.thinking);

  const aiPill = $('#aiStatePill');
  aiPill.textContent = ai.configured ? `已配置 · ${ai.model}` : '未配置';
  aiPill.className = `state-pill${ai.configured ? ' is-ready' : ''}`;

  $('#configPath').textContent = s.configPath || 'data/config.json';
  updatePresetActive();
  setFormResult('#okxTestResult', '', true);
  setFormResult('#aiTestResult', '', true);
  resetConfirmButton($('#btnClearOkx'), 'okx');
  resetConfirmButton($('#btnClearAi'), 'ai');
}

function openSettings() {
  const modal = $('#settingsModal');
  if (!modal || state.modalOpen) return;
  populateSettingsForm();
  state.modalOpen = true;
  modal.hidden = false;
  document.body.classList.add('modal-open');
  closeSearch();
  setTimeout(() => {
    const target = state.settings.ai.configured ? $('#aiInput') : $('#okxPassphrase');
    const focusEl = state.settings.okx.configured ? (state.settings.ai.configured ? $('#aiKey') : $('#aiKey')) : ($('#okxPassphrase').placeholder.indexOf('已保存') >= 0 ? $('#okxPassphrase') : $('#okxApiKey'));
    (focusEl || target)?.focus?.();
  }, 80);
}

function closeSettings() {
  const modal = $('#settingsModal');
  if (!modal || !state.modalOpen) return;
  state.modalOpen = false;
  modal.hidden = true;
  document.body.classList.remove('modal-open');
}

function collectOkxDraft() {
  return {
    apiKey: $('#okxApiKey').value.trim(),
    secretKey: $('#okxSecretKey').value.trim(),
    passphrase: $('#okxPassphrase').value.trim(),
    demo: $('#okxDemo').checked
  };
}

function collectAiDraft() {
  return {
    baseUrl: $('#aiBaseUrl').value.trim(),
    apiKey: $('#aiKey').value.trim(),
    model: $('#aiModel').value.trim(),
    temperature: Number($('#aiTemp').value),
    thinking: Boolean($('#aiThinking')?.checked)
  };
}

async function runButtonTask(btn, loadingText, task) {
  if (!btn || btn.disabled) return;
  const original = btn.textContent;
  btn.disabled = true;
  btn.classList.add('is-loading');
  btn.textContent = loadingText;
  try {
    await task();
  } finally {
    btn.disabled = false;
    btn.classList.remove('is-loading');
    btn.textContent = original;
  }
}

async function testOkxConnection() {
  const btn = $('#btnTestOkx');
  await runButtonTask(btn, '测试中…', async () => {
    setFormResult('#okxTestResult', '正在验证 OKX 私有接口…', true);
    try {
      const res = await fetch('/api/settings/test-okx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ okx: collectOkxDraft() })
      });
      const j = await res.json().catch(() => null);
      if (!res.ok || !j?.ok) throw new Error(j?.error || `测试失败（HTTP ${res.status}）`);
      setFormResult('#okxTestResult', `✓ ${j.message}`, true);
    } catch (err) {
      setFormResult('#okxTestResult', `✕ ${err?.message || 'OKX 连接失败'}`, false);
    }
  });
}

async function testAiConnection() {
  const btn = $('#btnTestAi');
  await runButtonTask(btn, '测试中…', async () => {
    setFormResult('#aiTestResult', '正在向模型发送测试消息…', true);
    try {
      const res = await fetch('/api/settings/test-ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ai: collectAiDraft() })
      });
      const j = await res.json().catch(() => null);
      if (!res.ok || !j?.ok) throw new Error(j?.error || `测试失败（HTTP ${res.status}）`);
      setFormResult('#aiTestResult', `✓ ${j.message}`, true);
    } catch (err) {
      setFormResult('#aiTestResult', `✕ ${err?.message || 'AI 连接失败'}`, false);
    }
  });
}

async function saveSettings() {
  const btn = $('#btnSaveSettings');
  await runButtonTask(btn, '保存中…', async () => {
    try {
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ okx: collectOkxDraft(), ai: collectAiDraft() })
      });
      const j = await res.json().catch(() => null);
      if (!res.ok || !j?.ok) throw new Error(j?.error || `保存失败（HTTP ${res.status}）`);
      const okxWasConfigured = state.settings.okx.configured;
      state.settings = j.settings;
      if (state.settings.okx.configured !== okxWasConfigured || !state.settings.okx.configured) {
        state.account = { loading: false, loaded: false, data: null, error: null, at: 0 };
      }
      closeSettings();
      applySettingsToUi();
      toast('设置已保存并立即生效', 'success', 2600);
      if (isOkxReady()) loadAccount();
    } catch (err) {
      const msg = err?.message || '保存设置失败';
      toast(msg, 'error', 4200);
      setFormResult('#okxTestResult', `✕ ${msg}`, false);
    }
  });
}

async function clearSectionKeys(btn, section) {
  if (!btn) return;
  if (btn.dataset.confirm !== '1') {
    btn.dataset.confirm = '1';
    btn.classList.add('is-confirm');
    btn.textContent = '再次点击确认清除';
    clearTimeout(btn._confirmTimer);
    btn._confirmTimer = setTimeout(() => resetConfirmButton(btn, section), 3200);
    return;
  }
  resetConfirmButton(btn, section);
  try {
    const res = await fetch('/api/settings/clear', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ section })
    });
    const j = await res.json().catch(() => null);
    if (!res.ok || !j?.ok) throw new Error(j?.error || '清除失败');
    state.settings = j.settings;
    if (section === 'okx') {
      state.account = { loading: false, loaded: false, data: null, error: null, at: 0 };
    }
    applySettingsToUi();
    populateSettingsForm();
    setFormResult(section === 'okx' ? '#okxTestResult' : '#aiTestResult', `✓ ${j.message || '已清除'}`, true);
    toast(section === 'okx' ? '已清除 OKX 密钥' : '已清除 AI 密钥', 'success', 2400);
  } catch (err) {
    setFormResult(section === 'okx' ? '#okxTestResult' : '#aiTestResult', `✕ ${err?.message || '清除失败'}`, false);
  }
}

function applySettingsToUi() {
  const ai = state.settings.ai;
  const aiChip = $('#aiStatusChip');
  if (aiChip) aiChip.classList.toggle('is-ready', Boolean(ai.configured));
  const footerState = $('#footerAiState');
  if (footerState) footerState.textContent = ai.configured ? `AI 引擎在线 · ${ai.model}` : '本地规则引擎在线';

  if (!ai.configured) {
    if (state.ai.streaming) cancelAiWork();
    cancelAuto();
    Object.assign(state.ai, {
      streaming: false,
      content: '',
      error: null,
      question: '',
      history: [],
      lastRunAt: null,
      stopped: false,
      model: '',
      meta: null,
      copyText: '',
      autoEnabled: false
    });
    persistUi();
    showAiIdle();
  } else if (!state.ai.streaming && !state.ai.content) {
    showAiIdle();
  }
  updateAiStreamingUi();
  if (state.pane === 'account') renderAccount();
  renderAiQuote(false);
}

/* ==========================================================================
   搜索
   ========================================================================== */

function closeSearch() {
  clearTimeout(state.search.debounce);
  state.search.open = false;
  state.search.index = -1;
  const box = $('#searchResults');
  if (box) box.hidden = true;
}

async function doSearch(q) {
  const reqId = ++state.search.reqId;
  state.search.q = q;
  try {
    const res = await fetch(`/api/instruments?q=${encodeURIComponent(q)}`);
    const j = await res.json().catch(() => null);
    if (reqId !== state.search.reqId) return;
    if (!res.ok || !j?.ok) throw new Error(j?.error || '搜索服务暂时不可用');
    state.search.items = j.items || [];
    state.search.index = state.search.items.length ? 0 : -1;
    renderSearchResults();
  } catch (err) {
    if (reqId !== state.search.reqId) return;
    state.search.items = [];
    state.search.index = -1;
    renderSearchResults(err?.message || '搜索失败');
  }
}

function renderSearchResults(error = '') {
  const box = $('#searchResults');
  if (!box) return;
  box.hidden = false;
  if (error) {
    box.innerHTML = `<div class="search-empty"><b>搜索失败</b>${escapeHtml(error)}</div>`;
    return;
  }
  const items = state.search.items;
  const q = state.search.q;
  if (!items.length) {
    box.innerHTML = `<div class="search-empty"><b>没有找到「${escapeHtml(q)}」</b>试试 AAPL、NVDA、TSLA、BTC，或中文名称，如「苹果」「英伟达」。</div>`;
    return;
  }
  box.innerHTML = items.map((it, idx) => {
    const m = getMeta(it.instId);
    const subName = it.en && it.en !== it.name ? ` · ${it.en}` : '';
    return `<div class="search-row${idx === state.search.index ? ' is-active' : ''}" data-idx="${idx}" role="option">${coinHtml(m, 'search-row__logo')}<div style="min-width:0"><div class="search-row__name"><b>${escapeHtml(it.ticker)}</b><em>${escapeHtml(it.name)}${escapeHtml(subName)}</em></div><div class="search-row__sub"><span>${escapeHtml(it.instId)}</span><span class="dot-sep"></span><span>${escapeHtml(it.sector || '')}</span></div></div><span class="search-row__tag">${escapeHtml(it.label || '')}</span></div>`;
  }).join('');
}

function openSearchPanel() {
  if (state.search.open) return;
  state.search.open = true;
  const box = $('#searchResults');
  if (box) {
    box.hidden = false;
    box.innerHTML = `<div class="search-empty"><span class="ring-spinner" style="display:inline-block;vertical-align:-3px;margin-right:8px"></span>正在搜索 OKX 交易对…</div>`;
  }
  doSearch($('#searchInput').value.trim());
}

function selectSearchIndex(idx) {
  const it = state.search.items[idx];
  if (!it) return;
  const id = it.instId;
  const meta = getMeta(id);
  closeSearch();
  const input = $('#searchInput');
  if (input) {
    input.value = '';
    input.blur();
  }
  let added = false;
  if (!state.custom.includes(id)) {
    state.custom.push(id);
    persistCustom();
    added = true;
  }
  if (state.tab !== 'custom') setTab('custom');
  else renderWatchlist();
  updateStarButton();
  if (id === state.instId) {
    updateTabActiveRow();
    if (added) toast(`已加入自选：${meta.name}（${meta.ticker}）`, 'success', 2200);
    return;
  }
  setAsset(id);
  if (added) toast(`已加入自选：${meta.name}（${meta.ticker}）`, 'success', 2200);
}

/* ==========================================================================
   右侧 Tab / 时钟 / 设置
   ========================================================================== */

function syncRightTabs() {
  const wrap = $('#rightTabs');
  const idx = Math.max(0, PANE_ORDER.indexOf(state.pane));
  wrap.style.setProperty('--idx', String(idx));
  $$('button[data-pane]', wrap).forEach((b) => b.classList.toggle('is-active', b.dataset.pane === state.pane));
  $$('.pane').forEach((p) => p.classList.toggle('is-active', p.dataset.pane === state.pane));
}

const ICON_AI_EXPAND = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V4h5"/><path d="M20 9V4h-5"/><path d="M4 15v5h5"/><path d="M20 15v5h-5"/></svg>';
const ICON_AI_COLLAPSE = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4v5H4"/><path d="M15 4v5h5"/><path d="M9 20v-5H4"/><path d="M15 20v-5h5"/></svg>';

function applyReadTheme() {
  const paper = Boolean(state.readPaper);
  document.body.classList.toggle('read-paper', paper);
  const btn = $('#btnReadTheme');
  if (!btn) return;
  btn.classList.toggle('is-on', paper);
  btn.setAttribute('aria-pressed', paper ? 'true' : 'false');
  btn.textContent = paper ? '护眼纸 · 开' : '护眼纸';
  btn.title = paper ? '当前：暖纸护眼背景（点击切回墨灰深色）' : '切换 AI 回答背景为暖纸护眼（长时间阅读更省眼）';
}

/* 壁纸可见度（0=界面不透明/几乎看不到壁纸，100=界面近乎全透明/壁纸完全清晰） */
function applyWallOpacity() {
  const raw = Number(state.wallOpacity);
  const v = Math.max(0, Math.min(100, Math.round(Number.isFinite(raw) ? raw : 55)));
  state.wallOpacity = v;
  const c = v / 100;
  const lerp = (a, b) => a + (b - a) * c;
  const f = (n) => n.toFixed(3);
  const s = document.body.style;
  s.setProperty('--wall-top', f(lerp(0.94, 0.05)));
  s.setProperty('--wall-side', f(lerp(0.94, 0.04)));
  s.setProperty('--wall-main', f(lerp(0.92, 0.04)));
  s.setProperty('--wall-right', f(lerp(0.94, 0.07)));
  s.setProperty('--wall-pane', f(lerp(0.90, 0.09)));
  s.setProperty('--wall-pane-2', f(lerp(0.94, 0.14)));
  s.setProperty('--wall-card', f(lerp(0.96, 0.26)));
  s.setProperty('--wall-strip', f(lerp(0.96, 0.10)));
  const blur = lerp(30, 0, Math.pow(c, 0.9));
  s.setProperty('--wall-blur', `${blur.toFixed(1)}px`);
  s.setProperty('--wall-blur-sm', `${Math.min(blur, 14).toFixed(1)}px`);
  s.setProperty('--wall-scrim-o', f(lerp(1, 0.16, c)));
  s.setProperty('--wall-video-b', f(lerp(0.84, 1.04, c)));
  s.setProperty('--wall-video-s', f(lerp(1.06, 1.24, c)));
  document.body.classList.toggle('wall-sharp', blur < 0.5);

  const range = $('#wallOpacity');
  if (range) {
    if (Number(range.value) !== v) range.value = String(v);
    range.style.setProperty('--p', `${v}%`);
  }
  const out = $('#wallOpacityVal');
  if (out) out.textContent = `${v}%`;
  const dock = $('#wallDock');
  if (dock) dock.title = `界面透明度 ${v}%：数值越大界面越透明、壁纸越清晰；往左拖更不透明、更专注看盘`;
}

/* 动态壁纸：整页毛玻璃后方的视频层，可随时开关并记住选择 */
function applyWallpaper() {
  const reduce = Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const on = state.wallOn !== false;
  document.body.classList.toggle('wall-on', on);
  applyWallOpacity();
  const wall = $('#bgWall');
  if (wall) wall.hidden = !on;
  const v = $('#bgVideo');
  if (v) {
    v.muted = true;
    if (on && !reduce && document.visibilityState !== 'hidden') {
      const p = v.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } else {
      try { v.pause(); } catch { /* 忽略 */ }
    }
  }
  const btn = $('#btnWall');
  if (btn) {
    btn.classList.toggle('is-on', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.title = on ? '动态壁纸：开（点击关闭）' : '动态壁纸：关（点击开启）';
    btn.setAttribute('aria-label', on ? '关闭动态壁纸' : '开启动态壁纸');
  }
  placeWallDock();
}

/* 透明度小工具的落点：宽屏嵌在顶栏搜索框右侧（不遮挡内容），窄屏挂到 body 上以视口定位悬浮 */
function placeWallDock() {
  const dock = $('#wallDock');
  if (!dock) return;
  const narrow = Boolean(window.matchMedia && window.matchMedia('(max-width: 1119px)').matches);
  if (narrow) {
    if (dock.parentElement !== document.body) document.body.appendChild(dock);
    return;
  }
  const topbar = $('.topbar');
  const actions = $('.topbar__actions');
  if (topbar && actions && dock.parentElement !== topbar) {
    topbar.insertBefore(dock, actions);
  }
}

function applyAiWide() {
  const active = Boolean(state.aiWide) && state.pane === 'ai';
  document.body.classList.toggle('ai-wide', active);
  const title = active ? '还原 AI 窗口（Esc）' : '放大 AI 阅读窗口';
  for (const sel of ['#btnAiExpand', '#btnAiExpandTabs']) {
    const btn = $(sel);
    if (!btn) continue;
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    btn.classList.toggle('is-on', active);
    btn.title = title;
    btn.setAttribute('aria-label', title);
    btn.innerHTML = active ? ICON_AI_COLLAPSE : ICON_AI_EXPAND;
  }
}

function setPane(pane) {
  if (!PANE_ORDER.includes(pane)) return;
  state.pane = pane;
  syncRightTabs();
  applyAiWide();
  if (pane === 'book') {
    state.bookDirty = false;
    flushBookPanels(true);
  } else if (pane === 'quant') {
    renderQuantPane();
  } else if (pane === 'account') {
    renderAccount();
    if (isOkxReady() && !state.account.loading && (!state.account.loaded || Date.now() - (state.account.at || 0) > 30000)) {
      loadAccount();
    }
  } else if (pane === 'ai') {
    if (!state.ai.streaming && !state.ai.content && !state.ai.error) showAiIdle();
  }
}

function localClock() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function updateClock() {
  const el = $('#footerClock');
  if (el) {
    el.textContent = `本地 ${localClock()} · 北京 ${fmtTime(Date.now(), 'clock')}`;
    el.title = '资金费率结算时间按北京时间（UTC+8）显示，OKX 合约结算基准为 UTC+8';
  }
  // 生成中每秒刷新一次「已用 X 秒 / 已推理 N 字」的进度，深度思考等待时能看出还在推进
  if (state.ai.streaming) updateAiStreamingUi();
  // 定期同步账户：AI 行情条要显示持仓开仓均价，持仓页需要更实时
  if (isOkxReady() && !state.account.loading && document.visibilityState === 'visible') {
    const stale = Date.now() - (state.account.at || 0);
    const limit = state.account.error ? 60000 : (state.pane === 'account' ? 12000 : 15000);
    if (stale > limit) loadAccount();
  }
  const cd = $('#fundingCountdown');
  if (cd) {
    const ts = Number(cd.dataset.ts) || 0;
    const left = ts - Date.now();
    if (left > 0) {
      const sec = Math.floor(left / 1000);
      const hh = String(Math.floor(sec / 3600)).padStart(2, '0');
      const mm = String(Math.floor((sec % 3600) / 60)).padStart(2, '0');
      const ss = String(sec % 60).padStart(2, '0');
      cd.textContent = `${hh}:${mm}:${ss} 后`;
    } else {
      cd.textContent = '即将结算';
    }
  }
}

/* ==========================================================================
   事件绑定
   ========================================================================== */

function bindEvents() {
  // 环境追光
  const ambient = $('.ambient');
  if (ambient && window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
    let raf = 0;
    let mx = 0;
    let my = 0;
    window.addEventListener('pointermove', (e) => {
      mx = e.clientX;
      my = e.clientY;
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        ambient.style.setProperty('--mx', `${mx}px`);
        ambient.style.setProperty('--my', `${my}px`);
      });
    }, { passive: true });
  }

  // 左侧分组
  $('#watchTabs').addEventListener('click', (e) => {
    const btn = e.target.closest('.seg__btn[data-tab]');
    if (btn) setTab(btn.dataset.tab);
  });

  // 自选列表
  const watchlist = $('#watchlist');
  watchlist.addEventListener('click', (e) => {
    const star = e.target.closest('[data-star]');
    if (star) {
      e.stopPropagation();
      toggleCustom(star.dataset.star);
      return;
    }
    const row = e.target.closest('.watch-row');
    if (row) setAsset(row.dataset.inst);
  });
  watchlist.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const row = e.target.closest('.watch-row');
    if (!row || e.target.closest('[data-star]')) return;
    e.preventDefault();
    setAsset(row.dataset.inst);
  });
  $('#btnRefreshWatch').addEventListener('click', async () => {
    const btn = $('#btnRefreshWatch');
    if (btn.classList.contains('is-spinning')) return;
    btn.classList.add('is-spinning');
    await Promise.all([refreshOverview(), state.snapshotLoaded && !state.loading ? loadSnapshot({ fit: false, silent: true }) : Promise.resolve()]);
    btn.classList.remove('is-spinning');
    toast('自选行情已刷新', 'success', 1800);
  });

  // 标的星标
  $('#btnStar').addEventListener('click', () => toggleCustom(state.instId));

  // 底部自选条
  $('#symbolStrip')?.addEventListener('click', (e) => {
    const chip = e.target.closest('.sym-chip[data-sym]');
    if (chip) setAsset(chip.dataset.sym);
  });

  // 到价提醒
  $('#btnAlert')?.addEventListener('click', openAlertModal);
  $('#btnCloseAlert')?.addEventListener('click', closeAlertModal);
  $('#alertModal')?.addEventListener('click', (e) => {
    if (e.target === $('#alertModal')) closeAlertModal();
  });
  $('#alertDir')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-dir]');
    if (!btn) return;
    state.alertDir = btn.dataset.dir === 'below' ? 'below' : 'above';
    const input = $('#alertPrice');
    if (input) input.value = suggestAlertPrice(state.alertDir);
    renderAlertModal();
  });
  $('#btnAddAlert')?.addEventListener('click', addAlertFromModal);
  $('#alertPrice')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); addAlertFromModal(); }
  });
  $('#alertList')?.addEventListener('click', (e) => {
    const del = e.target.closest('[data-alert-del]');
    if (del) removeAlert(del.dataset.alertDel);
    if (e.target.closest('.alert-row')) $('#alertPrice')?.focus();
  });

  // 顶部导航
  $$('.topnav button[data-nav]').forEach((b) => {
    b.addEventListener('click', () => {
      $$('.topnav button[data-nav]').forEach((x) => x.classList.toggle('is-active', x === b));
      const nav = b.dataset.nav;
      if (nav === 'market') {
        $('#mainScroll')?.scrollTo({ top: 0, behavior: 'smooth' });
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } else if (nav === 'tech') {
        const el = $('#metricsSection');
        if (window.matchMedia('(max-width: 1080px)').matches) el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        else $('#mainScroll')?.scrollTo({ top: 0, behavior: 'smooth' });
        if (window.matchMedia('(max-width: 1080px)').matches) el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        else if (el) $('#mainScroll')?.scrollTo({ top: Math.max(0, el.offsetTop - 12), behavior: 'smooth' });
      } else if (nav === 'ai') {
        setPane('ai');
        if (window.matchMedia('(max-width: 1080px)').matches) document.querySelector('.right-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else if (nav === 'account') {
        setPane('account');
        if (window.matchMedia('(max-width: 1080px)').matches) document.querySelector('.right-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
  });

  // 主区 AI 快捷按钮
  $('#btnHeroAi')?.addEventListener('click', () => {
    setPane('ai');
    if (window.matchMedia('(max-width: 1080px)').matches) document.querySelector('.right-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (!state.ai.streaming && !state.ai.content && !state.ai.error) {
      if (isAiReady()) startAnalysis(DEFAULT_QUESTION);
      else openSettings();
    }
  });

  // 周期
  $('#tfTabs').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-bar]');
    if (btn) setBar(btn.dataset.bar);
  });

  // 叠加指标
  $('#overlayToggles').addEventListener('click', (e) => {
    const btn = e.target.closest('.chip-toggle[data-overlay]');
    if (btn) toggleOverlay(btn.dataset.overlay);
  });

  $('#btnResetChart').addEventListener('click', resetChartView);

  // 副图指标
  $('#indTabs').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-ind]');
    if (btn) setIndicator(btn.dataset.ind);
  });

  // 右侧面板
  $('#rightTabs').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-pane]');
    if (btn) setPane(btn.dataset.pane);
  });
  $('#aiStatusChip').addEventListener('click', () => {
    setPane('ai');
    if (!isAiReady()) {
      setTimeout(() => { if (!isAiReady()) openSettings(); }, 120);
    }
  });

  // AI 快捷提问
  $('#aiQuick').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-q]');
    if (btn) startAnalysis(btn.dataset.q);
  });

  // AI 输出区事件委托
  $('#aiOutput').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-ai-action]');
    if (!btn) return;
    const action = btn.dataset.aiAction;
    if (action === 'configure') openSettings();
    else if (action === 'start') startAnalysis(DEFAULT_QUESTION);
    else if (action === 'scan') startAnalysis(SCAN_QUESTION, { mode: 'scan' });
    else if (action === 'chat') openChatRoom();
    else if (action === 'retry') {
      if (state.ai.mode === 'scan') startAnalysis(SCAN_QUESTION, { mode: 'scan' });
      else startAnalysis(state.ai.question || DEFAULT_QUESTION);
    } else if (action === 'copy') copyAiContent();
    else if (action === 'speak') speakAiContent();
  });

  // 一键扫描（顶栏）：切到 AI 面板并直接发起全市场扫描；「自动开单」开关开启时扫描完会自动入场第一名
  $('#btnQuickScan')?.addEventListener('click', () => {
    setPane('ai');
    startAnalysis(SCAN_QUESTION, { mode: 'scan' });
    toast('已开始全市场扫描，完成后将按第一名计划自动开单（若自动开单开关为开）', 'info', 4200);
  });

  // 全市场扫描按钮（底部工具栏）
  $('#btnScanSwaps')?.addEventListener('click', () => {
    startAnalysis(SCAN_QUESTION, { mode: 'scan' });
  });

  // 扫描自动开单开关
  $('#btnAutoTrade')?.addEventListener('click', () => {
    state.autoTrade.enabled = !state.autoTrade.enabled;
    saveAutoTradePref();
    syncAutoTradeUi();
    toast(
      state.autoTrade.enabled
        ? `扫描自动开单已开启（实盘）：每次扫描完成后，自动把估计胜率最高的第一名按参考计划市价入场，止盈止损同步挂上。保证金 ${AUTO_TRADE_MARGIN_PCT}% 权益 × ${AUTO_TRADE_LEVERAGE} 倍杠杆`
        : '扫描自动开单已关闭，扫描只出报告不再下单',
      state.autoTrade.enabled ? 'warn' : 'info',
      5600
    );
  });

  // 15 分钟自动扫描机器人开关
  $('#btnAutoScan15')?.addEventListener('click', () => {
    state.scanAuto.enabled = !state.scanAuto.enabled;
    saveAutoScanPref();
    syncAutoScanUi();
    if (state.scanAuto.enabled) {
      scheduleAutoScan();
      toast('15 分钟自动扫描已开启：页面开着时每 15 分钟自动跑一轮全套（扫描 → AI 精选 → 第一名自动开单）；持仓守护在服务端常驻不受影响', 'info', 5200);
    } else {
      clearTimeout(state.scanAuto.timer);
      toast('15 分钟自动扫描已关闭（持仓守护仍在服务端运行）', 'info', 3200);
    }
  });

  // 扫描结果前三名卡片：点击切换到该合约图表（保留扫描报告）
  $('#aiVerdict')?.addEventListener('click', (e) => {
    const card = e.target.closest('[data-scan-inst]');
    if (!card) return;
    const id = card.dataset.scanInst;
    if (!id || id === state.instId) return;
    setAsset(id, { keepAi: true });
  });

  // AI 输入
  const aiInput = $('#aiInput');
  aiInput.addEventListener('input', autoGrowInput);
  aiInput.addEventListener('focus', () => {
    if (!isAiReady()) {
      aiInput.blur();
      openSettings();
    }
  });
  aiInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      if (!state.ai.streaming) onSendAi();
    }
  });
  $('#btnAiSend').addEventListener('click', onSendAi);
  $('#btnAiMic')?.addEventListener('click', toggleVoice);
  $('#btnQuoteAlert')?.addEventListener('click', openAlertModal);

  // AI 聊天室
  $('#btnChatRoom')?.addEventListener('click', openChatRoom);
  $('#btnCloseChat')?.addEventListener('click', closeChatRoom);
  $('#chatModal')?.addEventListener('click', (e) => {
    if (e.target === $('#chatModal')) closeChatRoom();
  });
  $('#btnChatClear')?.addEventListener('click', clearChatHistory);
  $('#btnChatSend')?.addEventListener('click', sendChat);
  $('#btnChatStop')?.addEventListener('click', stopChatGeneration);
  $('#btnChatMic')?.addEventListener('click', toggleChatVoice);
  const chatInput = $('#chatInput');
  chatInput?.addEventListener('input', autoGrowChat);
  chatInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      sendChat();
    }
  });

  // 自动分析
  $('#autoAnalyze').addEventListener('change', (e) => {
    if (!isAiReady()) {
      e.target.checked = false;
      openSettings();
      return;
    }
    state.ai.autoEnabled = e.target.checked;
    persistUi();
    if (state.ai.autoEnabled) {
      toast('已开启自动分析：每 5 分钟或新 K 线出现时自动更新', 'info', 3000);
      if (!state.ai.streaming) startAnalysis(DEFAULT_QUESTION);
    } else {
      cancelAuto();
      toast('已关闭自动分析', 'info', 2000);
    }
  });

  for (const id of ['#btnAiExpand', '#btnAiExpandTabs']) {
    $(id)?.addEventListener('click', () => {
      state.aiWide = !state.aiWide;
      persistUi();
      applyAiWide();
    });
  }

  $('#btnNewAnalysis').addEventListener('click', () => {
    if (!isAiReady()) {
      openSettings();
      return;
    }
    if (!state.ai.streaming) startAnalysis(DEFAULT_QUESTION);
  });

  $('#btnReadTheme')?.addEventListener('click', () => {
    state.readPaper = !state.readPaper;
    persistUi();
    applyReadTheme();
  });

  $('#btnWall')?.addEventListener('click', () => {
    state.wallOn = state.wallOn === false;
    persistUi();
    applyWallpaper();
    toast(state.wallOn ? '动态壁纸已开启' : '动态壁纸已关闭', 'info', 1800);
  });

  const wallRange = $('#wallOpacity');
  if (wallRange) {
    wallRange.addEventListener('input', () => {
      state.wallOpacity = Number(wallRange.value);
      applyWallOpacity();
    });
    wallRange.addEventListener('change', () => {
      state.wallOpacity = Number(wallRange.value);
      applyWallOpacity();
      persistUi();
    });
    wallRange.addEventListener('dblclick', () => {
      state.wallOpacity = 55;
      applyWallOpacity();
      persistUi();
    });
  }

  // 快速回答 / 深度思考 一键切换（写入本机设置，仅影响之后的请求）
  $('#btnThinkToggle').addEventListener('click', async () => {
    if (!isAiReady()) {
      openSettings();
      return;
    }
    const next = !state.settings.ai.thinking;
    const btn = $('#btnThinkToggle');
    if (btn) btn.disabled = true;
    try {
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ai: { thinking: next } })
      });
      const j = await res.json().catch(() => null);
      if (!res.ok || !j?.ok) throw new Error(j?.error || `保存失败（HTTP ${res.status}）`);
      state.settings = j.settings;
      const cb = $('#aiThinking');
      if (cb) cb.checked = Boolean(next);
    } catch (err) {
      toast(err?.message || '切换失败', 'error', 3200);
    }
    updateAiStreamingUi();
    if (!state.ai.streaming && !state.ai.content && !state.ai.error) showAiIdle();
    if (state.settings.ai.thinking === next) {
      toast(next ? '已切到深度思考：先推理再回答，约 1–2 分钟出正文' : '已切到快速回答：约 2 秒开始出字、约 13 秒完成', 'success', 2600);
    }
  });

  // 账户面板
  $('#accountPane').addEventListener('click', (e) => {
    const closeBtn = e.target.closest('[data-close-inst]');
    if (closeBtn) {
      const instId = closeBtn.dataset.closeInst;
      if (closeBtn.dataset.armed !== '1') {
        closeBtn.dataset.armed = '1';
        closeBtn.classList.add('is-armed');
        closeBtn.textContent = '确认平仓？';
        setTimeout(() => {
          if (closeBtn.isConnected) {
            closeBtn.dataset.armed = '';
            closeBtn.classList.remove('is-armed');
            closeBtn.textContent = '平仓';
          }
        }, 2600);
        return;
      }
      closeBtn.disabled = true;
      closeBtn.textContent = '平仓中…';
      fetch('/api/trade/close', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ instId }),
        signal: AbortSignal.timeout(20000)
      }).then((r) => r.json()).then((j) => {
        if (j?.ok) {
          toast(`已提交市价平仓：${instId}，成交后持仓自动消失`, 'info', 4200);
        } else {
          toast(j?.error || '平仓失败', 'warn', 4200);
        }
      }).catch((err) => {
        toast(err?.message || '平仓请求失败', 'warn', 4200);
      }).finally(() => {
        loadAccount();
        setTimeout(refreshTunnelAndGuardian, 1200);
      });
      return;
    }
    const btn = e.target.closest('[data-account-action]');
    if (!btn) return;
    const action = btn.dataset.accountAction;
    if (action === 'settings') openSettings();
    else if (action === 'refresh' || action === 'retry') loadAccount();
  });

  // 图表重试
  $('#btnRetryChart').addEventListener('click', () => loadSnapshot({ fit: true }));

  // 搜索
  const searchInput = $('#searchInput');
  const searchBox = $('#searchBox');
  searchInput.addEventListener('focus', openSearchPanel);
  searchInput.addEventListener('click', openSearchPanel);
  searchInput.addEventListener('input', () => {
    clearTimeout(state.search.debounce);
    const q = searchInput.value.trim();
    if (!state.search.open) {
      state.search.open = true;
      state.search.q = q;
    }
    state.search.debounce = setTimeout(() => doSearch(q), 180);
  });
  searchInput.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!state.search.items.length) return;
      e.preventDefault();
      const len = state.search.items.length;
      const dir = e.key === 'ArrowDown' ? 1 : -1;
      state.search.index = (state.search.index + dir + len) % len;
      $$('.search-row', $('#searchResults')).forEach((row, i) => row.classList.toggle('is-active', i === state.search.index));
      const active = $(`.search-row[data-idx="${state.search.index}"]`, $('#searchResults'));
      active?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (state.search.index >= 0) selectSearchIndex(state.search.index);
      else if (state.search.items.length) selectSearchIndex(0);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeSearch();
      searchInput.blur();
    }
  });
  $('#searchResults').addEventListener('click', (e) => {
    const row = e.target.closest('.search-row');
    if (row) selectSearchIndex(Number(row.dataset.idx));
  });
  document.addEventListener('click', (e) => {
    if (state.search.open && !searchBox.contains(e.target)) closeSearch();
  });

  // 设置弹窗
  $('#btnSettings').addEventListener('click', openSettings);
  $('#btnCloseSettings').addEventListener('click', closeSettings);
  $('#btnCancelSettings').addEventListener('click', closeSettings);
  $('#settingsModal').addEventListener('click', (e) => {
    if (e.target === $('#settingsModal')) closeSettings();
  });
  $('#btnTestOkx').addEventListener('click', testOkxConnection);
  $('#btnTestAi').addEventListener('click', testAiConnection);
  $('#btnSaveSettings').addEventListener('click', saveSettings);
  $('#btnClearOkx').addEventListener('click', () => clearSectionKeys($('#btnClearOkx'), 'okx'));
  $('#btnClearAi').addEventListener('click', () => clearSectionKeys($('#btnClearAi'), 'ai'));
  $('#aiPresets').addEventListener('click', (e) => {
    const btn = e.target.closest('.preset-chip[data-preset]');
    if (!btn) return;
    const p = AI_PRESETS.find((x) => x.id === btn.dataset.preset);
    if (!p) return;
    $('#aiBaseUrl').value = p.baseUrl;
    $('#aiModel').value = p.model;
    updatePresetActive();
    setFormResult('#aiTestResult', '', true);
    $('#aiKey').focus();
  });
  $('#aiBaseUrl').addEventListener('input', updatePresetActive);
  $('#aiTemp').addEventListener('input', (e) => {
    $('#aiTempVal').textContent = Number(e.target.value).toFixed(1);
  });
  $('#btnAutoRefresh')?.addEventListener('click', () => {
    const idx = AUTO_REFRESH_OPTIONS.indexOf(state.autoRefreshMs);
    const next = AUTO_REFRESH_OPTIONS[(idx + 1) % AUTO_REFRESH_OPTIONS.length];
    setAutoRefresh(next);
    toast(next ? `自动刷新已切换为 ${autoRefreshLabel(next)}` : '自动刷新已关闭', 'info', 1800);
  });

  // 全局键盘
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (state.voice.listening) {
        e.preventDefault();
        stopVoice(false);
      } else if (state.chat.open) {
        e.preventDefault();
        closeChatRoom();
      } else if (state.alertOpen) {
        e.preventDefault();
        closeAlertModal();
      } else if (state.modalOpen) {
        e.preventDefault();
        closeSettings();
      } else if (state.search.open) {
        e.preventDefault();
        closeSearch();
        $('#searchInput')?.blur();
      } else if (state.voice.speaking) {
        e.preventDefault();
        stopSpeaking();
      } else if (document.body.classList.contains('ai-wide')) {
        e.preventDefault();
        state.aiWide = false;
        persistUi();
        applyAiWide();
      }
      return;
    }
    if (e.key === '/' && !state.modalOpen && !state.alertOpen) {
      const tag = (document.activeElement?.tagName || '').toLowerCase();
      const typing = tag === 'input' || tag === 'textarea' || document.activeElement?.isContentEditable;
      if (!typing) {
        e.preventDefault();
        $('#searchInput')?.focus();
      }
    }
  });

  // 窗口恢复
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') {
      // 切到后台时暂停壁纸视频，省电省 GPU
      const v = $('#bgVideo');
      if (v && !v.paused) { try { v.pause(); } catch { /* 忽略 */ } }
      return;
    }
    const v = $('#bgVideo');
    if (v && state.wallOn !== false) {
      const reduce = Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      if (!reduce && v.paused) {
        const p = v.play();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      }
    }
    if (!state.ws || state.ws.readyState === WebSocket.CLOSED || state.ws.readyState === WebSocket.CLOSING) {
      clearTimeout(state.wsReconnectTimer);
      connectWS();
    }
    if (state.overviewWatchIds.length) refreshOverview();
    if (state.snapshotLoaded && !state.loading) loadSnapshot({ fit: false, silent: true });
    if (state.autoRefreshMs) scheduleOverviewRefresh();
  });

  window.addEventListener('online', () => {
    if (!state.ws) connectWS();
  });

  window.addEventListener('resize', () => {
    clearTimeout(state._resizeSparkTimer);
    state._resizeSparkTimer = setTimeout(() => {
      placeWallDock();
      drawHeroSpark();
      const ids = state.overviewWatchIds;
      for (const id of ids) updateWatchRow(id, state.watchCache.get(id));
    }, 180);
  });
}

/* ==========================================================================
   初始化
   ========================================================================== */

async function init() {
  loadPrefs();
  loadAutoTradePref();
  syncAutoTradeUi();
  loadAutoScanPref();
  syncAutoScanUi();
  scheduleAutoScan();
  state.meta = getMeta(state.instId);
  syncWatchTabs();
  syncBarButtons();
  syncOverlayButtons();
  syncIndicatorTabs();
  syncRightTabs();
  applyAiWide();
  applyReadTheme();
  applyWallpaper();

  initChart();
  bindEvents();

  applyMeta();
  clearHeroData();
  renderWatchlist();
  renderMetrics();
  renderPatterns();
  renderLevels();
  renderQuantPane();
  showAiIdle();
  updateAiStreamingUi();

  updateClock();
  setInterval(updateClock, 1000);
  refreshTunnelAndGuardian();
  setInterval(refreshTunnelAndGuardian, 90 * 1000);

  connectWS();

  try {
    const res = await fetch('/api/settings');
    const j = await res.json();
    if (res.ok && j?.ok && j.settings) state.settings = j.settings;
  } catch {
    // 使用默认设置
  }
  applySettingsToUi();
  updateStarButton();
  updateTabActiveRow();
  if (isOkxReady()) loadAccount();

  setChartLoading(true, `正在接入 ${state.meta.name} 实时行情…`);
  await loadSnapshot({ fit: true });

  updateAutoRefreshUi();
  scheduleOverviewRefresh();
  updateAlertButton();

  if (isAiReady() && state.ai.autoEnabled) scheduleAuto(1300);
}

init();
