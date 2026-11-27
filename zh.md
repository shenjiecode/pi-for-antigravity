# Pi for Antigravity

<img src="integrations/antigravity/assets/logo.png" alt="Pi for Antigravity logo" width="128" height="128">

[English](README.md) · [简体中文](zh.md)

**让 Antigravity 把执行工作和可选的代码审查委派给本机 pi。**

GitHub 仓库名为 `pi-for-antigravity`。为兼容已有安装，包名、插件 ID、MCP 工具命名空间、配置路径及发行附件名称仍保留 `pi-agents-mcp`。

这是一个非官方 Antigravity App / CLI 插件，只提供两个 MCP 工具：

- **`execute`**：交给 pi 调查代码、修改文件、重构、运行测试和分析日志。
- **`review`**：让独立、只读的 pi 会话审查一次修改或一组相关修改。

Antigravity 的主模型继续负责思考、规划、协调和最终判断。原生工具、Browser 和其他 subagent 照常使用。

## 刻意保持的小范围

本项目只为**本机已有的 pi 安装**提供简单的执行与审查入口，不打算做成通用 Agent 平台，也不为 pi 的每项能力再增加一层配置。

| 插件负责 | 用户、pi 或宿主负责 |
| --- | --- |
| 两个 MCP 工具和一条简短委派规则 | 理解需求、拆任务、协调和验收 |
| 启动本机 pi CLI，返回运行结果 | 安装、更新 pi，配置 provider |
| 必要的模型、thinking、附加提示词和审查开关 | 模型账号、登录、API Key、订阅和使用费用 |
| 执行器会话续接、全新只读审查 | 是否审查、是否重试、何时换方法或接手 |
| 进程错误、取消和本地运行记录 | 宿主权限、操作系统权限和项目约定 |

**以下是不提供的能力，属于产品取舍，不是待补齐的功能清单：**

- 不捆绑 pi 运行时，不嵌入或分发 pi SDK，不向调用方提供 pi SDK API。插件使用 MCP SDK 处理协议，通过独立 CLI 进程调用 pi。
- 不托管模型，不提供 API 网关、provider 登录流程、密钥库、订阅、额度或模型访问授权。用户使用自己的 pi 配置，并自行承担模型费用。
- 不自动安装、升级 pi。安装器检查可用性，不负责准备 pi 或模型账号。
- 不开放一套通用工具或扩展配置面板。执行器和 Reviewer 都禁用 pi 扩展及嵌套 MCP，因此不支持依赖 provider 扩展的模型。
- 不强制审查，不自动返修，不增加任务队列、工作流编辑器、预算控制器或程序化验收闸门。审查结果供主模型判断。
- 不提供远程执行服务，不自动进入 WSL。任务在 MCP 进程所在的机器上执行。

保留的配置只用于选择本机运行入口和两个角色。更多控制应交给 pi 或宿主处理，不在这里复制一套设置系统。

### “本机”具体指什么

```text
Antigravity → 本地 stdio MCP → 已安装的 pi CLI → 用户配置的模型服务
```

宿主启动 MCP 进程，每次任务再启动一个 `pi --print` 子进程。没有 HTTP 监听端口，也不需要事先启动常驻 pi 服务。“本机”指 pi 的运行位置，**不表示模型推理一定在本地**：pi 仍可能把项目上下文发送到你配置的远程 provider。

最终答复由执行任务的 pi Agent 生成，不额外调用模型做路由或摘要。把批量执行留在 pi 上下文中可以减少主上下文噪音，但不承诺总 Token、费用或耗时一定下降。

## 使用前提

- Node.js **>=22.19**。
- **MCP 所在机器上**已安装 pi，且所需模型已经完成认证和配置。先确认 `pi --version` 和普通模型调用可用。
- Git 审查材料需要 Git。Windows 建议安装 Git for Windows，同时提供 pi 常用的 Git Bash 环境。
- 插件集成面向 Antigravity App / CLI；其他 stdio MCP 客户端也可以单独使用核心服务。

已测试的 pi 版本为 **1.5.2**。平台限制见[验证记录](docs/verification.md)。本项目不是 Google 或 pi 的官方发行版。

## 安装到 Antigravity App

从 [Releases](https://github.com/shenjiecode/pi-for-antigravity/releases) 下载对应版本的 `pi-agents-mcp-<version>.zip`。仓库当前为私有，GitHub 下载需要访问权限。解压后进入其中的 `pi-agents-mcp` 目录：

```powershell
node .\install.cjs
```

Linux 使用 `node ./install.cjs`。**不需要 agy CLI，也不需要在解压目录运行 `npm install`。**

默认安装位置：

```text
Windows: %USERPROFILE%\.gemini\config\plugins\pi-agents-mcp\
Linux:   ~/.gemini/config/plugins/pi-agents-mcp/
```

打开或重启 App，在 **Customizations → Installed** 检查插件。此前停用的插件需要手动启用，MCP 调用按宿主提示授权。安装器不修改主模型、全局 rules 或权限。

只有本机安装副本会固定当前 Node 路径，ZIP 保持可移植。安装后解压目录可以移走；Node 安装位置改变后重新安装插件。

可选参数：

- `--config /absolute/path/existing-config.json`：使用已有外部配置，文件必须存在。
- `--target /absolute/path/plugin-directory`：指定插件目录本身，不是其父目录。

### 从源码安装

```bash
gh repo clone shenjiecode/pi-for-antigravity
cd pi-for-antigravity
npm ci
npm run install:app
```

也可以使用 `npm run install:agy`，经官方 agy CLI 校验和安装。`npm run package:plugin` 只生成 ZIP 与 SHA-256，不安装。

目前尚未发布 npm 包或上架插件市场。源码仓库根目录不是可直接安装的插件包，当前不支持直接执行 `agy plugin install <本仓库 GitHub URL>` 完成安装。

## 配置两个角色

插件使用宿主提供的目录：

```text
${PLUGIN_ROOT}/server.cjs     可替换的程序文件
${PLUGIN_DATA}/config.json   持久化个人配置
${PLUGIN_DATA}/state/        新安装的会话与输出记录
```

`PLUGIN_DATA` 由 Antigravity 提供，不要猜测实际位置；App 与 CLI 的目录也不保证相同。

首次连接时，若插件配置不存在，会从旧独立配置或随包 GLM 示例初始化。**示例不包含这些模型的访问权限**，应改成你本机 pi 已能使用的模型。初始化本身不会发起模型调用。

MCP 初始化信息、工具返回的 `config_path` 和首次初始化时的 stderr 消息都可提供实际配置路径。不要把个人配置放进更新时会被替换的 `PLUGIN_ROOT`。

使用同一组示例模型的最小配置：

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

- `pi.command`：本机命令、原生可执行文件或 JavaScript 入口。`pi.agentDir` 可指定已有的 pi 配置目录。
- 每个角色配置 `provider`、`model`、`thinking`；可选 `prompt` 添加指令。这只是选择模型，不会创建 provider 或开通账号。
- 不需要 Reviewer 时设为 `"reviewer": { "enabled": false }`，重新连接 MCP 刷新工具列表。启用也不代表必须调用。
- 新调用重新读取配置；续接执行器保持保存的角色和运行入口配置，更换这些配置请另开会话。
- `stateDir` 可选；配置中的相对路径以配置文件所在目录为基准。
- pi 或模型服务可能映射 thinking 档位。结果区分请求档位和可观测的 pi 档位，不宣称观察到了服务端内部计算。
- 密钥继续由 pi 原有的配置、认证机制或环境变量管理，不复制到新的密钥库。

### 覆盖规则与迁移

优先级：`--config` → `PI_AGENTS_CONFIG` → `${PLUGIN_DATA}/config.json` → 独立运行默认目录。显式指定的文件不会自动创建或覆盖。

从 v0.1 升级时，缺失的插件配置可以从旧独立目录复制。原文件保留，相对路径解析到原位置，状态目录继续引用旧目录，因此既有会话 ID 可续接。已经存在的插件配置不会被重置，即使内容写错也只会报错。

没有 `PLUGIN_DATA` 时，独立运行默认目录为：

| 平台 | 配置 | 状态 |
| --- | --- | --- |
| Linux/macOS | `~/.config/pi-agents-mcp/config.json` | `~/.local/state/pi-agents-mcp/` |
| Windows | `%APPDATA%\pi-agents-mcp\config.json` | `%LOCALAPPDATA%\pi-agents-mcp\` |

支持 `XDG_CONFIG_HOME`、`XDG_STATE_HOME` 和显式 `stateDir`。多个宿主需要共用设置时，可显式指定同一份外部配置。

### Windows 如何找到 pi

先按 PATH 查找，再检查 pi 配置目录的 `bin`（通常为 `%USERPROFILE%\.pi\agent\bin`）、`%APPDATA%\npm` 和 Node 所在目录。

官方托管安装使用相邻的稳定入口 `pi-launcher.js`；npm 的 `pi.cmd` / `pi.bat` 根据已安装包的 `package.json` / `bin.pi` 找到入口，由 Node 启动 JavaScript，不拼接 shell 命令。未知包装脚本会报错；此时应把 `pi.command` 指向实际入口或原生可执行文件。

使用当前机器的路径和凭据，不自动进入 WSL 或连接其他电脑。JSON Windows 路径可使用 `/`，或将反斜杠写成双反斜杠。

## 工具与边界

| 工具 | 必填 | 可选 | 行为 |
| --- | --- | --- | --- |
| `execute` | `prompt`、绝对路径 `cwd` | `session_id` | 完整内置执行工具；默认新会话，可显式续接 |
| `review` | `prompt`、绝对路径 `cwd` | `base_ref` | 全新独立上下文；仅有 `read,grep,find,ls` |

执行器可以按启动用户的权限读写文件和执行命令，不强制 worktree、文件白名单或全局单写。不同会话可并行，同一会话不能同时运行两次；主模型协调重叠修改。

Reviewer 比较当前工作区与 `base_ref`（存在 HEAD 时默认 `HEAD`），覆盖已跟踪改动和未跟踪文件清单。一轮可审查多个相关修改。服务端用固定的只读 Git 命令准备材料，Reviewer 本身不能运行任意命令或测试。非 Git、无 HEAD 仓库及无效显式基线均明确处理，不冻结工作区。

两个角色都禁用扩展和嵌套 MCP，`AGENTS.md` 等项目规范仍可读取。执行器可使用正常项目设置和技能；Reviewer 跳过可执行项目配置和技能自动加载。只读是**工具边界**，不是 OS 沙箱，pi 仍会写入自身会话和日志。

结果包含状态、模型与 thinking、会话 ID、最终文本和本地证据路径。长答复明确标记截断，完整文本保存在 `output_path`。**`completed` 仅表示模型运行结束，不代表任务通过验收。** 后续不会自动进入返修或审查循环。

## 委派规则与宿主权限

插件只注册一个 MCP 和[一条短 `always_on` rule](integrations/antigravity/rules/pi-delegation.md)，没有自定义 agents 或 hooks。批量工作优先考虑委派，小任务可以由主模型直接处理。Review 可跳过或合并；Browser、research、self 和其他 subagent 照常使用。rules 是模型指引，不保证每次行为完全一致。

宿主命名空间为 `pi-agents-mcp_pi`，工具使用 eager 加载和宿主后台任务机制，不额外提供轮询 API。其他 MCP 客户端不自动具有 Antigravity 的后台及超时行为。

交互模式按宿主提示授权；headless agy 无法弹出审批，未授权调用可能被拒绝。只为当前会话放行 Review 的示例：

```bash
agy --settings '{"permissions":{"allow":["mcp(pi-agents-mcp_pi/review)"]}}' \
  --print 'Use pi review to inspect the current project.'
```

`execute` 可以执行任意命令，应理解其权限后再授权。安装器不使用 `--dangerously-skip-permissions`。

已测试的 agy `1.5.18` 中，`agy mcp list` 没有列出插件附带的 server，但对话可以调用。请结合 `agy plugin list --json`、会话 `/mcp` 或实际调用检查，不要重复注册。

## 更新、停用与卸载

使用新 ZIP 再运行 `node install.cjs`；或更新源码、运行 `npm ci` 后重新执行所选安装器。个人配置和显式选择的外部配置路径在更新时保留。

App 使用 **Customizations → Installed**，CLI 可执行：

```bash
agy plugin disable pi-agents-mcp
agy plugin enable pi-agents-mcp
agy plugin uninstall pi-agents-mcp
```

本项目安装器不删除个人数据；宿主卸载时如何清理 `PLUGIN_DATA` 不由本项目控制，有需要时先备份。旧独立配置与状态文件仍保留。

## 其他 MCP 客户端与开发

在源码目录试用时，建议使用 `config.local.json`，将 `stateDir` 设为 `./.runtime` 或仓库外的绝对路径。本地配置、`.runtime/` 和根目录 `state/` 已忽略，任意自定义路径不会自动受到保护。不要提交凭据、会话或任务日志。

```bash
npm ci
npm run build
node dist/index.js --config /absolute/path/config.json
```

让客户端通过 stdio 启动该命令即可。核心不绑定某个 Antigravity 主模型，随包 rules 和宿主专用设置则面向 Antigravity。

```bash
npm run check
npm test                       # 离线测试，不调用真实模型
npm run validate:agy            # 需要 agy CLI
npm run package:plugin
npm run test:live -- --config /absolute/path/config.json  # 消耗模型额度
```

复现方法和各平台验证结果见[验证记录](docs/verification.md)。**Windows 桌面 App UI 和 Windows 真实模型调用尚未验证**；v0.2 完整 agy 对话复测因宿主模型额度不足（429）阻塞。

取消会尽力清理 pi 及可识别的子进程，不承诺清理已经主动脱离进程树的外部服务。

## 许可证与项目文档

项目采用 [MIT](LICENSE)，第三方依赖保留各自许可声明。仓库仍为私有；选择 MIT 不会自动公开仓库，也不会授予任何模型服务的使用权。

- [设计与取舍](docs/design.md)（英文）
- [发布准备](docs/releasing.md)（英文）
- [验证记录](docs/verification.md)（英文）
- [开发约定](AGENTS.md)（英文）
