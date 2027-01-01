/* ==========================================================================
   预测学习档案：记录每次实时研判 → 价格验证后结算对错 → 把战绩注入后续分析
   让模型拥有"外挂记忆"：它知道自己过去判对了几次、错在哪里，下次分析时自我校准。
   ========================================================================== */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT_DIR } from './config.js';
import { okxPublicGet } from './okx.js';

const DATA_DIR = path.join(ROOT_DIR, 'data');
const OPEN_FILE = path.join(DATA_DIR, 'predictions.json');
const HIST_FILE = path.join(DATA_DIR, 'prediction-history.json');
const LESSONS_FILE = path.join(DATA_DIR, 'ai-lessons.json');

const SETTLE_DELAY_MIN = 10;      // 分析后至少 10 分钟才开始判定（给走势发展的时间）
const SETTLE_WINDOW_H = 24;       // 24 小时内没走出结果就作废
const WIN_RATIO = 1.5;            // 价格朝方向移动 1.5×ATR（或至少 2%）判"对"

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
  } catch { /* ignore */ }
}

export function recordPrediction(p) {
  const arr = readJson(OPEN_FILE, []);
  arr.push({
    id: `P-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    ts: Date.now(),
    status: 'open',
    ...p
  });
  if (arr.length > 40) arr.splice(0, arr.length - 40);
  writeJson(OPEN_FILE, arr);
}

// 胜率统计与最近战绩摘要（注入 system prompt）
export function readPredictionStats() {
  const hist = readJson(HIST_FILE, []);
  const settled = hist.filter((h) => h.result === 'win' || h.result === 'lose');
  const win = settled.filter((h) => h.result === 'win').length;
  const lose = settled.length - win;
  if (!settled.length) return null;
  const recent = settled.slice(-6).reverse().map((h) => {
    const d = new Date(h.ts);
    const mm = `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const move = h.movePct != null ? `${h.movePct > 0 ? '+' : ''}${h.movePct.toFixed(1)}%` : '—';
    return `${mm} ${h.instId} 判${h.dir}（置信度 ${h.conf ?? '—'}%）→ ${h.result === 'win' ? '对了' : '错了'}，随后实际变动 ${move}`;
  });
  return {
    win,
    lose,
    total: settled.length,
    winRate: Math.round((win / settled.length) * 100),
    recent
  };
}

export function buildPredictionContext() {
  const s = readPredictionStats();
  if (!s) return '';
  const lines = [];
  lines.push('=== 你过去的实时研判战绩（自我校准用，务必参考） ===');
  lines.push(`历史战绩：${s.total} 次方向研判，对了 ${s.win} 次、错了 ${s.lose} 次，胜率 ${s.winRate}%。`);
  lines.push('最近记录：');
  for (const r of s.recent) lines.push(`- ${r}`);
  lines.push('要求：结合这份战绩校准本次【置信度】——历史胜率低于 60% 时整体下调 10~15 个百分点、更倾向观望或降低仓位表述；如果你上次在同类信号（比如追涨/追跌、逆势抄底）上错了，这次必须明确提到那个教训并调整结论或加警示。这份数据是真实的，不许编造。');
  lines.push('=== 战绩数据结束 ===');
  return lines.join('\n');
}

// 结算：价格朝研判方向移动 1.5×ATR（或至少 2%）= 判对；反向移动 = 判错；超窗作废
export async function settlePredictionsTick() {
  const open = readJson(OPEN_FILE, []);
  if (!open.length) return;
  const hist = readJson(HIST_FILE, []);
  let changed = false;
  let settledCount = 0;
  for (const p of open) {
    if (p.status !== 'open') continue;
    const ageMin = (Date.now() - p.ts) / 60000;
    if (ageMin < SETTLE_DELAY_MIN) continue;
    if (ageMin > SETTLE_WINDOW_H * 60) {
      p.status = 'void';
      p.result = 'expired';
      p.settledAt = Date.now();
      p.settleReason = '24 小时内未走出显著变动';
      hist.push({ ts: p.ts, settledAt: Date.now(), instId: p.instId, dir: p.dir, conf: p.conf, price: p.price, result: 'expired', movePct: null });
      changed = true;
      continue;
    }
    if (p.dir === '观望') {
      if (ageMin > 60) {
        p.status = 'void';
        p.result = 'void';
        p.settledAt = Date.now();
        p.settleReason = '观望结论，1 小时后自然失效';
        hist.push({ ts: p.ts, settledAt: Date.now(), instId: p.instId, dir: p.dir, conf: p.conf, price: p.price, result: 'void', movePct: null });
        changed = true;
      }
      continue;
    }
    let last = 0;
    try {
      const rows = await okxPublicGet('/api/v5/market/ticker', { instId: p.instId });
      last = Number(Array.isArray(rows) ? rows[0]?.last : 0);
    } catch { continue; }
    if (!(last > 0) || !(p.price > 0)) continue;
    const movePct = ((last - p.price) / p.price) * 100;
    const thr = Math.max((Number(p.atr) > 0 ? Number(p.atr) * 1.5 : 0), p.price * 0.02);
    const hitWin = p.dir === '做多' ? last >= p.price + thr : last <= p.price - thr;
    const hitLose = p.dir === '做多' ? last <= p.price - thr : last >= p.price + thr;
    if (hitWin || hitLose) {
      p.status = 'settled';
      p.result = hitWin ? 'win' : 'lose';
      p.settledAt = Date.now();
      p.movePct = movePct;
      p.settleReason = hitWin ? `价格朝研判方向移动 ${movePct.toFixed(1)}%（阈值 ${((thr / p.price) * 100).toFixed(1)}%）` : `价格逆向移动 ${movePct.toFixed(1)}%（阈值 ${((thr / p.price) * 100).toFixed(1)}%），研判被打脸`;
      hist.push({ ts: p.ts, settledAt: Date.now(), instId: p.instId, dir: p.dir, conf: p.conf, risk: p.risk, price: p.price, result: p.result, movePct });
      changed = true;
      settledCount++;
    }
  }
  if (changed) {
    const openLeft = open.filter((p) => p.status === 'open');
    writeJson(OPEN_FILE, openLeft.length ? openLeft : []);
    if (hist.length > 60) hist.splice(0, hist.length - 60);
    writeJson(HIST_FILE, hist);
  }
  return { changed, settledCount };
}

/* ==========================================================================
   经验教训库：AI 定期复盘结算案例，把错误提炼成规则；每次分析时强制注入遵守
   ========================================================================== */

export function readLessons() {
  const arr = readJson(LESSONS_FILE, []);
  return Array.isArray(arr) ? arr : [];
}

function writeLessons(arr) {
  writeJson(LESSONS_FILE, arr);
}

export function buildLessonsContext() {
  const lessons = readLessons();
  if (!lessons.length) return '';
  const lines = [];
  lines.push('=== 你从历史错误中学到的经验规则（必须遵守，违反会导致重复亏钱） ===');
  lessons.forEach((l, i) => {
    lines.push(`${i + 1}. ${l.rule}`);
    if (l.impact) lines.push(`   → 执行方式：${l.impact}`);
    if (l.basedOn) lines.push(`   （依据 ${l.basedOn} 次真实结算案例，其中错 ${l.stats?.lose ?? '—'} 次）`);
  });
  lines.push('本次分析的【置信度】与仓位表述必须体现这些规则的约束。');
  lines.push('=== 经验规则结束 ===');
  return lines.join('\n');
}

// 未复盘的结算案例（供 AI 复盘）
export function readUnsettledCases() {
  const hist = readJson(HIST_FILE, []);
  const lessons = readLessons();
  const reviewedUpTo = lessons.reduce((m, l) => Math.max(m, l.reviewedUpTo || 0), 0);
  const settled = hist.filter((h) => h.result === 'win' || h.result === 'lose');
  return settled.filter((h) => (h.settledAt || h.ts) > reviewedUpTo);
}

// 合并/新增教训：rule 前 16 字相同视为同一条，更新依据数与时间
export function saveLessons(newLessons, reviewedUpTo) {
  if (!Array.isArray(newLessons) || !newLessons.length) return 0;
  const lessons = readLessons();
  let added = 0;
  for (const nl of newLessons) {
    if (!nl || typeof nl.rule !== 'string' || !nl.rule.trim()) continue;
    const rule = nl.rule.trim().slice(0, 200);
    const impact = typeof nl.impact === 'string' ? nl.impact.trim().slice(0, 200) : '';
    const key = rule.slice(0, 16);
    const exist = lessons.find((l) => l.rule.slice(0, 16) === key);
    if (exist) {
      exist.impact = impact || exist.impact;
      exist.updatedAt = Date.now();
      exist.reviewedUpTo = reviewedUpTo;
      exist.basedOn = Math.max(exist.basedOn || 0, Number(nl.basedOn) || exist.basedOn || 0);
      exist.stats = nl.stats && typeof nl.stats === 'object' ? nl.stats : exist.stats;
    } else {
      lessons.push({
        id: `L-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        reviewedUpTo,
        rule,
        impact,
        basedOn: Number(nl.basedOn) || 1,
        stats: nl.stats || null
      });
      added++;
    }
  }
  if (lessons.length > 30) lessons.splice(0, lessons.length - 30);
  writeLessons(lessons);
  return added;
}
