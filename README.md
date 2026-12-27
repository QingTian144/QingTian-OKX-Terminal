<div align="center">

<img src="public/assets/qingtian.jpg" width="120" alt="情天 QingTian" style="border-radius:24px" />

# 情天 QingTian · OKX 永续合约行情终端

**实时 K 线 · 全量技术指标 · AI 流式分析 · 账户持仓联动 · 全市场扫描找机会**

一个本地运行的网页版行情终端：OKX（欧易）同款风格的界面布局，面向 **USDT 永续合约**交易者，
接入 AI 大模型帮你读盘、给方向（做多 / 做空 / 观望），并支持一键扫描全市场找出估计胜率最高的前三名机会。

</div>

---

## ✨ 功能总览

| 模块 | 说明 |
| --- | --- |
| 📈 实时行情 | OKX 公共 WebSocket 推送，K 线 / 最新价 / 涨跌实时刷新，多周期（1m ~ 1D）切换 |
| 🧮 全量技术指标 | MA / EMA / BOLL / MACD / RSI / KDJ / ATR / 动量 / 量能 / 支撑阻力，图表叠加 + 右侧数据面板 |
| 🤖 AI 分析 | 流式输出、深度思考、实时追问、语音输入与朗读；自动给出 **做多 / 做空 / 观望** 与参考计划 |
| 🔄 自动分析 | 每个标的自动定期分析，显示本地时间；可随时抢占追问 |
| 👛 账户联动 | 读取 OKX 持仓与资产总估值；AI 能看到你的开仓均价、浮盈亏，结合持仓给建议 |
| 🔍 全市场扫描 | 一键扫描全市场 USDT 永续（约 558 个，量化初筛成交额前 150），AI 精选**前三名**做多/做空机会 |
| 📊 持仓信息条 | AI 面板实时价格条内嵌你的开仓均价与当前浮动盈亏 |
| 🔔 到价提醒 | 到价响铃 + 桌面通知 |
| ⭐ 自选条 | 底部自选合约快速切换 |
| 🎨 动态壁纸 | 内置动态壁纸 + 透明度调节小工具，界面可欣赏壁纸 |
| 📱 多端适配 | 手机竖屏可用，AI 面板支持放大阅读模式 |

## 🖼 界面预览

![终端界面](docs/terminal.png)

## 🚀 快速开始

### 1. 环境要求

- **Node.js ≥ 18.17**（[nodejs.org](https://nodejs.org) 下载 LTS 版即可）
- 能访问 OKX API 的网络（部分地区需要代理）

### 2. 下载与启动

```bash
# 克隆仓库
git clone https://github.com/QingTian144/QingTian-OKX-Terminal.git
cd QingTian-OKX-Terminal

# 安装依赖
npm install

# 启动
npm start
```

看到 `listening on http://127.0.0.1:8787` 后，浏览器打开：

**http://127.0.0.1:8787**

> 想换端口：`PORT=9000 npm start`；想局域网其他设备访问：`HOST=0.0.0.0 npm start`（注意安全）。

## 🔑 配置教程（两步，全部免费可用）

配置有两个入口，效果相同：

- **页面内设置**：点右上角 ⚙️「接口与 AI 设置」→ 填写 → 保存；
- **配置文件**：复制 `data/config.example.json` 为 `data/config.json`，填好后重启。

### 第 1 步 · OKX API Key（可选）

不填也能看所有行情与技术指标，但 **持仓 / 资产 / AI 结合持仓分析** 需要 Key。

1. 登录 [OKX 官网](https://www.okx.com) → 右上角头像 → **API** → **创建 API Key**；
2. 权限选 **读取**（查看持仓与资产足够，不需要交易/提币权限）；
3. 把 **API Key / Secret Key / Passphrase** 三个值填进设置，保存。

> 建议只开「读取」权限；Secret Key 只显示一次，注意保存。密钥仅保存在你本地 `data/config.json`，不会上传到任何地方。

### 第 2 步 · AI 模型 Key

预设使用**智谱 GLM**（有免费模型，注册就能用）：

1. 打开 [智谱开放平台](https://open.bigmodel.cn) → 注册 → 控制台 → **API Key** → 复制；
2. 填进设置的 AI apiKey，保存。

默认模型 `glm-4.7-flash`（免费、快），限流时自动切换 `glm-4.5-flash` → `glm-4-flash-250414`。

也可以换成任何 **OpenAI 兼容接口**：改 `baseUrl`、`model` 两项即可，例如 DeepSeek：

```json
"ai": {
  "baseUrl": "https://api.deepseek.com/v1",
  "apiKey": "sk-xxxx",
  "model": "deepseek-chat"
}
```

## 📖 使用教程

### 基础看盘

- 顶部搜索 / 切换标的，默认展示 USDT 永续（SWAP）；底部一排是自选条；
- K 线图支持拖拽缩放、长按十字线看价；右侧面板是各周期均线与指标数值。

### AI 分析

- 右侧 AI 面板对当前标的提问，或直接用快捷问题；
- 「深度思考」开关：让模型先推理再回答，更慢但更细；
- 支持语音输入（点麦克风）与朗读（点喇叭）；
- 每个标的会自动定期分析一次，分析时间显示你的本地时间；
- AI 回答里的方向结论（做多 / 做空 / 观望）会高亮在顶部结论卡，含参考入场价、止损、目标位与盈亏比。

### 全市场扫描（找前三名机会）

1. 点 AI 面板底部 **「🔍 全市场扫描」**（或待机页大按钮）；
2. 约 10 秒完成量化初筛：拉取全市场 USDT 永续 → 按 24h 成交额取前 150 名 → 逐个算指标评分 → 多空各半选出 24 个候选，并补齐资金费率与结算周期；
3. AI 结合你的账户持仓写报告，输出**前三名**：`【第一】XXX-USDT-SWAP 做多 胜率 xx%`；
4. 领奖台卡片实时出现（金 / 银 / 铜），**点卡片即可切到该合约图表**，报告不会丢；
5. 全程约 30~60 秒，固定使用快速模式（不受深度思考开关影响）；结果缓存 45 秒，连点不重复消耗。

### 账户与持仓

- 已填 OKX Key 后，右上角查看「我的仓位和资产」：持仓列表、开仓均价、浮动盈亏、资产总估值；
- AI 面板价格条左侧显示当前标的的开仓均价与浮盈亏；
- 全市场扫描报告会结合你的现有仓位给出组合建议（例如新旧仓位方向相反时提醒先处理旧仓）。

### 外观小工具

- 动态壁纸 + 透明度调节小工具：随时调整面板透明度，方便欣赏壁纸；
- AI 面板可放大为阅读模式，聊天记录多也不挤。

## ❓ 常见问题

<details>
<summary><b>启动报端口被占用？</b></summary>

`PORT=9000 npm start` 换个端口，或结束占用 8787 的进程。
</details>

<details>
<summary><b>行情加载不出来 / 一直转圈？</b></summary>

OKX 行情接口在部分地区需要代理，确认本机能打开 OKX 官网即可。终端所有请求都从你本机发出，不经任何第三方服务器。
</details>

<details>
<summary><b>AI 报 429 / 请求过于频繁？</b></summary>

免费模型限流较严，终端已内置多模型自动回退与重试；如果仍频繁触发，可在设置里换成付费低价模型（如 deepseek-chat）。
</details>

<details>
<summary><b>扫描时个别合约拉不到 K 线？</b></summary>

OKX 公共接口有瞬时限速，终端已做匀速限流 + 失败重试；偶尔 1~2 个失败不影响整体结果。
</details>

<details>
<summary><b>我的密钥会泄露吗？</b></summary>

所有密钥只保存在本地 `data/config.json`（该文件已被 `.gitignore` 排除，不会随代码上传）。AI 分析会把行情与你的持仓摘要发送给你配置的模型服务商，用只读 Key 更稳妥。
</details>

## 🧱 目录结构

```
├── server.js            # Express 服务：行情代理、账户、AI 转发、全市场扫描（SSE）
├── src/
│   ├── okx.js           # OKX REST/WebSocket 封装（公共 + 私有签名）
│   ├── ai.js            # AI 提示词与流式调用（GLM / OpenAI 兼容）
│   ├── config.js        # 配置读写
│   └── ws-relay.js      # WebSocket 行情转发
├── shared/
│   ├── indicators.js    # 技术指标计算
│   └── market-meta.js   # 合约元信息
├── public/              # 前端页面（原生 JS，无构建步骤）
│   ├── index.html / app.js / styles.css
│   └── assets / icons / fonts
└── data/
    ├── config.json      # 你的私密配置（自动生成，不入库）
    └── config.example.json
```

## 🛠 技术栈

Node.js ≥ 18 原生 fetch + Express · lightweight-charts v4 · WebSocket · 服务端 SSE 流式输出 · 原生 JS 前端（零框架、零构建）

## 📄 许可证

[MIT](LICENSE) — 欢迎自由使用、修改与分享。
