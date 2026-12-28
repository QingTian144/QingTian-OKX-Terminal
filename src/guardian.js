/* ==========================================================================
   持仓守护机器人：持续盯「自动开单」产生的仓位，形势不对自动平仓跑路
   - 每 75 秒一轮：读取 data/auto-trades.json 里的活跃仓位 → 拉当前 1H 技术面
     ① 评分反转（做多仓位评分跌到 -25 以下 / 做空仓位评分涨到 +25 以上）→ 平仓
     ② 价格突破 AI 计划的止损价仍在仓（兜底：OKX 附加单失效时）→ 平仓
     ③ 杠杆后浮亏超过 -12% 且评分反向 → 平仓
   - 每 15 分钟：把持仓合约的实时技术面 + 账户交给 AI 复查，结论【立即平仓】则执行
   - 每次全市场扫描也会把已持仓合约强制纳入候选池（在 scanSwapMarket 合并）
   ========================================================================== */
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, isOkxConfigured, ROOT_DIR } from './config.js';
import { okxPrivatePost, OkxError } from './okx.js';

const DATA_DIR = path.join(ROOT_DIR, 'data');
const TRADES_FILE = path.join(DATA_DIR, 'auto-trades.json');
const LOG_FILE = path.join(DATA_DIR, 'guardian-log.json');

const TICK_MS = 75 * 1000;
const AI_RECHECK_EVERY_TICKS = 12; // 75s × 12 ≈ 15 分钟
const REVERSE_SCORE = 25;          // 评分反转阈值
const DEEP_LOSS_RATIO = -0.12;     // 杠杆后浮亏兜底

const GUARDIAN_QUESTION_TMPL = (instId, side, entry, stop, t1, upl) => `你是「情天」终端的持仓守护机器人。请检查下面这笔真实持仓并给出决策：
- 合约：${instId}｜方向：${side === 'long' ? '做多' : '做空'}｜开仓均价约 ${entry}｜计划止损 ${stop}｜计划第一目标 ${t1}｜当前浮盈亏比例 ${upl}
注意：上方系统上下文里有该合约的实时技术面（K 线、均线、MACD / RSI / KDJ、支撑阻力、规则评分）与我账户的全部持仓。
回答最开头必须是且只能单独一行是下面两个结论之一：
【持有】
【立即平仓】
结论之后用 2-3 行写依据。判断规则：趋势结构破坏、动能明显反转（MACD 柱反向放大 / KDJ 死叉或金叉完成）、评分与持仓方向相反、价格逼近强阻力/支撑失去空间、浮亏扩大且反向信号增强 → 【立即平仓】；技术面仍与持仓方向一致、位置健康 → 【持有】。禁止空话。`;

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, data) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data, null, 2));
    return true;
  } catch {
    return false;
  }
}

export function readAutoTrades() {
  const arr = readJson(TRADES_FILE, []);
  return Array.isArray(arr) ? arr : [];
}

export function appendAutoTrade(trade) {
  const arr = readAutoTrades();
  arr.push(trade);
  if (arr.length > 200) arr.splice(0, arr.length - 200);
  return writeJson(TRADES_FILE, arr);
}

export function readGuardianLog() {
  const arr = readJson(LOG_FILE, []);
  return Array.isArray(arr) ? arr : [];
}

function appendLog(entry) {
  const arr = readGuardianLog();
  arr.push({ ts: Date.now(), ...entry });
  if (arr.length > 120) arr.splice(0, arr.length - 120);
  writeJson(LOG_FILE, arr);
}

export function createGuardian({ fetchSnapshot, fetchAccountState, buildMessages, streamAI }) {
  let timer = null;
  let tickCount = 0;
  let running = false;
  let busy = false;
  let lastTickAt = 0;
  let lastResult = null;
  let flaggedNow = [];
  let disposed = false;

  async function closePosition(cfg, pos, reason) {
    const body = {
      instId: pos.instId,
      mgnMode: pos.mgnMode === 'isolated' ? 'isolated' : 'cross',
      autoCxl: 'false'
    };
    if (pos.posSide && pos.posSide !== 'net') body.posSide = pos.posSide;
    const r = await okxPrivatePost('/api/v5/trade/close-position', body, cfg);
    const first = Array.isArray(r) ? r[0] : r;
    if (!first || first.sCode !== '0') {
      throw new Error(first?.sMsg || `OKX 拒绝平仓（代码 ${first?.sCode || '—'}）`);
    }
    return first.ordId;
  }

  async function guardOne(trade, pos, cfg, account, trigger, aiText) {
    const reason = trigger.reason;
    let ordId = null;
    try {
      ordId = await closePosition(cfg, pos, reason);
      trade.status = 'closed';
      trade.closedTs = Date.now();
      trade.closeReason = reason;
      if (aiText) trade.closeAiNote = aiText.slice(0, 300);
      appendLog({
        level: 'warn',
        instId: pos.instId,
        action: 'CLOSED',
        side: trade.side,
        reason,
        detail: `守护机器人已市价平仓（close-position 订单 ${ordId}）${aiText ? `｜AI 复查：${aiText.slice(0, 120)}` : ''}`
      });
      return { closed: true, ordId };
    } catch (err) {
      appendLog({
        level: 'error',
        instId: pos.instId,
        action: 'CLOSE_FAIL',
        side: trade.side,
        reason,
        detail: `自动平仓失败：${err?.message || '未知错误'}（仓位仍在，下轮重试）`
      });
      return { closed: false, error: err?.message };
    }
  }

  async function tick() {
    if (busy) return;
    busy = true;
    const summary = { tick: tickCount, checked: 0, closed: 0, held: 0, errors: 0, aiChecked: 0 };
    try {
      const cfg = loadConfig();
      if (!isOkxConfigured(cfg)) {
        lastResult = { ...summary, note: '未配置 OKX，守护待命' };
        return;
      }
      const active = readAutoTrades().filter((t) => t.status === 'open' && t.instId && t.side);
      const account = await fetchAccountState(cfg).catch(() => null);
      if (!account?.positions?.length) {
        // 持仓都空了：把还挂着 open 的记录标记为已离场
        const trades = readAutoTrades();
        let changed = false;
        for (const t of trades) {
          if (t.status === 'open') {
            t.status = 'closed';
            t.closedTs = Date.now();
            t.closeReason = '仓位已不存在（止盈 / 止损触发或手动平仓）';
            appendLog({ level: 'info', instId: t.instId, action: 'GONE', side: t.side, reason: t.closeReason, detail: '守护检测到仓位已离场，自动关闭跟踪' });
            changed = true;
          }
        }
        if (changed) writeJson(TRADES_FILE, trades);
        flaggedNow = [];
        lastResult = { ...summary, note: '当前无持仓' };
        return;
      }

      const doAiRecheck = tickCount % AI_RECHECK_EVERY_TICKS === AI_RECHECK_EVERY_TICKS - 1;
      const trades = readAutoTrades();
      const flagged = [];
      // 遍历全部持仓：机器人开的 → 完整自动平仓规则；手动开的 → 风险告警（不代平，由用户一键处理）
      for (const pos of account.positions) {
        summary.checked++;
        const botTrade = trades.find((x) => x.status === 'open' && x.instId === pos.instId);
        const isBot = Boolean(botTrade);
        const t = isBot
          ? { instId: botTrade.instId, side: botTrade.side, entry: botTrade.entry, stop: botTrade.stop, t1: botTrade.t1 }
          : { instId: pos.instId, side: pos.side === 'short' ? 'short' : 'long', entry: pos.avgPx, stop: 0, t1: 0 };

        let snapshot = null;
        try {
          snapshot = await fetchSnapshot(t.instId, '1H', 200);
        } catch (err) {
          summary.errors++;
          continue;
        }
        const score = snapshot.analytics?.summary?.score || 0;
        const last = snapshot.ticker?.last || pos.last || 0;
        const uplRatio = pos.uplRatio || 0;

        let trigger = null;
        if (t.side === 'long' && score <= -REVERSE_SCORE) trigger = { reason: `规则评分反转为空头（当前 ${score}，阈值 -${REVERSE_SCORE}），趋势与持仓方向相反`, kind: 'REVERSE' };
        else if (t.side === 'short' && score >= REVERSE_SCORE) trigger = { reason: `规则评分反转为多头（当前 +${score}，阈值 +${REVERSE_SCORE}），趋势与持仓方向相反`, kind: 'REVERSE' };
        else if (isBot && t.side === 'long' && last > 0 && t.stop > 0 && last <= t.stop) trigger = { reason: `价格 ${last} 已跌破计划止损 ${t.stop} 但仓位仍在（OKX 止损单兜底）`, kind: 'STOP_BREACH' };
        else if (isBot && t.side === 'short' && last > 0 && t.stop > 0 && last >= t.stop) trigger = { reason: `价格 ${last} 已涨破计划止损 ${t.stop} 但仓位仍在（OKX 止损单兜底）`, kind: 'STOP_BREACH' };
        else if (uplRatio <= DEEP_LOSS_RATIO && ((t.side === 'long' && score < 0) || (t.side === 'short' && score > 0))) trigger = { reason: `浮亏 ${(uplRatio * 100).toFixed(1)}% 超过兜底线且评分反向（${score}）`, kind: 'DEEP_LOSS' };

        if (trigger) {
          if (isBot) {
            const r = await guardOne(botTrade, pos, cfg, account, trigger, null);
            if (r.closed) summary.closed++;
            else summary.errors++;
          } else {
            // 手动仓：评分反转属实质风险，升级告警（不代平，用户一键平仓）
            appendLog({ level: 'warn', instId: pos.instId, action: 'MANUAL_RISK', side: t.side, reason: `手动仓${trigger.reason}`, detail: `评分 ${score}｜浮盈亏比例 ${(uplRatio * 100).toFixed(1)}%｜建议立即在账户页一键平仓` });
            flagged.push({ instId: pos.instId, side: t.side, uplRatio, score, kind: trigger.kind, level: 'warn' });
            summary.held++;
          }
          continue;
        }
        summary.held++;

        // 手动仓深亏但方向未反转：提示关注（趋势未坏时不代平）
        if (!isBot && uplRatio <= DEEP_LOSS_RATIO) {
          appendLog({ level: 'info', instId: pos.instId, action: 'MANUAL_WATCH', side: t.side, reason: `手动仓浮盈亏比例 ${(uplRatio * 100).toFixed(1)}%（超过 -12% 兜底线），但评分 ${score} 与持仓方向一致，暂不触发`, detail: '趋势未坏；注意该仓当前没有自动止损，可在账户页减仓或补挂止损' });
          flagged.push({ instId: pos.instId, side: t.side, uplRatio, score, kind: 'DEEP_LOSS_WATCH', level: 'info' });
        }

        if (isBot && doAiRecheck) {
          summary.aiChecked++;
          try {
            const q = GUARDIAN_QUESTION_TMPL(t.instId, t.side, t.entry, t.stop, t.t1, `${(uplRatio * 100).toFixed(2)}%`);
            const messages = buildMessages(snapshot, q, [], account);
            let text = '';
            const signal = AbortSignal.timeout(90000);
            await streamAI({
              cfg,
              messages,
              signal,
              onDelta: (d) => { text += d || ''; },
              onReasoning: () => {},
              onStatus: () => {}
            });
            const head = text.slice(0, 60);
            if (head.includes('立即平仓')) {
              const r = await guardOne(botTrade, pos, cfg, account, { reason: `AI 复查判定立即平仓：${text.slice(0, 150)}`, kind: 'AI_RECHECK' }, text);
              if (r.closed) summary.closed++;
              else summary.errors++;
              summary.held--;
              continue;
            }
            appendLog({ level: 'info', instId: t.instId, action: 'AI_HOLD', side: t.side, reason: `AI 复查：持有｜评分 ${score}｜浮盈亏比例 ${(uplRatio * 100).toFixed(1)}%`, detail: text.slice(0, 200) });
          } catch (err) {
            appendLog({ level: 'info', instId: t.instId, action: 'AI_SKIP', side: t.side, reason: 'AI 复查本次失败', detail: err?.message || '' });
          }
        }
      }
      flaggedNow = flagged;
      writeJson(TRADES_FILE, trades);
      lastResult = { ...summary, note: '守护完成' };
    } catch (err) {
      summary.errors++;
      lastResult = { ...summary, note: err?.message || '守护异常' };
      appendLog({ level: 'error', instId: '', action: 'TICK_ERROR', side: '', reason: '守护轮询异常', detail: err?.message || '' });
    } finally {
      busy = false;
      lastTickAt = Date.now();
    }
  }

  return {
    start() {
      if (timer || disposed) return;
      timer = setInterval(() => {
        tickCount++;
        tick().catch(() => {});
      }, TICK_MS);
      setTimeout(() => {
        tickCount++;
        tick().catch(() => {});
      }, 20 * 1000);
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
    dispose() {
      disposed = true;
      this.stop();
    },
    status() {
      const cfg = loadConfig();
      const active = readAutoTrades().filter((t) => t.status === 'open');
      return {
        running: Boolean(timer),
        tickCount,
        lastTickAt,
        lastResult,
        activeCount: active.length,
        active: active.map((t) => ({ instId: t.instId, side: t.side, entry: t.entry, stop: t.stop, t1: t.t1, openedTs: t.ts, marginPct: t.marginPct, leverage: t.leverage })),
        flagged: flaggedNow || [],
        recentLog: readGuardianLog().slice(-14).reverse(),
        demo: Boolean(cfg?.okx?.demo)
      };
    }
  };
}
