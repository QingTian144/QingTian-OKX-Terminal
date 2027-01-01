import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { Agent, setGlobalDispatcher } from 'undici';

// 复用上游连接池（OKX / AI 模型）：避免每次请求重新做 TCP+TLS 握手。
// 实测到智谱单次 TLS 握手约 0.6s，keep-alive 后可省掉；默认 4 秒就断开的连接改为 3 分钟。
setGlobalDispatcher(new Agent({
  connections: 32,
  keepAliveTimeout: 180000,
  keepAliveMaxTimeout: 600000,
  headersTimeout: 60000,
  bodyTimeout: 300000
}));

import {
  loadConfig,
  publicConfig,
  updateConfig,
  isOkxConfigured,
  isAiConfigured,
  ConfigError,
  ROOT_DIR,
  PUBLIC_DIR,
  SHARED_DIR
} from './src/config.js';
import {
  okxPublicGet,
  okxPrivateGet,
  okxPrivatePost,
  normalizeTicker,
  normalizeCandles,
  normalizeDepth,
  normalizeTrades,
  OkxError
} from './src/okx.js';
import {
  computeAnalysis
} from './shared/indicators.js';
import {
  getMeta,
  buildSearchText,
  DEFAULT_STOCK_WATCH,
  DEFAULT_CRYPTO_WATCH,
  DEFAULT_SWAP_WATCH,
  STOCK_TOKENS
} from './shared/market-meta.js';
import {
  AIError,
  DEFAULT_QUESTION,
  SCAN_QUESTION,
  buildMessages,
  buildScanMessages,
  buildChatMessages,
  streamAI,
  testAIConnection
} from './src/ai.js';
import { attachMarketRelay, ALLOWED_BARS } from './src/ws-relay.js';
import { createGuardian, appendAutoTrade, appendGuardianLog, readAutoTrades } from './src/guardian.js';
import {
  recordPrediction,
  settlePredictionsTick,
  buildPredictionContext,
  buildLessonsContext,
  readUnsettledCases,
  readPredictionStats,
  readLessons,
  saveLessons
} from './src/predictions.js';
import { createNewsEngine, readNewsAnalysis } from './src/news.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 8787;
// 默认监听所有网卡：方便手机在同一局域网直接访问；只允许本机访问可设置 HOST=127.0.0.1
const HOST = process.env.HOST || '0.0.0.0';
const APP_NAME = '情天 QingTian · Market Terminal';

class ApiError extends Error {
  constructor(status, message, code = 'API_ERROR') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const asyncRoute = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const INST_RE = /^[A-Z0-9]{2,16}-[A-Z0-9]{2,10}(?:-SWAP)?$/;

function isSwapInst(instId) {
  return /-SWAP$/i.test(String(instId || ''));
}

function assertInstId(value) {
  const id = String(value || '').trim().toUpperCase();
  if (!INST_RE.test(id)) throw new ApiError(400, '交易对格式不正确，应类似 BTC-USDT-SWAP、XAAPL-USDT 或 BTC-USDT', 'BAD_INSTID');
  return id;
}

function assertBar(value) {
  const bar = String(value || '1H');
  if (!ALLOWED_BARS.has(bar)) throw new ApiError(400, '不支持的 K 线周期', 'BAD_BAR');
  return bar;
}

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

// ---------------- 仪器列表与搜索 ----------------

let instCache = { at: 0, list: [] };
let instPromise = null;

async function getInstruments() {
  if (instCache.list.length && Date.now() - instCache.at < 10 * 60 * 1000) return instCache.list;
  if (instPromise) return instPromise;
  instPromise = (async () => {
    const [spotRows, swapRows] = await Promise.all([
      okxPublicGet('/api/v5/public/instruments', { instType: 'SPOT' }).catch(() => []),
      okxPublicGet('/api/v5/public/instruments', { instType: 'SWAP' }).catch(() => [])
    ]);
    const build = (rows, type) => (rows || []).filter((r) => r && r.state === 'live' && r.instId && (r.quoteCcy || r.settleCcy)).map((r) => {
      const meta = getMeta(r.instId);
      return {
        instId: r.instId,
        base: meta.base,
        quote: meta.quote,
        ticker: meta.ticker,
        name: meta.name,
        en: meta.en,
        sector: meta.sector,
        kind: meta.kind,
        label: meta.label,
        instType: type,
        tickSz: r.tickSz,
        lotSz: r.lotSz,
        minSz: r.minSz,
        ctVal: num(r.ctVal),
        ctType: r.ctType || '',
        _search: buildSearchText(r.instId)
      };
    });
    const list = [...build(swapRows, 'SWAP'), ...build(spotRows, 'SPOT')];
    instCache = { at: Date.now(), list };
    return list;
  })().finally(() => {
    instPromise = null;
  });
  return instPromise;
}

function scoreInstrument(inst, rawQuery) {
  const q = rawQuery.toLowerCase();
  const instId = inst.instId.toLowerCase();
  const ticker = String(inst.ticker || '').toLowerCase();
  const name = String(inst.name || '').toLowerCase();
  const en = String(inst.en || '').toLowerCase();
  const base = String(inst.base || '').toLowerCase();
  const sector = String(inst.sector || '').toLowerCase();
  if (!inst._search.includes(q)) return 0;

  let score = 0;
  if (instId === q || ticker === q || base === q || name === q || en === q) score = 120;
  else if (ticker.startsWith(q) || base.startsWith(q) || name.startsWith(q) || en.startsWith(q)) score = 86;
  else if (name.includes(q) || en.includes(q) || ticker.includes(q)) score = 64;
  else if (instId.startsWith(q)) score = 56;
  else if (sector.includes(q)) score = 40;
  else score = 28;

  if (inst.quote === 'USDT') score += 12;
  else if (inst.quote === 'USDC') score += 6;
  else if (inst.quote === 'USD') score += 4;
  if (inst.kind === 'stock') score += 9;
  // 股票代码精确命中时让股票代币优先于同名币种
  if (inst.kind === 'stock' && ticker === q) score += 35;
  // 永续合约优先：用户主要交易永续
  if (inst.kind === 'swap') {
    score += 58;
    if (/合约|永续|perp|swap/.test(q)) score += 40;
  }
  return score;
}

// ---------------- 行情概览（自选列表 + 迷你走势） ----------------

const SPARK_TTL = 75 * 1000;
const TICKER_ALL_TTL = 1800;
let tickerAllCache = { at: 0, map: new Map() };
let tickerAllPromise = null;
const sparkCache = new Map(); // instId -> { at, closes, error? }

async function getAllTickers() {
  if (tickerAllCache.map.size && Date.now() - tickerAllCache.at < TICKER_ALL_TTL) return tickerAllCache.map;
  if (tickerAllPromise) return tickerAllPromise;
  tickerAllPromise = (async () => {
    const [spot, swap] = await Promise.all([
      okxPublicGet('/api/v5/market/tickers', { instType: 'SPOT' }).catch(() => []),
      okxPublicGet('/api/v5/market/tickers', { instType: 'SWAP' }).catch(() => [])
    ]);
    const map = new Map();
    for (const r of [...(spot || []), ...(swap || [])]) {
      if (r && r.instId) map.set(r.instId, normalizeTicker(r));
    }
    tickerAllCache = { at: Date.now(), map };
    return map;
  })().finally(() => {
    tickerAllPromise = null;
  });
  return tickerAllPromise;
}

async function getSpark(instId) {
  const cached = sparkCache.get(instId);
  if (cached && Date.now() - cached.at < SPARK_TTL) return cached.closes;
  try {
    const rows = await okxPublicGet('/api/v5/market/candles', { instId, bar: '1H', limit: 24 });
    const closes = normalizeCandles(rows).map((c) => c.close).slice(-24);
    sparkCache.set(instId, { at: Date.now(), closes });
    return closes;
  } catch {
    if (cached) return cached.closes;
    return [];
  }
}

async function mapWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  async function run() {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}

// ---------------- 行情快照 ----------------

async function fetchSwapContract(instId) {
  const [fundingRows, markRows, oiRows] = await Promise.all([
    okxPublicGet('/api/v5/public/funding-rate', { instId }).catch(() => null),
    okxPublicGet('/api/v5/public/mark-price', { instType: 'SWAP', instId }).catch(() => null),
    okxPublicGet('/api/v5/public/open-interest', { instId }).catch(() => null)
  ]);
  const f = fundingRows?.[0] || {};
  const m = markRows?.[0] || {};
  const o = oiRows?.[0] || {};
  // 结算周期按 OKX 返回的时间戳动态计算（多数 8 小时，但部分合约是 4 小时 / 1 小时）
  const ft = num(f.fundingTime);
  const nft = num(f.nextFundingTime);
  const pft = num(f.prevFundingTime);
  let intervalH = 0;
  const candidates = [nft - ft, ft - pft];
  for (const ms of candidates) {
    if (ms > 0 && ms <= 24 * 3600 * 1000) { intervalH = ms / 3600000; break; }
  }
  if (!(intervalH > 0)) intervalH = 8;
  intervalH = Math.round(intervalH * 100) / 100;
  return {
    fundingRate: num(f.fundingRate),
    nextFundingRate: f.nextFundingRate === '' || f.nextFundingRate == null ? null : num(f.nextFundingRate),
    fundingIntervalH: intervalH,
    fundingTime: ft,
    nextFundingTime: nft,
    markPx: num(m.markPx),
    oi: num(o.oi),
    oiCcy: num(o.oiCcy),
    oiUsd: num(o.oiUsd),
    ts: num(o.ts) || num(m.ts) || Date.now()
  };
}

async function fetchSnapshot(instId, bar, limit = 260) {
  const swap = isSwapInst(instId);
  const [tickerRows, candleRows, depthRaw, tradesRaw, contract] = await Promise.all([
    okxPublicGet('/api/v5/market/ticker', { instId }),
    okxPublicGet('/api/v5/market/candles', { instId, bar, limit }),
    okxPublicGet('/api/v5/market/books', { instId, sz: 12 }).catch(() => null),
    okxPublicGet('/api/v5/market/trades', { instId, limit: 30 }).catch(() => null),
    swap ? fetchSwapContract(instId) : Promise.resolve(null)
  ]);

  const ticker = normalizeTicker(tickerRows?.[0]);
  if (!ticker) throw new ApiError(404, `未找到交易对 ${instId} 的行情`, 'INST_NOT_FOUND');
  const candles = normalizeCandles(candleRows).slice(-limit);
  if (!candles.length) throw new ApiError(404, `交易对 ${instId} 暂时没有 K 线数据`, 'NO_CANDLES');

  const meta = getMeta(instId);
  const depth = depthRaw ? normalizeDepth(depthRaw[0], 12) : { asks: [], bids: [], ts: 0 };
  const trades = normalizeTrades(tradesRaw, 30);
  const analytics = computeAnalysis(candles, { dayHigh: ticker.high24h, dayLow: ticker.low24h });

  return {
    instId,
    bar,
    meta,
    ticker,
    candles,
    analytics,
    depth,
    trades,
    contract: swap ? contract : null,
    isSwap: swap,
    serverTs: Date.now()
  };
}

// ---------------- 全市场永续扫描（量化初筛 → 候选池 → AI 精选前三） ----------------

const SCAN_POOL_DEFAULT = 150;
const SCAN_CANDIDATES = 28;
const SCAN_CACHE_TTL = 45 * 1000;
const scanCache = { key: '', at: 0, data: null };

function pctFromOpen(last, open) {
  const l = Number(last);
  const o = Number(open);
  if (!(l > 0) || !(o > 0)) return 0;
  return ((l - o) / o) * 100;
}

function round2(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

function fmtScanPx(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  const a = Math.abs(n);
  const d = a >= 1000 ? 2 : a >= 100 ? 3 : a >= 1 ? 4 : a >= 0.01 ? 6 : 8;
  return n.toFixed(d).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
}

function fundingIntervalHours(f) {
  const ft = num(f?.fundingTime);
  const nft = num(f?.nextFundingTime);
  const pft = num(f?.prevFundingTime);
  let intervalH = 0;
  for (const ms of [nft - ft, ft - pft]) {
    if (ms > 0 && ms <= 24 * 3600 * 1000) {
      intervalH = ms / 3600000;
      break;
    }
  }
  if (!(intervalH > 0)) intervalH = 8;
  return Math.round(intervalH * 100) / 100;
}

// 系统参考交易计划：按 ATR 与最近支撑/阻力机械推算（做多 / 做空各一份）
// 供 AI 直接照抄数字，避免模型自行心算时把止损方向或盈亏比算错
function refPlanFor(c, side) {
  const price = Number(c.price);
  const atr = Number(c.atr) > 0 ? Number(c.atr) : price * 0.01;
  const long = side === 'long';
  const ns = c.supports?.[0]?.price ? Number(c.supports[0].price) : null;
  const nr = c.resistances?.[0]?.price ? Number(c.resistances[0].price) : null;
  // 止损加宽到 1.45×ATR：山寨币噪声大，1.1×ATR 极易被插针扫掉；目标同步加远维持盈亏比
  if (long) {
    let stop = price - 1.45 * atr;
    if (ns && price - ns > 0.35 * atr && price - ns < 1.45 * atr) stop = ns - 0.2 * atr;
    const risk = Math.max(price - stop, 1.0 * atr);
    stop = price - risk;
    let t1 = price + 2.0 * risk;
    if (nr && nr > price + 1.6 * risk && nr <= price + 3.8 * risk) t1 = nr;
    const t2 = Math.max(price + 3.2 * risk, nr && nr > t1 ? nr : 0);
    return {
      side: '做多',
      stop,
      t1,
      t2,
      riskPct: (risk / price) * 100,
      stopAtr: risk / atr,
      rr1: (t1 - price) / risk,
      rr2: (t2 - price) / risk
    };
  }
  let stop = price + 1.45 * atr;
  if (nr && nr - price > 0.35 * atr && nr - price < 1.45 * atr) stop = nr + 0.2 * atr;
  const risk = Math.max(stop - price, 1.0 * atr);
  stop = price + risk;
  let t1 = price - 2.0 * risk;
  if (ns && ns < price - 1.6 * risk && ns >= price - 3.8 * risk) t1 = ns;
  let t2 = price - 3.2 * risk;
  if (ns && ns < t1) t2 = Math.min(t2, ns);
  return {
    side: '做空',
    stop,
    t1,
    t2,
    riskPct: (risk / price) * 100,
    stopAtr: risk / atr,
    rr1: (price - t1) / risk,
    rr2: (price - t2) / risk
  };
}

async function scanSwapMarket({ bar = '1H', top = SCAN_POOL_DEFAULT, candidateLimit = SCAN_CANDIDATES, onProgress } = {}) {
  const key = `${bar}:${top}:${candidateLimit}`;
  if (scanCache.data && scanCache.key === key && Date.now() - scanCache.at < SCAN_CACHE_TTL) {
    onProgress?.({ phase: 'cached', done: 1, total: 1, note: '复用刚刚的扫描结果，正在整理候选池…' });
    return { ...scanCache.data, cached: true };
  }

  onProgress?.({ phase: 'fetch', done: 0, total: 1, note: '正在读取全市场永续合约行情与合约列表…' });
  let tickersRaw;
  let instruments;
  let oiRaw;
  try {
    [tickersRaw, instruments, oiRaw] = await Promise.all([
      okxPublicGet('/api/v5/market/tickers', { instType: 'SWAP' }),
      getInstruments().catch(() => []),
      okxPublicGet('/api/v5/public/open-interest', { instType: 'SWAP' }).catch(() => [])
    ]);
  } catch (err) {
    throw new ApiError(502, `读取全市场行情失败：${err?.message || 'OKX 接口异常'}`, 'SCAN_TICKERS');
  }
  if (!Array.isArray(tickersRaw) || !tickersRaw.length) {
    throw new ApiError(502, '读取全市场永续合约行情为空，请稍后重试', 'SCAN_TICKERS');
  }

  const oiMap = new Map();
  for (const r of oiRaw || []) {
    if (r && r.instId) oiMap.set(r.instId, num(r.oiUsd));
  }
  const liveSwaps = new Set((instruments || []).filter((i) => i && i.kind === 'swap').map((i) => i.instId));
  const all = [];
  const seen = new Set();
  for (const t of tickersRaw) {
    if (!t || !t.instId || !/-USDT-SWAP$/i.test(t.instId)) continue;
    if (liveSwaps.size && !liveSwaps.has(t.instId)) continue;
    if (seen.has(t.instId)) continue;
    seen.add(t.instId);
    const last = num(t.last);
    if (!(last > 0)) continue;
    all.push({
      instId: t.instId,
      last,
      open24h: num(t.open24h),
      high24h: num(t.high24h),
      low24h: num(t.low24h),
      chg24h: pctFromOpen(t.last, t.open24h),
      volUsd: num(t.volCcy24h) * last || num(t.vol24h) * last
    });
  }
  if (all.length < 10) throw new ApiError(502, '可用的 USDT 永续合约太少，扫描暂时无法完成', 'SCAN_TICKERS');

  all.sort((a, b) => b.volUsd - a.volUsd);
  const totalSwaps = all.length;
  const totalVol = all.reduce((s, x) => s + x.volUsd, 0) || 1;
  const scanPool = all.slice(0, Math.min(top, totalSwaps));
  const heldIds = new Set();
  // 把当前持仓强制纳入扫描：守护与 AI 都要能评估已开仓位
  try {
    const cfgNow = loadConfig();
    if (isOkxConfigured(cfgNow)) {
      const acct = await fetchAccountState(cfgNow);
      for (const p of acct?.positions || []) {
        if (p.instId && isSwapInst(p.instId) && !scanPool.some((s) => s.instId === p.instId)) {
          scanPool.push({ instId: p.instId, last: p.last || p.markPx || 0, high24h: 0, low24h: 0, chg24h: 0, volUsd: Math.abs(p.notionalUsd) || 0 });
        }
        if (p.instId) heldIds.add(p.instId);
      }
    }
  } catch { /* 账户读取失败不影响扫描 */ }
  const coveredVol = scanPool.reduce((s, x) => s + x.volUsd, 0);
  const volumeCoveragePct = Math.round((coveredVol / totalVol) * 1000) / 10;

  onProgress?.({ phase: 'candles', done: 0, total: scanPool.length, note: `正在逐个分析 ${scanPool.length} 个活跃永续的 K 线和技术指标…` });

  let finished = 0;
  let failed = 0;
  let lastEmit = 0;
  // OKX 公共 K 线接口有 IP 限速（实测瞬间超过约 100 次就会 429 / 50011），这里按约 20 次/秒匀速发出
  const pace = async (state, intervalMs) => {
    const now = Date.now();
    const wait = Math.max(0, state.nextAt - now);
    state.nextAt = Math.max(now, state.nextAt) + intervalMs;
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  };
  const candlePace = { nextAt: 0 };
  const fetchCandles = async (instId) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      await pace(candlePace, 50);
      try {
        return await okxPublicGet('/api/v5/market/candles', { instId, bar, limit: 150 });
      } catch (err) {
        if (attempt === 0 && /429|50011|too many/i.test(String(err?.message || ''))) {
          await new Promise((r) => setTimeout(r, 900));
          continue;
        }
        throw err;
      }
    }
    return null;
  };
  const analyzedRaw = await mapWithConcurrency(scanPool, 8, async (c) => {
    try {
      const rows = await fetchCandles(c.instId);
      const candles = normalizeCandles(rows || []).slice(-150);
      if (candles.length < 30) return null;
      const meta = getMeta(c.instId);
      const a = computeAnalysis(candles, { dayHigh: c.high24h, dayLow: c.low24h });
      const s = a.summary;
      const l = a.latest || {};
      const lv = a.levels || {};
      return {
        instId: c.instId,
        name: meta.name || meta.ticker || c.instId,
        ticker: meta.ticker || c.instId.split('-')[0],
        base: meta.base,
        quote: meta.quote || 'USDT',
        price: c.last,
        chg24h: round2(c.chg24h),
        chgBar: l.changePct,
        volUsd: c.volUsd,
        oiUsd: oiMap.get(c.instId) || 0,
        score: s.score,
        label: s.label,
        bias: s.bias,
        confidence: s.confidence,
        dims: s.dims,
        rsi6: l.rsi6,
        rsi12: l.rsi12,
        rsi24: l.rsi24,
        k: l.k,
        d: l.d,
        j: l.j,
        dif: l.dif,
        dea: l.dea,
        hist: l.hist,
        histPrev: l.histPrev,
        ma5: l.ma5,
        ma10: l.ma10,
        ma20: l.ma20,
        ma60: l.ma60,
        bollUpper: l.bollUpper,
        bollMid: l.bollMid,
        bollLower: l.bollLower,
        bollWidth: l.bollWidth,
        atr: l.atr,
        atrPct: l.atrPct,
        volRatio: l.volRatio,
        supports: (lv.supports || []).slice(0, 2),
        resistances: (lv.resistances || []).slice(0, 2),
        patterns: (a.patterns || []).slice(0, 3).map((p) => p.name),
        reasons: (s.reasons || []).slice(0, 2),
        candleCount: candles.length
      };
    } catch {
      failed += 1;
      return null;
    } finally {
      finished += 1;
      const now = Date.now();
      if (finished === scanPool.length || now - lastEmit > 420) {
        lastEmit = now;
        onProgress?.({ phase: 'candles', done: finished, total: scanPool.length, note: `正在逐个分析 K 线与技术指标：${finished}/${scanPool.length}` });
      }
    }
  });

  const analyzed = analyzedRaw.filter(Boolean);
  if (analyzed.length < 8) throw new ApiError(502, '可读取的永续合约 K 线太少，全市场扫描暂时无法完成', 'SCAN_EMPTY');

  const absSort = (a, b) => Math.abs(b.score) - Math.abs(a.score) || b.confidence - a.confidence || b.volUsd - a.volUsd;
  const sorted = [...analyzed].sort(absSort);
  const strong = sorted.filter((x) => Math.abs(x.score) >= 15);
  const source = strong.length >= candidateLimit ? strong : sorted;

  // 多空方向各取一半，保证候选池同时包含做多与做空机会；不足时按 |评分| 补齐
  const half = Math.ceil(candidateLimit / 2);
  const longSide = source.filter((x) => x.score > 0).slice(0, half);
  const shortSide = source.filter((x) => x.score < 0).slice(0, candidateLimit - longSide.length);
  let pool = [...longSide, ...shortSide];
  if (pool.length < candidateLimit) {
    const have = new Set(pool.map((x) => x.instId));
    for (const x of source) {
      if (pool.length >= candidateLimit) break;
      if (!have.has(x.instId)) {
        pool.push(x);
        have.add(x.instId);
      }
    }
  }
  pool = pool.sort(absSort).slice(0, candidateLimit);
  // 强制纳入当前持仓合约：守护与 AI 必须每次评估已开仓位的去留
  const inPool = new Set(pool.map((x) => x.instId));
  for (const x of analyzed) {
    if (heldIds.has(x.instId) && !inPool.has(x.instId)) {
      x.held = true;
      pool.push(x);
      inPool.add(x.instId);
    }
  }
  for (const x of pool) if (heldIds.has(x.instId)) x.held = true;

  onProgress?.({ phase: 'enrich', done: 0, total: pool.length, note: `正在补充候选池 ${pool.length} 个合约的资金费率…` });
  let enriched = 0;
  const fundingPace = { nextAt: 0 };
  await mapWithConcurrency(pool, 4, async (r) => {
    try {
      await pace(fundingPace, 70);
      const rows = await okxPublicGet('/api/v5/public/funding-rate', { instId: r.instId });
      const f = rows?.[0];
      if (f) {
        r.fundingRate = num(f.fundingRate);
        r.fundingIntervalH = fundingIntervalHours(f);
        r.nextFundingTime = num(f.nextFundingTime);
        r.fundingAvailable = true;
      } else {
        r.fundingAvailable = false;
      }
    } catch {
      r.fundingAvailable = false;
    } finally {
      enriched += 1;
      if (enriched === pool.length || enriched % 4 === 0) {
        onProgress?.({ phase: 'enrich', done: enriched, total: pool.length, note: `正在补充资金费率：${enriched}/${pool.length}` });
      }
    }
  });

  for (const r of pool) {
    r.planLong = refPlanFor(r, 'long');
    r.planShort = refPlanFor(r, 'short');
  }

  const up = all.filter((x) => x.chg24h > 0).length;
  const down = all.filter((x) => x.chg24h < 0).length;
  const avgChg = all.reduce((s, x) => s + x.chg24h, 0) / totalSwaps;
  const coinBrief = (instId) => {
    const r = analyzed.find((x) => x.instId === instId);
    if (r) return { instId, price: r.price, chg24h: r.chg24h, score: r.score, label: r.label, confidence: r.confidence };
    const t = all.find((x) => x.instId === instId);
    return t ? { instId, price: t.last, chg24h: round2(t.chg24h), score: null, label: '', confidence: null } : null;
  };
  const byChg = [...all].sort((a, b) => b.chg24h - a.chg24h);
  const gainers = byChg.slice(0, 3).map((x) => ({ instId: x.instId, chg24h: round2(x.chg24h), price: x.last }));
  const losers = byChg.slice(-3).reverse().map((x) => ({ instId: x.instId, chg24h: round2(x.chg24h), price: x.last }));

  const data = {
    bar,
    ts: Date.now(),
    totalSwaps,
    scanPoolCount: scanPool.length,
    analyzedCount: analyzed.length,
    failedCount: failed,
    volumeCoveragePct,
    candidates: pool,
    market: {
      up,
      down,
      flat: totalSwaps - up - down,
      avgChg: round2(avgChg),
      btc: coinBrief('BTC-USDT-SWAP'),
      eth: coinBrief('ETH-USDT-SWAP'),
      gainers,
      losers
    }
  };
  scanCache.key = key;
  scanCache.at = Date.now();
  scanCache.data = data;
  return data;
}

// 给前端的扫描摘要（不含给 AI 的长文本）
function briefScan(scan) {
  return {
    bar: scan.bar,
    ts: scan.ts,
    cached: Boolean(scan.cached),
    totalSwaps: scan.totalSwaps,
    scanPoolCount: scan.scanPoolCount,
    analyzedCount: scan.analyzedCount,
    volumeCoveragePct: scan.volumeCoveragePct,
    market: {
      up: scan.market.up,
      down: scan.market.down,
      flat: scan.market.flat,
      avgChg: scan.market.avgChg
    },
    candidates: scan.candidates.map((c) => ({
      instId: c.instId,
      name: c.name,
      ticker: c.ticker,
      price: c.price,
      chg24h: c.chg24h,
      score: c.score,
      label: c.label,
      confidence: c.confidence,
      fundingRate: c.fundingAvailable ? c.fundingRate : null,
      fundingIntervalH: c.fundingIntervalH || null,
      held: Boolean(c.held),
      planLong: c.planLong ? { side: c.planLong.side, entry: c.price, stop: c.planLong.stop, t1: c.planLong.t1, t2: c.planLong.t2, riskPct: c.planLong.riskPct, rr1: c.planLong.rr1 } : null,
      planShort: c.planShort ? { side: c.planShort.side, entry: c.price, stop: c.planShort.stop, t1: c.planShort.t1, t2: c.planShort.t2, riskPct: c.planShort.riskPct, rr1: c.planShort.rr1 } : null
    }))
  };
}

// ---------------- 设置草稿合并（用于未保存前测试连接） ----------------

function mergeDraftOkx(draft) {
  const saved = loadConfig();
  const d = draft && typeof draft === 'object' ? draft : {};
  const pick = (field) => (typeof d[field] === 'string' && d[field].trim() ? d[field].trim() : saved.okx[field]);
  return {
    ...saved,
    okx: {
      apiKey: pick('apiKey'),
      secretKey: pick('secretKey'),
      passphrase: pick('passphrase'),
      demo: typeof d.demo === 'boolean' ? d.demo : saved.okx.demo
    }
  };
}

function mergeDraftAi(draft) {
  const saved = loadConfig();
  const d = draft && typeof draft === 'object' ? draft : {};
  let baseUrl = typeof d.baseUrl === 'string' && d.baseUrl.trim() ? d.baseUrl.trim() : saved.ai.baseUrl;
  try {
    const u = new URL(baseUrl);
    if (!/^https?:$/.test(u.protocol)) throw new Error('bad protocol');
  } catch {
    throw new AIError('AI Base URL 格式不正确，应类似 https://api.deepseek.com/v1', { status: 400, code: 'BAD_BASE_URL' });
  }
  baseUrl = baseUrl.replace(/\/+$/, '');
  const temperatureRaw = d.temperature != null && Number.isFinite(Number(d.temperature)) ? Number(d.temperature) : saved.ai.temperature;
  return {
    ...saved,
    ai: {
      baseUrl,
      apiKey: typeof d.apiKey === 'string' && d.apiKey.trim() ? d.apiKey.trim() : saved.ai.apiKey,
      model: typeof d.model === 'string' && d.model.trim() ? d.model.trim() : saved.ai.model,
      temperature: Math.max(0, Math.min(1.5, temperatureRaw)),
      thinking: typeof d.thinking === 'boolean' ? d.thinking : Boolean(saved.ai.thinking)
    }
  };
}

// ---------------- Express 应用 ----------------

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  next();
});
app.use(express.json({ limit: '256kb' }));

app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

// ---------------- 访问口令（走隧道 / 局域网访问时保护交易接口） ----------------
// data/config.json 中 access.pin 非空时启用：所有 /api 请求需带 X-QT-Pin 头或 ?pin= 参数。
// 静态页面放行（前端拿到 401 后会弹出口令输入框，记住后自动携带）。
app.use('/api', (req, res, next) => {
  const pin = loadConfig()?.access?.pin;
  if (!pin) return next();
  if (req.get('X-QT-Pin') === pin || req.query.pin === pin) return next();
  res.status(401).json({ ok: false, error: '需要访问口令', code: 'PIN_REQUIRED' });
});

// ---------------- 外网监听隧道（cloudflared 快速隧道，无需注册） ----------------
const tunnelState = { proc: null, url: '', startedAt: 0, restarts: 0, lastExitAt: 0 };
const TUNNEL_BIN = path.join(ROOT_DIR, 'bin', 'cloudflared.exe');

function spawnTunnel() {
  if (process.env.QT_NO_TUNNEL === '1') return;
  if (!fs.existsSync(TUNNEL_BIN)) {
    console.log('  ➜ 外网隧道:   未找到 bin/cloudflared.exe，跳过（手机可用局域网地址访问）');
    return;
  }
  // 外网隧道默认关闭：在 data/config.json 的 access 段设置 "tunnel": true 开启
  const tunnelCfg = loadConfig()?.access;
  if (!tunnelCfg?.tunnel) {
    console.log('  ➜ 外网隧道:   关闭（如需外网访问，在 data/config.json 的 access 里加 "tunnel": true 并确保 bin/cloudflared.exe 存在）');
    return;
  }
  try {
    let buf = '';
    const proc = spawn(TUNNEL_BIN, [
      'tunnel', '--no-autoupdate', '--edge-ip-version', '4',
      '--url', `http://127.0.0.1:${PORT}`
    ], { windowsHide: true });
    tunnelState.proc = proc;
    tunnelState.startedAt = Date.now();
    const onData = (d) => {
      buf += String(d);
      const m = buf.match(/https:\/\/[a-z0-9][a-z0-9-]*\.trycloudflare\.com/i);
      if (m && tunnelState.url !== m[0]) {
        tunnelState.url = m[0];
        console.log(`  ➜ 外网访问:   ${tunnelState.url}  （任何网络都可访问，需输入访问口令）`);
        writeJsonFile(path.join(DATA_DIR, 'tunnel-url.json'), { url: tunnelState.url, startedAt: tunnelState.startedAt });
      }
      if (buf.length > 64 * 1024) buf = buf.slice(-16 * 1024);
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    proc.on('exit', () => {
      tunnelState.proc = null;
      tunnelState.url = '';
      tunnelState.lastExitAt = Date.now();
      tunnelState.restarts++;
      const wait = Math.min(60 * 1000, 3000 * tunnelState.restarts);
      console.log(`  ➜ 外网隧道退出，${Math.round(wait / 1000)} 秒后重连（第 ${tunnelState.restarts} 次）`);
      if (!tunnelState.stopped) setTimeout(spawnTunnel, wait);
    });
  } catch (err) {
    console.log(`  ➜ 外网隧道启动失败：${err?.message || err}`);
  }
}
tunnelState.stopped = false;

app.get('/api/tunnel', (req, res) => {
  res.json({ ok: true, url: tunnelState.url || '', running: Boolean(tunnelState.proc), startedAt: tunnelState.startedAt });
});

app.get('/api/guardian/status', (req, res) => {
  res.json({
    ok: true,
    ...guardian.status(),
    autoScan: {
      enabled: loadConfig().autoTrade?.enabled !== false,
      intervalMin: AUTO_SCAN_INTERVAL / 60000,
      count: autoScanState.count,
      lastRunAt: autoScanState.lastRunAt,
      busy: autoScanState.busy,
      lastResult: autoScanState.lastResult
    },
    learning: {
      reviewCount: learnState.reviewCount,
      lastReviewAt: learnState.lastReviewAt,
      lastNote: learnState.lastNote,
      stats: readPredictionStats(),
      lessonsCount: readLessons().length
    },
    news: newsEngine.status()
  });
});

app.get('/api/health', (req, res) => {
  const cfg = loadConfig();
  res.json({
    ok: true,
    name: APP_NAME,
    ts: Date.now(),
    okxConfigured: isOkxConfigured(cfg),
    aiConfigured: isAiConfigured(cfg),
    version: '1.0.0'
  });
});

app.get('/api/settings', (req, res) => {
  res.json({ ok: true, settings: publicConfig() });
});

app.post('/api/settings', (req, res, next) => {
  try {
    const settings = updateConfig(req.body || {});
    res.json({ ok: true, settings, message: '设置已保存到本机' });
  } catch (err) {
    next(err);
  }
});

app.post('/api/settings/test-okx', asyncRoute(async (req, res) => {
  const cfg = mergeDraftOkx(req.body?.okx);
  if (!cfg.okx.apiKey || !cfg.okx.secretKey || !cfg.okx.passphrase) {
    throw new ApiError(400, '请填写完整的 OKX API Key、Secret Key 与 Passphrase 后再测试', 'OKX_INCOMPLETE');
  }
  const started = performance.now();
  const data = await okxPrivateGet('/api/v5/account/balance', {}, cfg);
  const acct = data?.[0] || {};
  const ms = Math.round(performance.now() - started);
  res.json({
    ok: true,
    message: `OKX 连接成功 · 账户权益 ${Number(acct.totalEq || 0).toFixed(2)} USD · ${ms} ms`,
    demo: cfg.okx.demo
  });
}));

app.post('/api/settings/clear', (req, res, next) => {
  try {
    const section = req.body?.section;
    if (section !== 'okx' && section !== 'ai') throw new ApiError(400, '未知的设置分组', 'BAD_SECTION');
    const patch = section === 'okx' ? { okx: { clear: true } } : { ai: { clear: true } };
    res.json({ ok: true, settings: updateConfig(patch), message: section === 'okx' ? '已清除 OKX 密钥' : '已清除 AI 密钥' });
  } catch (err) {
    next(err);
  }
});

app.get('/api/instruments', asyncRoute(async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) {
    const fast = [
      ...DEFAULT_SWAP_WATCH.slice(0, 6).map((id) => {
        const m = getMeta(id);
        return { instId: id, ticker: m.ticker, name: m.name, en: m.en, quote: m.quote, kind: m.kind, label: m.label, sector: m.sector };
      }),
      ...DEFAULT_STOCK_WATCH.slice(0, 6).map((id) => {
        const m = getMeta(id);
        return { instId: id, ticker: m.ticker, name: m.name, en: m.en, quote: m.quote, kind: m.kind, label: m.label, sector: m.sector };
      }),
      ...DEFAULT_CRYPTO_WATCH.slice(0, 4).map((id) => {
        const m = getMeta(id);
        return { instId: id, ticker: m.ticker, name: m.name, en: m.en, quote: m.quote, kind: m.kind, label: m.label, sector: m.sector };
      })
    ];
    res.json({ ok: true, items: fast, query: '' });
    return;
  }
  const list = await getInstruments();
  const scored = [];
  for (const inst of list) {
    const score = scoreInstrument(inst, q);
    if (score > 0) scored.push({ inst, score });
  }
  scored.sort((a, b) => b.score - a.score || a.inst.instId.length - b.inst.instId.length || a.inst.instId.localeCompare(b.inst.instId));
  const items = scored.slice(0, 30).map(({ inst }) => ({
    instId: inst.instId,
    ticker: inst.ticker,
    name: inst.name,
    en: inst.en,
    quote: inst.quote,
    kind: inst.kind,
    label: inst.label,
    sector: inst.sector
  }));
  res.json({ ok: true, items, query: q });
}));

app.get('/api/market/overview', asyncRoute(async (req, res) => {
  const raw = String(req.query.instIds || '');
  const ids = [...new Set(raw.split(',').map((s) => s.trim().toUpperCase()).filter((s) => INST_RE.test(s)))].slice(0, 24);
  if (!ids.length) throw new ApiError(400, '缺少 instIds 参数', 'BAD_INSTIDS');

  const tickers = await getAllTickers();
  const items = {};
  await mapWithConcurrency(ids, 4, async (id) => {
    const ticker = tickers.get(id) || null;
    if (!ticker) {
      items[id] = { ticker: null, spark: [] };
      return;
    }
    const spark = await getSpark(id);
    items[id] = { ticker, spark };
  });
  res.json({ ok: true, items, ts: Date.now() });
}));

app.get('/api/market/snapshot', asyncRoute(async (req, res) => {
  const instId = assertInstId(req.query.instId);
  const bar = assertBar(req.query.bar);
  const limitRaw = Number(req.query.limit ?? 260);
  const limit = Math.max(80, Math.min(300, Number.isFinite(limitRaw) ? Math.floor(limitRaw) : 260));
  const snapshot = await fetchSnapshot(instId, bar, limit);
  res.json({ ok: true, ...snapshot });
}));

// 读取账户总权益 + 币种资产 + 永续持仓（供账户页与 AI 分析共用）
async function fetchAccountState(cfg) {
  const data = await okxPrivateGet('/api/v5/account/balance', {}, cfg);
  const acct = data?.[0] || {};
  const details = (acct.details || [])
    .map((d) => ({
      ccy: d.ccy,
      bal: num(d.bal ?? d.cashBal),
      eq: num(d.eq),
      eqUsd: num(d.eqUsd),
      avail: num(d.availBal ?? d.availEq),
      frozen: num(d.frozenBal)
    }))
    .filter((d) => d.eq > 0.00000001 || d.bal > 0.00000001)
    .sort((a, b) => b.eqUsd - a.eqUsd)
    .slice(0, 40);
  // 永续合约持仓（读取失败不影响余额展示，也不影响 AI 分析继续）
  let positions = [];
  let positionsError = '';
  try {
    const rawPos = await okxPrivateGet('/api/v5/account/positions', { instType: 'SWAP' }, cfg);
    positions = (Array.isArray(rawPos) ? rawPos : [])
      .map((p) => {
        const posNum = num(p.pos);
        const side = p.posSide === 'long' || p.posSide === 'short'
          ? p.posSide
          : (posNum < 0 ? 'short' : 'long');
        return {
          instId: p.instId,
          instType: p.instType,
          side,
          pos: posNum,
          posSide: p.posSide || 'net',
          mgnMode: p.mgnMode || '',
          lever: String(p.lever || ''),
          avgPx: num(p.avgPx),
          markPx: num(p.markPx),
          last: num(p.last),
          upl: num(p.upl),
          uplRatio: num(p.uplRatio),
          margin: num(p.margin) > 0 ? num(p.margin) : num(p.imr),
          imr: num(p.imr),
          liqPx: num(p.liqPx),
          notionalUsd: num(p.notionalUsd),
          ccy: p.ccy || 'USDT',
          uTime: num(p.uTime),
          cTime: num(p.cTime)
        };
      })
      .filter((p) => p.instId && Math.abs(p.pos) > 1e-12)
      .sort((a, b) => Math.abs(b.notionalUsd) - Math.abs(a.notionalUsd));
  } catch (err) {
    positionsError = err?.message || '持仓读取失败（请确认 API Key 有读取权限）';
  }
  const posSummary = positions.reduce((acc, p) => {
    acc.upl += p.upl;
    acc.margin += p.margin;
    acc.notional += Math.abs(p.notionalUsd);
    if (p.upl >= 0) acc.win += 1; else acc.lose += 1;
    return acc;
  }, { count: positions.length, upl: 0, margin: 0, notional: 0, win: 0, lose: 0 });

  return {
    totalEq: num(acct.totalEq),
    details,
    positions,
    positionsError,
    posSummary,
    demo: cfg.okx.demo,
    updateTime: num(acct.uTime),
    ts: Date.now()
  };
}

app.get('/api/account/balance', asyncRoute(async (req, res) => {
  const cfg = loadConfig();
  if (!isOkxConfigured(cfg)) {
    throw new ApiError(400, '尚未配置完整的 OKX API（需要 API Key、Secret Key 与 Passphrase）', 'OKX_NOT_CONFIGURED');
  }
  const account = await fetchAccountState(cfg);
  res.json({ ok: true, ...account });
}));

app.post('/api/settings/test-ai', asyncRoute(async (req, res) => {
  const cfg = mergeDraftAi(req.body?.ai);
  const result = await testAIConnection(cfg);
  res.json({ ok: true, message: `AI 连接成功 · 模型 ${result.model} 已响应：${result.reply}`, model: result.model });
}));

app.post('/api/ai/analyze', async (req, res) => {
  const cfg = loadConfig();
  if (!isAiConfigured(cfg)) {
    res.status(400).json({ ok: false, error: '尚未配置 AI 大模型 API Key，请先点击右上角「设置」完成配置', code: 'AI_NOT_CONFIGURED' });
    return;
  }

  let instId;
  let bar;
  try {
    instId = assertInstId(req.body?.instId);
    bar = assertBar(req.body?.bar);
  } catch (err) {
    res.status(err.status || 400).json({ ok: false, error: err.message, code: err.code || 'BAD_REQUEST' });
    return;
  }
  const question = typeof req.body?.question === 'string' && req.body.question.trim() ? req.body.question.trim().slice(0, 2000) : DEFAULT_QUESTION;
  const history = req.body?.history;

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  const controller = new AbortController();
  let done = false;
  res.on('close', () => {
    if (!done) controller.abort();
  });

  const send = (obj) => {
    if (res.writableEnded || res.destroyed) return;
    res.write(`data: ${JSON.stringify(obj)}\n\n`);
  };

  try {
    // 行情与账户持仓并行拉取：账户读取失败不阻断分析，只会在分析里注明无法读取
    const accountPromise = isOkxConfigured(cfg)
      ? fetchAccountState(cfg).catch((err) => ({ error: err?.message || '账户读取失败' }))
      : Promise.resolve(null);
    const [snapshot, account] = await Promise.all([fetchSnapshot(instId, bar, 260), accountPromise]);
    // 单次请求可覆盖「深度思考」开关（不改动已保存的设置）
    const reqCfg = typeof req.body?.thinking === 'boolean'
      ? { ...cfg, ai: { ...cfg.ai, thinking: req.body.thinking } }
      : cfg;
    const curPositions = Array.isArray(account?.positions) ? account.positions.filter((p) => p.instId === instId) : [];
    send({
      type: 'meta',
      model: reqCfg.ai.model,
      instId,
      bar,
      name: snapshot.meta.name,
      ticker: snapshot.meta.ticker,
      price: snapshot.ticker.last,
      score: snapshot.analytics.summary.score,
      label: snapshot.analytics.summary.label,
      thinking: Boolean(reqCfg.ai.thinking),
      accountIncluded: Boolean(account && !account.error),
      accountError: account?.error || account?.positionsError || '',
      positionCount: Array.isArray(account?.positions) ? account.positions.length : 0,
      hasCurrentPosition: curPositions.length > 0,
      totalEq: account && !account.error ? account.totalEq : null,
      ts: Date.now()
    });
    const messages = buildMessages(snapshot, question, history, account);
    // 注入外挂学习：历史战绩 + 从错误中总结的经验规则
    const predCtx = buildPredictionContext();
    const lessonCtx = buildLessonsContext();
    if (predCtx) messages[0].content += `\n\n${predCtx}`;
    if (lessonCtx) messages[0].content += `\n\n${lessonCtx}`;
    let aiText = '';
    await streamAI({
      cfg: reqCfg,
      messages,
      signal: controller.signal,
      onDelta: (delta) => {
        aiText += delta || '';
        send({ type: 'delta', content: delta });
      },
      onReasoning: (reasoning) => send({ type: 'reasoning', content: reasoning }),
      onStatus: (st) => {
        if (st.type === 'fallback') send({ type: 'model', model: st.model, from: st.from, reason: st.reason });
        send({ type: 'status', phase: st.type, attempt: st.attempt, wait: st.wait, reason: st.reason, ahead: st.ahead });
      }
    });
    if (!controller.signal.aborted) {
      // 记录本次研判到学习档案：结算后供 AI 复盘与置信度校准
      try {
        const head = aiText.slice(0, 700);
        const dm = head.match(/【方向】\s*[:：]?\s*(做多|做空|观望)/);
        if (dm) {
          const cm = head.match(/【置信度】\s*[:：]?\s*(\d{1,3})/);
          const rk = head.match(/【风险】\s*[:：]?\s*(低|中|高)/);
          recordPrediction({
            instId,
            bar,
            dir: dm[1],
            conf: cm ? Math.max(0, Math.min(100, Number(cm[1]))) : null,
            risk: rk ? rk[1] : null,
            price: num(snapshot?.ticker?.last),
            atr: num(snapshot?.analytics?.latest?.atr),
            model: reqCfg.ai.model,
            source: question === DEFAULT_QUESTION ? 'auto' : 'user'
          });
        }
      } catch { /* 学习档案写入失败不影响分析 */ }
      send({ type: 'done', ts: Date.now(), predStats: readPredictionStats(), lessonsCount: readLessons().length });
    }
  } catch (err) {
    if (!controller.signal.aborted) {
      const message = err instanceof AIError || err instanceof OkxError || err instanceof ApiError ? err.message : 'AI 分析失败，请稍后重试';
      send({ type: 'error', message, code: err.code || 'AI_ERROR' });
    }
  } finally {
    done = true;
    if (!res.writableEnded) res.end();
  }
});

app.post('/api/ai/scan', async (req, res) => {
  const cfg = loadConfig();
  if (!isAiConfigured(cfg)) {
    res.status(400).json({ ok: false, error: '尚未配置 AI 大模型 API Key，请先点击右上角「设置」完成配置', code: 'AI_NOT_CONFIGURED' });
    return;
  }
  let bar;
  try {
    bar = assertBar(req.body?.bar);
  } catch (err) {
    res.status(err.status || 400).json({ ok: false, error: err.message, code: err.code || 'BAD_REQUEST' });
    return;
  }
  const topReq = Number(req.body?.top);
  const top = Number.isFinite(topReq) ? Math.max(40, Math.min(300, Math.round(topReq))) : SCAN_POOL_DEFAULT;
  const question = typeof req.body?.question === 'string' && req.body.question.trim() ? req.body.question.trim().slice(0, 2000) : SCAN_QUESTION;

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  const controller = new AbortController();
  let done = false;
  res.on('close', () => {
    if (!done) controller.abort();
  });

  const send = (obj) => {
    if (res.writableEnded || res.destroyed) return;
    res.write(`data: ${JSON.stringify(obj)}\n\n`);
  };

  try {
    // 全市场扫描固定走快速模式：量化初筛已在服务端完成，深度思考处理 24 个候选容易超过 3 分钟甚至超时
    const reqCfg = { ...cfg, ai: { ...cfg.ai, thinking: false } };
    const accountPromise = isOkxConfigured(cfg)
      ? fetchAccountState(cfg).catch((err) => ({ error: err?.message || '账户读取失败' }))
      : Promise.resolve(null);

    let lastPush = 0;
    send({ type: 'scan', phase: 'fetch', done: 0, total: 1, note: '正在读取全市场永续合约行情与合约列表…' });
    const scanPromise = scanSwapMarket({
      bar,
      top,
      candidateLimit: SCAN_CANDIDATES,
      onProgress: (st) => {
        const now = Date.now();
        if ((st.phase === 'candles' || st.phase === 'enrich') && st.done !== st.total && now - lastPush < 260) return;
        lastPush = now;
        send({ type: 'scan', phase: st.phase, done: st.done, total: st.total, note: st.note });
      }
    });
    const [scan, account] = await Promise.all([scanPromise, accountPromise]);
    if (controller.signal.aborted) return;

    send({
      type: 'meta',
      mode: 'scan',
      model: reqCfg.ai.model,
      bar,
      scan: briefScan(scan),
      thinking: false,
      thinkingForcedOff: true,
      accountIncluded: Boolean(account && !account.error),
      positionCount: Array.isArray(account?.positions) ? account.positions.length : 0,
      totalEq: account && !account.error ? account.totalEq : null,
      ts: Date.now()
    });

    const messages = buildScanMessages(scan, account, question);
    await streamAI({
      cfg: reqCfg,
      messages,
      signal: controller.signal,
      onDelta: (delta) => send({ type: 'delta', content: delta }),
      onReasoning: (reasoning) => send({ type: 'reasoning', content: reasoning }),
      onStatus: (st) => {
        if (st.type === 'fallback') send({ type: 'model', model: st.model, from: st.from, reason: st.reason });
        send({ type: 'status', phase: st.type, attempt: st.attempt, wait: st.wait, reason: st.reason, ahead: st.ahead });
      }
    });
    if (!controller.signal.aborted) {
      send({ type: 'done', ts: Date.now(), scan: briefScan(scan) });
    }
  } catch (err) {
    if (!controller.signal.aborted) {
      const message = err instanceof AIError || err instanceof OkxError || err instanceof ApiError ? err.message : '全市场扫描失败，请稍后重试';
      send({ type: 'error', message, code: err.code || 'AI_ERROR' });
    }
  } finally {
    done = true;
    if (!res.writableEnded) res.end();
  }
});

// ---------------- AI 聊天室：持久会话、全数据权限 ----------------

// 全市场实时概况：一次 tickers 请求即可构建，供聊天室 AI 随时引用
async function fetchMarketBrief() {
  const rows = await okxPublicGet('/api/v5/market/tickers', { instType: 'SWAP' });
  const swaps = [];
  const seen = new Set();
  for (const t of Array.isArray(rows) ? rows : []) {
    if (!t || !t.instId || !/-USDT-SWAP$/i.test(t.instId) || seen.has(t.instId)) continue;
    seen.add(t.instId);
    const last = num(t.last);
    if (!(last > 0)) continue;
    swaps.push({
      instId: t.instId,
      price: last,
      chg24h: pctFromOpen(t.last, t.open24h),
      volUsd: num(t.volCcy24h) * last || num(t.vol24h) * last
    });
  }
  if (!swaps.length) return null;
  let up = 0; let down = 0; let flat = 0; let sumChg = 0;
  for (const s of swaps) {
    if (s.chg24h > 0.005) up++;
    else if (s.chg24h < -0.005) down++;
    else flat++;
    sumChg += s.chg24h;
  }
  const byChg = [...swaps].sort((a, b) => b.chg24h - a.chg24h);
  const byVol = [...swaps].sort((a, b) => b.volUsd - a.volUsd);
  return {
    ts: Date.now(),
    total: swaps.length,
    up, down, flat,
    avgChg: sumChg / swaps.length,
    btc: swaps.find((x) => x.instId === 'BTC-USDT-SWAP') || null,
    eth: swaps.find((x) => x.instId === 'ETH-USDT-SWAP') || null,
    gainers: byChg.slice(0, 10),
    losers: byChg.slice(-10).reverse(),
    volumes: byVol.slice(0, 15)
  };
}

app.post('/api/ai/chat', async (req, res) => {
  const cfg = loadConfig();
  if (!isAiConfigured(cfg)) {
    res.status(400).json({ ok: false, error: '尚未配置 AI 大模型 API Key，请先点击右上角「设置」完成配置', code: 'AI_NOT_CONFIGURED' });
    return;
  }
  const question = typeof req.body?.question === 'string' ? req.body.question.trim().slice(0, 2000) : '';
  if (!question) {
    res.status(400).json({ ok: false, error: '聊天内容不能为空', code: 'BAD_REQUEST' });
    return;
  }
  const history = Array.isArray(req.body?.history) ? req.body.history.slice(-40) : [];
  let instId = null;
  try { instId = req.body?.instId ? assertInstId(req.body.instId) : null; } catch { instId = null; }
  let bar = '1H';
  try { if (req.body?.bar) bar = assertBar(req.body.bar); } catch { bar = '1H'; }

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  const controller = new AbortController();
  let done = false;
  res.on('close', () => { if (!done) controller.abort(); });
  const send = (obj) => {
    if (res.writableEnded || res.destroyed) return;
    res.write(`data: ${JSON.stringify(obj)}\n\n`);
  };

  try {
    // 三路数据并行：全市场概况 + 当前标的完整技术面 + 账户持仓与资产（任一失败不阻断聊天）
    const marketPromise = fetchMarketBrief().catch(() => null);
    const accountPromise = isOkxConfigured(cfg)
      ? fetchAccountState(cfg).catch((err) => ({ error: err?.message || '账户读取失败' }))
      : Promise.resolve(null);
    const snapshotPromise = instId
      ? fetchSnapshot(instId, bar, 260).catch(() => null)
      : Promise.resolve(null);
    const [market, account, snapshot] = await Promise.all([marketPromise, accountPromise, snapshotPromise]);

    const reqCfg = typeof req.body?.thinking === 'boolean'
      ? { ...cfg, ai: { ...cfg.ai, thinking: req.body.thinking } }
      : cfg;
    const curPositions = Array.isArray(account?.positions) ? account.positions.filter((p) => p.instId === instId) : [];
    send({
      type: 'meta',
      mode: 'chat',
      model: reqCfg.ai.model,
      thinking: Boolean(reqCfg.ai.thinking),
      instId: instId || null,
      ticker: snapshot?.meta?.ticker || null,
      price: snapshot?.ticker?.last || null,
      marketIncluded: Boolean(market),
      marketTotal: market?.total || 0,
      snapshotIncluded: Boolean(snapshot),
      accountIncluded: Boolean(account && !account.error),
      accountError: account?.error || account?.positionsError || '',
      positionCount: Array.isArray(account?.positions) ? account.positions.length : 0,
      hasCurrentPosition: curPositions.length > 0,
      totalEq: account && !account.error ? account.totalEq : null,
      ts: Date.now()
    });
    const messages = buildChatMessages({ snapshot, account, market, question, history });
    await streamAI({
      cfg: reqCfg,
      messages,
      signal: controller.signal,
      onDelta: (delta) => send({ type: 'delta', content: delta }),
      onReasoning: (reasoning) => send({ type: 'reasoning', content: reasoning }),
      onStatus: (st) => {
        if (st.type === 'fallback') send({ type: 'model', model: st.model, from: st.from, reason: st.reason });
        send({ type: 'status', phase: st.type, attempt: st.attempt, wait: st.wait, reason: st.reason, ahead: st.ahead });
      }
    });
    if (!controller.signal.aborted) {
      send({ type: 'done', ts: Date.now() });
    }
  } catch (err) {
    if (!controller.signal.aborted) {
      const message = err instanceof AIError || err instanceof OkxError || err instanceof ApiError ? err.message : 'AI 聊天失败，请稍后重试';
      send({ type: 'error', message, code: err.code || 'AI_ERROR' });
    }
  } finally {
    done = true;
    if (!res.writableEnded) res.end();
  }
});

// ---------------- 扫描后自动开单（按参考计划市价入场 + 附加止盈止损） ----------------

function decCount(v) {
  const s = String(v);
  const i = s.indexOf('.');
  return i >= 0 ? s.length - i - 1 : 0;
}

function roundToTick(px, tickSz) {
  const tick = num(tickSz) > 0 ? num(tickSz) : 0.001;
  const dec = decCount(tick);
  return (Math.round(num(px) / tick) * tick).toFixed(dec);
}

function fmtSz(sz, lotSz) {
  return num(sz).toFixed(decCount(num(lotSz) > 0 ? lotSz : 1));
}

// 自动开单核心：手动扫描（前端触发）与服务端定时扫描共用
// 返回 { ok:true, ... } 或 { ok:false, skipped?, reason?, error? }
// 互斥锁：前端定时扫描与服务端 15 分钟轮可能同时触发，串行化避免并发双开同一合约
let autoOrderChain = Promise.resolve();

function executeAutoOrder(cfg, params) {
  const run = autoOrderChain.then(() => doExecuteAutoOrder(cfg, params));
  autoOrderChain = run.then(() => undefined, () => undefined);
  return run;
}

async function doExecuteAutoOrder(cfg, { instId, side, entry, stop, t1, t2 = 0, marginPct = 5, leverage = 5, dryRun = false, source = 'manual' }) {
  if (!isSwapInst(instId)) {
    return { ok: false, error: '自动开单只支持永续合约（-SWAP）', code: 'NOT_SWAP' };
  }
  const inst = (await getInstruments()).find((x) => x.instId === instId && x.instType === 'SWAP');
  if (!inst) {
    return { ok: false, error: `${instId} 不存在或已下线`, code: 'INST_NOT_FOUND' };
  }
  const ctVal = inst.ctVal > 0 ? inst.ctVal : 1;
  const lotSz = num(inst.lotSz) > 0 ? num(inst.lotSz) : 1;
  const minSz = num(inst.minSz) > 0 ? num(inst.minSz) : 1;

  const acct = await fetchAccountState(cfg);
  if (!(acct.totalEq > 0)) {
    return { ok: false, error: '无法读取账户权益，自动开单取消', code: 'NO_EQUITY' };
  }
  const existing = acct.positions.find((p) => p.instId === instId);
  if (existing) {
    return { ok: false, skipped: true, reason: 'POSITION_EXISTS', error: `${instId} 已有持仓（${existing.side === 'long' ? '多' : '空'}单，开仓均价 ${existing.avgPx}），为避免同合约叠加仓位，本次自动开单已跳过`, instId, side };
  }

  if (!(entry > 0)) {
    const rows = await okxPublicGet('/api/v5/market/ticker', { instId });
    entry = num(Array.isArray(rows) ? rows[0]?.last : 0);
  }
  if (!(entry > 0)) {
    return { ok: false, error: '无法获取最新价格，自动开单取消', code: 'NO_PRICE' };
  }
  // 止损/止盈方向校验：做多止损在下、目标在上；做空反之
  const sideOk = side === 'long' ? (stop < entry && t1 > entry) : (stop > entry && t1 < entry);
  if (!(stop > 0) || !(t1 > 0) || !sideOk) {
    return { ok: false, error: `计划数字方向校验未通过（入场 ${entry} / 止损 ${stop} / 止盈 ${t1}），自动开单取消`, code: 'BAD_PLAN' };
  }

  const usdtDetail = acct.details.find((d) => d.ccy === 'USDT');
  const availEq = num(usdtDetail?.avail) > 0 ? num(usdtDetail.avail) : acct.totalEq;
  const marginWanted = (acct.totalEq * marginPct) / 100;
  const margin = Math.max(0, Math.min(marginWanted, availEq));
  const notional = margin * leverage;
  const rawSz = notional / (entry * ctVal);
  const szUnits = Math.floor(rawSz / lotSz) * lotSz;

  if (szUnits < minSz) {
    const minNotional = minSz * entry * ctVal;
    return {
      ok: false, skipped: true, reason: 'INSUFFICIENT_SIZE', instId, side, entry,
      error: `权益不足以开出 ${instId} 最小仓位：1 张 ≈ ${minNotional.toFixed(2)} USDT 名义价值（每张面值 ${ctVal}），按 ${marginPct}% 保证金 ${leverage} 倍杠杆只够约 ${notional.toFixed(2)} USDT。`,
      totalEq: acct.totalEq, availEq
    };
  }
  // 复核：按实际张数需要的保证金是否真的够
  const requiredMargin = (szUnits * entry * ctVal) / leverage;
  if (requiredMargin > availEq) {
    return {
      ok: false, skipped: true, reason: 'INSUFFICIENT_MARGIN', instId, side, entry,
      error: `按最小可下单张数 ${szUnits} 张计算，需要保证金约 ${requiredMargin.toFixed(2)} USDT（${leverage} 倍杠杆），但账户可用只有 ${availEq.toFixed(2)} USDT，已自动跳过。`,
      totalEq: acct.totalEq, availEq, requiredMargin: Number(requiredMargin.toFixed(2)), szUnits
    };
  }
  const szStr = fmtSz(szUnits, lotSz);

  if (dryRun) {
    return {
      ok: true, dryRun: true, instId, side, entry, stop, t1, t2,
      szUnits, szStr, lotSz, minSz, ctVal,
      margin: Number(margin.toFixed(4)), notional: Number(notional.toFixed(2)), leverage, marginPct,
      totalEq: acct.totalEq, availEq, demo: cfg.okx.demo,
      tpTrigger: roundToTick(t1, inst.tickSz), slTrigger: roundToTick(stop, inst.tickSz)
    };
  }

  // 仓位模式：单向持仓（net_mode）不带 posSide；双向持仓（long_short_mode）必须带
  let posMode = 'net_mode';
  try {
    const acctCfg = await okxPrivateGet('/api/v5/account/config', {}, cfg);
    posMode = acctCfg?.[0]?.posMode || 'net_mode';
  } catch { /* 读取失败按单向处理 */ }

  try {
    const levBody = { instId, lever: String(leverage) };
    if (posMode === 'long_short_mode') levBody.posSide = side;
    await okxPrivatePost('/api/v5/account/set-leverage', levBody, cfg);
  } catch { /* 杠杆设置失败不阻断下单（可能已有仓位锁定杠杆） */ }

  const place = async (tdMode) => {
    const body = {
      instId,
      tdMode,
      side: side === 'long' ? 'buy' : 'sell',
      ordType: 'market',
      sz: szStr,
      attachAlgoOrds: [{
        tpTriggerPx: roundToTick(t1, inst.tickSz),
        tpOrdPx: '-1',
        slTriggerPx: roundToTick(stop, inst.tickSz),
        slOrdPx: '-1'
      }]
    };
    if (posMode === 'long_short_mode') {
      body.posSide = side;
      body.attachAlgoOrds[0].posSide = side;
    }
    return okxPrivatePost('/api/v5/trade/order', body, cfg);
  };

  let orderRes;
  try {
    orderRes = await place('cross');
  } catch (err) {
    // 全仓模式不被该账户/合约支持时，退回逐仓再试一次
    if (err instanceof OkxError && (err.message.includes('逐仓') || err.message.includes('全仓') || err.message.includes('tdMode'))) {
      orderRes = await place('isolated');
    } else {
      throw err;
    }
  }
  const first = Array.isArray(orderRes) ? orderRes[0] : orderRes;
  if (!first || first.sCode !== '0') {
    const msg = first?.sMsg || 'OKX 拒绝了下单请求';
    return { ok: false, error: `下单失败（代码 ${first?.sCode || '—'}）：${msg}`, code: 'ORDER_REJECTED', instId, side, sz: szStr };
  }
  const ordId = first.ordId;

  // 记录到守护名单：持仓守护机器人会持续跟踪该仓位（评分反转 / 跌破计划止损 / 深亏反向 → 自动平仓）
  appendAutoTrade({
    id: `AT-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    ts: Date.now(),
    instId, side, ordId,
    entry, stop, t1, t2,
    sz: szStr, szUnits, ctVal,
    marginPct, leverage,
    margin: Number(margin.toFixed(4)),
    notional: Number(notional.toFixed(2)),
    source,
    status: 'open'
  });

  // 下单后查询一次成交情况（尽力而为）
  let fill = { state: '', avgPx: 0, accFillSz: 0 };
  try {
    await new Promise((r) => setTimeout(r, 1100));
    const q = await okxPrivateGet('/api/v5/trade/order', { instId, ordId }, cfg);
    const o = Array.isArray(q) ? q[0] : q;
    if (o) fill = { state: o.state || '', avgPx: num(o.avgPx), accFillSz: num(o.accFillSz) };
  } catch { /* 查询失败不影响结果 */ }

  return {
    ok: true, instId, side, sz: szStr, szUnits, ctVal,
    entry, stop, t1, t2, marginPct, leverage,
    margin: Number(margin.toFixed(4)), notional: Number(notional.toFixed(2)),
    ordId, fill, posMode, demo: cfg.okx.demo, source,
    tpTrigger: roundToTick(t1, inst.tickSz), slTrigger: roundToTick(stop, inst.tickSz),
    ts: Date.now()
  };
}

app.post('/api/trade/close', asyncRoute(async (req, res) => {
  const cfg = loadConfig();
  if (!isOkxConfigured(cfg)) {
    res.status(400).json({ ok: false, error: '尚未配置 OKX API 密钥', code: 'OKX_NOT_CONFIGURED' });
    return;
  }
  let instId;
  try { instId = assertInstId(req.body?.instId); } catch (err) {
    res.status(400).json({ ok: false, error: err.message, code: 'BAD_INSTID' });
    return;
  }
  try {
    const acct = await fetchAccountState(cfg);
    const pos = (acct.positions || []).find((p) => p.instId === instId);
    if (!pos) {
      res.json({ ok: false, error: `${instId} 当前没有持仓`, code: 'NO_POSITION' });
      return;
    }
    const body = { instId, mgnMode: pos.mgnMode === 'isolated' ? 'isolated' : 'cross', autoCxl: 'false' };
    if (pos.posSide && pos.posSide !== 'net') body.posSide = pos.posSide;
    const r = await okxPrivatePost('/api/v5/trade/close-position', body, cfg);
    const first = Array.isArray(r) ? r[0] : r;
    if (!first || first.sCode !== '0') {
      res.json({ ok: false, error: `平仓请求被 OKX 拒绝（代码 ${first?.sCode || '—'}）：${first?.sMsg || '未知原因'}`, code: 'CLOSE_REJECTED' });
      return;
    }
    res.json({ ok: true, instId, side: pos.side, upl: pos.upl, ordId: first.ordId, ts: Date.now() });
  } catch (err) {
    const message = err instanceof OkxError ? err.message : `平仓失败：${err?.message || '未知错误'}`;
    res.status(err?.status && err.status >= 400 && err.status < 500 ? err.status : 502).json({ ok: false, error: message, code: err?.code || 'CLOSE_ERROR' });
  }
}));

app.post('/api/trade/auto', asyncRoute(async (req, res) => {
  const cfg = loadConfig();
  // 用户明确要求（2026-12-31）：自动下单永久停用，无论任何配置都不再真实下单；dryRun 干跑保留用于验证计算
  if (!req.body?.dryRun) {
    res.status(403).json({ ok: false, error: '自动下单功能已永久停用（2026-12-31 应用户要求移除）。需要交易请在 OKX App 手动操作。', code: 'AUTO_TRADE_DISABLED' });
    return;
  }
  if (!isOkxConfigured(cfg)) {
    res.status(400).json({ ok: false, error: '尚未配置 OKX API 密钥，无法自动开单', code: 'OKX_NOT_CONFIGURED' });
    return;
  }
  let instId;
  try { instId = assertInstId(req.body?.instId); } catch (err) {
    res.status(400).json({ ok: false, error: err.message, code: 'BAD_INSTID' });
    return;
  }
  const side = req.body?.side === 'short' ? 'short' : 'long';
  // 保守上限：保证金最多占总权益 20%，杠杆最多 20 倍
  const marginPct = Math.min(20, Math.max(1, num(req.body?.marginPct) || 5));
  const leverage = Math.min(20, Math.max(1, Math.round(num(req.body?.leverage) || 5)));
  try {
    const result = await executeAutoOrder(cfg, {
      instId,
      side,
      entry: num(req.body?.entry),
      stop: num(req.body?.stop),
      t1: num(req.body?.t1),
      t2: num(req.body?.t2),
      marginPct,
      leverage,
      dryRun: Boolean(req.body?.dryRun),
      source: 'manual-scan'
    });
    res.json(result);
  } catch (err) {
    const message = err instanceof OkxError ? err.message : `自动开单失败：${err?.message || '未知错误'}`;
    res.status(err?.status && err.status >= 400 && err.status < 500 ? err.status : 502).json({ ok: false, error: message, code: err?.code || 'TRADE_ERROR' });
  }
}));

// ---------------- 学习飞轮：结算研判 → AI 复盘错误 → 提炼经验规则 → 注入后续分析 ----------------
const LEARN_REVIEW_INTERVAL = 2 * 60 * 60 * 1000; // 每 2 小时检查一次是否需要复盘
const learnState = { reviewCount: 0, lastReviewAt: 0, busy: false, lastNote: '尚未复盘' };

// ---------------- 新闻雷达：RSS 抓取 → AI 分析对币圈的影响 ----------------
const newsEngine = createNewsEngine({ loadConfig, isAiConfigured, streamAI, appendGuardianLog });

function parseLessonsJson(text) {
  const s = String(text || '').indexOf('[');
  const e = String(text || '').lastIndexOf(']');
  if (s < 0 || e <= s) return [];
  try {
    const arr = JSON.parse(String(text).slice(s, e + 1));
    if (!Array.isArray(arr)) return [];
    return arr.filter((x) => x && typeof x.rule === 'string' && x.rule.trim()).slice(0, 6).map((x) => ({
      rule: x.rule,
      impact: typeof x.impact === 'string' ? x.impact : '',
      basedOn: Number(x.basedOn) || 1,
      stats: x.stats && typeof x.stats === 'object' ? x.stats : null
    }));
  } catch {
    return [];
  }
}

async function learnReviewTick() {
  if (learnState.busy) return;
  const cfg = loadConfig();
  if (!isAiConfigured(cfg)) return;
  const cases = readUnsettledCases();
  const lessons = readLessons();
  // 至少 2 条新结算才值得复盘；没有新结算且已有教训则跳过
  if (cases.length < 2) {
    learnState.lastNote = cases.length ? `已有 ${cases.length} 条新结算，攒够 2 条再复盘` : '暂无新结算案例';
    return;
  }
  learnState.busy = true;
  try {
    const stats = readPredictionStats();
    const caseLines = cases.map((h) => {
      const d = new Date(h.ts);
      const when = `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      const move = h.movePct != null ? `${h.movePct > 0 ? '+' : ''}${h.movePct.toFixed(1)}%` : '—';
      return `- ${when} ${h.instId} 判【${h.dir}】置信度 ${h.conf ?? '—'}% 当时价 ${h.price} → 结果：${h.result === 'win' ? '判对' : '判错'}（随后实际变动 ${move}）`;
    }).join('\n');
    const oldLines = lessons.map((l) => `- ${l.rule}（执行：${l.impact || '—'}；依据 ${l.basedOn} 次）`).join('\n') || '（暂无）';
    const system = `你是「情天」行情终端的学习引擎。终端会对每次实时研判做真实结算（价格是否朝研判方向走出显著变动）。你的任务：复盘下面的结算案例，从错误和成功中提炼出可执行的"经验规则"，让下一次分析更准。规则必须是具体可执行的信号级约束（例如"24h 涨幅超过 12% 的币不再追多，此类信号置信度上限 45%"），而不是空话（禁止"多学习多观察"这类废话）。`;
    const user = `【历史战绩】共 ${stats?.total ?? cases.length} 次研判，胜率 ${stats?.winRate ?? '—'}%。
【待复盘的结算案例】
${caseLines}

【现有经验规则】
${oldLines}

请输出一个 JSON 数组（3~6 条），每条格式：
{"rule": "具体可执行的规则", "impact": "下次分析时怎么执行（含置信度调整量）", "basedOn": 依据案例数, "stats": {"win": 对的数量, "lose": 错的数量}}
要求：合并同类错误；保留仍然有效的旧规则；新增从本次错误提炼的新规则；按重要性排序。只输出 JSON 数组，不要其他文字。`;
    let text = '';
    await streamAI({
      cfg,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      signal: AbortSignal.timeout(120000),
      onDelta: (d) => { text += d || ''; },
      onReasoning: () => {},
      onStatus: () => {}
    });
    const parsed = parseLessonsJson(text);
    const latestTs = cases.reduce((m, h) => Math.max(m, h.settledAt || h.ts), 0);
    if (parsed.length) {
      const added = saveLessons(parsed, latestTs);
      learnState.reviewCount++;
      learnState.lastReviewAt = Date.now();
      learnState.lastNote = `第 ${learnState.reviewCount} 次复盘完成：经验规则 ${readLessons().length} 条（新增/更新 ${parsed.length} 条）`;
      appendGuardianLog({ level: 'info', instId: '', action: 'LEARN_REVIEW', side: '', reason: learnState.lastNote, detail: text.slice(0, 200) });
    } else {
      learnState.lastNote = '复盘输出未能解析出有效规则，下轮重试';
    }
  } catch (err) {
    learnState.lastNote = `复盘失败：${err?.message || '未知错误'}`;
  } finally {
    learnState.busy = false;
  }
}

// ---------------- 静态资源 ----------------

app.get('/vendor/lightweight-charts.js', (req, res, next) => {
  const file = path.join(ROOT_DIR, 'node_modules', 'lightweight-charts', 'dist', 'lightweight-charts.standalone.production.js');
  if (!fs.existsSync(file)) {
    next(new ApiError(500, '图表库未安装，请先执行 npm install', 'VENDOR_MISSING'));
    return;
  }
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.sendFile(file);
});

app.use('/shared', express.static(SHARED_DIR, { etag: true, fallthrough: true, setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache') }));
app.use(express.static(PUBLIC_DIR, { etag: true, setHeaders: (res, filePath) => {
  // 页面、脚本、样式、清单一律 no-cache：功能更新后浏览器立即拿到最新代码，无需手动强刷
  if (/\.(html|js|css|json|webmanifest)$/i.test(filePath)) res.setHeader('Cache-Control', 'no-cache');
} }));

app.use('/api', (req, res) => {
  res.status(404).json({ ok: false, error: '接口不存在', code: 'NOT_FOUND' });
});

app.get('*', (req, res, next) => {
  if (req.method !== 'GET') return next();
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

// ---------------- 错误处理 ----------------

app.use((err, req, res, next) => {
  if (res.headersSent) {
    if (!res.writableEnded) res.end();
    return;
  }
  if (err?.type === 'entity.parse.failed') {
    res.status(400).json({ ok: false, error: '请求 JSON 格式不正确', code: 'BAD_JSON' });
    return;
  }
  if (err?.type === 'entity.too.large') {
    res.status(413).json({ ok: false, error: '请求体过大', code: 'TOO_LARGE' });
    return;
  }
  const status = err instanceof ApiError || err instanceof ConfigError || err instanceof OkxError || err instanceof AIError ? err.status || 500 : 500;
  const message = status >= 500 && !(err instanceof OkxError) && !(err instanceof AIError)
    ? '服务器内部错误，请稍后重试'
    : err.message || '请求失败';
  if (!(err instanceof ApiError || err instanceof ConfigError || err instanceof OkxError || err instanceof AIError)) {
    console.error('[server] unexpected error:', err?.message || err);
  }
  res.status(status).json({ ok: false, error: message, code: err.code || 'ERROR' });
});

// ---------------- 启动 ----------------

const server = http.createServer(app);
const wss = attachMarketRelay(server);

// ---------------- 持仓守护：盯自动开的仓位，评分反转 / 跌破计划止损 / 深亏反向 → 自动平仓 ----------------
const guardian = createGuardian({ fetchSnapshot, fetchAccountState, buildMessages, streamAI });
const DATA_DIR = path.join(ROOT_DIR, 'data');

// ---------------- 服务端 15 分钟自动扫描机器人（页面开着与否都执行） ----------------
const AUTO_SCAN_INTERVAL = 15 * 60 * 1000;
const autoScanState = { count: 0, lastRunAt: 0, busy: false, lastResult: null };
let autoScanTimer = null;

async function autoScanTick() {
  if (autoScanState.busy) return;
  const cfg = loadConfig();
  if (!isOkxConfigured(cfg)) return;
  // 用户明确要求（2026-12-31）：自动下单永久停用——定时扫描只产出信号记录，不再调用 executeAutoOrder 真实下单
  autoScanState.busy = true;
  try {
    // 量化初筛（与手动扫描共用 45 秒缓存与匀速限流），候选按 |规则评分| 从高到低
    const scan = await scanSwapMarket({ bar: '1H', top: SCAN_POOL_DEFAULT, candidateLimit: SCAN_CANDIDATES });
    autoScanState.count++;
    // 白名单模式：只在大币（如 BTC/ETH/SOL）里挑第一名；空数组 = 全市场
    const whitelist = Array.isArray(cfg.autoTrade?.whitelist) ? cfg.autoTrade.whitelist : [];
    const pool = whitelist.length
      ? scan.candidates.filter((c) => whitelist.includes(c.instId))
      : scan.candidates;
    const first = pool[0];
    if (!first) {
      appendGuardianLog({ level: 'info', instId: '', action: 'AUTOSCAN_EMPTY', side: '', reason: whitelist.length ? `定时扫描第 ${autoScanState.count} 轮：白名单 ${whitelist.join('/')} 内没有候选` : `定时扫描第 ${autoScanState.count} 轮没有产出候选`, detail: '' });
      return;
    }
    // 只记录信号供参考，不下单（自动下单已于 2026-12-31 永久停用）
    const side = first.score >= 0 ? 'long' : 'short';
    const plan = side === 'long' ? first.planLong : first.planShort;
    appendGuardianLog({
      level: 'info',
      instId: first.instId,
      action: 'AUTOSCAN_SIGNAL',
      side,
      reason: `定时扫描第 ${autoScanState.count} 轮：第一名 ${first.instId} ${side === 'long' ? '做多' : '做空'}（1H 评分 ${first.score > 0 ? '+' : ''}${first.score}/置信度 ${first.confidence}%${whitelist.length ? '，白名单模式' : ''}）——仅记录信号，不自动下单`,
      detail: plan ? `参考计划：入场 ${first.price}｜止损 ${plan.stop}｜第一目标 ${plan.t1}｜第二目标 ${plan.t2}（自动下单已停用，想跟就自己去 OKX 手动开）` : ''
    });
    autoScanState.lastResult = { note: `已记录信号（不下单）：${first.instId}` };
  } catch (err) {
    autoScanState.lastResult = { error: err?.message };
    appendGuardianLog({ level: 'error', instId: '', action: 'AUTOSCAN_ERROR', side: '', reason: '定时扫描异常', detail: err?.message || '' });
  } finally {
    autoScanState.lastRunAt = Date.now();
    autoScanState.busy = false;
  }
}

function writeJsonFile(file, data) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data, null, 2));
  } catch { /* ignore */ }
}

server.listen(PORT, HOST, () => {
  console.log('');
  console.log('  情天 QingTian · Market Terminal');
  console.log(`  ➜ 本地访问:   http://localhost:${PORT}`);
  if (HOST === '0.0.0.0') {
    const nets = os.networkInterfaces();
    const lanIps = [];
    for (const list of Object.values(nets)) {
      for (const n of list || []) {
        if (n.family === 'IPv4' && !n.internal) lanIps.push(n.address);
      }
    }
    for (const ip of lanIps) {
      console.log(`  ➜ 手机访问:   http://${ip}:${PORT}  （手机与电脑连同一 Wi-Fi，Safari 打开后可「添加到主屏幕」）`);
    }
    if (!lanIps.length) console.log('  ➜ 手机访问:   未检测到局域网网卡地址');
  }
  console.log(`  ➜ 数据源:     OKX 公共行情（无需密钥） + 可选只读账户`);
  console.log(`  ➜ 配置文件:   ${publicConfig().configPath}`);
  console.log('');
  warmUpstream();
  // 守护与定时扫描都受 config autoTrade.enabled 控制：false 时全部暂停（用户手动操作模式）
  if (loadConfig().autoTrade?.enabled !== false) {
    guardian.start();
    spawnTunnel();
    setTimeout(autoScanTick, 45 * 1000);
  } else {
    console.log('  ➜ 自动操作:   已暂停（守护 / 定时扫描 / 自动开单全部停止，可在 config autoTrade.enabled 改回 true 恢复）');
  }
  autoScanTimer = setInterval(autoScanTick, AUTO_SCAN_INTERVAL);
  // 新闻雷达（常驻）：RSS 抓取 + AI 影响分析，与自动开单开关无关
  newsEngine.start();
  // 学习飞轮（与自动开单无关，常驻）：结算研判 → 定期 AI 复盘提炼经验 → 注入后续分析
  setInterval(() => { settlePredictionsTick().catch(() => {}); }, 60 * 1000);
  setInterval(() => { learnReviewTick().catch(() => {}); }, LEARN_REVIEW_INTERVAL);
  setTimeout(() => { learnReviewTick().catch(() => {}); }, 5 * 60 * 1000);
  const timer = setInterval(warmUpstream, 90000);
  timer.unref?.();
});

// 预热并保活到 OKX 与 AI 服务的连接，任何时刻首个请求都不用再做 TLS 握手
function warmUpstream() {
  okxPublicGet('/api/v5/market/ticker', { instId: 'BTC-USDT-SWAP' }).catch(() => {});
  try {
    const cfg = loadConfig();
    const base = String(cfg.ai?.baseUrl || '').replace(/\/+$/, '');
    if (!base) return;
    fetch(`${base}/models`, {
      headers: cfg.ai.apiKey ? { Authorization: `Bearer ${cfg.ai.apiKey}` } : {}
    }).then((r) => r.arrayBuffer().catch(() => {})).catch(() => {});
  } catch {
    // 预热失败不影响正常使用
  }
}

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`端口 ${PORT} 已被占用，请关闭占用进程或设置环境变量 PORT 后重试。`);
  } else {
    console.error('服务启动失败：', err.message);
  }
  process.exit(1);
});

function shutdown() {
  try { wss.close(); } catch { /* ignore */ }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
