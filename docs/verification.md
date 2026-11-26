# 验证记录

## v0.2：插件数据目录、Windows 与 App 安装

验证日期：2026-11-26。

### 已完成

- 本机 Linux：TypeScript 检查通过，36 项离线测试通过，2 项 Windows 专属测试跳过。
- GitHub Windows 原生 runner：38 项全部通过，0 跳过，覆盖 npm/官方托管入口解析、PATH 缺失、取消与子进程清理、MCP stdio、中文/空格路径和安装更新。
- GitHub Linux runner：36 项通过，2 项 Windows 专属测试跳过。
- 两个平台均完成独立 ZIP 打包。安装器在没有 agy/npm PATH 的环境中仍成功复制插件；发行模板没有本机 Node/config 绝对路径。
- 最终代码 CI：[45839904073](https://github.com/shenjiecode/pi-agents-mcp/actions/runs/45839904073)，对应代码 `56b376f`。
- Linux 与 Windows runner 另外安装了真实 `@earendil-works/pi-coding-agent@1.5.2`，均通过本项目的入口解析运行 `--version` 和禁用扩展/MCP的 `--help`。Windows 实际由 `node.exe` 启动包内 `dist/bundle/cli.js`。此项没有模型调用或模型凭据。
- 官方 `agy plugin validate --strict` 通过，仍只有 1 个 MCP、1 条 rule，无 agents/hooks。
- 本机通过 `npm run install:app` 升级到 0.2.0，又完成 `npm run install:agy` 重复更新；`agy plugin list --json` 识别插件并保持启用，个人配置未被覆盖。
- agy 首次连接时在其真实 `PLUGIN_DATA` 创建迁移配置。原 `~/.config/pi-agents-mcp/config.json` 的 SHA-256 未变，执行器与审查器模型未变；迁移配置明确保留原状态目录。
- 升级后的标准 MCP 实际调用通过：GLM-5.3-Flash 写文件、跑 Node 断言并续接；GLM-5.4 发现故意放入的减法错误，审查未修改目标文件。
- 使用迁移后的配置恢复一条真正的 v0.1 会话，正确回忆先前仅在对话中保存的口令。未重新创建或搬动该会话。
- `npm audit`：0 vulnerabilities。ZIP 打包使用开发依赖 `fflate@0.8.3`，不将该开发工具添加到 MCP 运行时。

### 限制与本轮阻塞

- 本轮 agy 对话请求遇到 `RESOURCE_EXHAUSTED` / HTTP 429（主模型第三方额度耗尽）。插件连接及配置迁移已发生，但没有完成本轮主模型回答，不能记为 v0.2 的完整 agy 模型端到端成功。没有为绕过额度切换主模型或修改权限。
- Windows 的 38 项为真实 Windows OS 上的离线测试；模型通过测试夹具模拟。另有真实 pi CLI 启动检查，但仍没有 Windows 上的真实模型调用。
- 尚未在用户的 Windows Antigravity App 窗口中进行启用、授权、后台呈现等 UI 验收。
- 尚未验证 macOS、任意自定义 Windows shell 包装器和所有第三方 MCP 客户端。

以下保留 v0.1 的历史验证结果，不将它冒充成本轮重新执行的结果。

---

# v0.1 验证记录

验证日期：2026-11-26。环境：Linux、Node.js `24.14.1`、pi `1.5.2`、agy `1.5.18`。

## 1. 离线测试

执行：

```bash
npm run check
npm test
```

结果：TypeScript 检查通过，16 项测试全部通过，不调用真实模型。

覆盖：

- stdio MCP 握手、工具发现和调用。
- 执行器完整内置工具，两个角色都禁用扩展与嵌套 MCP。
- Reviewer 只读参数和独立会话。
- 执行器续接、模型配置保持、工作目录匹配。
- 不同会话并发，同一会话重复运行的错误报告。
- 启动失败、非零退出、输出长度截断、空答案、只有启动日志而没有新模型答案。
- 失败续接不错误返回上一轮成功答复。
- MCP 请求取消和连接关闭时清理运行，包括分离进程组的子进程。
- staged、unstaged、untracked 文件材料；非 Git、新建无 HEAD 仓库、无效基线。
- Reviewer 关闭后不暴露工具。
- 打包后的独立 `server.cjs` 离开源码目录仍能运行。

## 2. 插件构建、安装与更新

执行：

```bash
npm run validate:agy
npm run install:agy
agy plugin list --json
```

结果：官方严格校验通过，识别到：

- 1 个 MCP server：`pi`。
- 1 条 rule：`pi-delegation.md`。
- 0 个 agents、0 个 hooks、0 个 skills。

缺少 logo 仅产生 informational note，不是校验警告或错误。

插件已安装到 `~/.gemini/config/plugins/pi-agents-mcp/` 并启用。重复安装成功替换插件副本；安装前后个人模型配置的 SHA-256 一致。

没有修改主模型设置、已有全局 rules 或全局权限。

## 3. 真实模型烟雾测试

执行独立插件 bundle 的测试：

```bash
npm run test:live -- --entry ~/.gemini/config/plugins/pi-agents-mcp/server.cjs
```

模型：

- executor：`zai-coding-cn/glm-5.3-flash`，`high`。
- reviewer：`zai-coding-cn/glm-5.4`，`high`。

结果：

1. 执行器在临时 Git 仓库创建加法模块与 Node 断言脚本，并运行验证；测试脚本另行运行断言也通过。
2. 同一执行器会话续接后能正确回忆只放在上一轮对话、未写进文件的测试口令。
3. 测试程序故意把加法改为减法，Reviewer 实际读取文件并指出该缺陷。
4. 审查前后的目标文件内容一致。
5. pi 会话记录确认 Reviewer 声明的工具只有 `read`、`grep`、`find`、`ls`，实际调用没有写工具或 shell。

这证明调用链路与只读工具配置可用，不代表所有审查意见都正确。审查结果仍由主模型判断；不能从当前代码错误推断作者历史上是否运行过测试。

## 4. agy rules 验证

在启用插件的新 agy headless 会话中，只要求说明任务分工，没有让它执行修改。

主模型实际识别到：

- server：`pi-agents-mcp_pi`。
- 工具：`mcp_pi-agents-mcp_pi_execute`、`mcp_pi-agents-mcp_pi_review`。

其答复明确保留架构判断、规划、并行协调与最终裁决；把 60 个文件的批量迁移和长日志分析交给执行器；Review 可选，可用共同 `base_ref` 合并审查多项 diff；Browser、research、self 等能力继续可用，小改动可以直接完成。

这是一轮实际行为检查，不是“模型今后每次都必然遵循”的保证。插件没有移除宿主的工具或 subagent。

## 5. agy 后台 Review 端到端验证

先验证默认 headless 权限：agy 未获授权时拒绝 MCP 调用，stderr 明确说明无法弹出审批。该行为属于宿主权限规则，不是 MCP 连接失败。

随后只为本次会话设置：

```json
{
  "permissions": {
    "allow": ["mcp(pi-agents-mcp_pi/review)"]
  }
}
```

结果：

- agy 调用了插件的 `review`。
- agy 报告主 agent 空闲、正在等待一个后台任务。
- MCP 返回 `completed` 与 GLM-5.4 的具体审查发现。
- 后台完成后主模型继续回复，说明减法错误及其对断言的影响。

未使用 `--dangerously-skip-permissions`，未永久修改权限配置。

本机 `agy mcp list` 显示没有独立配置的 MCP server，但插件里的 MCP 在会话中正常加载。这一版本应结合 `agy plugin list --json`、会话 `/mcp` 和实际调用判断，不重复注册同一个 server。

## 6. 尚未覆盖的范围

- Windows 和 macOS。
- 依赖 pi provider 扩展的模型：当前明确不加载扩展，不支持此类配置。
- agy TUI 中所有取消、并行及长时间离线恢复场景。
- 每一种 MCP 客户端的后台任务和超时机制。
- 对真实大项目的长期成本、速度或缺陷率对比。
- 主动脱离进程树、已变成外部服务的任务清理。

源码、配置示例和测试脚本已纳入仓库；实际会话、临时测试文件、个人配置和权限测试日志仅保存在本机，不提交。
