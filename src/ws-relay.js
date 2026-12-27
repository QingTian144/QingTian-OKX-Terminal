import { WebSocketServer, WebSocket } from 'ws';
import { OKX_WS_PUBLIC, OKX_WS_BUSINESS } from './okx.js';

export const ALLOWED_BARS = new Set(['1m', '5m', '15m', '1H', '4H', '1D', '1W']);
const INST_RE = /^[A-Z0-9]{2,16}-[A-Z0-9]{2,10}(?:-SWAP)?$/;

const PUBLIC_CHANNELS = ['tickers', 'trades', 'books5'];

function argKey(a) {
  return `${a.channel}|${a.instId}`;
}

class MarketSession {
  constructor(local) {
    this.local = local;
    this.closed = false;
    this.everConnected = false;
    this.state = { instId: null, bar: null, watch: [] };
    this.upstreams = { pub: null, biz: null };
    this.reconnectTimers = { pub: null, biz: null };

    local.on('message', (raw) => this.onLocalMessage(raw));
    local.on('close', () => this.close());
    local.on('error', () => this.close());

    this.connect('pub');
    this.connect('biz');
  }

  sendLocal(obj) {
    if (this.closed || this.local.readyState !== WebSocket.OPEN) return;
    try {
      this.local.send(JSON.stringify(obj));
    } catch {
      // 本地连接已断开
    }
  }

  sendStatus() {
    const pubOpen = this.upstreams.pub?.readyState === WebSocket.OPEN;
    const bizOpen = this.upstreams.biz?.readyState === WebSocket.OPEN;
    const okx = pubOpen && bizOpen ? 'connected' : this.everConnected ? 'reconnecting' : 'connecting';
    this.sendLocal({ type: 'status', okx });
  }

  connect(kind) {
    if (this.closed) return;
    const url = kind === 'pub' ? OKX_WS_PUBLIC : OKX_WS_BUSINESS;
    let ws;
    try {
      ws = new WebSocket(url, { handshakeTimeout: 12000 });
    } catch {
      this.scheduleReconnect(kind);
      return;
    }
    this.upstreams[kind] = ws;
    ws.currentArgs = [];

    ws.on('open', () => {
      if (this.closed || this.upstreams[kind] !== ws) {
        try { ws.close(); } catch { /* ignore */ }
        return;
      }
      ws.currentArgs = [];
      ws.pingTimer = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          try { ws.send('ping'); } catch { /* ignore */ }
        }
      }, 20000);
      if (typeof ws.pingTimer.unref === 'function') ws.pingTimer.unref();
      this.everConnected = true;
      this.sync(kind);
      this.sendStatus();
    });

    ws.on('message', (data) => {
      if (this.closed || ws.closedByServer) return;
      const text = data.toString();
      if (text === 'pong') return;
      if (text === 'ping') {
        try { ws.send('pong'); } catch { /* ignore */ }
        return;
      }
      let msg;
      try {
        msg = JSON.parse(text);
      } catch {
        return;
      }
      this.handleUpstream(kind, msg);
    });

    ws.on('close', () => {
      if (ws.pingTimer) clearInterval(ws.pingTimer);
      if (this.upstreams[kind] === ws) this.upstreams[kind] = null;
      if (this.closed || this.closing) return;
      this.sendStatus();
      this.scheduleReconnect(kind);
    });

    ws.on('error', () => {
      // close 事件会随后触发并安排重连
    });
  }

  scheduleReconnect(kind) {
    if (this.closed || this.closing) return;
    if (this.reconnectTimers[kind]) clearTimeout(this.reconnectTimers[kind]);
    this.reconnectTimers[kind] = setTimeout(() => {
      this.reconnectTimers[kind] = null;
      if (!this.closed && !this.upstreams[kind]) this.connect(kind);
    }, 1800);
    if (typeof this.reconnectTimers[kind].unref === 'function') this.reconnectTimers[kind].unref();
  }

  desiredArgs(kind) {
    if (!this.state.instId) return [];
    if (kind === 'pub') {
      const ids = [];
      const seen = new Set();
      for (const id of [this.state.instId, ...(this.state.watch || [])]) {
        if (!id || seen.has(id)) continue;
        seen.add(id);
        ids.push(id);
      }
      const args = [];
      for (const id of ids) {
        args.push({ channel: 'tickers', instId: id });
        if (id === this.state.instId) {
          args.push({ channel: 'trades', instId: id });
          args.push({ channel: 'books5', instId: id });
        }
      }
      return args;
    }
    if (!this.state.bar) return [];
    return [{ channel: `candle${this.state.bar}`, instId: this.state.instId }];
  }

  sync(kind) {
    const ws = this.upstreams[kind];
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const next = this.desiredArgs(kind);
    const current = ws.currentArgs || [];
    const currentKeys = new Set(current.map(argKey));
    const nextKeys = new Set(next.map(argKey));
    const toUnsubscribe = current.filter((a) => !nextKeys.has(argKey(a)));
    const toSubscribe = next.filter((a) => !currentKeys.has(argKey(a)));
    try {
      if (toUnsubscribe.length) ws.send(JSON.stringify({ op: 'unsubscribe', args: toUnsubscribe }));
      if (toSubscribe.length) ws.send(JSON.stringify({ op: 'subscribe', args: toSubscribe }));
    } catch {
      // 发送失败时等待连接关闭后的重连
    }
    ws.currentArgs = next;
  }

  handleUpstream(kind, msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.event === 'error') {
      this.sendLocal({
        type: 'upstream-error',
        source: kind,
        code: String(msg.code || ''),
        message: msg.msg || '上游行情订阅出错'
      });
      return;
    }
    if (msg.event) return;
    const arg = msg.arg || {};
    const instId = String(arg.instId || '');
    const isActive = instId === this.state.instId;
    const isWatched = Array.isArray(this.state.watch) && this.state.watch.includes(instId);
    if (!instId || (!isActive && !isWatched)) return;

    if (kind === 'pub') {
      if (arg.channel === 'tickers' && msg.data?.[0]) {
        this.sendLocal({ type: 'ticker', instId, data: msg.data[0] });
      } else if (isActive && arg.channel === 'trades' && Array.isArray(msg.data) && msg.data.length) {
        this.sendLocal({ type: 'trades', instId, data: msg.data });
      } else if (isActive && arg.channel === 'books5' && msg.data?.[0]) {
        this.sendLocal({ type: 'books', instId, data: msg.data[0] });
      }
    } else if (isActive && arg.channel === `candle${this.state.bar}` && msg.data?.[0]) {
      this.sendLocal({ type: 'candle', instId, data: msg.data[0], bar: this.state.bar });
    }
  }

  onLocalMessage(raw) {
    if (this.closed) return;
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'ping') {
      this.sendLocal({ type: 'pong', ts: Date.now() });
      return;
    }

    if (msg.type !== 'subscribe') return;
    const instId = String(msg.instId || '').toUpperCase();
    const bar = String(msg.bar || '');
    if (!INST_RE.test(instId) || !ALLOWED_BARS.has(bar)) {
      this.sendLocal({ type: 'upstream-error', source: 'local', message: '无效的交易对或 K 线周期' });
      return;
    }

    const watch = Array.isArray(msg.watch)
      ? [...new Set(msg.watch.map((s) => String(s || '').toUpperCase()).filter((s) => INST_RE.test(s)))].slice(0, 24)
      : (this.state.watch || []);
    const instChanged = instId !== this.state.instId;
    const barChanged = bar !== this.state.bar;
    const watchChanged = watch.join(',') !== (this.state.watch || []).join(',');
    this.state = { instId, bar, watch };
    if (instChanged || watchChanged) this.sync('pub');
    if (instChanged || barChanged) this.sync('biz');
    this.sendLocal({ type: 'subscribed', instId, bar });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.closing = true;
    for (const kind of ['pub', 'biz']) {
      if (this.reconnectTimers[kind]) {
        clearTimeout(this.reconnectTimers[kind]);
        this.reconnectTimers[kind] = null;
      }
      const ws = this.upstreams[kind];
      if (ws) {
        if (ws.pingTimer) clearInterval(ws.pingTimer);
        ws.closedByServer = true;
        try { ws.terminate(); } catch { /* ignore */ }
        this.upstreams[kind] = null;
      }
    }
  }
}

export function attachMarketRelay(httpServer) {
  const wss = new WebSocketServer({ server: httpServer, path: '/ws', maxPayload: 64 * 1024 });
  const sessions = new Set();

  wss.on('connection', (local) => {
    const session = new MarketSession(local);
    sessions.add(session);
    local.on('close', () => sessions.delete(session));
  });

  wss.on('close', () => {
    for (const s of sessions) s.close();
    sessions.clear();
  });

  return wss;
}
