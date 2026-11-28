<div align="center">
  <img src="assets/logo.png" alt="Pi for Antigravity logo" width="112" height="112">
  <h1>Pi for Antigravity</h1>
  <p>非官方 Antigravity App / CLI 插件与本地 stdio MCP，将 Antigravity 连接到你本机已有的 <code>pi</code> CLI。</p>
  <p>
    <a href="https://www.npmjs.com/package/pi-for-antigravity"><img src="https://img.shields.io/npm/v/pi-for-antigravity" alt="npm version"></a>
    <a href="https://github.com/shenjiecode/pi-for-antigravity/actions/workflows/test.yml"><img src="https://github.com/shenjiecode/pi-for-antigravity/actions/workflows/test.yml/badge.svg" alt="Tests"></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT"></a>
  </p>
  <p><a href="README.md">English</a> · <a href="zh.md">简体中文</a></p>
</div>

把多轮代码搜索、批量文件修改和测试调试循环卸载到更快/更便宜的本地 `pi` 模型上——用少量等待时间换取主模型更清爽的上下文与额度节省。

- **`execute`**：把大范围代码搜索、多文件修改/重构、运行测试和日志分析委派给 `pi`。
- **`review`**：可选的全新只读审查，基于 Git 基线（默认 `HEAD`）检查当前工作区改动及未跟踪文件。

主模型保留规划、协调、原生工具/Browser 与最终判断。

```text
Antigravity → 本地 stdio MCP → 本机 pi CLI → 你配置的模型服务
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

- **成本与延迟权衡**：5 次 `execute`（`glm-5.3-flash`，约 95% 缓存命中）总估算约 **$0.25**；单次耗时约 1.5–4 分钟（互不重叠的模块可并行），全仓 `review` 耗时约 4 分钟。
- **独立审查价值**：在 44/44 测试全部通过的情况下，全新只读 `review`（`glm-5.4`）仍挖出 1 个真实数据丢失级 Blocker 及多处并发与状态一致性隐患。

## 前置要求

- **Node.js >= 22.19**
- 本机已安装并完成认证的 **`pi`** CLI（已测 `pi 1.5.2`）。安装前先确认 `pi --version` 和普通对话可用。
- **Git**（用于 Git 审查；Windows 下 Git for Windows 同时提供 `pi` 所需的 Git Bash）。

## 安装

### 方式 1：npm 一键安装（推荐 — Antigravity App 与 CLI 通用）

```bash
npx -y pi-for-antigravity install
```

将独立打包副本（`server.cjs`）安装到 `~/.gemini/config/plugins/pi-for-antigravity/`（Windows：`%USERPROFILE%\.gemini\config\plugins\pi-for-antigravity\`）并固定当前 Node 路径，启动极快且装完可离线使用。支持 `--config /abs/path/config.json` 与 `--target /abs/path/plugin-dir`。

### 方式 2：Antigravity CLI 官方安装（`agy`）

```bash
agy plugin install https://github.com/shenjiecode/pi-for-antigravity
```

直接从 GitHub 安装，并通过 `npx -y pi-for-antigravity@<version>` 启动 MCP 服务。

### 方式 3：GitHub Release ZIP（离线 / 无需 npm）

从 [Releases](https://github.com/shenjiecode/pi-for-antigravity/releases) 下载 `pi-for-antigravity-<version>.zip`，解压后进入 `pi-for-antigravity/` 目录运行：

```bash
node ./install.cjs
```

重启 Antigravity App，在 **Customizations → Installed** 确认已启用。更新时重新运行安装器即可保留个人配置。停用或卸载可在 **Customizations → Installed** 操作，或运行 `agy plugin disable|uninstall pi-for-antigravity`。

## 配置

插件模式下，配置与状态存放在宿主提供的 `PLUGIN_DATA` 目录：

- `${PLUGIN_DATA}/config.json`：首次启动 MCP 时从 `config.example.json` 自动创建，开箱即用，直接使用你本机 `pi` 的默认模型。
- `${PLUGIN_DATA}/state/`：会话元数据与运行输出（超过 7 天或 50 条的旧 `runs/`，以及超过 30 天或 100 条的闲置 `sessions/` 会自动清理）。

实际配置路径可在 MCP 初始化信息、启动 stderr 或工具返回的 `config_path` 字段查看。

每个角色的 `provider`、`model`、`thinking` 均为可选：省略（如 `config.example.json` 所示）即直接使用本机 `pi` 默认模型；若指定 `provider` 则必须同时指定 `model`。下面的 JSON 是显式按角色覆盖的示例：

```json
{
  "pi": { "command": "pi" },
  "stateDir": "./state",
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

- `pi.command`：命令名、原生可执行文件或 `.js`/`.mjs`/`.cjs` 入口；`pi.agentDir` 可选覆盖 `PI_CODING_AGENT_DIR`。
- `roles.<name>`：可选 `provider`、`model`、`thinking`（`off` | `minimal` | `low` | `medium` | `high` | `xhigh` | `max`）与 `prompt`。设 `"reviewer": { "enabled": false }` 并重连 MCP 可隐藏 `review`。
- 新调用自动重载配置；续接执行器沿用原会话配置。
- 配置优先级：`--config` → `PI_FOR_ANTIGRAVITY_CONFIG` → `${PLUGIN_DATA}/config.json` → 独立默认路径（Linux/macOS 为 `~/.config/pi-for-antigravity/config.json`，Windows 为 `%APPDATA%\pi-for-antigravity\config.json`，支持 XDG 环境变量）。相对路径相对于配置文件目录解析。
- **Windows `pi` 查找**：依次查找 `PATH`、`%USERPROFILE%\.pi\agent\bin`、`%APPDATA%\npm` 和 Node 目录；托管 `pi-launcher.js` 与 npm `pi.cmd` 会直接通过 Node 启动 JS 入口，不经 `cmd.exe`。

## 工具与范围

| 工具 | 参数 | 行为 |
| --- | --- | --- |
| `execute` | `prompt`、绝对路径 `cwd`、可选 `session_id`、可选 `read_only` | 默认完整内置工具（设 `read_only: true` 则本次仅限 `read,grep,find,ls`，禁止修改与 shell）；不同会话可并行但共享 `cwd`（同一会话禁止并发）。 |
| `review` | `prompt`、绝对路径 `cwd`、可选 `base_ref` | 全新上下文；仅 `read,grep,find,ls`；附带 diff 摘要（主 diff 文件自动省略常见 lockfile 噪音）与未跟踪文件清单。 |

- 两个角色均以 `pi --print --no-extensions --no-mcp --no-skills --no-prompt-templates --no-themes` 启动，保持干净的运行环境（不支持依赖 provider 扩展的模型）。
- 返回值附带精简 `stats`（`elapsed_ms`、`turns`、`tool_calls`，以及可用时的 `usage`、`context_tokens`、`session_turns`），便于主模型感知会话上下文增长并决定何时新开会话。长文本内联截断为 24,000 字符，完整内容保存在 `output_path`。
- Antigravity 命名空间为 `pi-for-antigravity_pi`，启用 eager 加载与宿主后台运行。headless `agy` 需显式放行权限，例如 `--settings '{"permissions":{"allow":["mcp(pi-for-antigravity_pi/review)"]}}'`。
- 边界：不捆绑 `pi`/SDK，不管理模型凭据或账号，不含自动返修/审批循环，不做远程或 WSL 桥接。

## 独立 MCP、CLI 降级与 Agent Skill

其他编码 Agent（Claude Code、Cursor、Codex 等）可直接接入 stdio MCP，或安装仓库附带的 Agent Skill 作为免配 MCP 的 CLI 降级方案：

- **Agent Skill（CLI 降级）**：安装 [skills/pi-delegation/SKILL.md](skills/pi-delegation/SKILL.md)（例如 `npx skills add shenjiecode/pi-for-antigravity`）——若当前环境已有 MCP 工具则优先调用 MCP，未配置 MCP 时自动降级到下面的 CLI 子命令。
- **直接 CLI 调用**：`npx -y pi-for-antigravity execute --cwd /abs/path`（可选 `--session-id <uuid>`、`--read-only`）或 `review --cwd /abs/path`（可选 `--base-ref HEAD`）。支持 `--prompt "..."` 或通过 stdin 传入 prompt；`stdout` 输出结构化 JSON，`stderr` 输出实时进度（加 `--quiet` 可关闭进度）。
- **独立 stdio MCP**：直接启动 `npx -y pi-for-antigravity --config /abs/path/config.json`。

## 开发

```bash
npm ci
npm run check          # 版本号一致性 + TypeScript 检查
npm test               # 离线测试
npm run validate:agy   # 使用 agy CLI 校验仓库根目录与打包插件
npm run package:plugin # 生成可移植 ZIP 与 SHA-256
npm run test:live -- --config /abs/path/config.json  # 消耗真实模型额度
```

详见 [设计说明](docs/design.md)、[验证记录](docs/verification.md)、[发布指南](docs/releasing.md) 和 [贡献指南](CONTRIBUTING.md)。采用 [MIT](LICENSE) 许可。
