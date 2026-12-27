// 技术指标与形态计算：服务端与浏览器共用，纯函数、无依赖。
// 输入 candles 为按时间升序的数组：{ ts(ms), open, high, low, close, vol, volQuote, confirm }

const num = (v) => (Number.isFinite(v) ? v : 0);
const round = (v, digits = 4) => (v == null || !Number.isFinite(v) ? null : Number(v.toFixed(digits)));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function fill(n, v = null) {
  return new Array(n).fill(v);
}

export function sma(values, period) {
  const n = values.length;
  const out = fill(n);
  if (period <= 0) return out;
  let sum = 0;
  let count = 0;
  for (let i = 0; i < n; i++) {
    const v = values[i];
    if (v == null) {
      sum = 0;
      count = 0;
      continue;
    }
    sum += v;
    count++;
    if (count > period) {
      const old = values[i - period];
      sum -= old;
      count = period;
    }
    if (count === period) out[i] = sum / period;
  }
  return out;
}

export function ema(values, period) {
  const n = values.length;
  const out = fill(n);
  if (!n) return out;
  const k = 2 / (period + 1);
  let prev = values[0];
  out[0] = prev;
  for (let i = 1; i < n; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

function stdev(values, period) {
  const n = values.length;
  const out = fill(n);
  for (let i = period - 1; i < n; i++) {
    let mean = 0;
    for (let j = i - period + 1; j <= i; j++) mean += values[j];
    mean /= period;
    let variance = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = values[j] - mean;
      variance += d * d;
    }
    out[i] = Math.sqrt(variance / period);
  }
  return out;
}

export function rsi(closes, period = 14) {
  const n = closes.length;
  const out = fill(n);
  if (n <= period) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gain += d;
    else loss -= d;
  }
  let avgGain = gain / period;
  let avgLoss = loss / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < n; i++) {
    const d = closes[i] - closes[i - 1];
    const g = d > 0 ? d : 0;
    const l = d < 0 ? -d : 0;
    avgGain = (avgGain * (period - 1) + g) / period;
    avgLoss = (avgLoss * (period - 1) + l) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

export function kdj(highs, lows, closes, period = 9) {
  const n = closes.length;
  const K = fill(n, 50);
  const D = fill(n, 50);
  const J = fill(n, 50);
  let prevK = 50;
  let prevD = 50;
  for (let i = 0; i < n; i++) {
    const from = Math.max(0, i - period + 1);
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = from; j <= i; j++) {
      if (highs[j] > hh) hh = highs[j];
      if (lows[j] < ll) ll = lows[j];
    }
    const rsv = hh === ll ? 50 : ((closes[i] - ll) / (hh - ll)) * 100;
    const k = (2 / 3) * prevK + (1 / 3) * rsv;
    const d = (2 / 3) * prevD + (1 / 3) * k;
    K[i] = k;
    D[i] = d;
    J[i] = 3 * k - 2 * d;
    prevK = k;
    prevD = d;
  }
  return { k: K, d: D, j: J };
}

export function atr(highs, lows, closes, period = 14) {
  const n = closes.length;
  const out = fill(n);
  if (n <= period) return out;
  const tr = fill(n);
  for (let i = 0; i < n; i++) {
    if (i === 0) {
      tr[i] = highs[i] - lows[i];
    } else {
      tr[i] = Math.max(highs[i] - lows[i], Math.abs(highs[i] - closes[i - 1]), Math.abs(lows[i] - closes[i - 1]));
    }
  }
  let sum = 0;
  for (let i = 1; i <= period; i++) sum += tr[i];
  let prev = sum / period;
  out[period] = prev;
  for (let i = period + 1; i < n; i++) {
    prev = (prev * (period - 1) + tr[i]) / period;
    out[i] = prev;
  }
  return out;
}

function crossIndex(fast, slow, len, lookback = 3, mode = 'any') {
  let found = null;
  for (let i = Math.max(1, len - lookback); i < len; i++) {
    const f0 = fast[i - 1];
    const s0 = slow[i - 1];
    const f1 = fast[i];
    const s1 = slow[i];
    if ([f0, s0, f1, s1].some((v) => v == null)) continue;
    if (f0 <= s0 && f1 > s1) {
      if (mode === 'above-zero' && f1 < 0 && s1 < 0) continue;
      if (mode === 'below-zero' && f1 > 0 && s1 > 0) continue;
      found = { type: 'golden', index: i, barsAgo: len - 1 - i };
    } else if (f0 >= s0 && f1 < s1) {
      if (mode === 'above-zero' && f1 < 0 && s1 < 0) continue;
      if (mode === 'below-zero' && f1 > 0 && s1 > 0) continue;
      found = { type: 'death', index: i, barsAgo: len - 1 - i };
    }
  }
  return found;
}

function addCandidate(list, price, label) {
  if (!Number.isFinite(price) || price <= 0) return;
  const exists = list.some((x) => Math.abs(x.price - price) / price < 0.0025);
  if (!exists) list.push({ price, label });
}

export function computeAnalysis(inputCandles, context = {}) {
  const candles = (inputCandles || []).filter((c) => c && Number.isFinite(c.close));
  const n = candles.length;
  const empty = {
    count: 0,
    series: { ma: { 5: [], 10: [], 20: [], 60: [] }, boll: { upper: [], mid: [], lower: [] }, macd: { dif: [], dea: [], hist: [] }, rsi: { 6: [], 12: [], 24: [] }, kdj: { k: [], d: [], j: [] }, atr: [], volMa: { 5: [], 10: [] } },
    latest: null,
    levels: null,
    patterns: [],
    summary: { score: 0, bias: 'flat', label: '数据不足', confidence: 0, reasons: ['K 线数量不足，等待更多成交数据'], dims: { trend: 0, momentum: 0, volume: 0 }, oscillators: [] }
  };
  if (n < 5) return empty;

  const closes = candles.map((c) => num(c.close));
  const opens = candles.map((c) => num(c.open));
  const highs = candles.map((c) => num(c.high));
  const lows = candles.map((c) => num(c.low));
  const volumes = candles.map((c) => (c.volQuote != null && c.volQuote > 0 ? c.volQuote : num(c.vol)));

  const ma5 = sma(closes, 5);
  const ma10 = sma(closes, 10);
  const ma20 = sma(closes, 20);
  const ma60 = sma(closes, 60);

  const bollMid = ma20;
  const bollStd = stdev(closes, 20);
  const bollUpper = fill(n);
  const bollLower = fill(n);
  for (let i = 0; i < n; i++) {
    if (bollMid[i] != null && bollStd[i] != null) {
      bollUpper[i] = bollMid[i] + 2 * bollStd[i];
      bollLower[i] = bollMid[i] - 2 * bollStd[i];
    }
  }

  const ema12 = ema(closes, 12);
  const ema26 = ema(closes, 26);
  const dif = ema12.map((v, i) => v - ema26[i]);
  const dea = ema(dif, 9);
  const hist = dif.map((v, i) => (v - dea[i]) * 2);

  const rsi6 = rsi(closes, 6);
  const rsi12 = rsi(closes, 12);
  const rsi24 = rsi(closes, 24);

  const kdjData = kdj(highs, lows, closes, 9);
  const atr14 = atr(highs, lows, closes, 14);
  const volMa5 = sma(volumes, 5);
  const volMa10 = sma(volumes, 10);

  const i = n - 1;
  const close = closes[i];
  const latest = {
    close: round(close),
    open: round(opens[i]),
    high: round(highs[i]),
    low: round(lows[i]),
    volume: round(volumes[i], 2),
    ma5: round(ma5[i]),
    ma10: round(ma10[i]),
    ma20: round(ma20[i]),
    ma60: round(ma60[i]),
    bollUpper: round(bollUpper[i]),
    bollMid: round(bollMid[i]),
    bollLower: round(bollLower[i]),
    bollWidth: bollMid[i] ? round(((bollUpper[i] - bollLower[i]) / bollMid[i]) * 100, 2) : null,
    dif: round(dif[i]),
    dea: round(dea[i]),
    hist: round(hist[i]),
    histPrev: round(hist[i - 1]),
    rsi6: round(rsi6[i], 2),
    rsi12: round(rsi12[i], 2),
    rsi24: round(rsi24[i], 2),
    k: round(kdjData.k[i], 2),
    d: round(kdjData.d[i], 2),
    j: round(kdjData.j[i], 2),
    atr: round(atr14[i]),
    atrPct: atr14[i] && close ? round((atr14[i] / close) * 100, 2) : null,
    volMa5: round(volMa5[i], 2),
    volMa10: round(volMa10[i], 2),
    volRatio: volMa5[i] > 0 ? round(volumes[i] / volMa5[i], 2) : null,
    changePct: n > 1 && closes[i - 1] ? round(((close - closes[i - 1]) / closes[i - 1]) * 100, 2) : null
  };

  // ---------- 关键价位 ----------
  const lastClosedIdx = n >= 2 ? n - 2 : i;
  const pc = candles[lastClosedIdx];
  const p = (pc.high + pc.low + pc.close) / 3;
  const pivot = {
    p: round(p),
    r1: round(2 * p - pc.low),
    s1: round(2 * p - pc.high),
    r2: round(p + (pc.high - pc.low)),
    s2: round(p - (pc.high - pc.low)),
    r3: round(pc.high + 2 * (p - pc.low)),
    s3: round(pc.low - 2 * (pc.high - p))
  };
  const rangeOf = (bars) => {
    const slice = candles.slice(-bars);
    return {
      high: round(Math.max(...slice.map((c) => c.high))),
      low: round(Math.min(...slice.map((c) => c.low)))
    };
  };
  const range20 = rangeOf(Math.min(20, n));
  const range60 = rangeOf(Math.min(60, n));

  const lookbackStart = Math.max(2, n - 120);
  const swingHighs = [];
  const swingLows = [];
  for (let k = lookbackStart; k < n - 2; k++) {
    let isHigh = true;
    let isLow = true;
    for (let m = k - 2; m <= k + 2; m++) {
      if (m === k) continue;
      if (m < 0 || m >= n) continue;
      if (highs[m] > highs[k]) isHigh = false;
      if (lows[m] < lows[k]) isLow = false;
    }
    if (isHigh) swingHighs.push({ price: highs[k], idx: k });
    if (isLow) swingLows.push({ price: lows[k], idx: k });
  }

  const supportCandidates = [];
  const resistanceCandidates = [];
  const threshold = close * 0.0015;

  swingLows.forEach((s) => {
    if (s.price < close - threshold) addCandidate(supportCandidates, s.price, '波段低点');
    else if (s.price > close + threshold) addCandidate(resistanceCandidates, s.price, '前波段低点');
  });
  swingHighs.forEach((s) => {
    if (s.price > close + threshold) addCandidate(resistanceCandidates, s.price, '波段高点');
    else if (s.price < close - threshold) addCandidate(supportCandidates, s.price, '前波段高点');
  });

  // 最近 90 根内的极值
  addCandidate(supportCandidates, range20.low, '20根区间低点');
  addCandidate(resistanceCandidates, range20.high, '20根区间高点');
  addCandidate(supportCandidates, range60.low, '60根区间低点');
  addCandidate(resistanceCandidates, range60.high, '60根区间高点');

  if (context.dayLow) addCandidate(supportCandidates, context.dayLow, '24h 低点');
  if (context.dayHigh) addCandidate(resistanceCandidates, context.dayHigh, '24h 高点');
  if (latest.bollLower) addCandidate(supportCandidates, latest.bollLower, '布林下轨');
  if (latest.bollUpper) addCandidate(resistanceCandidates, latest.bollUpper, '布林上轨');
  if (latest.bollMid) {
    if (latest.bollMid < close - threshold) addCandidate(supportCandidates, latest.bollMid, 'MA20 / 布林中轨');
    if (latest.bollMid > close + threshold) addCandidate(resistanceCandidates, latest.bollMid, 'MA20 / 布林中轨');
  }
  if (pivot.s1 < close - threshold) addCandidate(supportCandidates, pivot.s1, '枢轴 S1');
  if (pivot.s2 < close - threshold) addCandidate(supportCandidates, pivot.s2, '枢轴 S2');
  if (pivot.r1 > close + threshold) addCandidate(resistanceCandidates, pivot.r1, '枢轴 R1');
  if (pivot.r2 > close + threshold) addCandidate(resistanceCandidates, pivot.r2, '枢轴 R2');

  const supports = supportCandidates
    .filter((x) => x.price < close * 0.9985)
    .sort((a, b) => b.price - a.price)
    .slice(0, 4)
    .map((x) => ({ price: round(x.price), label: x.label, distancePct: round(((x.price - close) / close) * 100, 2) }));
  const resistances = resistanceCandidates
    .filter((x) => x.price > close * 1.0015)
    .sort((a, b) => a.price - b.price)
    .slice(0, 4)
    .map((x) => ({ price: round(x.price), label: x.label, distancePct: round(((x.price - close) / close) * 100, 2) }));

  const levels = { pivot, range20, range60, supports, resistances, nearestSupport: supports[0] || null, nearestResistance: resistances[0] || null };

  // ---------- 形态与信号 ----------
  const patterns = [];
  const pushPattern = (name, type, desc, priority = 5) => {
    if (patterns.some((x) => x.name === name)) return;
    patterns.push({ name, type, desc, priority });
  };

  const prev = n >= 2 ? candles[n - 2] : null;
  const cur = candles[n - 1];
  const curBody = Math.abs(cur.close - cur.open);
  const curRange = cur.high - cur.low;
  const upperShadow = cur.high - Math.max(cur.open, cur.close);
  const lowerShadow = Math.min(cur.open, cur.close) - cur.low;

  if (prev && curRange > 0) {
    const prevBody = Math.abs(prev.close - prev.open);
    const bullEngulf = prev.close < prev.open && cur.close > cur.open && cur.close >= prev.open && cur.open <= prev.close && curBody > prevBody * 0.9;
    const bearEngulf = prev.close > prev.open && cur.close < cur.open && cur.close <= prev.open && cur.open >= prev.close && curBody > prevBody * 0.9;
    if (bullEngulf) pushPattern('看涨吞没', 'bull', '当前阳线实体覆盖前一根阴线，短线买盘转强', 2);
    if (bearEngulf) pushPattern('看跌吞没', 'bear', '当前阴线实体覆盖前一根阳线，短线抛压增强', 2);
    if (curBody <= curRange * 0.1) pushPattern('十字星', 'neutral', '多空均衡，方向选择临近，关注下一根 K 线确认', 4);
    if (lowerShadow >= curRange * 0.55 && upperShadow <= curRange * 0.15 && curBody <= curRange * 0.35) {
      pushPattern('锤子线', 'bull', '下影线较长，低位承接明显', 3);
    }
    if (upperShadow >= curRange * 0.55 && lowerShadow <= curRange * 0.15 && curBody <= curRange * 0.35) {
      pushPattern('射击之星', 'bear', '上影线较长，上方抛压明显', 3);
    }
  }

  if (n >= 22) {
    const prev20High = Math.max(...highs.slice(i - 20, i));
    const prev20Low = Math.min(...lows.slice(i - 20, i));
    if (close > prev20High) pushPattern('突破20根高点', 'bull', `现价突破前 20 根 K 线高点 ${round(prev20High)}，趋势延续信号`, 1);
    if (close < prev20Low) pushPattern('跌破20根低点', 'bear', `现价跌破前 20 根 K 线低点 ${round(prev20Low)}，破位下行信号`, 1);
  }

  const maCross = crossIndex(ma5, ma20, n, 3);
  if (maCross) {
    pushPattern(
      maCross.type === 'golden' ? '均线金叉（MA5×MA20）' : '均线死叉（MA5×MA20）',
      maCross.type === 'golden' ? 'bull' : 'bear',
      maCross.type === 'golden' ? '短期均线上穿中期均线，短線趋势转强' : '短期均线下穿中期均线，短线趋势转弱',
      1
    );
  }
  if (n >= 62) {
    const midCross = crossIndex(ma20, ma60, n, 3);
    if (midCross) {
      pushPattern(
        midCross.type === 'golden' ? '中期均线金叉（MA20×MA60）' : '中期均线死叉（MA20×MA60）',
        midCross.type === 'golden' ? 'bull' : 'bear',
        midCross.type === 'golden' ? '中期均线上穿长期均线，中期结构改善' : '中期均线下穿长期均线，中期结构转弱',
        2
      );
    }
  }

  const macdCross = crossIndex(dif, dea, n, 2);
  if (macdCross) {
    pushPattern(
      macdCross.type === 'golden' ? 'MACD 金叉' : 'MACD 死叉',
      macdCross.type === 'golden' ? 'bull' : 'bear',
      macdCross.type === 'golden'
        ? (dif[i] > 0 ? '零轴上方金叉，多头动能延续' : '零轴下方金叉，超跌反弹信号')
        : (dif[i] < 0 ? '零轴下方死叉，空头动能延续' : '零轴上方死叉，高位回调信号'),
      2
    );
  }

  const kdjCross = crossIndex(kdjData.k, kdjData.d, n, 2);
  if (kdjCross) {
    const lowZone = Math.min(kdjData.k[i], kdjData.d[i]) < 35;
    const highZone = Math.max(kdjData.k[i], kdjData.d[i]) > 65;
    pushPattern(
      kdjCross.type === 'golden' ? (lowZone ? 'KDJ 低位金叉' : 'KDJ 金叉') : (highZone ? 'KDJ 高位死叉' : 'KDJ 死叉'),
      kdjCross.type === 'golden' ? 'bull' : 'bear',
      kdjCross.type === 'golden' ? 'K 线上穿 D 线，短线动能回暖' : 'K 线下穿 D 线，短线动能走弱',
      4
    );
  }

  if (rsi6[i] != null) {
    if (rsi6[i] >= 80) pushPattern('RSI 超买', 'bear', `RSI(6) 达 ${latest.rsi6}，短线过热，警惕回踩`, 3);
    else if (rsi6[i] <= 20) pushPattern('RSI 超卖', 'bull', `RSI(6) 低至 ${latest.rsi6}，短线超跌，关注止跌信号`, 3);
  }

  if (latest.bollUpper && close > latest.bollUpper) pushPattern('突破布林上轨', 'bull', '价格站上布林上轨，强势但波动放大', 4);
  if (latest.bollLower && close < latest.bollLower) pushPattern('跌破布林下轨', 'bear', '价格跌破布林下轨，弱势且波动放大', 4);

  if (latest.volRatio != null) {
    const dir = cur.close >= cur.open;
    if (latest.volRatio >= 1.8) pushPattern(dir ? '放量上攻' : '放量下跌', dir ? 'bull' : 'bear', `当前成交量达到 5 根均量的 ${latest.volRatio} 倍`, 3);
    else if (latest.volRatio <= 0.55) pushPattern('明显缩量', 'neutral', `成交量仅为 5 根均量的 ${latest.volRatio} 倍，观望情绪较浓`, 5);
  }

  patterns.sort((a, b) => a.priority - b.priority);
  const finalPatterns = patterns.slice(0, 8).map(({ priority, ...rest }) => rest);

  // ---------- 综合评分 ----------
  let trend = 0;
  if (latest.ma20 != null) trend += close > latest.ma20 ? 14 : -14;
  if (latest.ma5 != null && latest.ma10 != null && latest.ma20 != null) {
    if (latest.ma5 > latest.ma10 && latest.ma10 > latest.ma20) trend += 10;
    else if (latest.ma5 < latest.ma10 && latest.ma10 < latest.ma20) trend -= 10;
  }
  if (latest.ma60 != null) {
    trend += close > latest.ma60 ? 8 : -8;
    if (latest.ma20 != null) trend += latest.ma20 > latest.ma60 ? 8 : -8;
  }
  if (n >= 5 && ma20[i] != null && ma20[i - 5] != null) trend += ma20[i] > ma20[i - 5] ? 5 : -5;

  let momentum = 0;
  momentum += dif[i] > dea[i] ? 10 : -10;
  momentum += dif[i] > 0 ? 5 : -5;
  if (hist[i] != null && hist[i - 1] != null) momentum += hist[i] > hist[i - 1] ? 5 : -5;
  const r6 = rsi6[i];
  if (r6 != null) {
    if (r6 >= 52 && r6 <= 72) momentum += 6;
    else if (r6 > 72 && r6 <= 82) momentum += 1;
    else if (r6 > 82) momentum -= 5;
    else if (r6 >= 30 && r6 < 48) momentum -= 6;
    else if (r6 >= 18 && r6 < 30) momentum -= 1;
    else if (r6 < 18) momentum += 2;
  }
  momentum += kdjData.k[i] > kdjData.d[i] ? 5 : -5;
  if (kdjData.j[i] > 100) momentum -= 4;
  if (kdjData.j[i] < 0) momentum += 3;

  let volScore = 0;
  if (latest.volRatio != null) {
    const up = cur.close >= cur.open;
    if (latest.volRatio >= 1.5) volScore += up ? 8 : -8;
    else if (latest.volRatio >= 1.1) volScore += up ? 4 : -4;
    else if (latest.volRatio <= 0.6) volScore += 0;
  }
  if (close > latest.bollUpper) volScore -= 3;
  else if (close < latest.bollLower) volScore += 2;
  else if (latest.bollMid != null) volScore += close > latest.bollMid ? 3 : -3;

  const rawScore = trend + momentum + volScore;
  const score = Math.round(clamp(rawScore * 1.05, -100, 100));
  let bias = 'flat';
  let label = '震荡整理';
  if (score >= 45) { bias = 'bull'; label = '强势偏多'; }
  else if (score >= 15) { bias = 'bull'; label = '震荡偏多'; }
  else if (score <= -45) { bias = 'bear'; label = '强势偏空'; }
  else if (score <= -15) { bias = 'bear'; label = '震荡偏空'; }
  const confidence = Math.round(clamp(42 + Math.abs(score) * 0.55 + (patterns.filter((x) => x.type === (bias === 'bear' ? 'bear' : 'bull')).length >= 2 ? 4 : 0), 35, 96));

  const dims = {
    trend: Math.round(clamp(trend * 1.7, -100, 100)),
    momentum: Math.round(clamp(momentum * 2.2, -100, 100)),
    volume: Math.round(clamp((volScore + (cur.close >= cur.open ? 6 : -6)) * 4, -100, 100))
  };

  // 文字理由（按重要性最多 5 条）
  const reasons = [];
  if (latest.ma20 != null) {
    if (latest.ma5 > latest.ma10 && latest.ma10 > latest.ma20 && latest.ma60 != null && close > latest.ma60) {
      reasons.push('均线呈多头排列（MA5 > MA10 > MA20），价格运行在 MA60 上方，趋势结构偏强');
    } else if (latest.ma5 < latest.ma10 && latest.ma10 < latest.ma20 && latest.ma60 != null && close < latest.ma60) {
      reasons.push('均线呈空头排列（MA5 < MA10 < MA20），价格位于 MA60 下方，趋势结构偏弱');
    } else if (close > latest.ma20) {
      reasons.push('价格站上 MA20 与布林中轨，短线位于多方区域');
    } else {
      reasons.push('价格运行在 MA20 与布林中轨下方，短线承压');
    }
  }
  if (latest.dif != null) {
    const strong = Math.abs(latest.hist || 0) > (latest.atr || close * 0.001) * 0.08;
    if (latest.dif > latest.dea && latest.dif > 0) reasons.push(`MACD 在零轴上方${strong ? '且红柱动能明显' : '维持多头区间'}，DIF ${latest.dif} / DEA ${latest.dea}`);
    else if (latest.dif > latest.dea) reasons.push(`MACD 零轴下方金叉，DIF ${latest.dif} / DEA ${latest.dea}，属于超跌修复信号`);
    else if (latest.dif < 0) reasons.push(`MACD 位于零轴下方且 DIF 低于 DEA，空头动能占优`);
    else reasons.push(`MACD 高位死叉，DIF ${latest.dif} / DEA ${latest.dea}，短线动能减弱`);
  }
  if (r6 != null) {
    if (r6 >= 80) reasons.push(`RSI(6) 为 ${latest.rsi6}，进入超买区，追高性价比下降`);
    else if (r6 <= 20) reasons.push(`RSI(6) 为 ${latest.rsi6}，进入超卖区，关注止跌企稳而非盲目杀跌`);
    else if (r6 >= 50) reasons.push(`RSI(6) 为 ${latest.rsi6}，短期动能偏强`);
    else reasons.push(`RSI(6) 为 ${latest.rsi6}，短期动能偏弱`);
  }
  if (latest.volRatio != null) {
    if (latest.volRatio >= 1.5) reasons.push(`量能放大至 5 根均量的 ${latest.volRatio} 倍，${cur.close >= cur.open ? '资金参与度提升' : '抛压释放明显'}`);
    else if (latest.volRatio <= 0.6) reasons.push(`成交量仅为 5 根均量的 ${latest.volRatio} 倍，市场观望、突破有效性需观察`);
  }

  // 若偏多但接近阻力，补一句位置提示
  const nearestRes = resistances[0];
  const nearestSup = supports[0];
  if (bias === 'bull' && nearestRes && Math.abs(nearestRes.distancePct) < 0.6) {
    reasons.push(`现价距离上方阻力 ${nearestRes.price}（${nearestRes.label}）仅 ${Math.abs(nearestRes.distancePct)}%，关注能否放量突破`);
  } else if (bias === 'bear' && nearestSup && Math.abs(nearestSup.distancePct) < 0.6) {
    reasons.push(`现价距离下方支撑 ${nearestSup.price}（${nearestSup.label}）仅 ${Math.abs(nearestSup.distancePct)}%，关注支撑承接力度`);
  } else if (bias === 'bull' && nearestSup) {
    reasons.push(`下方第一支撑位于 ${nearestSup.price}（${nearestSup.label}），可作为回落观察位`);
  } else if (bias === 'bear' && nearestRes) {
    reasons.push(`上方第一阻力位于 ${nearestRes.price}（${nearestRes.label}），反弹至此需观察抛压`);
  }

  const oscTone = (v, up = 55, down = 45) => (v == null ? 'flat' : v > up ? 'bull' : v < down ? 'bear' : 'flat');
  const oscillators = [
    {
      key: 'ma',
      name: '均线系统',
      value: latest.ma20 != null ? `MA5 ${latest.ma5} / MA20 ${latest.ma20}${latest.ma60 != null ? ` / MA60 ${latest.ma60}` : ''}` : '—',
      signal: latest.ma20 == null ? '—' : latest.ma5 > latest.ma10 && latest.ma10 > latest.ma20 ? '多头排列' : latest.ma5 < latest.ma10 && latest.ma10 < latest.ma20 ? '空头排列' : close > latest.ma20 ? '站上 MA20' : '跌破 MA20',
      tone: latest.ma20 == null ? 'flat' : latest.ma5 > latest.ma10 && latest.ma10 > latest.ma20 ? 'bull' : latest.ma5 < latest.ma10 && latest.ma10 < latest.ma20 ? 'bear' : close > latest.ma20 ? 'bull' : 'bear'
    },
    {
      key: 'macd',
      name: 'MACD（12,26,9）',
      value: `DIF ${latest.dif ?? '—'} / DEA ${latest.dea ?? '—'} / 柱 ${latest.hist ?? '—'}`,
      signal: latest.dif == null ? '—' : latest.dif > latest.dea ? (latest.dif > 0 ? '零轴上多头' : '零轴下金叉') : latest.dif < 0 ? '零轴下空头' : '高位死叉',
      tone: latest.dif == null ? 'flat' : latest.dif > latest.dea ? 'bull' : 'bear'
    },
    {
      key: 'rsi',
      name: 'RSI（6,12,24）',
      value: `${latest.rsi6 ?? '—'} / ${latest.rsi12 ?? '—'} / ${latest.rsi24 ?? '—'}`,
      signal: latest.rsi6 == null ? '—' : latest.rsi6 >= 80 ? '超买' : latest.rsi6 <= 20 ? '超卖' : latest.rsi6 >= 55 ? '偏强' : latest.rsi6 <= 45 ? '偏弱' : '中性',
      tone: latest.rsi6 == null ? 'flat' : latest.rsi6 >= 80 ? 'bear' : latest.rsi6 <= 20 ? 'bull' : oscTone(latest.rsi6)
    },
    {
      key: 'kdj',
      name: 'KDJ（9,3,3）',
      value: `K ${latest.k ?? '—'} / D ${latest.d ?? '—'} / J ${latest.j ?? '—'}`,
      signal: latest.k == null ? '—' : latest.j > 100 ? '超买区' : latest.j < 0 ? '超卖区' : latest.k > latest.d ? '金叉区间' : '死叉区间',
      tone: latest.k == null ? 'flat' : latest.j > 100 ? 'bear' : latest.j < 0 ? 'bull' : latest.k > latest.d ? 'bull' : 'bear'
    },
    {
      key: 'boll',
      name: 'BOLL（20,2）',
      value: `上 ${latest.bollUpper ?? '—'} / 中 ${latest.bollMid ?? '—'} / 下 ${latest.bollLower ?? '—'}`,
      signal: latest.bollMid == null ? '—' : close > latest.bollUpper ? '突破上轨' : close < latest.bollLower ? '跌破下轨' : close >= latest.bollMid ? '中轨上方' : '中轨下方',
      tone: latest.bollMid == null ? 'flat' : close > latest.bollUpper ? 'bull' : close < latest.bollLower ? 'bear' : close >= latest.bollMid ? 'bull' : 'bear'
    },
    {
      key: 'vol',
      name: '量能 / 波动',
      value: `量比(5) ${latest.volRatio ?? '—'} / ATR ${latest.atr ?? '—'}（${latest.atrPct ?? '—'}%）`,
      signal: latest.volRatio == null ? '—' : latest.volRatio >= 1.5 ? (cur.close >= cur.open ? '放量上攻' : '放量下跌') : latest.volRatio <= 0.6 ? '缩量整理' : '量能平稳',
      tone: latest.volRatio == null ? 'flat' : latest.volRatio >= 1.5 ? (cur.close >= cur.open ? 'bull' : 'bear') : 'flat'
    }
  ];

  return {
    count: n,
    series: {
      ma: { 5: ma5.map((v) => round(v)), 10: ma10.map((v) => round(v)), 20: ma20.map((v) => round(v)), 60: ma60.map((v) => round(v)) },
      boll: { upper: bollUpper.map((v) => round(v)), mid: bollMid.map((v) => round(v)), lower: bollLower.map((v) => round(v)) },
      macd: { dif: dif.map((v) => round(v)), dea: dea.map((v) => round(v)), hist: hist.map((v) => round(v)) },
      rsi: { 6: rsi6.map((v) => round(v, 2)), 12: rsi12.map((v) => round(v, 2)), 24: rsi24.map((v) => round(v, 2)) },
      kdj: { k: kdjData.k.map((v) => round(v, 2)), d: kdjData.d.map((v) => round(v, 2)), j: kdjData.j.map((v) => round(v, 2)) },
      atr: atr14.map((v) => round(v)),
      volMa: { 5: volMa5.map((v) => round(v, 2)), 10: volMa10.map((v) => round(v, 2)) }
    },
    latest,
    levels,
    patterns: finalPatterns,
    summary: { score, bias, label, confidence, reasons: reasons.slice(0, 5), dims, oscillators }
  };
}
