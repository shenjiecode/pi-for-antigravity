# pi-agents-mcp 设计文档

> 状态：v0.2 已实现本地 stdio MCP、Antigravity App / CLI 安装包、宿主数据目录配置和 Windows pi 启动适配。安装方式见 `README.md`，验证范围见 `docs/verification.md`。
>
> 不绑定 agy、GLM 或任何主模型。最新要求已落实：插件一起安装 MCP 与委派 rules；执行器和 Reviewer 都不加载 pi 扩展或嵌套 MCP。

## 1. 项目定位

通过本地 MCP 调用可配置的 pi Agent，提供任务执行与独立只读审查两种能力。

主模型负责理解需求、规划、拆分任务、判断并行、决定是否 Review，以及接受结果或继续修改。pi 承担文件检索、编码、重构、测试和长日志分析等主要执行工作，将中间上下文留在自己的会话中。

MCP 提供调用入口与结果回传，不替主模型制定工作流。

### 1.1 已确认的核心原则

1. **主模型负责判断，工具负责执行。** 不把主模型的判断替换成程序化审批流程。
2. **减少主模型的执行负担和上下文噪音。** 不承诺总 Token、费用或耗时必然下降。
3. **执行器保留足够的操作自由。** 不增加细粒度文件权限、强制沙箱或逐操作审批。
4. **Review 是可选保险。** 可以逐任务审查、合并几项修改后审查，也可以不审查；不要求不同角色使用不同模型家族。
5. **并行、返修与升级由主模型决定。** 接受可恢复的问题，不为追求绝对保证加入大量机制。
6. **只落实明确需要的硬边界。** 初始版本的主要边界是 Reviewer 不能调用修改代码或执行任意命令的工具。

### 1.2 不是本项目的目标

初始版本不做：

- 固定的“执行 → 测试闸门 → Review → 自动返修”流水线。
- 按修改行数或文件数量执行的快慢车道规则引擎。
- 文件白名单审计、强制 worktree、文件锁或全局单写限制。
- 错误指纹、程序化返修计数、Token 预算审批或自动接管策略。
- 由 MCP 自行认定代码通过验收、自动合并或自动提交；不限制执行器按明确任务要求使用 Git。
- 多租户服务、HTTP 部署、任务数据库、常驻调度器或管理后台。
- 替代宿主的 Browser Subagent、浏览器连接或 UI 验收能力。

“同一问题反复失败时应换方法或上报”等要求可以写入角色提示词，但不是程序强制执行的次数上限。

## 2. 角色与分工

### 2.1 主模型：属于调用方，不属于本项目

调用方可以是 agy，也可以是其他支持本地 stdio MCP 的客户端。

主模型自行决定：

- 什么工作委派给执行器，哪些事情自己处理。
- 一次交付完整任务，还是拆成多个任务。
- 哪些任务可以并行，如何减少冲突。
- 是否 Review、审查哪些修改、何时合并审查。
- 测试是否充分、建议是否采纳、是否继续修复。

“Neno”只是讨论中的主模型示例，不是配置项或模型依赖。

### 2.2 executor：完整执行能力

执行器负责扫描、编码、重构、测试和日志分析，也可接受纯调查任务。

- 可以读写文件、执行命令，并使用正常工作所需的环境和凭据。
- 不强制使用独立工作区，不限制为单个写任务。
- 主模型可在任务中说明修改范围；这是任务约定，不是文件权限系统。
- 需要额外信息、发现反复失败或认为任务范围不合适时，在结果中说明，由主模型决定下一步。
- 最终答复优先包含完成情况、关键修改、实际验证情况和未解决问题。

“完整权限”指不额外收窄启动用户与 pi 本来拥有的执行能力，不代表提权，也不会取消调用方或操作系统已有的限制。

### 2.3 reviewer：独立只读审查

Reviewer 每次从新会话开始，不继承执行器对话。

- 接收原始需求、验收条件及审查范围。
- 查看 diff、相关文件、调用方和测试；不能只看执行器的自我总结。
- 可以区分 Blocker 与 Nit，并说明依据和不确定性。
- 缺乏信息或无法充分审查时应明确说明，不能把“没有发现问题”包装成充分验证。
- 不修改代码、不运行任意命令、不触发自动返修。

是否采纳审查意见仍由主模型决定。一次 Review 可以覆盖一个任务，也可以覆盖主模型积攒的一组相关修改。

## 3. 总体结构

```text
agy / 其他 MCP 客户端中的主模型
    │
    │ stdio MCP：execute / review
    ▼
pi-agents-mcp 本地进程
    ├─ 读取角色配置
    ├─ 启动 pi 子进程并收集结果
    └─ 处理正常退出、错误与取消
         │
         ├─ executor：配置的 provider / model / thinking
         └─ reviewer：配置的 provider / model / thinking + 只读工具
```

MCP 进程不调用第三个模型进行路由或总结。结果摘要由执行任务的 pi Agent 自己生成，避免为了压缩输出额外增加一次模型调用。

### 3.1 本地 stdio，不部署 HTTP 服务

MCP 客户端通过 `command` 和 `args` 启动本地程序，以 stdin/stdout 交换 MCP 消息。

- 不监听端口，不需要手动启动独立守护服务。
- 仍然存在一个随客户端运行的本地 MCP 进程。
- 普通脚本需要实现 MCP 协议，不能直接把任意脚本当成 MCP 工具。
- MCP 进程的 stdout 只输出协议消息；日志写 stderr。
- pi 子进程的 stdout/stderr 由 MCP 程序接收，不直接透传到 MCP stdout。

### 3.2 第一版实现：Node.js + TypeScript + pi CLI

采用官方 MCP TypeScript SDK 提供 stdio 协议，使用本机 pi CLI 执行任务。

第一版优先使用 `pi --print`：

- 与用户已经配置好的 pi 模型、凭据和环境直接衔接。
- 一次调用对应一次运行，返回最终文本即可。
- 不需要在项目里嵌入、适配一整套 pi SDK 会话运行时。
- 各次运行拥有独立进程；多次工具调用可以并发，不使用全局串行队列。

通过子进程参数数组传递启动选项，通过 stdin 传任务文本。MCP 包装层不把任务内容或模型输出当成 shell 启动命令；执行器仍可按任务需要调用自己的 shell 工具。

`--print` 不支持运行中追加指令，这是第一版接受的取舍。需要改变运行中的任务时，由调用方取消后重新委派；需要保留已完成任务的上下文时，可显式续接执行器会话。

如果后续确实频繁需要运行中 steering，再考虑 pi RPC。SDK 也是备选，但不为尚未出现的需求同时实现多个后端。

## 4. MCP 工具设计

初始版本只提供两个业务工具：`execute` 和 `review`。不强制先调用 `init`，不额外提供模型范围审批、任务列表或状态栏工具。

两者在 MCP 协议层都等待本次运行结束后返回结果。后台呈现、并行调用由宿主决定，详见第 8 节。

### 4.1 execute

用途：把调查或编码任务交给执行器。

参数：

| 参数 | 要求 | 含义 |
| --- | --- | --- |
| `prompt` | 必填 | 自然语言任务，可包含目标、范围、验收条件和验证建议 |
| `cwd` | 必填 | 目标项目的绝对路径，显式指定，不假设等于 MCP 进程工作目录 |
| `session_id` | 可选 | 续接本工具先前返回的执行器会话；省略则创建新会话 |

说明：

- provider、model、thinking 来自执行器配置，不要求主模型每次重复填写。
- 不要求任务写成复杂 JSON 计划；程序只校验调用参数能否用于启动。
- 新任务默认新会话，不使用全局 `--continue` 猜测应该恢复哪个任务。
- 显式续接必须恢复对应会话及其工作目录，避免接错上下文。
- 同一个 pi 会话不同时接受两次运行；这只是会话使用约束，不限制同一项目中多个独立执行器并行。
- 若调用方希望更换模型或创建另一条探索分支，可修改配置后启动新会话。第一版不引入多层逐调用模型覆盖规则。

### 4.2 review

用途：在独立只读会话中审查主模型指定的代码与修改。

参数：

| 参数 | 要求 | 含义 |
| --- | --- | --- |
| `prompt` | 必填 | 原始需求、验收条件及本次审查重点，可指定多项修改一并审查 |
| `cwd` | 必填 | 目标项目的绝对路径 |
| `base_ref` | 可选 | Git 审查基线；省略时在有 HEAD 的 Git 仓库中使用 HEAD |

审查输入：

- 对 Git 项目，由程序调用固定的只读 Git 命令，把基线相对当前工作区的变更写入临时审查材料；Reviewer 通过 `read` 查看。
- 变更材料覆盖已跟踪文件的当前差异，并列出未忽略的未跟踪文件；Reviewer 按需读取新增文件。不能因为普通 `git diff` 没显示新文件就遗漏它们。
- 删除、重命名和二进制变更要在材料中可见；无法展开的内容明确说明。
- `base_ref` 支持主模型将多个提交后的工作一并审查。比较目标是当前工作区，不假装只审查纯提交差异。
- 非 Git 目录可按 `prompt` 审查文件；没有 HEAD 的新仓库要明确说明基线情况，不伪装成完整 Git diff。
- 无效的显式 `base_ref` 返回可理解的错误，不悄悄换基线。

程序收集 diff 是为只读 Reviewer 提供材料，不是白名单审计或验收闸门。材料不需要先经过主模型上下文。

不强制冻结工作区，不强制创建快照或 worktree。若其他任务在审查期间继续修改，审查材料与后续读取可能有时间差；主模型自行决定是否暂停相关工作或重新审查。

### 4.3 返回结果

返回简短运行信息和模型的最终答复，建议包含：

- 本次角色及所选 provider/model。
- 请求的 thinking 档位；若能从 pi 会话元数据取得归一化后的档位，也一并报告。
- 执行器可续接的 `session_id`。
- `result`：模型最终文本。
- 必要的错误说明或可选的本地详细记录路径。

这里的结构化字段是 MCP 调用元数据，不要求模型回答必须符合 JSON schema。

需要区分：

- **运行结束**：pi 已返回，不代表代码通过验收。
- **运行失败或中止**：进程、模型调用或输出截断等问题，要保留可用的部分结果并说明状态。
- **任务未完成**：可能是模型正常返回“缺信息”或“测试未通过”；由主模型读取结果后判断。

不把未经验证的 provider 服务端实际思考档位写成已观测事实。

## 5. 配置设计

配置的主要目的，是把用户自己的 provider、model、thinking 与角色提示词放在一处。项目代码不写死 GLM。

### 5.1 配置入口

配置入口依次为 `--config`、`PI_AGENTS_CONFIG`、宿主 `${PLUGIN_DATA}/config.json`、独立运行的用户配置目录。

- 插件模式不猜测宿主数据目录；由 Antigravity 注入 `PLUGIN_DATA`。`PLUGIN_ROOT` 只存可替换的代码。
- 初次连接仅在默认插件配置不存在时初始化：优先复制旧独立配置，否则复制随包示例。显式指定的配置缺失时直接报错。
- 导入旧配置时解析原相对路径，保留原配置和原状态目录，避免破坏已返回的会话 ID；不自动搬历史记录。
- 独立模式：Linux/macOS 使用 `~/.config/pi-agents-mcp/config.json`；Windows 使用 `%APPDATA%\\pi-agents-mcp\\config.json`。仍支持 XDG 覆盖。
- 配置通过完整临时文件发布，避免多个宿主同时初次启动读到半份 JSON；不是任务锁或工作区写入限制。

- `pi.command`：本机 pi 命令、原生可执行文件或 JavaScript 入口，默认 `pi`；Windows 启动适配见第 8.6 节。
- `pi.agentDir`：可选，沿用 pi 的配置目录机制；省略时不覆盖 pi 的常规目录选择。
- `stateDir`：可选，指定会话与本地输出目录。
- `roles.executor`：执行器模型、思考强度与附加提示词。
- `roles.reviewer`：审查器模型、思考强度、附加提示词及是否暴露该角色。

第一版要求启用角色显式配置 provider、model、thinking，避免意外继承用户全局默认档位。模型可用性与凭据由 pi 负责解析，不建立另一份模型注册表或密钥库。

角色配置修改在下一次新调用时生效，不强制中断已在运行的任务。续接已有执行器会话时沿用该会话的模型配置，需换模型时另开会话。

### 5.2 个人配置示例

以下仅演示本次讨论中的使用方式，不是项目固定默认值：

```json
{
  "pi": {
    "command": "pi"
  },
  "roles": {
    "executor": {
      "provider": "zai-coding-cn",
      "model": "glm-5.3-flash",
      "thinking": "high",
      "prompt": "完成委派任务，按需修改文件和运行测试。最终简要说明改动、实际验证结果和未解决问题。反复失败时说明原因，交由主模型判断。"
    },
    "reviewer": {
      "enabled": true,
      "provider": "zai-coding-cn",
      "model": "glm-5.4",
      "thinking": "high",
      "prompt": "独立审查指定修改及相关上下文。区分 Blocker 与 Nit，说明证据和不确定性。不要修改文件。"
    }
  }
}
```

- `reviewer.enabled: false` 时不暴露 `review` 工具；重新连接客户端后工具列表更新。
- `reviewer.enabled: true` 只代表可调用，绝不自动触发 Review。
- 用户希望“每次都审查”时，把这一偏好写在主模型规则中，由主模型执行；MCP 不新增一个强制审查模式。
- 角色提示词附加在 pi 的正常提示词体系上，不能削弱 Reviewer 的工具限制。
- 密钥继续保存在 pi 的本地凭据配置或环境变量中，不复制到项目仓库。

### 5.3 thinking 是可配置项，不是预算系统

pi 的可选档位受模型元数据中的 `thinkingLevelMap` 影响；服务端还可能继续映射参数。

本次核查时：

- 本地自定义 `glm-5.4` 配置将 `medium` 标为不支持，pi 会将请求归一化到 `high`。
- 智谱官方 GLM-5.4 说明也将 `medium` 与 `high` 映射为实际 `high`。
- 用户可以修改 pi 的本地档位配置，但不能据此认定服务端增加了独立的中间档位。

本项目允许用户指定档位，不承诺某个档位对应固定 Token 或时间。不会据此增加强制预算和审批机制。

## 6. 权限与 pi 资源加载

### 6.1 执行器：不额外收窄执行能力

- 提供完整内置执行工具，包括 `read`、`bash`、`edit`、`write` 以及检索工具。
- 使用用户指定的工作目录、正常运行环境和 pi 凭据。
- 不新增目录白名单、只读挂载、强制 worktree、文件锁或逐命令审批。
- 按用户最新要求，执行器同样使用 `--no-extensions --no-mcp`，不加载工具扩展、微信桥接或嵌套 MCP。
- `--tools '*'` 开放未加载扩展情况下的全部内置工具，不收窄文件或 shell 权限。
- 使用 `--approve` 处理项目设置与技能；`AGENTS.md` 等规范照常读取。

模型与凭据继续由 pi 内置 provider 和 `models.json` 解析；需要 provider 扩展的模型目前不支持。这里减少的是无关资源加载，不是细粒度执行权限。

### 6.2 Reviewer：工具层面只读

基础工具固定为：

```text
read, grep, find, ls
```

不向 Reviewer 开放 `bash`、`edit`、`write`、通用代码执行、嵌套 Agent 启动或可写 MCP 工具。

CLI 启动时明确关闭自动扩展与 MCP 加载，并跳过可执行的项目配置，避免通过另一条工具入口恢复写能力。实现需同时处理 `--tools`、`--no-extensions`、`--no-mcp` 和项目信任选项，不能只移除 `write/edit`。

项目规范仍可作为文本上下文读取。角色提示词要说明当前只有只读工具，避免要求它反复尝试不可用命令。

只读的含义是：Reviewer Agent 不能通过暴露的工具修改目标代码或执行任意命令。它不是整个操作系统进程的安全沙箱；pi 自身仍可能保存会话、日志或缓存。本项目不宣称抵御恶意本地插件或对 pi 运行时本身的攻击。

需要 shell 工具才能验证的问题，由 Reviewer 说明，再由主模型决定交给执行器验证。不要为了补跑测试自动放开 Reviewer 的权限。

## 7. 上下文、输出与会话

### 7.1 主模型收到什么

默认只收到角色运行信息和最终答复，不自动收到：

- 扫描过的全部文件内容。
- 完整测试输出和长日志。
- 工具调用全过程。
- 模型内部思考内容。

不额外调用总结模型。通过角色提示词要求执行器和 Reviewer 自己给出简洁结果；需要时主模型可以要求展开说明或读取详细记录。

不静默截断重要结论。若客户端存在输出大小限制，实现应明确提示截断并提供完整结果路径，而不是把残缺结果当成完整交付。

### 7.2 会话处理

- 执行器：默认新会话，可显式续接。
- Reviewer：每次新会话，不接受执行器会话 ID。
- 会话保存优先复用 pi 自己的机制，不自建对话数据库。
- 插件新安装默认将状态放在 `${PLUGIN_DATA}/state/`；从 v0.1 导入的配置继续引用旧状态目录。
- 独立运行默认使用 `$XDG_STATE_HOME/pi-agents-mcp/` 或 `~/.local/state/pi-agents-mcp/`；Windows 默认 `%LOCALAPPDATA%\\pi-agents-mcp\\`。`stateDir` 可显式指定。
- 本地记录用于续接和按需排查，不用于错误指纹、失败计数或程序化质量判定。
- 主模型无需先读取日志才能决定下一步。

### 7.3 最少的进程生命周期处理

正常启动、退出、取消和清理是调用工具的基础能力，不是调度策略。

- 用户或宿主取消调用时，把取消传给对应 pi 运行。
- MCP 连接关闭时停止其拥有的运行，避免遗留无法管理的子进程。
- 取消时清理仍可识别的子进程和进程组，已通过分离进程组子进程测试。不承诺清理主动脱离进程树的外部服务。
- 返回启动失败、认证错误及调用中断等事实，不自作主张换模型或重新执行整个编码任务。
- 沿用 pi 已有的网络重试行为，不叠加项目自己的代码返修循环。

## 8. agy 接入与后台运行

### 8.1 直接作为 MCP 工具使用

不要求先创建 agy 原生自定义 subagent。主模型直接调用 `execute` / `review`，即可把工作委派给 pi。

第一版不增加一层 agy 模型专门转述任务；如果用户以后喜欢在原生 agent 面板组织工作，可以另加薄入口，但这不是依赖。

### 8.2 使用 agy 已有的后台工具能力

Antigravity 官方文档提供按 MCP 工具配置 `background: "always"` 的能力。因此建议：

- `execute` / `review` 在 MCP 内保持普通等待结果的接口。
- agy 将这些调用作为后台任务呈现，主模型继续规划或委派其他任务。
- MCP 程序支持多个独立调用同时运行，不增加业务级并发门禁。
- 不自建 `spawn/status/poll/list` 体系，不要求主模型反复轮询。

其他客户端若不支持后台工具调用，仍可等待工具返回，但不保证调用期间主模型继续处理其他事情。需要按该客户端的能力配置并行和超时，不把 agy 的后台行为当成 MCP 协议的通用保证。

### 8.3 直接配置 MCP 的方式

这是不使用插件时的接入示例。`dist/index.js` 由 `npm run build` 生成，个人配置文件需要实际存在。推荐插件安装方式见第 8.5 节。

```json
{
  "mcpServers": {
    "pi-agents": {
      "command": "node",
      "args": [
        "/absolute/path/pi-agents-mcp/dist/index.js",
        "--config",
        "/absolute/path/pi-agents.config.json"
      ],
      "tools": {
        "execute": {
          "eager": true,
          "background": "always"
        },
        "review": {
          "eager": true,
          "background": "always"
        }
      },
      "timeoutSeconds": -1
    }
  }
}
```

说明：

- `tools.*.background` 和 `timeoutSeconds` 是 agy 配置，不是本项目通用配置。
- `eager: true` 让两个常用工具直接出现在模型工具列表中；也可以沿用默认懒加载。
- 官方文档说明 agy 默认工具调用超时为 180 秒，连接超时为 300 秒；`timeoutSeconds: -1` 关闭这两个超时。这是避免长任务被宿主默认超时打断的一种选择，不是强制要求。
- 用户可以自行设置正数超时；不据此增加固定返修或任务预算。
- `node` / `pi` 在 GUI 或精简 PATH 环境中可能无法找到，届时使用绝对路径。
- 已通过 agy `1.5.18` 后台 Review 和结果交付验证；MCP 级并发、取消和断开清理通过离线测试。尚未逐一测试 agy UI 中所有取消与并行操作。

初次接入也可用 `agy mcp add` 注册本地命令，再在配置文件中补充后台设置。当前本机帮助显示，MCP 子命令的 flags 应放在服务器名称之前。

### 8.4 给主模型的委派规则

建议随项目提供一小段可复制的规则，不另建大型 skill 工作流：

> 将大范围检索、批量代码修改、测试执行和长日志分析优先交给 `execute`。你负责目标、拆分、并行协调和结果判断。`review` 是可选的独立只读审查，可以按单任务或一组相关修改调用，也可以跳过。执行器返回困难时，由你决定继续、换方法或接手；不要为了固定次数机械重试。浏览器交互沿用宿主现有能力。不要为了获得执行过程而默认索取完整日志。

工具描述和 rules 不能保证所有宿主每次都作出相同的委派选择。已在本机 agy 验证：主模型知道保留架构与规划判断、将批量执行工作委派出去、Review 可选且可合并，同时继续使用 Browser 和其他 subagent。

### 8.5 Antigravity App / CLI 插件安装

通用 MCP 核心不依赖 agy。插件只注册一个 MCP 和一条短 `always_on` rule，没有 agents、skills 或 hooks。

- `npm run build:plugin` 生成 `build/antigravity/`，包含独立 `server.cjs`、`install.cjs`、配置示例和第三方许可，无需运行时 `node_modules`。
- `npm run package:plugin` 生成 ZIP 与 SHA-256；发行模板始终使用 `node` 与 `${PLUGIN_ROOT}/server.cjs`，不写入开发机绝对路径。
- 解压后执行 `node install.cjs`，或从源码运行 `npm run install:app`，直接安装到用户插件目录，不依赖 agy CLI。官方文档支持 App 从该目录发现插件。
- `npm run install:agy` 仍使用官方 CLI 校验和安装，在临时副本中个性化路径，不修改发行模板。
- 仅本机安装副本固定当前 Node 路径。更新保留外部自定义配置选择，普通插件配置留在宿主的 `PLUGIN_DATA`。
- 宿主命名空间为 `pi-agents-mcp_pi`，工具配置保持 eager 与后台运行。
- App 可在 Customizations → Installed 管理插件；CLI 使用 `/plugin` 或 `agy plugin disable/uninstall`。
- 安装器不改主模型、原生 subagent、已有全局规则和权限。用户按宿主提示授权；无界面验证使用精确的临时 MCP allow 规则。
- 安装器不删除个人数据；不替宿主承诺卸载后必然保留 `PLUGIN_DATA`。卸载前可备份。

源码 GitHub URL 不包含预构建入口，应使用 ZIP 或先构建安装。App 与 CLI 的实际 `PLUGIN_DATA` 不保证相同；需要共享时显式指定同一外部配置。

### 8.6 Windows 本机 pi 启动

MCP 调用运行它的机器上的 pi，不自动进入 WSL，也不连接开发机。

- 默认按 PATH 查找。Windows 额外检查 pi 配置目录的 `bin`、`%APPDATA%\\npm` 和当前 Node 目录，以处理桌面进程 PATH 缺失。
- 官方托管安装通过相邻的 `pi-launcher.js` 启动，仍由 pi 选择当前安装版本。
- npm 的 `pi.cmd` / `pi.bat` 根据相邻包的 `package.json`、`bin.pi` 找到真实 JavaScript 入口，不执行或解析 shell 命令字符串。
- 显式 JavaScript 入口通过当前 Node 执行；原生可执行文件正常启动。未知 shell 包装脚本报错，用户可指定实际入口。
- 参数仍是数组，任务仍经 stdin；包含空格、中文和 shell 特殊字符的路径不通过字符串拼接执行。
- 凭据由该机器的 pi 读取，两个角色继续关闭所有扩展和嵌套 MCP。
- Windows 的 Git / Git Bash 配置遵循 pi 官方 Windows 文档；不另造 shell 环境。

Windows CI 验证进程、参数、路径、取消、安装和 MCP 链路，不能替代真实 Windows 桌面 App UI 与实际模型验收。

## 9. 现有项目参考与取舍

参考项目：[howznguyen/pi-delegate-mcp](https://github.com/howznguyen/pi-delegate-mcp)。

已查看其 README、package.json、目录结构以及 `src/pi/runtime.ts`、`src/permissions.ts`；没有完整审计或运行它。

其文档列出 pi 委派、后台运行、续接、steering、状态查询等能力，可作为接入方式的参考，但实际适用性仍需测试。其实现主要使用 pi SDK，而本稿建议先调用本机 CLI。

本次观察到的差异：

- 其 package.json 依赖 `@earendil-works/pi-coding-agent: ^0.84.3`；本机 pi 为 `1.5.2`，不能未经测试就假定 SDK 集成兼容当前环境。
- 默认以只读工具为基础，增加执行能力需要另外配置；本项目直接区分完整执行角色与只读角色。
- 提供强制初始化入口、模型范围规则、较多任务控制工具及状态栏；这些不是本项目第一版的需求。
- README 中部分关于 pi 的说明与当前版本不同，实际行为以当前 pi 文档和实测为准。

**本稿建议：参考接入经验，不直接 fork，也暂不把该项目作为运行时依赖。** 如果后续验证表明复用更简单，可以调整选择。当前仓库没有复制其源码；未来若复用代码，需要保留相应许可与归属。

## 10. 初始实现范围与验证

### 10.1 第一版实现范围

1. 本地 stdio MCP，两个工具：`execute`、`review`。
2. 角色配置：provider、model、thinking、附加提示词；Reviewer 可关闭。
3. 调用本机 pi CLI，收集最终答复，正确报告调用错误与取消。
4. 执行器完整执行能力、新会话及显式续接。
5. Reviewer 独立只读会话和基本 diff 材料准备。
6. 支持独立调用并发，不自建任务队列。
7. 提供 App / CLI 插件包装、无 CLI 安装器、ZIP 打包、宿主数据配置迁移和简短委派规则。

### 10.2 实现时需要验证的事项

这些是对 MCP 工具自身的开发验证，不是用户每个编码任务必须经过的流程：

- MCP 客户端能发现工具；关闭 Reviewer 后工具列表符合配置。
- provider/model/thinking 的实际选择符合配置，不意外继承全局默认。
- 自定义模型可用；不支持的 thinking 档位能说明归一化行为。
- 执行器能完成包含读写与测试命令的小任务。
- Reviewer 实际工具列表只有只读工具，不能通过扩展或 MCP 恢复写入口。
- diff 输入覆盖 staged、unstaged、untracked；能处理非 Git 目录和没有 HEAD 的仓库。
- 执行器续接正确会话，Reviewer 不继承执行器历史。
- 并发调用没有被服务端全局锁串行化。
- agy 后台呈现、完成结果交付和取消行为可用。
- 最终输出没有夹带大量工具日志；stdout 不被非 MCP 日志污染。
- 进程失败、输出截断和取消不会被包装成完整成功。

不为了证明普遍最优而先建设基准平台。接入后用少量真实任务观察是否确实减少主模型的执行负担，再按需要改进。

### 10.3 暂不实现

- 运行中 steering、双向交互问答与通用 RPC 客户端。
- 多种执行后端并存、远程 HTTP 模式或跨机器调度。
- 自动 Review、自动返修、自动风险分级和测试闸门。
- 独立任务数据库、仪表盘、状态栏、费用统计平台。
- 强制快照、自动合并、文件白名单与并发锁。

## 11. 当前状态与参考依据

### 11.1 当前环境核查

- 本机 pi：`1.5.2`。
- 本机 agy：实现验证时为 `1.5.18`，初次设计核查时为 `1.5.17`。
- 已完成 pi CLI、stdio MCP、会话续接、只读工具和插件实际调用验证。
- GLM-5.3-Flash 完成写文件和测试；GLM-5.4 找到故意放入的缺陷，Review 前后文件内容未变。
- v0.1 已通过 agy 后台 Review 验证；v0.2 已由 agy 启动新插件并创建宿主数据目录配置。本轮主模型因额度返回 429，未把这次对话记为完整成功。
- v0.2 在标准 MCP 客户端中的真实 pi 执行、审查和旧会话续接均通过。
- Windows / Linux CI 与未覆盖范围见 `docs/verification.md`。

### 11.2 仓库状态

仓库包含 TypeScript MCP 核心、离线测试、真实模型烟雾脚本、agy 插件模板和安装脚本。生成的 `dist/`、`build/`、依赖和个人运行记录不提交。插件已在本机安装并启用。

项目已选择 MIT License；GitHub 仓库仍为私有，尚未发布 npm 包。选择许可证不自动改变仓库可见性或执行发布。

### 11.3 参考资料

- [MCP stdio transport](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio)：客户端启动本地子进程，使用标准流通信。
- [Antigravity MCP](https://antigravity.google/docs/mcp?app=cli)：stdio 配置、工具后台运行、eager 加载与超时。
- [Build plugins](https://antigravity.google/docs/build-plugins/)：插件目录、路径变量、安装和校验。
- [Rules](https://antigravity.google/docs/rules/)、[Plugins](https://antigravity.google/docs/plugins/) 与 [Customization discovery](https://antigravity.google/docs/customization-discovery/)：规则加载、App 手动安装、组件发现与启停。
- [pi Windows](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/windows.md) 与 [官方 Windows 安装器](https://pi.dev/install.ps1)：原生命令环境及托管 launcher 布局。
- [Node child_process](https://nodejs.org/api/child_process.html#spawning-bat-and-cmd-files-on-windows)：Windows `.cmd` 不是可直接以 `shell: false` 运行的原生程序。
- [Antigravity Custom subagents](https://antigravity.google/docs/subagents/)：原生子代理是可选组织方式，不是调用外部 pi 的必要条件。
- [pi CLI Integration](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/cli-integration.md)：print、JSON、RPC 与 SDK 的区别。
- [pi Command Line](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/cli.md)：会话、工具和资源加载参数。
- [pi SDK](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/sdk.md)：未来需要直接控制会话时的备选接口。
- [智谱 GLM 模型与思考档位切换](https://docs.bigmodel.cn/cn/coding-plan/latest-model)：GLM-5.4 档位映射。
- [pi-delegate-mcp](https://github.com/howznguyen/pi-delegate-mcp)：相近项目，仅作参考，未验证与当前环境的兼容性。

pi 行为同时核对了本机安装目录下的 `docs/cli.md`、`docs/cli-integration.md`、`docs/rpc.md`、`docs/sdk.md` 和 `docs/mcp.md`。版本变化时应重新核查具体 CLI 行为，不把本文示例当成跨版本承诺。
