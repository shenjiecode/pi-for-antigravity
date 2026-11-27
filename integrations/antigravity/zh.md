# Pi for Antigravity — 插件包说明

<img src="assets/logo.png" alt="Pi for Antigravity logo" width="128" height="128">

[English](README.md) · [简体中文](zh.md)

将 Antigravity App / CLI 连接到本机 `pi` CLI，包含一个 stdio MCP 服务（`execute`、`review`）和一条 `always_on` 委派规则。

## 前置要求

- **Node.js >= 22.19**
- 本机已完成配置与认证的 **`pi`** CLI（Windows 还需 Git / Git Bash）

## 安装与更新

解压后在 `pi-agents-mcp/` 目录运行：

```bash
node ./install.cjs
```

无需 `npm install` 或 `agy` CLI。默认安装目录：

- Windows：`%USERPROFILE%\.gemini\config\plugins\pi-agents-mcp\`
- Linux/macOS：`~/.gemini/config/plugins/pi-agents-mcp/`

重启 Antigravity App，在 **Customizations → Installed** 检查启用状态。可选参数：`--target /abs/plugin-dir`、`--config /abs/existing-config.json`。重新运行即可更新并保留个人配置。

## 配置

首次连接 MCP 时，会从 `config.example.json` 生成 `${PLUGIN_DATA}/config.json`（状态目录 `${PLUGIN_DATA}/state/`）。请修改为你本机 `pi` 可用的 provider 与模型。实际路径见 MCP 初始化信息、stderr 或返回结果的 `config_path`。

- 设 `"reviewer": { "enabled": false }` 并重连 MCP 可关闭 `review`。
- 两个角色均禁用 `pi` 扩展与嵌套 MCP（`--no-extensions --no-mcp`）。
- 优先级：`--config` → `PI_AGENTS_CONFIG` → `${PLUGIN_DATA}/config.json` → 独立用户配置。

## 管理与许可

可在 **Customizations → Installed** 或通过 `agy plugin disable|uninstall pi-agents-mcp` 停用/卸载。

采用 MIT 许可，详见 `LICENSE` 与 `THIRD_PARTY_NOTICES.txt`。仓库：https://github.com/shenjiecode/pi-for-antigravity
