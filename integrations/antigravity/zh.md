# Pi for Antigravity — Antigravity App / CLI

<img src="assets/logo.png" alt="Pi for Antigravity logo" width="128" height="128">

[English](README.md) · [简体中文](zh.md)

非官方插件，通过本机已有的 pi CLI 为 Antigravity 提供执行与审查。安装内容只有一个 stdio MCP 和一条简短的 always-on rule，提供两个工具：

- `execute`：调查、修改文件、重构、运行测试和分析日志。
- `review`：可选的独立只读审查，可以覆盖一次修改或多项相关修改。

主模型保留思考、规划、协调和最终判断；原生 Browser 及其他 subagent 照常使用。不安装接管型 agent、hook 或强制工作流。

## 刻意保留的范围

这是简单的执行与审查入口，不是通用 Agent 平台。配置只覆盖必要运行路径，以及两个角色的模型、thinking 和附加指令，不为 pi 的每项能力再提供一层设置。

- 调用**已有的 pi CLI**，不捆绑 pi，不嵌入或提供 pi SDK，不代为安装、升级 pi。
- 不提供模型登录、API Key、密钥库、订阅、额度或模型访问授权。用户自行配置、认证 pi，并承担模型费用。
- 不强制审查，不自动返修，不提供工作流引擎、任务队列、预算控制或验收闸门。
- 两个角色都禁用 pi 扩展和嵌套 MCP，因此不支持依赖 provider 扩展的模型。
- 没有 HTTP 守护服务、远程执行服务或自动 WSL 桥接。每次调用启动本机 pi，但模型推理仍可能使用远程 provider。

执行器保留完整内置工具，可以修改文件和执行命令。Reviewer 只有 `read,grep,find,ls`；这是工具边界，不是 OS 沙箱，pi 仍会保存自身日志和会话。`completed` 只表示模型运行结束，不表示代码通过验收。

## 从 ZIP 安装，无需 agy CLI

需要 Node.js **>=22.19**，以及当前机器上已完成认证、可以正常调用模型的 pi。先检查 `pi --version` 和普通模型请求。Windows 应准备 pi 所需的 Git/Git Bash 环境，通常由 Git for Windows 提供。

解压 ZIP，在其中的 `pi-agents-mcp` 目录打开终端：

```bash
node install.cjs
```

不需要 `npm install` 或 agy CLI。默认安装位置：

- Windows：`%USERPROFILE%\.gemini\config\plugins\pi-agents-mcp\`
- Linux/macOS：`~/.gemini/config/plugins/pi-agents-mcp/`

打开或重启 Antigravity App，在 **Customizations → Installed** 检查插件。如果此前停用，手动启用，再按宿主提示授权 MCP。安装器不修改主模型、全局 rules 或权限。

只有安装副本固定本机 Node 路径，ZIP 保持可移植；Node 移动后需重新安装插件。安装后不再依赖解压目录。

可选参数：`--target /absolute/plugin-directory` 和 `--config /absolute/path/existing-config.json`。target 指插件目录本身；显式配置文件必须已经存在。

## 配置与更新

宿主提供 `PLUGIN_ROOT`（可替换代码）和 `PLUGIN_DATA`（持久化数据）。首次连接 MCP 时初始化缺失的配置，之后运行任务再创建状态：

```text
${PLUGIN_DATA}/config.json
${PLUGIN_DATA}/state/
```

随包 GLM 示例**不包含模型使用权限**。请根据自己的 pi 配置修改 provider、model、thinking 和可选角色提示词。设为 `"reviewer": { "enabled": false }` 可关闭审查工具，然后重新连接 MCP；启用也不会自动审查。续接执行器保持保存的角色和运行入口设置，需要更换时另开会话。

MCP 初始化信息、首次设置的 stderr 消息和结果 `config_path` 会显示实际路径。不要猜测宿主内部数据目录，也不要把个人设置放在 `PLUGIN_ROOT`。App 与 CLI 目录可能不同，凭据继续由 pi 管理。

存在 v0.1 独立配置且插件配置缺失时，会复制一次。原文件保留，状态仍使用原目录，因此旧会话 ID 可以继续使用。已有插件配置不会被替换。重新运行安装器即可更新，显式选择的外部配置路径也会保留。

优先级：`--config` → `PI_AGENTS_CONFIG` → 宿主 `PLUGIN_DATA` → 独立运行默认目录。独立配置默认位于 `~/.config/pi-agents-mcp/config.json`（支持 XDG）；Windows 为 `%APPDATA%\pi-agents-mcp\config.json`。

## Windows pi 启动

先检查 PATH，再检查 pi 配置目录的 `bin`、`%APPDATA%\npm` 和 Node 目录。官方托管安装使用相邻的 `pi-launcher.js`；npm 包装入口解析到已安装包的 JavaScript bin。两者都通过 Node 执行，不拼接 shell 命令字符串。

特殊安装方式可将 `pi.command` 指向实际 JavaScript 入口或原生可执行文件。不会自动进入 WSL 或连接其他电脑。

## 源码安装、管理与验证

在源码目录执行：

```bash
npm ci
npm run install:app
```

也可运行 `npm run install:agy`，通过官方 CLI 校验和安装。源码仓库目前不是可直接安装的 GitHub 插件根目录；尚未发布 npm 包或上架插件市场。

App 中使用 Installed 面板停用或卸载；CLI 使用 `agy plugin disable pi-agents-mcp` / `agy plugin uninstall pi-agents-mcp`。本安装器不删除个人配置或会话，但宿主的数据清理规则不由本项目控制，有需要时卸载前备份。

v0.2 验证记录中，Windows CI 的 38 项离线测试通过；Linux 36 项通过、2 项 Windows 专属测试跳过。两边均在无模型调用的情况下启动了真实 pi `1.5.2`，Linux 真实模型执行与审查通过。Windows 真实模型调用和桌面 App 验收尚未完成；v0.2 完整 agy 对话复测因额度不足（429）阻塞。

详情见[仓库中文说明](https://github.com/shenjiecode/pi-for-antigravity/blob/main/zh.md)与[验证记录](https://github.com/shenjiecode/pi-for-antigravity/blob/main/docs/verification.md)。仓库当前为私有，需要访问权限。

## 许可证

项目采用 MIT，见随包 `LICENSE`；第三方依赖许可见 `THIRD_PARTY_NOTICES.txt`。这不授予模型服务的使用权，也不代表本项目是 Google 或 pi 的官方发行版。

官方参考：

- https://antigravity.google/docs/build-plugins/#plugin-path-variables
- https://antigravity.google/docs/plugins/
