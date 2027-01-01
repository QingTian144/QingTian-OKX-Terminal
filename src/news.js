/* ==========================================================================
   币圈新闻管线：RSS 抓取（CoinDesk / Cointelegraph / Odaily）→ 新条目检测
   → AI 批量分析影响（利多/利空/中性 + 对行情的判断）→ 存档供前端展示
   ========================================================================== */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT_DIR } from './config.js';

const DATA_DIR = path.join(ROOT_DIR, 'data');
const CACHE_FILE = path.join(DATA_DIR, 'news-cache.json');
const ANALYSIS_FILE = path.join(DATA_DIR, 'news-analysis.json');

const FEEDS = [
  { name: 'CoinDesk', url: 'https://www.coindesk.com/arc/outboundfeeds/rss/' },
  { name: 'Cointelegraph', url: 'https://cointelegraph.com/rss' },
  { name: 'Odaily 星球日报', url: 'https://www.odaily.com/rss' }
];

const POLL_INTERVAL = 10 * 60 * 1000; // 10 分钟拉一次
const MAX_KEEP = 60;
const MAX_ANALYSIS = 40;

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

function stripCdata(s) {
  return String(s || '').replace(/<!\[CDATA\[/g, '').replace(/\]\]>/g, '').trim();
}

function parseRss(xml, source) {
  const items = [];
  const blocks = xml.match(/<item>[\s\S]*?<\/item>/g) || xml.match(/<entry>[\s\S]*?<\/entry>/g) || [];
  for (const b of blocks.slice(0, 25)) {
    const title = stripCdata((b.match(/<title>([\s\S]*?)<\/title>/) || [])[1]);
    const link = stripCdata((b.match(/<link>([\s\S]*?)<\/link>/) || [])[1] || (b.match(/<link[^>]*href="([^"]+)"/) || [])[1]);
    const pub = stripCdata((b.match(/<pubDate>([\s\S]*?)<\/pubDate>/) || b.match(/<updated>([\s\S]*?)<\/updated>/) || [])[1]);
    if (!title) continue;
    const ts = pub ? new Date(pub).getTime() : Date.now();
    items.push({ source, title: title.slice(0, 160), link: link.slice(0, 200), ts: Number.isFinite(ts) ? ts : Date.now() });
  }
  return items;
}

export function readNewsAnalysis() {
  const arr = readJson(ANALYSIS_FILE, []);
  return Array.isArray(arr) ? arr : [];
}

// 拉全部 RSS 源（并发），返回去重后的最新条目
async function fetchAllFeeds() {
  const results = await Promise.all(FEEDS.map(async (f) => {
    try {
      const res = await fetch(f.url, {
        headers: { 'User-Agent': 'qingtian-terminal/1.0', Accept: 'application/rss+xml, application/xml, text/xml, */*' },
        signal: AbortSignal.timeout(12000)
      });
      if (!res.ok) return [];
      return parseRss(await res.text(), f.name);
    } catch {
      return [];
    }
  }));
  const flat = results.flat();
  const seen = new Set();
  const out = [];
  for (const it of flat.sort((a, b) => b.ts - a.ts)) {
    const key = (it.title || '').slice(0, 80);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(it);
    if (out.length >= MAX_KEEP) break;
  }
  return out;
}

// 批量给 AI 分析新新闻对币圈的影响
async function analyzeNewsBatch(cfg, streamAI, items) {
  const list = items.map((it, i) => `${i + 1}. [${it.source}] ${it.title}`).join('\n');
  const system = `你是「情天」终端的币圈新闻分析引擎。对每条新闻判断它与加密货币市场的相关度，以及短期（未来几小时到几天）对行情的影响。
每条新闻输出一行，格式固定：
【利多】标题摘要 → 影响一句话（利好哪些板块/币种）
【利空】标题摘要 → 影响一句话（利空哪些板块/币种）
【中性】标题摘要 → 影响一句话
【无关】标题摘要 → 与币圈无关，一句话说明为什么
判断依据：宏观经济（美联储/利率/CPI）、监管（SEC/法案）、ETF 资金流、大额转账/黑客事件、主流币自身生态升级、市场情绪等。不懂的标注【无关】。不要编造新闻里没有的信息。`;
  const user = `以下是最新新闻（共 ${items.length} 条）：\n${list}\n\n请按上述格式逐条输出。`;
  let text = '';
  await streamAI({
    cfg,
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    signal: AbortSignal.timeout(120000),
    onDelta: (d) => { text += d || ''; },
    onReasoning: () => {},
    onStatus: () => {}
  });
  return text;
}

// 解析 AI 输出：把【利多/利空/中性/无关】行与新闻条目对齐
function parseNewsVerdicts(text) {
  const lines = String(text || '').split('\n').filter((l) => l.trim());
  const out = [];
  for (const l of lines) {
    const m = l.match(/【(利多|利空|中性|无关)】\s*([^→【]*)(?:→\s*(.+))?/);
    if (m) out.push({ verdict: m[1], title: m[2].trim().slice(0, 80), impact: (m[3] || '').trim().slice(0, 160) });
  }
  return out;
}

export function createNewsEngine({ loadConfig, isAiConfigured, streamAI, appendGuardianLog }) {
  let timer = null;
  let busy = false;
  let lastRunAt = 0;
  let lastNote = '尚未运行';

  async function tick() {
    if (busy) return;
    const cfg = loadConfig();
    if (!isAiConfigured(cfg)) return;
    busy = true;
    try {
      const cache = readJson(CACHE_FILE, { items: [], analyzedTitles: [] });
      const known = new Set((cache.items || []).map((x) => x.title.slice(0, 80)));
      const analyzed = new Set(cache.analyzedTitles || []);
      const items = await fetchAllFeeds();
      if (!items.length) {
        lastNote = 'RSS 源暂不可用，下轮重试';
        return;
      }
      // 找新条目（近 12 小时内、缓存里没有的）
      const fresh = items.filter((it) => Date.now() - it.ts < 12 * 3600 * 1000 && !known.has(it.title.slice(0, 80)) && !analyzed.has(it.title.slice(0, 80)));
      cache.items = items;
      writeJson(CACHE_FILE, cache);
      if (!fresh.length) {
        lastNote = `暂无新新闻（缓存 ${items.length} 条）`;
        return;
      }
      // AI 批量分析（最多 12 条/轮）
      const batch = fresh.slice(0, 12);
      const text = await analyzeNewsBatch(cfg, streamAI, batch);
      const verdicts = parseNewsVerdicts(text);
      const store = readJson(ANALYSIS_FILE, []);
      const analyzedNew = new Set(cache.analyzedTitles || []);
      for (let i = 0; i < batch.length; i++) {
        const v = verdicts.find((x) => x.title && (batch[i].title.includes(x.title.slice(0, 20)) || x.title.includes(batch[i].title.slice(0, 20)))) || null;
        store.unshift({
          ts: batch[i].ts,
          analyzedAt: Date.now(),
          source: batch[i].source,
          title: batch[i].title,
          link: batch[i].link,
          verdict: v ? v.verdict : '中性',
          impact: v ? v.impact : (v ? '' : text.slice(0, 120))
        });
        analyzedNew.add(batch[i].title.slice(0, 80));
      }
      if (store.length > MAX_ANALYSIS) store.splice(0, store.length - MAX_ANALYSIS);
      writeJson(ANALYSIS_FILE, store);
      cache.analyzedTitles = [...analyzedNew].slice(-120);
      writeJson(CACHE_FILE, cache);
      lastNote = `已分析 ${batch.length} 条新新闻（${store.length} 条存档）`;
      const bullish = store.filter((s) => s.verdict === '利多').length;
      appendGuardianLog({ level: 'info', instId: '', action: 'NEWS_SCAN', side: '', reason: `新闻雷达：本轮分析 ${batch.length} 条新新闻`, detail: `存档累计 ${store.length} 条（利多 ${bullish} 条），最新一条：${store[0]?.title?.slice(0, 60) || ''}` });
    } catch (err) {
      lastNote = `新闻轮询异常：${err?.message || err}`;
    } finally {
      busy = false;
      lastRunAt = Date.now();
    }
  }

  return {
    start() {
      if (timer) return;
      timer = setInterval(() => { tick().catch(() => {}); }, POLL_INTERVAL);
      setTimeout(() => { tick().catch(() => {}); }, 30 * 1000);
    },
    status() {
      return { running: Boolean(timer), lastRunAt, lastNote, store: readNewsAnalysis().slice(0, 15) };
    },
    async refresh() { await tick(); },
    dispose() { if (timer) clearInterval(timer); timer = null; }
  };
}
