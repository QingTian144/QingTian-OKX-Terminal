import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const ROOT_DIR = path.resolve(__dirname, '..');
export const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
export const SHARED_DIR = path.join(ROOT_DIR, 'shared');
const DATA_DIR = process.env.OKX_TERMINAL_DATA_DIR
  ? path.resolve(process.env.OKX_TERMINAL_DATA_DIR)
  : path.join(ROOT_DIR, 'data');
export const CONFIG_PATH = path.join(DATA_DIR, 'config.json');

export const DEFAULT_CONFIG = {
  okx: {
    apiKey: '',
    secretKey: '',
    passphrase: '',
    demo: false
  },
  ai: {
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: '',
    model: 'deepseek-chat',
    temperature: 0.4,
    thinking: false
  }
};

const OKX_FIELDS = ['apiKey', 'secretKey', 'passphrase'];

function mergeConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const okx = src.okx && typeof src.okx === 'object' ? src.okx : {};
  const ai = src.ai && typeof src.ai === 'object' ? src.ai : {};
  const access = src.access && typeof src.access === 'object' ? src.access : {};
  const autoTrade = src.autoTrade && typeof src.autoTrade === 'object' ? src.autoTrade : {};
  return {
    access: {
      pin: typeof access.pin === 'string' ? access.pin : '',
      tunnel: access.tunnel === true
    },
    autoTrade: {
      // 服务端定时自动扫描 + 自动开单总开关（默认开启）
      enabled: autoTrade.enabled !== false,
      // 白名单：非空数组时，定时扫描只在该列表内选第一名开单（如 BTC/ETH/SOL）；空数组 = 全市场
      whitelist: Array.isArray(autoTrade.whitelist)
        ? autoTrade.whitelist.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim().toUpperCase())
        : []
    },
    okx: {
      apiKey: typeof okx.apiKey === 'string' ? okx.apiKey : '',
      secretKey: typeof okx.secretKey === 'string' ? okx.secretKey : '',
      passphrase: typeof okx.passphrase === 'string' ? okx.passphrase : '',
      demo: Boolean(okx.demo)
    },
    ai: {
      baseUrl: typeof ai.baseUrl === 'string' && ai.baseUrl.trim() ? ai.baseUrl.trim() : DEFAULT_CONFIG.ai.baseUrl,
      apiKey: typeof ai.apiKey === 'string' ? ai.apiKey : '',
      model: typeof ai.model === 'string' && ai.model.trim() ? ai.model.trim() : DEFAULT_CONFIG.ai.model,
      temperature: Number.isFinite(Number(ai.temperature)) ? Math.max(0, Math.min(1.5, Number(ai.temperature))) : DEFAULT_CONFIG.ai.temperature,
      thinking: Boolean(ai.thinking),
      // 跨供应商备用槽：[{ baseUrl, apiKey, model }]，主模型限流/不可用时按顺序切换
      fallbacks: Array.isArray(ai.fallbacks)
        ? ai.fallbacks
            .filter((f) => f && typeof f === 'object' && typeof f.baseUrl === 'string' && typeof f.apiKey === 'string' && typeof f.model === 'string')
            .map((f) => ({ baseUrl: f.baseUrl.trim().replace(/\/+$/, ''), apiKey: f.apiKey.trim(), model: f.model.trim() }))
            .filter((f) => f.baseUrl && f.apiKey && f.model)
        : []
    }
  };
}

export function loadConfig() {
  try {
    if (!fs.existsSync(CONFIG_PATH)) return mergeConfig({});
    return mergeConfig(JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')));
  } catch {
    return mergeConfig({});
  }
}

export function saveConfig(cfg) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${CONFIG_PATH}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, CONFIG_PATH);
  try {
    fs.chmodSync(CONFIG_PATH, 0o600);
  } catch {
    // Windows 下忽略 chmod
  }
}

function maskSecret(value) {
  if (!value) return '';
  if (value.length <= 8) return '••••••••';
  return `${value.slice(0, 4)}••••••${value.slice(-4)}`;
}

export function isOkxConfigured(cfg = loadConfig()) {
  return Boolean(cfg.okx.apiKey && cfg.okx.secretKey && cfg.okx.passphrase);
}

export function isAiConfigured(cfg = loadConfig()) {
  return Boolean(cfg.ai.apiKey && cfg.ai.baseUrl && cfg.ai.model);
}

export function publicConfig(cfg = loadConfig()) {
  return {
    okx: {
      configured: isOkxConfigured(cfg),
      apiKeyMasked: maskSecret(cfg.okx.apiKey),
      secretKeyMasked: cfg.okx.secretKey ? '••••••••' : '',
      passphraseMasked: cfg.okx.passphrase ? '••••••••' : '',
      demo: cfg.okx.demo
    },
    ai: {
      configured: isAiConfigured(cfg),
      baseUrl: cfg.ai.baseUrl,
      model: cfg.ai.model,
      temperature: cfg.ai.temperature,
      thinking: Boolean(cfg.ai.thinking),
      apiKeyMasked: maskSecret(cfg.ai.apiKey)
    },
    configPath: CONFIG_PATH
  };
}

export class ConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ConfigError';
    this.status = 400;
  }
}

export function updateConfig(patch = {}) {
  const cfg = loadConfig();

  if (patch.okx && typeof patch.okx === 'object') {
    for (const field of OKX_FIELDS) {
      if (typeof patch.okx[field] === 'string' && patch.okx[field].trim() !== '') {
        cfg.okx[field] = patch.okx[field].trim();
      }
    }
    if (typeof patch.okx.demo === 'boolean') cfg.okx.demo = patch.okx.demo;
    if (patch.okx.clear === true) {
      for (const field of OKX_FIELDS) cfg.okx[field] = '';
    }
  }

  if (patch.ai && typeof patch.ai === 'object') {
    if (typeof patch.ai.clear === 'boolean' && patch.ai.clear) {
      cfg.ai.apiKey = '';
    }
    if (typeof patch.ai.apiKey === 'string' && patch.ai.apiKey.trim() !== '') {
      cfg.ai.apiKey = patch.ai.apiKey.trim();
    }
    if (typeof patch.ai.baseUrl === 'string' && patch.ai.baseUrl.trim() !== '') {
      let url;
      try {
        url = new URL(patch.ai.baseUrl.trim());
      } catch {
        throw new ConfigError('AI Base URL 格式不正确，应类似 https://api.deepseek.com/v1');
      }
      if (!/^https?:$/.test(url.protocol)) throw new ConfigError('AI Base URL 只支持 http 或 https');
      cfg.ai.baseUrl = patch.ai.baseUrl.trim().replace(/\/+$/, '');
    }
    if (typeof patch.ai.model === 'string' && patch.ai.model.trim() !== '') {
      if (patch.ai.model.trim().length > 120) throw new ConfigError('模型名称过长');
      cfg.ai.model = patch.ai.model.trim();
    }
    if (patch.ai.temperature != null && Number.isFinite(Number(patch.ai.temperature))) {
      cfg.ai.temperature = Math.max(0, Math.min(1.5, Number(patch.ai.temperature)));
    }
    if (typeof patch.ai.thinking === 'boolean') cfg.ai.thinking = patch.ai.thinking;
  }

  for (const field of [...OKX_FIELDS]) {
    if (cfg.okx[field].length > 512) throw new ConfigError('OKX 密钥字段过长，请检查是否粘贴错误');
  }
  if (cfg.ai.apiKey.length > 512) throw new ConfigError('AI API Key 过长，请检查是否粘贴错误');

  saveConfig(cfg);
  return publicConfig(cfg);
}
