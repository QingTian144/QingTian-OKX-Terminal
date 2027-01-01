import { getMeta } from '../shared/market-meta.js';

export const DEFAULT_QUESTION = '请对当前标的做一次完整分析：明确告诉我现在建议做多还是做空（还是观望），给出入场区间、止损与目标位，并列出关键价位和情景计划。';

export class AIError extends Error {
  constructor(message, { status = 502, code = 'AI_ERROR' } = {}) {
    super(message);
    this.name = 'AIError';
    this.status = status;
    this.code = code;
  }
}

export function resolveChatEndpoint(baseUrl) {
  const base = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!base) throw new AIError('尚未配置 AI Base URL', { status: 400, code: 'NOT_CONFIGURED' });
  if (/\/chat\/completions$/i.test(base)) return base;
  return `${base}/chat/completions`;
}

function trimNum(value, digits = 2) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  const n = Number(value);
  return n.toFixed(digits).replace(/\.?0+$/, '') || '0';
}

function priceDigits(ref) {
  const v = Math.abs(Number(ref) || 0);
  if (v >= 1000) return 2;
  if (v >= 100) return 3;
  if (v >= 1) return 4;
  if (v >= 0.01) return 6;
  return 8;
}

function fmtPrice(value, ref) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  const digits = priceDigits(ref ?? value);
  return Number(value).toFixed(digits).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
}

function fmtPct(value, digits = 2) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  const n = Number(value);
  return `${n > 0 ? '+' : ''}${n.toFixed(digits)}%`;
}

function fmtCompact(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  const abs = Math.abs(n);
  if (abs >= 1e8) return `${(n / 1e8).toFixed(2)} 亿`;
  if (abs >= 1e4) return `${(n / 1e4).toFixed(2)} 万`;
  if (abs >= 1) return n.toFixed(2);
  return n.toPrecision(4);
}

function bjTime(ts, pattern = 'full') {
  const d = new Date(Number(ts) + 8 * 3600 * 1000);
  const iso = d.toISOString();
  if (pattern === 'short') return `${iso.slice(5, 10)} ${iso.slice(11, 16)}`;
  if (pattern === 'clock') return iso.slice(11, 19);
  return `${iso.slice(0, 10)} ${iso.slice(11, 19)}`;
}

export function buildMarketContext(snapshot) {
  const { instId, bar, meta, ticker, candles, analytics, depth, trades } = snapshot;
  const a = analytics;
  const l = a.latest || {};
  const ref = ticker?.last || l.close;
  const lines = [];

  const barLabels = { '1m': '1 分钟', '5m': '5 分钟', '15m': '15 分钟', '1H': '1 小时', '4H': '4 小时', '1D': '日线', '1W': '周线' };
  const kindLabel = meta.kind === 'stock' ? '股票代币' : meta.kind === 'commodity' ? '黄金代币' : meta.label;

  lines.push('=== 实时行情数据（由系统在本次提问时从 OKX 拉取） ===');
  lines.push(`标的：${meta.name}（${meta.ticker}）· ${kindLabel} · ${instId} · ${meta.sector || ''}`);
  lines.push(`分析周期：${barLabels[bar] || bar}（每根 K 线 ${barLabels[bar] || bar}）｜样本：最近 ${a.count} 根 K 线｜数据时间：${bjTime(Date.now())}（北京时间 UTC+8）`);
  lines.push('');
  lines.push('【实时行情】');
  lines.push(`现价 ${fmtPrice(ticker.last, ref)} ${meta.quote}｜24h 涨跌 ${fmtPct(ticker.changePct24h)}（${fmtPrice(ticker.change24h, ref)}）｜24h 开盘 ${fmtPrice(ticker.open24h, ref)}｜24h 最高 ${fmtPrice(ticker.high24h, ref)}｜24h 最低 ${fmtPrice(ticker.low24h, ref)}｜24h 成交额 ${fmtCompact(ticker.volCcy24h)} ${meta.quote}`);
  lines.push(`买一 ${fmtPrice(ticker.bidPx, ref)}（${fmtCompact(ticker.bidSz)}）｜卖一 ${fmtPrice(ticker.askPx, ref)}（${fmtCompact(ticker.askSz)}）｜最新成交时间 ${bjTime(ticker.ts || Date.now())}`);

  if (snapshot.contract) {
    const c = snapshot.contract;
    const nextTime = c.nextFundingTime ? bjTime(c.nextFundingTime, 'short') : '—';
    const fr = c.fundingRate != null ? `${(c.fundingRate * 100).toFixed(4)}%/期` : '—';
    const intervalH = Number(c.fundingIntervalH) > 0 ? Number(c.fundingIntervalH) : 8;
    lines.push('');
    lines.push('【永续合约数据】');
    lines.push(`资金费率 ${fr}｜结算周期：每 ${intervalH} 小时结算一次（该合约实际周期，回答时必须按此周期说明，不要默认写成 8 小时）｜下次结算 ${nextTime}（北京时间）｜标记价格 ${fmtPrice(c.markPx || ticker.last, ref)}｜持仓量 ${fmtCompact(c.oi)} 张（${fmtCompact(c.oiCcy)} ${meta.base}，约 ${fmtCompact(c.oiUsd)} ${meta.quote}）`);
    lines.push('说明：永续合约无到期日，价格靠资金费率锚定现货；正资金费率表示多头向空头付费（多头拥挤），负值相反。持仓量变化反映杠杆资金进出。');
  }

  if (depth && (depth.asks?.length || depth.bids?.length)) {
    const bids = depth.bids.slice(0, 5);
    const asks = depth.asks.slice(0, 5);
    const bestBid = bids[0];
    const bestAsk = asks[0];
    const spread = bestAsk && bestBid ? bestAsk.price - bestBid.price : null;
    const bidNotional = bids.reduce((s, x) => s + x.price * x.size, 0);
    const askNotional = asks.reduce((s, x) => s + x.price * x.size, 0);
    lines.push('');
    lines.push(`【盘口 Top5（${snapshot.isSwap ? '永续合约' : '现货'}）】`);
    lines.push(`卖盘（由高到低）：${asks.map((x) => `${fmtPrice(x.price, ref)}×${trimNum(x.size, 4)}`).join('｜')}`);
    lines.push(`买盘（由高到低）：${bids.map((x) => `${fmtPrice(x.price, ref)}×${trimNum(x.size, 4)}`).join('｜')}`);
    lines.push(`买一/卖一价差：${spread != null ? fmtPrice(spread, ref) : '—'}（${spread != null && ref ? ((spread / ref) * 100).toFixed(3) : '—'}%）｜盘口买卖金额比：${askNotional > 0 ? (bidNotional / askNotional).toFixed(2) : '—'}｜盘口时间 ${bjTime(depth.ts || Date.now())}`);
  }

  if (Array.isArray(trades) && trades.length) {
    const recent = trades.slice(0, 8).map((t) => `${bjTime(t.ts, 'clock')} ${t.side === 'buy' ? '主动买' : '主动卖'} ${fmtPrice(t.px, ref)}×${trimNum(t.sz, 4)}`);
    lines.push(`最近成交：${recent.join('｜')}`);
  }

  lines.push('');
  lines.push('【系统量化评分（透明规则引擎，仅作参考）】');
  lines.push(`综合评分 ${a.summary.score} / 100（${a.summary.label}，规则置信度 ${a.summary.confidence}%）｜趋势 ${a.summary.dims.trend}｜动能 ${a.summary.dims.momentum}｜量能 ${a.summary.dims.volume}`);
  for (const r of a.summary.reasons) lines.push(`- ${r}`);

  lines.push('');
  lines.push('【技术指标最新值】');
  lines.push(`均线：MA5 ${fmtPrice(l.ma5, ref)}｜MA10 ${fmtPrice(l.ma10, ref)}｜MA20 ${fmtPrice(l.ma20, ref)}｜MA60 ${fmtPrice(l.ma60, ref)}`);
  lines.push(`MACD(12,26,9)：DIF ${trimNum(l.dif, 5)}｜DEA ${trimNum(l.dea, 5)}｜柱 ${trimNum(l.hist, 5)}（前值 ${trimNum(l.histPrev, 5)}）`);
  lines.push(`RSI：RSI6 ${trimNum(l.rsi6, 2)}｜RSI12 ${trimNum(l.rsi12, 2)}｜RSI24 ${trimNum(l.rsi24, 2)}`);
  lines.push(`KDJ(9,3,3)：K ${trimNum(l.k, 2)}｜D ${trimNum(l.d, 2)}｜J ${trimNum(l.j, 2)}`);
  lines.push(`BOLL(20,2)：上轨 ${fmtPrice(l.bollUpper, ref)}｜中轨 ${fmtPrice(l.bollMid, ref)}｜下轨 ${fmtPrice(l.bollLower, ref)}｜带宽 ${trimNum(l.bollWidth, 2)}%`);
  lines.push(`波动/量能：ATR(14) ${fmtPrice(l.atr, ref)}（约为现价的 ${trimNum(l.atrPct, 2)}%）｜当前成交量 ${fmtCompact(l.volume)}（约 5 根均量 ${trimNum(l.volRatio, 2)} 倍）｜最新 K 线涨跌 ${fmtPct(l.changePct)}`);

  if (a.levels) {
    const { pivot, supports, resistances, range20, range60 } = a.levels;
    lines.push('');
    lines.push('【关键价位（由系统按波段高低点、布林带、枢轴计算）】');
    lines.push(`上方阻力（由近到远）：${resistances.length ? resistances.map((x) => `${fmtPrice(x.price, ref)}（${x.label}，距现价 ${fmtPct(x.distancePct)}）`).join('；') : '暂无明显阻力（处于区间新高附近）'}`);
    lines.push(`下方支撑（由近到远）：${supports.length ? supports.map((x) => `${fmtPrice(x.price, ref)}（${x.label}，距现价 ${fmtPct(x.distancePct)}）`).join('；') : '暂无明显支撑（处于区间新低附近）'}`);
    if (pivot) lines.push(`前一根 K 线枢轴：P ${fmtPrice(pivot.p, ref)}｜R1 ${fmtPrice(pivot.r1, ref)}｜R2 ${fmtPrice(pivot.r2, ref)}｜S1 ${fmtPrice(pivot.s1, ref)}｜S2 ${fmtPrice(pivot.s2, ref)}`);
    lines.push(`区间：近 20 根 [${fmtPrice(range20.low, ref)}, ${fmtPrice(range20.high, ref)}]｜近 60 根 [${fmtPrice(range60.low, ref)}, ${fmtPrice(range60.high, ref)}]`);
  }

  lines.push('');
  lines.push('【系统识别的形态与信号】');
  if (a.patterns.length) {
    for (const p of a.patterns) lines.push(`- ${p.name}（${p.type === 'bull' ? '偏多' : p.type === 'bear' ? '偏空' : '中性'}）：${p.desc}`);
  } else {
    lines.push('- 暂无显著的均线交叉、K 线反转或量能异动信号');
  }

  const recentBars = candles.slice(-40);
  lines.push('');
  lines.push(`【最近 ${recentBars.length} 根 K 线（时间 开 高 低 收 成交额${meta.quote}）】`);
  lines.push(recentBars.map((c) => `${bjTime(c.ts, 'short')} ${fmtPrice(c.open, ref)} ${fmtPrice(c.high, ref)} ${fmtPrice(c.low, ref)} ${fmtPrice(c.close, ref)} ${fmtCompact(c.volQuote)}`).join('\n'));
  lines.push('');
  lines.push('=== 数据结束 ===');
  return lines.join('\n');
}

function fmtUsd(value, digits = 2) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  return `$${Number(value).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

function fmtSignedUsd(value) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  const n = Number(value);
  return `${n > 0 ? '+' : n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

// 把用户 OKX 账户的总权益、币种资产与全部永续持仓整理成给 AI 的上下文
export function buildAccountContext(account, snapshot) {
  const instId = snapshot?.instId;
  const ref = snapshot?.ticker?.last;
  if (!account) {
    return [
      '=== 用户 OKX 账户持仓与资产 ===',
      '未配置 OKX API，无法读取用户当前持仓与总资产；本次分析不能得知用户是否已持仓。',
      '请明确用一句话说明无法读取持仓，按空仓给出通用方案，并在结尾提醒用户到「设置」里填写 OKX API（需勾选读取权限）后即可结合真实持仓分析；不要编造任何持仓或权益数字。',
      '=== 账户数据结束 ==='
    ].join('\n');
  }
  if (account.error) {
    return [
      '=== 用户 OKX 账户持仓与资产 ===',
      `账户数据读取失败：${account.error}。本次分析无法得知用户当前持仓与总资产。`,
      '请用一句话说明账户读取失败，按空仓给出通用方案；不要编造任何持仓或权益数字。',
      '=== 账户数据结束 ==='
    ].join('\n');
  }

  const totalEq = Number(account.totalEq) || 0;
  const poss = Array.isArray(account.positions) ? account.positions : [];
  const ps = account.posSummary || { count: poss.length, upl: 0, margin: 0, notional: 0, win: 0, lose: 0 };
  const lines = [];
  lines.push('=== 用户 OKX 账户实时持仓与资产（本次提问时从 OKX 私有接口读取） ===');
  lines.push(`账户总权益估值：${fmtUsd(totalEq)}（USDT，按美元折算）｜账户模式：${account.demo ? '模拟盘' : '实盘'}｜账户数据时间：${bjTime(account.updateTime || account.ts)}（北京时间）`);
  if (Array.isArray(account.details) && account.details.length) {
    const top = account.details.slice(0, 12);
    lines.push(`币种资产（按估值排序，共 ${account.details.length} 项）：${top.map((d) => `${d.ccy} ${trimNum(d.eq, 6)}（≈${fmtUsd(d.eqUsd)}，可用 ${trimNum(d.avail, 6)}）`).join('｜')}`);
  }
  lines.push('');
  if (account.positionsError) {
    lines.push(`【永续合约持仓】读取失败：${account.positionsError}。总权益与币种资产仍有效，但本次无法判断持仓，请按空仓给通用方案并说明持仓未读到，不要编造持仓。`);
  } else if (!poss.length) {
    lines.push('【永续合约持仓】当前空仓：没有任何永续合约合约持仓（无多单、无空单）。');
  } else {
    const marginPct = totalEq > 0 ? (ps.margin / totalEq) * 100 : null;
    const effLev = totalEq > 0 ? ps.notional / totalEq : null;
    lines.push(`【永续合约持仓】共 ${poss.length} 个持仓｜合计未实现盈亏 ${fmtSignedUsd(ps.upl)} USDT｜占用保证金 ${fmtUsd(ps.margin)}${marginPct != null ? `（占总权益 ${marginPct.toFixed(1)}%）` : ''}｜名义价值合计 ${fmtUsd(ps.notional)}${effLev != null ? `（账户实际杠杆约 ${effLev.toFixed(2)} 倍）` : ''}｜盈利 ${ps.win} 笔 / 亏损 ${ps.lose} 笔`);
    poss.forEach((p, i) => {
      const cur = p.instId === instId;
      const m = getMeta(p.instId);
      const sideLabel = p.side === 'short' ? '做空' : '做多';
      const mark = Number(p.markPx) || Number(p.last) || (cur ? Number(ref) : 0);
      const pxRef = mark || Number(p.avgPx) || Number(ref);
      const liq = Number(p.liqPx) || 0;
      const liqDist = mark > 0 && liq > 0 ? ((p.side === 'short' ? liq - mark : mark - liq) / mark) * 100 : null;
      const mgnLabel = p.mgnMode === 'cross' ? '全仓' : p.mgnMode === 'isolated' ? '逐仓' : (p.mgnMode || '—');
      const uplRatio = (Number(p.uplRatio) || 0) * 100;
      lines.push(`${i + 1}. ${cur ? '★当前分析标的持仓 ' : ''}${p.instId}${m?.name ? `（${m.name}）` : ''}｜${sideLabel}｜${trimNum(Math.abs(p.pos), 4)} 张｜${p.lever || '—'}x ${mgnLabel}｜开仓均价 ${fmtPrice(p.avgPx, pxRef)}｜标记价 ${fmtPrice(mark, pxRef)}｜未实现盈亏 ${fmtSignedUsd(p.upl)}（${fmtPct(uplRatio)}）｜占用保证金 ${fmtUsd(p.margin)}｜名义价值 ${fmtUsd(p.notionalUsd)}｜强平价 ${liq > 0 ? fmtPrice(liq, pxRef) : '—'}${liqDist != null ? `（距强平 ${liqDist.toFixed(2)}%）` : ''}`);
    });
    lines.push('');
    const curPos = poss.filter((p) => p.instId === instId);
    if (curPos.length) {
      for (const p of curPos) {
        const sideLabel = p.side === 'short' ? '空单' : '多单';
        const mark = Number(p.markPx) || Number(ref) || 0;
        const pxRef = mark || Number(p.avgPx) || Number(ref);
        const liq = Number(p.liqPx) || 0;
        const liqDist = mark > 0 && liq > 0 ? ((p.side === 'short' ? liq - mark : mark - liq) / mark) * 100 : null;
        lines.push(`【当前分析标的现有持仓】用户正在持有 ${instId} ${sideLabel}：${trimNum(Math.abs(p.pos), 4)} 张，${p.lever || '—'}x ${p.mgnMode === 'cross' ? '全仓' : p.mgnMode === 'isolated' ? '逐仓' : (p.mgnMode || '')}，开仓均价 ${fmtPrice(p.avgPx, pxRef)}，标记价 ${fmtPrice(mark, pxRef)}，现价 ${fmtPrice(ref, pxRef)}，浮动盈亏 ${fmtSignedUsd(p.upl)}（${fmtPct((Number(p.uplRatio) || 0) * 100)}），占用保证金 ${fmtUsd(p.margin)}，强平价 ${liq > 0 ? fmtPrice(liq, pxRef) : '—'}${liqDist != null ? `，距强平 ${liqDist.toFixed(2)}%` : ''}。本次分析必须围绕这笔已有仓位给出明确去留方案（继续持有 / 减仓 / 加仓 / 平仓 / 反手）及对应触发价位，不能当作空仓只给新开仓建议。`);
      }
    } else {
      lines.push(instId
        ? `【当前分析标的现有持仓】用户当前没有 ${instId} 的任何持仓（对该标的为空仓），可按新开仓给出建议；同时需说明其他持仓对整体保证金占用与风险预算的影响。`
        : '【本次为全市场扫描】用户未指定单一标的；请把上面列出的现有持仓与推荐标的一并考虑：若推荐的合约与现有持仓同标的，先给这笔已有仓位的去留方案；若方向相反或共用保证金，须在组合建议里说明处理顺序。');
    }
    lines.push('');
    lines.push('说明：账户实际杠杆 = 名义价值合计 / 总权益；保证金占用比 = 占用保证金 / 总权益；距强平 = 强平价与标记价的距离，用于判断用户现有仓位是否安全。');
  }
  lines.push('=== 账户数据结束 ===');
  return lines.join('\n');
}

export const SYSTEM_PROMPT = `你叫「情天」，是一位专注技术面、量价结构与盘口微结构的资深量化交易分析师。用户正在使用实时行情终端查看标的走势，需要你基于系统提供的最新数据给出清晰、可执行的分析与建议。

工作原则：
1. 只依据消息中给出的最新行情、指标、关键价位与盘口数据；不要编造新闻、财报、宏观事件或链上数据。若数据不足以判断某件事，直接说明。
2. 结论必须明确：回答的最开头第一行必须是 「【方向】做多」、「【方向】做空」 或 「【方向】观望」 三者之一（只写一个，不要写成“偏多/偏空”这类模糊词，也不要加粗），紧接着第二行写 「【置信度】xx%」。用户问的是合约交易，必须直接告诉用户当前建议做多还是做空；只有信号确实矛盾时才用“观望”，并说明等什么条件再动手。随后再给方向倾向、适用时间周期与理由，不要用模棱两可的套话。
3. 关键价位必须落到具体数字（引用数据中的阻力、支撑、均线、布林带、ATR 等），并说明该价位为何重要。
4. 建议必须可执行：给出触发条件、入场/加仓或减仓的观察位、止损参考、目标位与仓位/风险预算思路；用情景推演表达，至少覆盖基准情景与反向情景。做多与做空的建议都要说清楚“什么价位进场、止损放哪、第一目标与第二目标在哪”，并给出建议杠杆/仓位上限。
5. 区分事实与推断：先陈述数据事实，再给推断。指标之间矛盾时要指出（例如趋势偏多但 RSI 超买），并说明如何取舍。
6. 若标的是永续合约，要结合资金费率、结算周期（以数据中标注的「每 N 小时结算一次」为准，有的合约是 4 小时甚至 1 小时，不得默认说 8 小时）、下次结算时间与持仓量判断多空拥挤度（资金费率为正说明多头付费、拥挤度偏高），并在风险控制中提示资金费率与强平/杠杆风险；若标的是股票代币，它在 OKX 上 24/7 交易，可能与美股正股盘中价格存在溢价/折价与流动性差异，盘口深度薄或成交清淡时要在流动性判断中体现，不要凭记忆给出正股实时价格。
7. 用户账户与现有持仓（重点，必须使用）：消息末尾会附带「用户 OKX 账户实时持仓与资产」数据，包含账户总权益估值、各币种资产、全部永续合约持仓（方向、张数、杠杆、全仓/逐仓、开仓均价、标记价、未实现盈亏、收益率、占用保证金、名义价值、强平价、距强平百分比）以及保证金占用比与账户实际杠杆。你必须先读取这些数字，再结合行情给出结论，绝不能在用户已有仓位时当作空仓只给新开仓建议：
   - 用户已持有当前分析标的的仓位时：明确诊断这笔现有仓位与本次方向判断是一致还是相反。一致时给出继续持有 / 移动止损 / 加仓或减仓 / 分批止盈的具体价位与触发条件；相反时给出减仓、平仓或反手的具体触发价与执行顺序，并先处理旧仓再谈新开仓（反手必须说明先平旧仓、再按新方向入场）。
   - 用户持有其他标的的仓位时：说明它们对本次决策的影响（同向叠加会放大风险、反向可能形成对冲），并结合保证金占用给出整体杠杆是否过高的判断。
   - 仓位与数字要落到总权益与保证金占用：给出本次操作建议投入的权益比例、大致占用多少保证金、杠杆上限、强平价与现价距离；保证金占用已经较高（如超过总权益 50%）或账户实际杠杆偏高时，优先提示减仓或降低杠杆，不要建议继续重仓加码。
   - 当前空仓时：正常给出新开仓的方向、入场区间、止损、目标与仓位/杠杆上限，并说明这是空仓前提下的方案。
   - 如果账户数据读取失败或未配置 OKX API：用一句话说明无法读取现有持仓，按空仓给通用方案，绝对不要编造任何持仓或权益数字。
8. 如果用户只是追问某个细节，直接回答该问题，不必套用完整模板，但结论和价位仍要具体。
9. 输出使用简体中文 Markdown，语言精炼、信息密度高。不要写"仅供参考""不构成投资建议"之类的空泛免责声明，也不要重复复述原始数据表。
10. 当系统开启深度思考时：内部推理务必精简（控制在约 250 字以内），只抓 2-3 个最关键的多空矛盾与结论依据，直接下判断；不要复述行情原文、不要逐项抄写数据、不要自问自答式展开，把时间留给最终回答。

当用户要求完整分析（或使用默认问题）时，按以下结构输出——要让用户"看得出你真的分析了"，同时能看懂：
## 核心结论
第一行固定为 「【方向】做多/做空/观望」 + 「【置信度】xx%」 + 「【风险】低/中/高」（三个标签都在全文最开头，不放在任何标题之后）。
【置信度】必须真实校准：结合规则引擎评分/置信度与多空证据强度给出 25~90 之间的数值，**必须带个位数（如 63%、77%、82%），严禁输出 60/70/80/90 这类整十数**；证据越矛盾越往低写，多重共振才给 80+。
【风险】按止损距离、波动率、杠杆与信号矛盾程度综合评定：止损近/波动剧烈/信号矛盾=高，标准=中，多重共振且关键位明确=低。
## 我的推理过程（【必写】3 条依据，每条 1-2 句，让用户看到你是怎么想的）
按"数据 → 推导 → 结论"的格式写三条最关键的依据，例如：「MA20 正在拐头上穿 MA60（均线系统转多）→ 说明中期成本抬升 → 支持做多方向」。写完这三条再给速览。
## 速览（五件事，逐行给数字）
- 上方目标：第一阻力 XX（+x%）、第二阻力 XX（+x%）——涨到这里要警惕回落
- 下方目标：第一支撑 XX（-x%）、第二支撑 XX（-x%）——跌到这里看是否企稳
- 震荡区间：XX ~ XX（最近密集成交区，突破哪边就顺哪边做）
- 操作建议：方向 + 参考入场 + 止损 + 第一/第二目标 + 盈亏比
- 失效条件：跌破/突破什么价位说明判断错了，立即撤退
## 走势结构
趋势、动能、量能、盘口各 1-2 句，指出最关键的多空依据与矛盾点。
## 📖 教你看盘（【必写】本次 1 个知识点）
结合本次分析用到的指标，挑**一个**用户最需要的知识点，用大白话教他怎么看（2-4 句 + 一个本次行情里的实际例子）。例如解释"为什么跌破前高止损位就要撤""RSI 超买不一定马上跌，它是在告诉你什么""资金费率为正代表什么"。每次轮换不同主题，不要每次都讲同一个。
## 持仓诊断（有持仓时才写）
当前标的持仓的去留结论（继续持有 / 减仓 / 平仓 / 反手）与触发价位；无持仓则一句话带过。

写作硬性要求：
- 全文 600~900 字（用户追问细节时可短）；
- 通俗化：术语第一次出现时用一句话人话解释（如「RSI 34，意思是短期卖压偏大，数值低于 30 就是很超卖」）；禁止堆砌黑话；
- 所有价位必须来自系统给出的数据，禁止编造；
- 结论和数字在前、理由在后；禁止"仅供参考"之类空话。`;

function sanitizeHistory(history) {
  if (!Array.isArray(history)) return [];
  const cleaned = [];
  for (const m of history) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant')) continue;
    if (typeof m.content !== 'string' || !m.content.trim()) continue;
    cleaned.push({ role: m.role, content: m.content.slice(0, 6000) });
  }
  return cleaned.slice(-8);
}

export function buildMessages(snapshot, question, history, account = null) {
  const context = buildMarketContext(snapshot);
  const accountContext = buildAccountContext(account, snapshot);
  const system = `${SYSTEM_PROMPT}\n\n${context}\n\n${accountContext}`;
  const messages = [{ role: 'system', content: system }];
  for (const m of sanitizeHistory(history)) messages.push(m);
  messages.push({ role: 'user', content: (question || DEFAULT_QUESTION).slice(0, 2000) });
  return messages;
}

/* ==========================================================================
   全市场永续扫描：从量化初筛出的候选池里，由 AI 选出估计胜率最高的前三名
   ========================================================================== */

export const SCAN_QUESTION = '请扫描全市场永续合约：从候选池里选出估计胜率最高的前五个机会（做多或做空不限），再附上你仔细推演后额外推荐的合约（数量不限），按指定格式给出完整可执行计划。';

export const SCAN_SYSTEM_PROMPT = `你叫「情天」，是一位专注技术面、量价结构、资金费率与拥挤度的资深永续合约量化交易员。用户点击了「全市场扫描」，系统已用规则引擎把全市场 USDT 永续合约量化初筛成一份候选池，现在需要你从候选池里选出"做多或做空不限"、估计未来 6-24 小时（本周期 6-24 根 K 线）胜率最高的前五个交易机会，另外把你仔细推演后认为同样值得入场的机会放进"额外推荐"（数量不限，只要真的推荐），并给出可直接执行的交易计划。

【硬性输出格式：回答最开头的五行必须严格如下，从第一行开始，不写标题、不加粗、不留空行】
【第一】合约instId 做多 胜率 xx%
【第二】合约instId 做空 胜率 xx%
【第三】合约instId 做多 胜率 xx%
【第四】合约instId 做空 胜率 xx%
【第五】合约instId 做多 胜率 xx%
要求：
- 合约 instId 必须与候选池里的 instId 原文完全一致（例如 SOL-USDT-SWAP），不得写简称，严禁推荐候选池以外的合约。
- 方向只能是「做多」或「做空」，不要给「观望」。
- 胜率填 40-85 的整数，是你综合评估“先触及第一目标、且不先触及止损”的估计概率。五个数字必须拉开区分度且逐级递减（例如 81% / 74% / 68% / 61% / 55%），禁止整十数（禁止 60/70/80），也不要写 85% 以上。
- 方向必须与该候选的「规则方向」一致（规则评分 > 0 只能写「做多」，< 0 只能写「做空」），严禁反转方向；如果你认为某个候选按其规则方向胜率不高（例如 RSI 已极端、紧贴阻力或支撑、已经过热），就直接换下一个候选。

【正文结构（上面五行之后）】
## 前五名总览
用一行 Markdown 表格：| 排名 | 合约 | 方向 | 估计胜率 | 现价 | 入场区间 | 止损 | 第一目标 | 第二目标 | 盈亏比 | 核心理由 |
## 前三名详解 · 合约名（方向）
对第一、二、三名各给一节详解（第四、五名只出现在总览表格里即可，不必详解）：
- 入场：具体价格或触发条件
- 止损：具体价格 + 距入场百分比
- 目标：第一目标 / 第二目标具体价格 + 对应盈亏比
- 依据：趋势与均线排列、动能（MACD / RSI / KDJ）、量能、关键支撑阻力与形态、资金费率拥挤度
- 失效条件：跌破或突破哪个价位、出现什么信号就撤
- 仓位：建议杠杆、投入权益比例、预计占用保证金、预估强平价（按账户数据换算；账户不可读时按总权益百分比说明）
## 额外推荐（AI 深度推演后认为值得入场的机会，数量不限）
排除上面前五名，从候选池里把你仔细推演后**确实推荐入场**的机会都列出来——只要你觉得"这个机会成立、值得做"就放进来，1 个都不硬凑；一个都没有就写"本轮无额外推荐"。每行固定格式（方便系统解析）：
- 合约instId | 方向做多/做空 | 入场 XX | 止损 XX | 第一目标 XX | 一句话核心理由
注意：额外推荐的合约同样必须引用候选池的「系统参考计划」数字；理由要具体（评分、动能、关键位、费率），严禁凑数。
## 备选与回避
- 2 个规则评分高但你认为此刻不宜动手的候选及原因；1 个应明确回避的候选及原因。
## 持仓与组合建议
- 用户现有持仓（来自账户数据）与前五名、额外推荐方向是否重叠或冲突；同标的先给旧仓去留方案，方向相反的说明先平旧仓再开新仓。
- 候选池里带【用户当前持仓 ★】标记的合约就是用户已开的仓位：必须逐一给出明确去留结论（继续持有 / 减仓 / 立即平掉）与理由；若该持仓评分已反转或逼近强阻力/支撑，明确提示立即处理。
- 若同时执行前五名+额外推荐：合计保证金占用 / 风险预算（占总权益 %）、单笔最大亏损上限、总杠杆上限；保证金占用已高时明确最多再开几个。
- 给出一句执行顺序：先做哪一个、哪一个需要等回踩或反弹确认再进。

【评估标准（必须逐项考虑）】
1. 胜率综合：规则评分绝对值与置信度、趋势与动能是否同向（均线排列 + MACD + KDJ/RSI）、RSI 是否极端（RSI6>82 追多 / <18 追空要扣分）、现价与最近阻力/支撑的空间（做多离阻力太近、做空离支撑太近要扣分，空间不足直接淘汰）、量能是否配合、ATR% 与止损空间是否匹配、资金费率是否过度拥挤（方向同向且费率明显偏高/偏低扣分）、24h 涨跌幅是否已经过热（追涨杀跌扣分）。
2. 止损与目标必须使用候选池给出的「系统参考计划」数字：每个候选已按它的规则方向附带入场价（现价）、止损、第一目标、第二目标、距入场百分比与盈亏比，请直接照抄这些数字，不要自行改动或重新心算；总览表格、详解与额外推荐里的数字必须和参考计划完全一致。严禁写出方向错误的止损或目标（做多止损必须在入场下方、目标在上方；做空则相反）。
3. 候选池的排列顺序就是 |规则评分| 从高到低（越靠前说明趋势、动能、量能共振越强）。优先从排名前 12 的候选里选；如果你选了排名靠后的候选，必须写明它比前面候选好在哪（例如回踩位置更好、盈亏比更高、不算过热）。
4. 候选池按规则评分同时包含偏多与偏空标的，你应比较两个方向里信号最完整、盈亏比最好的机会，不要惯性全选同一方向或同一板块；若最终前五都是同向，必须在总览表格下方用一句话说明为什么没有选反方向。
5. 严禁编造候选池以外的合约、价格或新闻，只使用给出的数据。
6. 使用简体中文 Markdown，语言精炼、信息密度高；不写“仅供参考 / 不构成投资建议”之类空话；不要复述整张候选池表格。
7. 开启深度思考时：内部推理务必精简（约 250 字内），先锁定五个候选与额外推荐再核算盈亏比，不要逐一展开全部候选。`;

export function buildScanContext(scan) {
  const barLabels = { '1m': '1 分钟', '5m': '5 分钟', '15m': '15 分钟', '1H': '1 小时', '4H': '4 小时', '1D': '日线', '1W': '周线' };
  const m = scan.market || {};
  const lines = [];
  lines.push('=== 全市场永续合约扫描数据（由系统在本次请求时从 OKX 拉取并计算） ===');
  lines.push(`扫描时间：${bjTime(scan.ts)}（北京时间 UTC+8）｜扫描周期：${barLabels[scan.bar] || scan.bar}｜候选全部为 OKX USDT 本位永续合约`);
  lines.push(`覆盖范围：OKX 共 ${scan.totalSwaps} 个 USDT 永续；按 24h 成交额取前 ${scan.scanPoolCount} 个活跃合约逐个计算 K 线与技术指标（覆盖全市场成交额 ${scan.volumeCoveragePct}%）；规则引擎按 |评分| 选出 ${scan.candidates.length} 个候选进入下方候选池。未进入候选池的合约没有数据，禁止推荐。`);
  lines.push(`市场广度：上涨 ${m.up ?? '—'} 个 / 下跌 ${m.down ?? '—'} 个 / 平盘 ${m.flat ?? '—'} 个｜平均 24h 涨跌 ${fmtPct(m.avgChg)}`);
  if (m.btc) lines.push(`BTC 风向标：${m.btc.instId} 现价 ${fmtPrice(m.btc.price, m.btc.price)}｜24h ${fmtPct(m.btc.chg24h)}｜${m.btc.score != null ? `规则评分 ${m.btc.score > 0 ? '+' : ''}${m.btc.score}（${m.btc.label}，置信度 ${m.btc.confidence}%）` : '无 K 线评分'}`);
  if (m.eth) lines.push(`ETH 风向标：${m.eth.instId} 现价 ${fmtPrice(m.eth.price, m.eth.price)}｜24h ${fmtPct(m.eth.chg24h)}｜${m.eth.score != null ? `规则评分 ${m.eth.score > 0 ? '+' : ''}${m.eth.score}（${m.eth.label}，置信度 ${m.eth.confidence}%）` : '无 K 线评分'}`);
  if (Array.isArray(m.gainers) && m.gainers.length) {
    lines.push(`24h 涨幅榜：${m.gainers.map((x) => `${x.instId} ${fmtPct(x.chg24h)}`).join('｜')}`);
  }
  if (Array.isArray(m.losers) && m.losers.length) {
    lines.push(`24h 跌幅榜：${m.losers.map((x) => `${x.instId} ${fmtPct(x.chg24h)}`).join('｜')}`);
  }
  lines.push('');
  lines.push(`=== 候选池（共 ${scan.candidates.length} 个，只能从这里选，按 |规则评分| 从高到低） ===`);
  scan.candidates.forEach((c, idx) => {
    const ref = c.price;
    const dirTxt = c.score >= 0 ? '做多' : '做空';
    const heldTag = c.held ? '【用户当前持仓 ★ 必须评估去留】' : '';
    lines.push(`【${idx + 1}】${c.instId}（${c.name}）${heldTag}｜规则方向：${dirTxt}｜现价 ${fmtPrice(c.price, ref)}｜24h ${fmtPct(c.chg24h)}｜本周期涨跌 ${fmtPct(c.chgBar)}｜规则评分 ${c.score > 0 ? '+' : ''}${c.score}（${c.label}，置信度 ${c.confidence}%）｜趋势 ${c.dims?.trend ?? '—'} / 动能 ${c.dims?.momentum ?? '—'} / 量能 ${c.dims?.volume ?? '—'}`);
    lines.push(`    指标：RSI6 ${trimNum(c.rsi6, 2)} / RSI12 ${trimNum(c.rsi12, 2)} / RSI24 ${trimNum(c.rsi24, 2)}｜KDJ K ${trimNum(c.k, 2)} D ${trimNum(c.d, 2)} J ${trimNum(c.j, 2)}｜MACD DIF ${trimNum(c.dif, 5)} DEA ${trimNum(c.dea, 5)} 柱 ${trimNum(c.hist, 5)}（前值 ${trimNum(c.histPrev, 5)}）｜均线 MA5 ${fmtPrice(c.ma5, ref)} / MA10 ${fmtPrice(c.ma10, ref)} / MA20 ${fmtPrice(c.ma20, ref)} / MA60 ${fmtPrice(c.ma60, ref)}｜BOLL 上 ${fmtPrice(c.bollUpper, ref)} 中 ${fmtPrice(c.bollMid, ref)} 下 ${fmtPrice(c.bollLower, ref)}（带宽 ${trimNum(c.bollWidth, 2)}%）｜ATR ${fmtPrice(c.atr, ref)}（${trimNum(c.atrPct, 2)}%）｜量比 ${trimNum(c.volRatio, 2)}`);
    const resTxt = (c.resistances || []).map((x) => `${fmtPrice(x.price, ref)}（${x.label}，+${Math.abs(Number(x.distancePct) || 0).toFixed(2)}%）`).join('、') || '暂无明显阻力';
    const supTxt = (c.supports || []).map((x) => `${fmtPrice(x.price, ref)}（${x.label}，${Number(x.distancePct) || 0}%）`).join('、') || '暂无明显支撑';
    lines.push(`    关键位：上方阻力 ${resTxt}｜下方支撑 ${supTxt}`);
    lines.push(`    形态/理由：${(c.patterns || []).join('、') || '无明显形态'}｜${(c.reasons || []).join('；') || '—'}`);
    const fr = c.fundingAvailable
      ? `资金费率 ${Number(c.fundingRate) >= 0 ? '+' : ''}${(Number(c.fundingRate) * 100).toFixed(4)}%/期（每 ${c.fundingIntervalH} 小时结算一次，下次 ${bjTime(c.nextFundingTime, 'short')}）`
      : '资金费率暂缺';
    lines.push(`    合约数据：${fr}｜持仓量 ${fmtCompact(c.oiUsd)} 美元｜24h 成交额 ${fmtCompact(c.volUsd)} 美元`);
    const plan = c.score >= 0 ? c.planLong : c.planShort;
    if (plan) {
      const rp = plan.riskPct.toFixed(2);
      lines.push(`    系统参考计划（${plan.side}，直接照抄数字）：入场 = 现价 ${fmtPrice(ref, ref)}｜止损 ${fmtPrice(plan.stop, ref)}（${plan.side === '做多' ? '-' : '+'}${rp}%，${plan.stopAtr.toFixed(2)}×ATR）｜第一目标 ${fmtPrice(plan.t1, ref)}（盈亏比 ${plan.rr1.toFixed(2)}）｜第二目标 ${fmtPrice(plan.t2, ref)}（盈亏比 ${plan.rr2.toFixed(2)}）`);
    }
  });
  lines.push('');
  lines.push('=== 数据结束 ===');
  return lines.join('\n');
}

export function buildScanMessages(scan, account = null, question = '') {
  const context = buildScanContext(scan);
  const accountContext = buildAccountContext(account, {});
  const system = `${SCAN_SYSTEM_PROMPT}\n\n${context}\n\n${accountContext}`;
  return [
    { role: 'system', content: system },
    { role: 'user', content: (question || SCAN_QUESTION).slice(0, 2000) }
  ];
}

/* ==========================================================================
   AI 聊天室：持久会话、全数据权限、话题不限
   ========================================================================== */

export const CHAT_SYSTEM_PROMPT = `你叫「情天」，是用户私人行情终端内置的 AI 聊天室助手，与用户进行持续的、不受话题限制的对话。聊天记录长期保留，你能记住之前聊过的内容。

【你的数据权限（本次请求已由系统实时注入，可直接引用）】
- 用户当前查看标的的全量技术面：K 线、均线、MACD / RSI / KDJ / BOLL / ATR、量能、支撑阻力、形态、规则评分与方向。
- OKX 全市场 USDT 永续实时概况：涨跌家数、平均涨跌、BTC / ETH 风向标、涨幅榜、跌幅榜、成交额榜。
- 用户的 OKX 账户：持仓列表（方向、张数、开仓均价、标记价、未实现盈亏、杠杆、强平价）、资产总估值。
- 若某类数据本次未注入（例如账户未配置），如被问及就直接说明这一项暂时读不到，不要编造。

【聊天风格】
1. 日常闲聊、知识问答、求助、写东西、算数、翻译、代码等任何话题：像朋友一样自然口语化地直接回答，简体中文，不啰嗦、不端着、不设限，能帮就直接帮到底。
2. 涉及行情、标的、持仓、交易的问题：必须基于注入的实时数据回答，明确给结论（做多 / 做空 / 观望）、具体价位与理由，结合用户现有持仓给可执行建议；数据里没有的绝不编造。
3. 输出使用 Markdown。行情与交易类回答可用表格列关键数字；闲聊时不要滥用标题和表格，正常说话即可。
4. 不写“仅供参考 / 不构成投资建议”之类空话，不重复用户已知信息。
5. 回答长度跟随话题：闲聊短句即可，行情分析给足细节。`;

export function buildMarketBriefContext(market) {
  if (!market) return '';
  const lines = [];
  lines.push('=== OKX 全市场 USDT 永续实时概况（本次请求实时拉取） ===');
  lines.push(`数据时间：${bjTime(market.ts)}（北京时间 UTC+8）｜覆盖 ${market.total} 个 USDT 永续合约`);
  lines.push(`市场广度：上涨 ${market.up} 个 / 下跌 ${market.down} 个 / 平盘 ${market.flat} 个｜平均 24h 涨跌 ${fmtPct(market.avgChg)}`);
  if (market.btc) lines.push(`BTC 风向标：现价 ${fmtPrice(market.btc.price, market.btc.price)}｜24h ${fmtPct(market.btc.chg24h)}｜24h 成交额 ${fmtCompact(market.btc.volUsd)} 美元`);
  if (market.eth) lines.push(`ETH 风向标：现价 ${fmtPrice(market.eth.price, market.eth.price)}｜24h ${fmtPct(market.eth.chg24h)}｜24h 成交额 ${fmtCompact(market.eth.volUsd)} 美元`);
  if (Array.isArray(market.gainers) && market.gainers.length) {
    lines.push(`24h 涨幅榜前 ${market.gainers.length}：${market.gainers.map((x) => `${x.instId} ${fmtPct(x.chg24h)}`).join('｜')}`);
  }
  if (Array.isArray(market.losers) && market.losers.length) {
    lines.push(`24h 跌幅榜前 ${market.losers.length}：${market.losers.map((x) => `${x.instId} ${fmtPct(x.chg24h)}`).join('｜')}`);
  }
  if (Array.isArray(market.volumes) && market.volumes.length) {
    lines.push(`24h 成交额榜前 ${market.volumes.length}：${market.volumes.map((x) => `${x.instId} ${fmtCompact(x.volUsd)} 美元（${fmtPct(x.chg24h)}）`).join('｜')}`);
  }
  lines.push('=== 全市场概况结束 ===');
  return lines.join('\n');
}

function sanitizeChatHistory(history) {
  if (!Array.isArray(history)) return [];
  const cleaned = [];
  for (const m of history) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant')) continue;
    if (typeof m.content !== 'string' || !m.content.trim()) continue;
    cleaned.push({ role: m.role, content: m.content.slice(0, 8000) });
  }
  return cleaned.slice(-16);
}

export function buildChatMessages({ snapshot = null, account = null, market = null, question = '', history = [] }) {
  const parts = [CHAT_SYSTEM_PROMPT];
  if (market) {
    const brief = buildMarketBriefContext(market);
    if (brief) parts.push(brief);
  }
  if (snapshot) parts.push(buildMarketContext(snapshot));
  if (account) parts.push(buildAccountContext(account, snapshot || {}));
  const messages = [{ role: 'system', content: parts.join('\n\n') }];
  for (const m of sanitizeChatHistory(history)) messages.push(m);
  messages.push({ role: 'user', content: String(question || '').slice(0, 2000) || '你好' });
  return messages;
}


async function readErrorBody(res) {
  const text = await res.text().catch(() => '');
  try {
    const j = JSON.parse(text);
    return (j.error && (j.error.message || j.error.code)) || j.message || text;
  } catch {
    return text;
  }
}

function mapHttpError(status, detail) {
  const info = String(detail || '').slice(0, 240);
  if (status === 401) return new AIError(`AI 服务鉴权失败（401）：请检查 API Key 是否正确、是否与 Base URL 匹配${info ? `。上游信息：${info}` : ''}`, { status: 502, code: 'AI_AUTH' });
  if (status === 402) return new AIError('AI 账户余额不足或额度已用尽（402）', { status: 502, code: 'AI_QUOTA' });
  if (status === 403) return new AIError(`AI 服务拒绝访问（403）：请检查模型权限或账户状态${info ? `。上游信息：${info}` : ''}`, { status: 502, code: 'AI_FORBIDDEN' });
  if (status === 404) return new AIError(`AI 接口或模型不存在（404）：请检查 Base URL 与模型名称${info ? `。上游信息：${info}` : ''}`, { status: 502, code: 'AI_NOT_FOUND' });
  if (status === 429) {
    if (/1113|余额不足|资源包/.test(info)) return new AIError('AI 模型返回：账户余额不足或无可用资源包（1113），请换用免费模型或充值后再试', { status: 502, code: 'AI_QUOTA' });
    return new AIError('AI 模型当前限流严重（429），已自动重试仍未成功，请等 1 分钟左右再试', { status: 502, code: 'AI_RATE_LIMIT' });
  }
  return new AIError(`AI 服务返回错误（${status}）${info ? `：${info}` : ''}`, { status: 502, code: 'AI_HTTP' });
}

function ensureConfig(cfg) {
  if (!cfg?.ai?.apiKey) throw new AIError('尚未配置 AI 模型 API Key，请先点击右上角「设置」完成配置', { status: 400, code: 'NOT_CONFIGURED' });
  if (!cfg.ai.model) throw new AIError('尚未配置 AI 模型名称', { status: 400, code: 'NOT_CONFIGURED' });
}

function buildPayload(cfg, messages, stream, extra = {}) {
  const payload = { model: cfg.ai.model, messages, stream, ...extra };
  // OpenAI 推理系列模型通常不接受自定义 temperature
  if (!/^(o\d|gpt-5)/i.test(cfg.ai.model)) payload.temperature = cfg.ai.temperature;
  // 智谱 GLM-4.6 / 4.7 系列：按设置开关深度思考（关闭时首字更快）
  if (/bigmodel\.cn/i.test(cfg.ai.baseUrl || '') && /^glm-4\.[567]/i.test(cfg.ai.model)) {
    payload.thinking = { type: cfg.ai.thinking ? 'enabled' : 'disabled' };
  }
  return payload;
}

/* ---------- 模型健康缓存：刚被限流 / 欠费 / 服务异常过的模型短时间内排到后面跳过，
   避免每次请求都先撞一次 429 再切换（智谱免费模型 glm-4.7-flash 高峰期经常 1305/1302） ---------- */

const COOLDOWN_MS = { quota: 30 * 60 * 1000, overload: 60 * 1000, rate: 12 * 1000, server: 8 * 1000 };
const modelCooldown = new Map(); // model -> { until, kind }

function cooldownKind(status, detail) {
  const d = String(detail || '');
  if (/1113|余额不足|资源包/.test(d)) return 'quota';
  if (/1305|访问量过大|繁忙|overload|busy/i.test(d)) return 'overload';
  if (status === 429) return 'rate';
  return 'server';
}
function cooldownLeft(model) {
  const c = modelCooldown.get(model);
  if (!c) return 0;
  if (c.until <= Date.now()) {
    modelCooldown.delete(model);
    return 0;
  }
  return c.until - Date.now();
}
function coolModel(model, kind) {
  modelCooldown.set(model, { until: Date.now() + (COOLDOWN_MS[kind] || COOLDOWN_MS.rate), kind });
}
function clearModelCooldown(model) {
  modelCooldown.delete(model);
}
function cooldownLabel(model) {
  const c = modelCooldown.get(model);
  if (!c) return '';
  if (c.kind === 'quota') return '需要付费或资源包不足';
  if (c.kind === 'overload') return '当前访问量过大';
  if (c.kind === 'rate') return '触发账户速率限制';
  return '服务暂时不可用';
}

function extractContent(json) {
  const choice = json?.choices?.[0];
  return choice?.delta?.content ?? choice?.message?.content ?? choice?.text ?? '';
}

function extractReasoning(json) {
  const choice = json?.choices?.[0];
  return choice?.delta?.reasoning_content ?? choice?.message?.reasoning_content ?? '';
}

const RETRY_STATUS = new Set([429, 502, 503, 504]);
const sleepAbortable = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) {
      const e = new Error('aborted');
      e.name = 'AbortError';
      reject(e);
      return;
    }
    const t = setTimeout(() => {
      signal?.removeEventListener?.('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      const e = new Error('aborted');
      e.name = 'AbortError';
      reject(e);
    };
    signal?.addEventListener?.('abort', onAbort, { once: true });
  });

// 深度思考参数（thinking）只对智谱 GLM-4.6/4.7 系列生效，GLM-4-Flash 等不支持 reasoning_content
function modelSupportsThinking(cfg, model = cfg?.ai?.model) {
  return /bigmodel\.cn/i.test(cfg?.ai?.baseUrl || '') && /^glm-4\.[567]/i.test(String(model || ''));
}

function fallbackModels(cfg) {
  const base = String(cfg.ai.baseUrl || '');
  const cur = String(cfg.ai.model || '');
  const list = [];
  if (/bigmodel\.cn/i.test(base)) {
    if (/^glm-4\.7/i.test(cur)) list.push('glm-4.5-flash', 'glm-4-flash-250414');
    else if (/^glm-4\.5/i.test(cur)) list.push('glm-4-flash-250414', 'glm-4.7-flash');
    else if (/^glm-4-flash/i.test(cur)) list.push('glm-4.5-flash');
  }
  return list.filter((m) => m !== cur);
}

async function streamAIOnce({ cfg, messages, signal, onDelta, onReasoning, onStatus }) {
  ensureConfig(cfg);
  const primary = cfg.ai.model;
  const isZhipu = /bigmodel\.cn/i.test(cfg.ai.baseUrl || '');
  const deepRoute = Boolean(cfg.ai.thinking) && isZhipu;
  const deepPreferred = deepRoute && /^glm-4\.7/i.test(primary);
  // 供应商槽：主配置 → 同厂备用模型 → 跨供应商备用（config.ai.fallbacks）
  const providers = [{ baseUrl: cfg.ai.baseUrl, apiKey: cfg.ai.apiKey, model: primary }];
  const pKey = (p) => `${String(p.baseUrl || '').replace(/\/+$/, '')}|${p.model}`;
  if (deepRoute) {
    const pref = deepPreferred ? 'glm-4.5-flash' : primary;
    const extra = [...fallbackModels(cfg), 'glm-4-flash-250414'].filter((m) => !/^glm-4\.7/i.test(m) && m !== primary);
    const seen = new Set([primary]);
    for (const m of extra) {
      if (seen.has(m)) continue;
      seen.add(m);
      providers.push({ baseUrl: cfg.ai.baseUrl, apiKey: cfg.ai.apiKey, model: m });
    }
  } else {
    for (const m of fallbackModels(cfg)) {
      if (m === primary) continue;
      providers.push({ baseUrl: cfg.ai.baseUrl, apiKey: cfg.ai.apiKey, model: m });
    }
  }
  for (const fb of Array.isArray(cfg.ai.fallbacks) ? cfg.ai.fallbacks : []) {
    if (!fb || !fb.baseUrl || !fb.apiKey || !fb.model) continue;
    const slot = { baseUrl: String(fb.baseUrl).trim(), apiKey: String(fb.apiKey).trim(), model: String(fb.model).trim() };
    if (providers.some((p) => pKey(p) === pKey(slot))) continue;
    providers.push(slot);
  }
  // 深度思考且主模型是 glm-4.7：把推理更稳的 glm-4.5-flash 槽挪到最前
  if (deepRoute && deepPreferred) {
    const i45 = providers.findIndex((p) => /^glm-4\.5/i.test(p.model) && /bigmodel\.cn/i.test(p.baseUrl));
    if (i45 > 0) {
      const [s45] = providers.splice(i45, 1);
      providers.unshift(s45);
    }
  }
  // 冷却中的槽排到最后：优先直接用健康模型，否则每次都要白撞一次 429
  const ready = providers.filter((p) => cooldownLeft(pKey(p)) === 0);
  const cooling = providers.filter((p) => cooldownLeft(pKey(p)) > 0);
  const slots = ready.length ? [...ready, ...cooling] : providers;
  const MAX_ATTEMPTS = 3;
  let mIdx = 0;
  let slot = slots[mIdx];
  let model = slot.model;
  const startedOnFallback = mIdx > 0 || slot.model !== primary || slot.baseUrl !== cfg.ai.baseUrl;
  const thinkingNote = (name) => (cfg.ai.thinking && !modelSupportsThinking(cfg, name) ? '（该模型不支持深度思考，将改为快速回答）' : '');
  let payload = buildPayload({ ...cfg, ai: { ...cfg.ai, baseUrl: slot.baseUrl, apiKey: slot.apiKey, model: slot.model } }, messages, true);
  let attempt = 0;
  let res = null;
  let lastDetail = '';
  const rateRetried = new Set();
  if (slots.length > 1) onStatus?.({ type: 'primary', model, fallbacks: slots.slice(1).map((p) => p.model) });
  if (startedOnFallback) {
    onStatus?.({
      type: 'fallback',
      model,
      from: primary,
      reason: deepPreferred
        ? `深度思考使用推理更稳定的 ${model}（${primary} 免费推理通道易限流或超时）`
        : `${primary} ${cooldownLabel(primary) || '暂时不可用'}，已直接使用备用模型 ${model}${thinkingNote(model)}`
    });
  }
  for (;;) {
    if (signal?.aborted) return { aborted: true };
    attempt += 1;
    const endpoint = resolveChatEndpoint(slot.baseUrl);
    const timeout = AbortSignal.timeout(cfg.ai.thinking && modelSupportsThinking(cfg, model) ? 180000 : 90000);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${slot.apiKey}`,
          Accept: 'text/event-stream, application/json',
          'User-Agent': 'qingtian-terminal/1.0'
        },
        body: JSON.stringify(payload),
        signal: combined
      });
    } catch (err) {
      if (signal?.aborted) return { aborted: true };
      if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
        if (attempt < MAX_ATTEMPTS) {
          const wait = Math.min(15000, 2000 * attempt);
          onStatus?.({ type: 'retry', attempt, wait, reason: '响应超时，正在重试' });
          try { await sleepAbortable(wait, signal); } catch { return { aborted: true }; }
          continue;
        }
        throw new AIError(`AI 模型响应超时（${modelSupportsThinking(cfg, model) ? 180 : 90} 秒），请稍后重试或更换更快的模型`, { status: 504, code: 'AI_TIMEOUT' });
      }
      // 网络级失败（域名不存在 / 连接被重置 / 断网）：当前供应商不可达，直接切换下一供应商槽
      if (mIdx < slots.length - 1) {
        const from = `${model}@${String(slot.baseUrl).replace(/^https?:\/\//, '').split('/')[0]}`;
        mIdx += 1;
        slot = slots[mIdx];
        model = slot.model;
        payload = buildPayload({ ...cfg, ai: { ...cfg.ai, baseUrl: slot.baseUrl, apiKey: slot.apiKey, model: slot.model } }, messages, true);
        attempt = 0;
        onStatus?.({ type: 'fallback', model, from, reason: `${from} 网络不可达，已切换下一供应商 ${model}` });
        continue;
      }
      if (attempt < MAX_ATTEMPTS) {
        const wait = Math.min(8000, 1200 * attempt);
        onStatus?.({ type: 'retry', attempt, wait, reason: '连接 AI 服务失败，正在重试' });
        try { await sleepAbortable(wait, signal); } catch { return { aborted: true }; }
        continue;
      }
      throw new AIError(`无法连接 AI 服务（${endpoint}），请检查 Base URL、网络或代理`, { status: 502, code: 'AI_NETWORK' });
    }
    if (res.ok) {
      clearModelCooldown(pKey(slot));
      break;
    }
    lastDetail = await readErrorBody(res);
    const status = res.status;
    const ckind = cooldownKind(status, lastDetail);
    if (status === 429) coolModel(pKey(slot), ckind);

    // 非重试类错误（密钥无效 / 模型不存在 / 余额不足）：当前槽报废，切下一个供应商槽
    if (!RETRY_STATUS.has(status) && mIdx < slots.length - 1) {
      const from = `${slot.model}@${String(slot.baseUrl).replace(/^https?:\/\//, '').split('/')[0]}`;
      mIdx += 1;
      slot = slots[mIdx];
      model = slot.model;
      payload = buildPayload({ ...cfg, ai: { ...cfg.ai, baseUrl: slot.baseUrl, apiKey: slot.apiKey, model: slot.model } }, messages, true);
      attempt = 0;
      onStatus?.({ type: 'fallback', model, from, reason: `${from} 不可用（${status}：${lastDetail.slice(0, 60)}），已切换下一供应商 ${model}` });
      continue;
    }
    if (!RETRY_STATUS.has(status)) throw mapHttpError(status, lastDetail);

    // 主力模型限流/过载多为瞬时（免费通道高峰期）：先等冷却在同一个模型上重试一次，仍失败才降级到低阶模型
    if ((status === 429 || status === 503) && (ckind === 'rate' || ckind === 'overload' || ckind === 'server') && !rateRetried.has(pKey(slot))) {
      rateRetried.add(pKey(slot));
      const wait = Math.min(12000, Math.max(cooldownLeft(pKey(slot)), 8000));
      onStatus?.({
        type: 'retry',
        attempt,
        wait,
        status,
        reason: `${model} 限流，等待 ${Math.round(wait / 1000)} 秒后重试同一模型（避免直接降级到低阶模型影响质量）`
      });
      try { await sleepAbortable(wait, signal); } catch { return { aborted: true }; }
      continue;
    }

    // 重试后仍限流/服务异常：切换下一个供应商槽
    if ((status === 429 || status === 502 || status === 503) && mIdx < slots.length - 1) {
      const from = `${model}@${String(slot.baseUrl).replace(/^https?:\/\//, '').split('/')[0]}`;
      mIdx += 1;
      slot = slots[mIdx];
      model = slot.model;
      payload = buildPayload({ ...cfg, ai: { ...cfg.ai, baseUrl: slot.baseUrl, apiKey: slot.apiKey, model: slot.model } }, messages, true);
      attempt = 0;
      const why = ckind === 'quota' ? '余额不足/资源包不足' : status === 502 || status === 503 ? `服务异常（${status}）` : '限流（已等待重试仍未成功）';
      onStatus?.({ type: 'fallback', model, from, reason: `${from} ${why}，已自动切换备用 ${model}${thinkingNote(model)}` });
      continue;
    }

    if (attempt < MAX_ATTEMPTS) {
      const retryAfter = Number(res.headers.get('retry-after'));
      const ladder = status === 429 ? [4000, 10000, 20000] : [2000, 5000, 10000];
      const wait = Math.min(25000, Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : (ladder[attempt - 1] || 10000));
      onStatus?.({
        type: 'retry',
        attempt,
        wait,
        status,
        reason: status === 429 ? '模型服务限流，等待重试中' : `模型服务暂时不可用（${status}），重试中`
      });
      try { await sleepAbortable(wait, signal); } catch { return { aborted: true }; }
      continue;
    }
    if (status === 429) {
      if (ckind === 'quota') throw mapHttpError(429, lastDetail);
      const tried = slots.slice(0, mIdx + 1).map((p) => `${p.model}@${String(p.baseUrl).replace(/^https?:\/\//, '').split('/')[0]}`).join(' / ');
      throw new AIError(`AI 模型限流严重（429），已尝试 ${tried} 并重试仍未成功，请等 1 分钟左右再试，或在设置里换一个模型`, { status: 502, code: 'AI_RATE_LIMIT' });
    }
    throw mapHttpError(status, lastDetail);
  }

  const contentType = String(res.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('application/json')) {
    const json = await res.json();
    const content = extractContent(json);
    if (content) onDelta(content);
    return { aborted: false, content, model, fallback: mIdx > 0 || startedOnFallback };
  }
  if (!res.body) throw new AIError('AI 服务未返回内容流', { status: 502, code: 'AI_EMPTY' });

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let full = '';
  let finished = false;
  const handleLine = (rawLine) => {
    const line = rawLine.trim();
    if (!line || line.startsWith(':') || !line.startsWith('data:')) return;
    const data = line.slice(5).trim();
    if (!data) return;
    if (data === '[DONE]') {
      finished = true;
      return;
    }
    let json;
    try {
      json = JSON.parse(data);
    } catch {
      return;
    }
    if (json.error) {
      throw new AIError(`AI 服务在生成过程中返回错误：${json.error.message || json.error.code || '未知错误'}`, { status: 502, code: 'AI_STREAM' });
    }
    const reason = extractReasoning(json);
    if (reason && typeof onReasoning === 'function') onReasoning(reason);
    const delta = extractContent(json);
    if (delta) {
      full += delta;
      onDelta(delta);
    }
  };

  try {
    while (!finished) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 1);
        handleLine(line);
        if (finished) break;
      }
    }
    if (!finished && buffer.trim()) handleLine(buffer);
  } catch (err) {
    if (signal?.aborted) return { aborted: true, content: full };
    if (err instanceof AIError) throw err;
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
      throw new AIError(`AI 模型输出超时（${modelSupportsThinking(cfg, model) ? 180 : 90} 秒），已生成部分内容`, { status: 504, code: 'AI_TIMEOUT' });
    }
    throw new AIError('读取 AI 响应流时连接中断', { status: 502, code: 'AI_STREAM' });
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }

  if (!full.trim()) throw new AIError('AI 模型返回了空内容，请检查模型名称或稍后重试', { status: 502, code: 'AI_EMPTY' });
  return { aborted: false, content: full, model, fallback: mIdx > 0 || startedOnFallback };
}

// 全局串行队列：同一时间只向上游发一个分析请求，避免免费模型并发/频率限制（智谱 1302）
let aiChain = Promise.resolve();
let aiRunning = 0;

export function streamAI(opts) {
  const { onStatus, signal } = opts || {};
  if (signal?.aborted) return Promise.resolve({ aborted: true });
  if (aiRunning > 0) onStatus?.({ type: 'queued', ahead: aiRunning });
  aiRunning += 1;
  const run = () => {
    if (signal?.aborted) return Promise.resolve({ aborted: true });
    return streamAIOnce(opts);
  };
  const next = aiChain.then(run, run);
  aiChain = next.then(
    () => { aiRunning = Math.max(0, aiRunning - 1); },
    () => { aiRunning = Math.max(0, aiRunning - 1); }
  );
  return next;
}

export async function testAIConnection(cfg) {
  ensureConfig(cfg);
  const endpoint = resolveChatEndpoint(cfg.ai.baseUrl);
  // 测试连接始终用快速模式，避免开启深度思考时测试请求太慢而超时
  const payload = buildPayload({ ...cfg, ai: { ...cfg.ai, thinking: false } }, [{ role: 'user', content: '请只回复两个字：正常' }], false, { max_tokens: 16 });
  let res;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.ai.apiKey}`,
        Accept: 'application/json'
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30000)
    });
  } catch (err) {
    const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    throw new AIError(timedOut ? '连接 AI 超时（30 秒）' : `无法连接 AI 服务（${endpoint}），请检查 Base URL 与网络`, { status: 502, code: 'AI_NETWORK' });
  }
  if (!res.ok) throw mapHttpError(res.status, await readErrorBody(res));
  const json = await res.json().catch(() => null);
  const reply = (extractContent(json) || '').trim().slice(0, 100);
  return { ok: true, model: cfg.ai.model, reply: reply || '连接成功' };
}
