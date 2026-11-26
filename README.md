# pi-agents-mcp

通过本地 stdio MCP 调用两个可配置的 pi Agent：`execute` 负责执行，`review` 负责独立只读审查。支持通用 MCP 客户端，并提供 Antigravity App / CLI 插件。

主模型保留思考、规划、编排和最终判断；Browser、research、self 等 subagent 照常使用。Review 可跳过，也可一次审查多个相关 diff。没有强制审查、自动返修或任务队列。

## 安装到 Antigravity App（Windows / Linux）

前提：

- Node.js >=22.19。
- **这台机器上**已安装并配置好的 pi；先确认 `pi --version` 和正常模型调用可用。
- Windows 建议安装 Git for Windows，提供 Git diff 和 pi 的 Git Bash 环境。

从私有仓库的 [Releases](https://github.com/shenjiecode/pi-agents-mcp/releases) 下载 `pi-agents-mcp-0.2.0.zip`，解压后进入其中的 `pi-agents-mcp` 目录，执行：

```powershell
node .\install.cjs
```

Linux 使用 `node ./install.cjs`。**不需要安装 agy CLI，不需要在解压目录运行 npm install。** 安装器会复制 MCP 与 rule 到：

```text
Windows: %USERPROFILE%\.gemini\config\plugins\pi-agents-mcp\
Linux:   ~/.gemini/config/plugins/pi-agents-mcp/
```

打开或重启 Antigravity App，在 **Customizations → Installed** 检查插件并按宿主要求授权。若插件之前被停用，需要手动启用；安装器不放宽权限或替换主模型。

安装器只为本机安装副本固定 Node 路径；ZIP 内仍是可移植模板。安装后解压目录可以移走。更换 Node 安装位置后重新运行安装器。

可选：`node install.cjs --config /absolute/path/existing-config.json` 使用已有外部配置；`--target` 指定插件目录本身，而不是其父目录。

平台验证范围见 [验证记录](docs/verification.md)。Windows 离线 CI 与真实 Windows 桌面 App 验收是两回事，不把前者描述成后者。

## 从源码安装或打包

```bash
gh repo clone shenjiecode/pi-agents-mcp ~/Codes/projects/pi-agents-mcp
cd ~/Codes/projects/pi-agents-mcp
npm ci

npm run install:app     # 无需 agy CLI，直接安装全局插件
npm run install:agy     # 使用官方 agy CLI 严格校验并安装
npm run package:plugin  # 生成可分发 ZIP 与 SHA-256 文件，不安装
```

按需选择一项安装命令，不必重复安装。源码仓库目前为私有，需要访问权限；尚未发布 npm 包，也不支持直接把未构建的源码 GitHub URL 当成插件安装。

`build/antigravity/` 和 ZIP 始终保留通用路径。更新时运行同一安装命令即可，个人配置不会随插件目录替换而丢失。

## 模型配置放在哪里

插件模式使用 Antigravity 官方注入的路径：

```text
${PLUGIN_ROOT}/server.cjs     可替换的插件程序
${PLUGIN_DATA}/config.json    持久化的个人配置
${PLUGIN_DATA}/state/         新安装的会话和运行记录
```

`${PLUGIN_DATA}` 是宿主传入的实际目录，不是需要用户手写的文件夹名。不要硬编码其内部存储位置；App 与 CLI 提供的目录也不保证相同。

- 第一次连接时创建配置，包含可修改的 GLM 模型示例；不会自动发起模型调用。
- MCP 初始化信息与工具返回的 `config_path` 包含实际配置路径。首次创建或导入时，stderr 也会打印该路径。
- 可以让主模型告诉你当前配置路径，再编辑文件；配置内容不会放进插件代码目录。
- 从 v0.1 升级：若插件数据目录尚无配置，复制原独立配置，**保留原文件**；相对路径转为原位置的绝对路径，并继续使用原状态目录，以保留已有 `session_id`。不会自动搬动历史会话。
- 已有插件配置不会被覆盖，即使内容写错也会报错，不会悄悄重置模型。
- 外部 `--config` 与 `PI_AGENTS_CONFIG` 优先于插件目录，不自动创建或覆盖这些显式指定的文件。多个宿主需要共用配置时，可指定同一个外部文件。

独立 MCP 模式没有 `PLUGIN_DATA` 时，默认位置为：

- Linux/macOS：`~/.config/pi-agents-mcp/config.json`，支持 `XDG_CONFIG_HOME`。
- Windows：`%APPDATA%\pi-agents-mcp\config.json`。
- 独立状态目录：Linux/macOS 使用 `~/.local/state/pi-agents-mcp/`，Windows 使用 `%LOCALAPPDATA%\pi-agents-mcp\`；支持 `XDG_STATE_HOME` 和配置中的 `stateDir`。

### 配置示例

```json
{
  "pi": {
    "command": "pi"
  },
  "stateDir": "./state",
  "roles": {
    "executor": {
      "provider": "zai-coding-cn",
      "model": "glm-5.3-flash",
      "thinking": "high",
      "prompt": "完成任务，简述修改、实际验证与未解决问题。"
    },
    "reviewer": {
      "enabled": true,
      "provider": "zai-coding-cn",
      "model": "glm-5.4",
      "thinking": "high",
      "prompt": "独立审查一个或多个修改，区分 Blocker 与 Nit，说明依据和不确定性。"
    }
  }
}
```

- provider、model、thinking 分别指定，不绑定 GLM；需要本机 pi 能使用对应模型。
- API Key 留在 pi 的 `auth.json` 或环境变量中，不放进本项目。
- `pi.agentDir` 可选，指定已有 pi 配置目录。配置内相对路径以该配置文件所在目录为基准。
- 新调用读取新配置；续接执行器保持原会话角色配置，更换模型请另开会话。
- 不需要 Reviewer 时设 `"reviewer": { "enabled": false }`，重新连接 MCP 刷新工具列表。
- thinking 可能被 pi 或模型服务映射；结果分别报告请求档位及可观测到的 pi 档位，不宣称已观察服务端内部计算。

### Windows 如何找到 pi

MCP 调用**运行它的本机** pi，不连接这台项目开发机，也不自动进入 WSL。

1. 默认在当前进程 PATH 查找 pi。
2. Windows 的 PATH 未找到时，依次尝试 pi 配置目录的 `bin`（默认 `%USERPROFILE%\.pi\agent\bin`）、`%APPDATA%\npm` 和当前 Node 所在目录。
3. 官方托管安装使用相邻的稳定入口 `pi-launcher.js`；npm 安装读取相邻 pi 包的 `package.json` 中 `bin.pi`。两者都由 Node 启动 JavaScript，不执行或拼接 `.cmd` 命令字符串。
4. 自定义安装位置可在 `pi.command` 中指定本机 pi 可执行文件或 JavaScript 入口。未知 shell 包装脚本会报错，不擅自猜其参数。

例如：

```json
{
  "pi": {
    "command": "C:/Users/你的用户名/AppData/Roaming/npm/node_modules/@earendil-works/pi-coding-agent/dist/cli.js"
  }
}
```

这是配置中的 `pi` 部分，需要合并进完整角色配置；路径须按实际安装位置修改。Windows JSON 路径可用 `/`，或将每个 `\` 写成 `\\`。

执行器与 Reviewer **都禁用扩展和嵌套 MCP**。执行器使用完整内置工具；Reviewer 只有 `read,grep,find,ls`。项目 `AGENTS.md` 等规范照常读取。依赖 provider 扩展的模型不在当前支持范围内。

## 两个工具

### execute

参数：`prompt`、绝对路径 `cwd`；可选 `session_id` 续接本工具此前返回的执行器会话。

用于大范围检索、编码、批量重构、测试和长日志分析。不同会话可并行，不加全局单写限制。主模型协调修改范围和冲突。

### review

参数：`prompt`、绝对路径 `cwd`；可选 `base_ref`，默认为 `HEAD`。

每次使用新的只读上下文。准备当前工作区相对基线的 diff 和未跟踪文件清单，再按需读取相关文件。可以通过共同基线一次审查多个改动；不强制冻结工作区。

结果包含模型、thinking、会话 ID、最终文本及本地记录路径。`completed` 仅表示模型运行完成，不代表代码通过验收。较长答复明确标记截断，完整答案留在 `output_path`。

## agy rules 与权限

插件只有 MCP 和一条 [always_on rule](integrations/antigravity/rules/pi-delegation.md)，没有 agents 或 hooks：

- 主模型保留自己的推理、架构判断、规划、拆分、协调和最终裁决。
- 大批量执行工作优先交给 `execute`，小改动可以自己做。
- `review` 可选，可看一个或多个 diff；不强制每次修改后调用。
- Browser、research、self 和其他原生或第三方 subagent 照常使用。

rules 是模型指引，不保证每次委派选择相同。插件不修改全局 rules、主模型或权限。

宿主命名空间为 `pi-agents-mcp_pi`。工具使用 eager 加载和宿主后台任务机制；没有额外的轮询 API。

agy 交互模式按提示授权。headless 模式不能弹出审批，需已有授权，或仅为本次运行精确放行：

```bash
agy --settings '{"permissions":{"allow":["mcp(pi-agents-mcp_pi/review)"]}}' \
  --print '请使用 pi 的 review 审查当前项目……'
```

`execute` 可以执行任意命令，应理解权限后再授权；安装器不使用 `--dangerously-skip-permissions`。

本机 agy `1.5.18` 的 `agy mcp list` 没有列出插件附带的 MCP，但会话能正常加载。使用 `agy plugin list --json`、会话 `/mcp` 或实际调用检查，不要重复注册。

## 更新、停用和卸载

更新时下载新 ZIP 并再次运行 `node install.cjs`，或在源码目录 `git pull --ff-only && npm ci` 后重新安装。安装副本会替换，已有个人配置保留。

App 在 Customizations → Installed 管理插件；CLI 可使用：

```bash
agy plugin disable pi-agents-mcp
agy plugin enable pi-agents-mcp
agy plugin uninstall pi-agents-mcp
```

项目安装器不删除个人配置或历史运行记录；宿主对 `${PLUGIN_DATA}` 的卸载清理策略不由本项目控制，卸载前可自行备份。v0.1 的原独立配置和状态目录仍保留。

## 通用 MCP 客户端

```bash
npm ci
npm run build
node dist/index.js --config /absolute/path/config.json
```

由客户端以 `command: "node"`、`args: ["/absolute/path/dist/index.js", "--config", "/absolute/path/config.json"]` 启动，无需 HTTP 服务或端口。agy 专属的 `background`、`eager` 和 `timeoutSeconds` 设置不要直接套用到其他客户端。

## 开发与验证

```bash
npm run check
npm test              # 离线测试，不调用真实模型
npm run validate:agy  # 官方插件结构校验，需要 agy CLI
npm run package:plugin
npm run test:live -- --config /absolute/path/config.json  # 消耗真实模型额度
```

GitHub Actions 在 Linux 与 Windows 上运行离线测试和打包。实际结果、真实模型调用和未覆盖范围见 [验证记录](docs/verification.md)。Reviewer 的只读是工具边界，不是 OS 沙箱；取消会尽力清理 pi 及其子进程，不承诺清理已主动脱离进程树的服务。

设计与开发边界见 [docs/design.md](docs/design.md)、[AGENTS.md](AGENTS.md)。项目采用 [MIT License](LICENSE)。仓库目前仍为私有，尚未发布 npm 包；插件保留第三方依赖各自的许可声明。
