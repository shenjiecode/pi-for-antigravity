<div align="center">
  <img src="assets/logo.png" alt="Pi for Antigravity logo" width="112" height="112">
  <h1>Pi for Antigravity (<code>pfa</code>)</h1>
  <p>内嵌自管理 Pi SDK 的 Antigravity 插件、标准 stdio MCP 服务端（同时支持 Claude Code、Cursor 及任意 MCP 客户端）与短命令 CLI——无需提前安装或配置外部 <code>pi</code> CLI，同时支持本地端与网页端/远程项目。</p>
  <!-- badges:start -->
  <p>
    <a href="https://www.npmjs.com/package/pi-for-antigravity"><img src="https://img.shields.io/npm/v/pi-for-antigravity" alt="npm version" height="20"></a>
    <a href="https://github.com/shenjiecode/pi-for-antigravity/actions/workflows/test.yml"><img src="https://github.com/shenjiecode/pi-for-antigravity/actions/workflows/test.yml/badge.svg" alt="Tests" height="20"></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT" height="20"></a>
  </p>
  <!-- badges:end -->
  <p><a href="README.md">English</a> · <a href="zh.md">简体中文</a></p>
</div>

把多轮代码搜索、批量文件修改和测试调试循环卸载到更快/更便宜的模型上——用少量等待时间换取主模型更清爽的上下文与额度节省。

- **`execute`（`pfa exec`）**：把大范围代码搜索、多文件修改/重构、运行测试和日志分析委派给内嵌托管的 Pi SDK。
- **`review`（`pfa review`）**：可选的全新只读审查，基于 Git 基线（默认 `HEAD`）检查当前工作区改动及未跟踪文件。

主模型保留规划、协调、原生工具/Browser 与最终判断。

```text
本地 Antigravity App/CLI    → Plugin (stdio MCP)  ─┐
Claude Code / Cursor / MCP  → 标准 stdio MCP      ─┼─▶ 托管 Pi SDK (pfa) → 你的 API Key 服务商
网页端 / 远程 Remote VM     → Skill + Rules + CLI ─┘
```

## 真实重构参考数据

以下数据取自一次 46 个文件、3,500+ 行删改的真实全栈重构任务（仅作单次实测参考，非标准化 Benchmark；实际耗时、缓存命中率与费用取决于仓库规模和所配模型）：

| 维度 | 主模型（Main agent） | `pi` MCP（5 次 `execute` + 1 次 `review`） | `pi` 承担占比 |
| --- | ---: | ---: | ---: |
| 推理轮次 | 25 | 150 | **85.7%** |
| 工具调用 | 85 | 271 | **76.1%** |
| 总 Token（含缓存读取） | 2.72M | 7.53M | **73.5%** |
| 有效非缓存 Token（输入+输出） | 348K | 487K | **58.3%** |
| 输出 Token（含思考） | 36K | 104K | **74.4%** |

- **成本与延迟权衡**：5 次 `execute`（`glm-5.3-flash`，约 95% 缓存命中）总估算约 **\$0.25**；单次耗时约 1.5–4 分钟（互不重叠的模块可并行），全仓 `review` 耗时约 4 分钟。
- **独立审查价值**：在 44/44 测试全部通过的情况下，全新只读 `review`（`glm-5.4`）仍挖出 1 个真实数据丢失级 Blocker 及多处并发与状态一致性隐患。

## 前置要求

- **Node.js >= 22.19**
- **Git**（用于 Git 审查）
- 任意 Pi 支持的模型服务 **API Key**（内置 40+ 服务商如智谱 Z.AI、OpenRouter、OpenAI、Anthropic、Google Gemini、DeepSeek、Kimi、MiniMax、Qwen 等，或任意 OpenAI 兼容自定义端点）。**不再需要本机预先安装 `pi` CLI。**

## 快速上手（本地 Antigravity App / CLI）

### 1. 安装并做一次配置

```bash
npm i -g pi-for-antigravity
pfa install
pfa setup
```

- `pfa install` 将独立打包副本（`server.mjs`）安装到 `~/.gemini/config/plugins/pi-for-antigravity/`（Windows：`%USERPROFILE%\.gemini\config\plugins\pi-for-antigravity\`）并固定当前 Node 路径。
- `pfa setup` 交互式完成一次 API Key 与 `executor`/`reviewer` 模型配置。凭据保存在 `pfa` 独立托管目录（`~/.config/pi-for-antigravity/pi/auth.json`；Windows：`%APPDATA%\pi-for-antigravity\pi\auth.json`），**与外部 `~/.pi/agent` 完全隔离**。
- **一次配置，本地共享免重登**：本地 MCP 插件与终端 `pfa` CLI 共享同一份托管配置与凭据，升级/重装插件、重启电脑、切换项目都不需要重新配置；若本地 shell 已经导出了对应服务商的 API Key 环境变量（如 `ZAI_CODING_CN_API_KEY`、`OPENAI_API_KEY`），即使不跑 `pfa setup` 也能直接用。

其他本地安装方式：
- **免全局安装**：`npx -y pi-for-antigravity install`
- **Antigravity CLI 官方安装**：`agy plugin install https://github.com/shenjiecode/pi-for-antigravity`
- **GitHub Release ZIP（离线）**：从 [Releases](https://github.com/shenjiecode/pi-for-antigravity/releases) 下载解压后运行 `node ./install.cjs`

重启 Antigravity App，在 **Customizations → Installed** 确认已启用即可。

**本地平时更新**（保留已有 API Key 与模型配置，无需重新 `pfa setup`）：
```bash
npm i -g pi-for-antigravity@latest
pfa install
```
然后重启 Antigravity App 即可生效。

## Antigravity 网页端 / 远程项目（Remote Agents）

Antigravity 网页端运行在每次新对话重建的云端 Linux VM（自带 Node.js 22），本地 stdio 插件不会同步到云端。借助内嵌 Pi SDK + 纯环境变量授权，只需做一次全局配置即可在所有远程项目中使用：

1. **全局环境变量（配置一次，每次新 VM 自动授权）**：本地运行 `pfa env`，将输出的 `.env` 文本整段粘贴到网页端 **Settings → Environment → Environment variables**：
   ```env
   ZAI_CODING_CN_API_KEY=你的key
   PFA_EXECUTOR_MODEL=zai-coding-cn/glm-5.3-flash
   PFA_EXECUTOR_THINKING=high
   PFA_REVIEWER_MODEL=zai-coding-cn/glm-5.4
   PFA_REVIEWER_THINKING=high
   ```
   *（若使用自定义 OpenAI 兼容中转站，配置 `PFA_BASE_URL`、`PFA_API_KEY` 和 `PFA_EXECUTOR_MODEL=custom/<模型名>` 即可；若开启了出网域名白名单，需放行服务商 API 域名如 `open.bigmodel.cn` 与 `registry.npmjs.org`。）*
2. **全局 Skill（上传一次，跨项目生效）**：
   - 在 **Customizations → Skills & Rules → `+`** 上传 `skills/pi-delegation/`（目录根部包含 `SKILL.md`）。
   - *（说明：网页端 `+` 目前只接收带 `SKILL.md` 的 Skill 目录；若某个重点仓库希望额外常驻 Rule，可将 [rules/pi-delegation.md](rules/pi-delegation.md) 放入该项目 `.agents/rules/pi-delegation.md`，它兼容双端，不会与本地插件冲突。）*
3. **项目级预装加速（可选）**：在远程项目的 **Project Settings → Environment → Setup script**（或仓库 `.agents/environment.json`）加一行：
   ```bash
   npm i -g pi-for-antigravity
   ```
   这样每次新开远程对话都会提前装好 `pfa`，免去 `npx` 下载等待；若某项目未配 Setup script，Skill 会自动降级走 `npx -y -p pi-for-antigravity pfa`。

## 在 Claude Code、Cursor 或任意 MCP 客户端中使用

无参数运行 `pfa` 即启动标准的 **stdio MCP Server**（暴露 `execute` 与可选 `review`），不依赖 Antigravity 专属运行时。先运行一次 `pfa setup`（或在环境中导出服务商 API Key，如 `ZAI_CODING_CN_API_KEY`、`OPENAI_API_KEY`、`ANTHROPIC_API_KEY`）：

- **Claude Code**：
  ```bash
  # 已全局安装（npm i -g pi-for-antigravity）：
  claude mcp add pi -- pfa

  # 或免全局安装：
  claude mcp add pi -- npx -y pi-for-antigravity
  ```
- **Cursor / Windsurf / Codex / 任意 stdio MCP 客户端**（`mcp.json` / `mcpServers`）：
  ```json
  {
    "mcpServers": {
      "pi": {
        "command": "pfa"
      }
    }
  }
  ```
  *（如未全局安装，将 `"command"` 改为 `"npx"` 并设置 `"args": ["-y", "pi-for-antigravity"]`。）*
- **复用委派 Skill 与规则**：可直接复用 [skills/pi-delegation/SKILL.md](skills/pi-delegation/SKILL.md)（CLI 降级与 Skill 引导），或将 [rules/pi-delegation.md](rules/pi-delegation.md) 引入 `CLAUDE.md`、`.cursor/rules/` 或 `.agents/rules/`，让主模型明确何时委派、何时本地处理。

## 短命令一览（`pfa`）

| 命令 | 说明 |
| --- | --- |
| `pfa setup` | 一次性交互向导（也支持非交互参数），配置 API Key 与角色模型 |
| `pfa auth set\|list\|remove` | 管理独立托管的 API Key（支持 `--key-stdin`、`--base-url`） |
| `pfa config show\|set` | 查看或修改 `executor`/`reviewer` 模型、thinking 与开关 |
| `pfa models [provider] [--all]` | 列出当前已认证可用模型（加 `--all` 查看全部内置模型） |
| `pfa status [--json]` | 检查配置路径、已配凭据（脱敏）与实际生效模型 |
| `pfa env` | 导出 `.env` 片段，方便一键粘贴到网页端 **Settings → Environment** |
| `pfa install` | 安装/更新本地 Antigravity 插件 |
| `pfa exec`（兼容 `execute`） | CLI 委派执行（`stdout` 输出 JSON，`stderr` 输出实时 `[pfa]` 进度） |
| `pfa review` | CLI 独立只读代码审查 |
| `pfa` | 无参数启动 stdio MCP Server（仅暴露 `execute` 与可选 `review`） |

## 配置与环境变量覆盖

默认配置文件位于 `~/.config/pi-for-antigravity/config.json`（Windows 为 `%APPDATA%\pi-for-antigravity\config.json`），可通过 `--config`、`PFA_CONFIG` 或 `PFA_HOME` 覆盖。

```json
{
  "roles": {
    "executor": {
      "provider": "zai-coding-cn",
      "model": "glm-5.3-flash",
      "thinking": "high"
    },
    "reviewer": {
      "enabled": true,
      "provider": "zai-coding-cn",
      "model": "glm-5.4",
      "thinking": "high"
    }
  }
}
```

- **环境变量优先级始终高于配置文件**（适配远程 VM 与 CI）：
  - API Key：支持 Pi SDK 全部内置服务商环境变量（`ZAI_CODING_CN_API_KEY`、`OPENROUTER_API_KEY`、`OPENAI_API_KEY`、`ANTHROPIC_API_KEY`、`GEMINI_API_KEY`、`DEEPSEEK_API_KEY` 等），或自定义端点 `PFA_BASE_URL` + `PFA_API_KEY`（可选 `PFA_PROVIDER`、`PFA_API`）。
  - 角色覆盖：`PFA_EXECUTOR_MODEL`（格式 `provider/model`）、`PFA_EXECUTOR_THINKING`、`PFA_REVIEWER_MODEL`、`PFA_REVIEWER_THINKING`、`PFA_REVIEWER_ENABLED`（`true`/`false`）。
- **目录与隔离**：
  - 凭据与自定义端点：`<configDir>/pi/auth.json` 与 `<configDir>/pi/models.json`（`0600`），与外部 `~/.pi/agent` 彻底隔离。
  - 运行状态（`sessions/` 与 `runs/`）：插件模式下存放在 `${PLUGIN_DATA}/state`，独立模式存放在系统 state 目录（超过 7 天或 50 条的旧 `runs/`，以及超过 30 天或 100 条的闲置 `sessions/` 自动清理）。
- **操作系统根证书自动信任**：在 Node >= 22.19 / 24 下，`pfa` 会自动合并操作系统根证书库（`pfa install` 自动注入 `--use-system-ca`，CLI/MCP 启动时同步加载系统 CA），开箱兼容杀软 HTTPS 扫描（如卡巴斯基）与企业内网代理且保持完整 TLS 校验（如需关闭可传 `--no-system-ca` 或设 `PFA_NO_SYSTEM_CA=1`）。
- 新调用自动重载配置与凭据；续接执行器沿用原会话模型设置。

## MCP 工具与边界

| 工具 | 参数 | 行为 |
| --- | --- | --- |
| `execute` | `prompt`、绝对路径 `cwd`、可选 `session_id`、可选 `read_only` | 默认完整内置工具（`read,bash,edit,write,grep,find,ls`）；设 `read_only: true` 仅限只读四工具（禁止修改与 shell）；不同会话可并行但共享 `cwd`（同一会话禁止并发）。 |
| `review` | `prompt`、绝对路径 `cwd`、可选 `base_ref` | 全新上下文；仅 `read,grep,find,ls`；附带 diff 摘要（主 diff 文件自动省略常见 lockfile 噪音）与未跟踪文件清单。 |

- MCP 保持极简工具面（只暴露 `execute` 与可选 `review`，配置操作不放进 MCP）。
- 内嵌 Pi SDK 以隔离模式运行（禁用外部 extensions / skills / prompt templates / themes），通过 SDK 事件订阅实时推送 `notifications/progress`，返回值附带精简 `stats`（`elapsed_ms`、`turns`、`tool_calls`、`usage`、`context_tokens`、`session_turns`），长文本内联截断 24,000 字符并将完整内容保存到 `output_path`。
- **不支持多 Agent 集群 / Swarm 模式**：`pi-for-antigravity` 面向**单主模型 → 执行器（2 层）委派**场景设计，**不支持**在 Antigravity `/swarm`、Claude Code Agent Teams 或其他同类多 Agent 集群/团队编排模式中嵌套使用。集群模式本身已承担并行分工与上下文隔离，若 Worker 再向下委派给更轻量的 `pfa` 模型，会演变成 3 层传话（协调者 → Worker → `pfa`），容易丢失跨模块契约与细节并反而增加返工；集群/Swarm 模式下请直接由各 Worker 执行，日常单对话开发再使用 `pfa`。

## 开发

```bash
npm ci
npm run check          # 版本一致性、类型检查、架构约束、文档校验、构建、插件打包与 npm 产物校验
npm test               # 离线测试（真实内嵌 Pi SDK + 端到端场景 + 本地 Mock SSE 服务）
npm run audit:production # 运行时依赖高危/严重漏洞审计
npm run validate:agy   # 使用 agy CLI 校验仓库根目录与打包插件
npm run package:plugin # 生成可移植 ZIP 与 SHA-256
npm run test:live -- --config /abs/path/config.json  # 消耗真实模型额度
```

详见 [设计说明](docs/design.md)、[验证记录](docs/verification.md)、[发布指南](docs/releasing.md) 和 [贡献指南](CONTRIBUTING.md)。采用 [MIT](LICENSE) 许可。
