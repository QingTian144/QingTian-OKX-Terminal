import crypto from 'node:crypto';
import { loadConfig } from './config.js';

export const OKX_WEB_BASE = (process.env.OKX_BASE_URL || 'https://www.okx.com').replace(/\/+$/, '');
export const OKX_WS_PUBLIC = process.env.OKX_WS_PUBLIC || 'wss://ws.okx.com:8443/ws/v5/public';
export const OKX_WS_BUSINESS = process.env.OKX_WS_BUSINESS || 'wss://ws.okx.com:8443/ws/v5/business';

export class OkxError extends Error {
  constructor(message, { code = '', status = 502, upstreamStatus = 0 } = {}) {
    super(message);
    this.name = 'OkxError';
    this.code = code;
    this.status = status;
    this.upstreamStatus = upstreamStatus;
  }
}

const FRIENDLY_CODES = {
  '50001': 'OKX 服务暂时不可用，请稍后重试',
  '50011': '请求过于频繁，已触发 OKX 限频，请稍后再试',
  '50013': '系统繁忙，请稍后再试',
  '51000': '请求参数有误，请检查交易对或周期',
  '51001': '交易对不存在或已下线',
  '50101': 'API Key 与当前环境不匹配（请检查实盘 / 模拟盘开关）',
  '50102': '请求时间戳过期，请检查本机系统时间',
  '50103': 'API Key 无效或缺少只读权限',
  '50104': 'Passphrase 不正确',
  '50105': 'IP 不在 API Key 的白名单中',
  '50106': 'API Key 权限不足',
  '50111': '无效的 API Key',
  '50112': '无效的 Passphrase',
  '50113': '签名校验失败，请检查 Secret Key 是否正确',
  '50114': '无效的 API Key 或 Passphrase',
  '50115': '请求头缺少 OK-ACCESS-KEY'
};

function friendlyMessage(code, msg) {
  return FRIENDLY_CODES[String(code)] || (msg ? `OKX 返回错误：${msg}` : 'OKX 接口返回未知错误');
}

function buildQuery(params = {}) {
  const usp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    usp.set(k, String(v));
  }
  const s = usp.toString();
  return s ? `?${s}` : '';
}

async function parseOkxResponse(res, label) {
  let json = null;
  const text = await res.text();
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    if (json && json.code && json.code !== '0') {
      throw new OkxError(bizErrorText(json, json.msg), { code: bizErrCode(json), status: 502, upstreamStatus: res.status });
    }
    if (res.status === 429) throw new OkxError('请求过于频繁，已触发 OKX 限频，请稍后再试', { code: '429', status: 429, upstreamStatus: 429 });
    throw new OkxError(`${label} HTTP ${res.status}`, { status: 502, upstreamStatus: res.status });
  }
  if (!json || typeof json !== 'object') throw new OkxError(`${label} 返回了无法解析的数据`, { status: 502 });
  if (json.code !== '0') {
    throw new OkxError(bizErrorText(json, json.msg), { code: bizErrCode(json), status: 502, upstreamStatus: res.status });
  }
  return json.data;
}

// 交易类接口失败时，具体原因在 data[0].sMsg / sCode（外层往往只有 "All operations failed"），优先透出
function bizErrorText(json, fallbackMsg) {
  const d0 = Array.isArray(json?.data) ? json.data[0] : null;
  const sMsg = d0?.sMsg || d0?.msg || '';
  if (sMsg) {
    const sCode = d0?.sCode ? `（代码 ${d0.sCode}）` : '';
    return `OKX 返回错误：${sMsg}${sCode}`;
  }
  return friendlyMessage(json.code, fallbackMsg);
}

function bizErrCode(json) {
  const d0 = Array.isArray(json?.data) ? json.data[0] : null;
  return String(d0?.sCode || json?.code || '');
}

export async function okxPublicGet(pathname, params = {}) {
  const url = `${OKX_WEB_BASE}${pathname}${buildQuery(params)}`;
  let res;
  try {
    res = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json', 'User-Agent': 'qingtian-terminal/1.0' },
      signal: AbortSignal.timeout(12000)
    });
  } catch (err) {
    const aborted = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    throw new OkxError(aborted ? '连接 OKX 超时，请检查网络后重试' : '无法连接 OKX 公共接口，请检查网络或代理设置', { code: 'NETWORK', status: 502 });
  }
  return parseOkxResponse(res, 'OKX 公共接口');
}

export async function okxPrivateGet(pathname, params = {}, cfg = loadConfig()) {
  const { apiKey, secretKey, passphrase, demo } = cfg.okx;
  if (!apiKey || !secretKey || !passphrase) {
    throw new OkxError('尚未配置 OKX API 密钥，请先在「设置」中填写', { code: 'NOT_CONFIGURED', status: 400 });
  }
  const query = buildQuery(params);
  const requestPath = `${pathname}${query}`;
  const timestamp = new Date().toISOString();
  const prehash = `${timestamp}GET${requestPath}`;
  const sign = crypto.createHmac('sha256', secretKey).update(prehash).digest('base64');
  const headers = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'OK-ACCESS-KEY': apiKey,
    'OK-ACCESS-SIGN': sign,
    'OK-ACCESS-TIMESTAMP': timestamp,
    'OK-ACCESS-PASSPHRASE': passphrase,
    'User-Agent': 'qingtian-terminal/1.0'
  };
  if (demo) headers['x-simulated-trading'] = '1';

  let res;
  try {
    res = await fetch(`${OKX_WEB_BASE}${requestPath}`, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(12000)
    });
  } catch (err) {
    const aborted = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    throw new OkxError(aborted ? '连接 OKX 私有接口超时' : '无法连接 OKX 私有接口，请检查网络', { code: 'NETWORK', status: 502 });
  }
  return parseOkxResponse(res, 'OKX 私有接口');
}

// OKX 私有 POST（下单 / 设置杠杆等）。签名串：timestamp + POST + requestPath + body
export async function okxPrivatePost(pathname, body = {}, cfg = loadConfig()) {
  const { apiKey, secretKey, passphrase, demo } = cfg.okx;
  if (!apiKey || !secretKey || !passphrase) {
    throw new OkxError('尚未配置 OKX API 密钥，请先在「设置」中填写', { code: 'NOT_CONFIGURED', status: 400 });
  }
  const timestamp = new Date().toISOString();
  const bodyStr = JSON.stringify(body);
  const prehash = `${timestamp}POST${pathname}${bodyStr}`;
  const sign = crypto.createHmac('sha256', secretKey).update(prehash).digest('base64');
  const headers = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'OK-ACCESS-KEY': apiKey,
    'OK-ACCESS-SIGN': sign,
    'OK-ACCESS-TIMESTAMP': timestamp,
    'OK-ACCESS-PASSPHRASE': passphrase,
    'User-Agent': 'qingtian-terminal/1.0'
  };
  if (demo) headers['x-simulated-trading'] = '1';

  let res;
  try {
    res = await fetch(`${OKX_WEB_BASE}${pathname}`, {
      method: 'POST',
      headers,
      body: bodyStr,
      signal: AbortSignal.timeout(12000)
    });
  } catch (err) {
    const aborted = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    throw new OkxError(aborted ? '连接 OKX 交易接口超时' : '无法连接 OKX 交易接口，请检查网络', { code: 'NETWORK', status: 502 });
  }
  return parseOkxResponse(res, 'OKX 交易接口');
}

// ---------- 数据规范化 ----------

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

export function normalizeTicker(t) {
  if (!t) return null;
  const last = num(t.last);
  const open24h = num(t.open24h);
  return {
    instId: t.instId,
    last,
    open24h,
    high24h: num(t.high24h),
    low24h: num(t.low24h),
    bidPx: num(t.bidPx),
    bidSz: num(t.bidSz),
    askPx: num(t.askPx),
    askSz: num(t.askSz),
    vol24h: num(t.vol24h),
    volCcy24h: num(t.volCcy24h),
    change24h: last - open24h,
    changePct24h: open24h > 0 ? ((last - open24h) / open24h) * 100 : 0,
    ts: num(t.ts)
  };
}

// OKX K 线：[ts, o, h, l, c, vol, volCcy, volCcyQuote, confirm]（最新在前）
export function normalizeCandles(rows) {
  if (!Array.isArray(rows)) return [];
  const out = [];
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    if (!Array.isArray(r) || r.length < 6) continue;
    const c = {
      ts: num(r[0]),
      open: num(r[1]),
      high: num(r[2]),
      low: num(r[3]),
      close: num(r[4]),
      vol: num(r[5]),
      volQuote: num(r[7] ?? r[6]),
      confirm: r[8] === undefined ? '1' : String(r[8])
    };
    if (!c.ts || c.close <= 0) continue;
    if (out.length && out[out.length - 1].ts === c.ts) out[out.length - 1] = c;
    else if (!out.length || c.ts > out[out.length - 1].ts) out.push(c);
  }
  return out;
}

export function normalizeCandle(rows) {
  return normalizeCandles(rows)[0] || null;
}

export function normalizeDepth(d, limit = 12) {
  const asks = (d?.asks || []).slice(0, limit).map((a) => ({ price: num(a[0]), size: num(a[1]), orders: num(a[3]) }));
  const bids = (d?.bids || []).slice(0, limit).map((b) => ({ price: num(b[0]), size: num(b[1]), orders: num(b[3]) }));
  // asks 为卖一 → 卖五（价格升序），bids 为买一 → 买五（价格降序）
  return { asks, bids, ts: num(d?.ts) };
}

export function normalizeTrades(rows, limit = 30) {
  if (!Array.isArray(rows)) return [];
  return rows.slice(0, limit).map((t) => ({
    tradeId: String(t.tradeId ?? ''),
    px: num(t.px),
    sz: num(t.sz),
    side: t.side === 'sell' ? 'sell' : 'buy',
    ts: num(t.ts)
  }));
}
