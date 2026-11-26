# pi-agents-mcp

通过本地 MCP 调用可配置的 pi Agent：一个负责执行，一个负责独立只读审查。支持通用 MCP 客户端，同时提供 **agy 插件安装包**，把 MCP 接入和委派 rules 一起安装。

主模型保留思考、规划、编排和最终判断；原生 Browser、research、self 及其他 subagent 照常使用。Review 可跳过，也可以一次审查多个相关 diff。没有强制审查、自动返修、失败计数或任务队列。

## 安装到 agy

前提：Node.js >=22.19、已配置模型和凭据的 pi CLI、已登录的 agy。当前在 Linux 上验证；未验证 Windows/macOS。

仓库目前是私有的，首次使用需要具有访问权限的 GitHub 账号：

```bash
gh repo clone shenjiecode/pi-agents-mcp ~/Codes/projects/pi-agents-mcp
cd ~/Codes/projects/pi-agents-mcp
npm ci
npm run install:agy
```

已经有 checkout 时，从 `cd` 开始即可。安装器会：

1. 构建无需 `node_modules` 的独立 MCP 文件。
2. 只在个人配置不存在时创建 GLM 配置示例，不覆盖已有配置。
3. 用 `agy plugin validate --strict` 校验。
4. 用 `agy plugin install` 安装或更新插件。

安装后开启一个新的 agy 对话，或在 `/plugin`、`/mcp` 中查看插件和连接状态。

### 文件放在哪里

| 内容 | 默认位置 |
| --- | --- |
| 源码 checkout | `~/Codes/projects/pi-agents-mcp/` |
| 安装后的插件 | `~/.gemini/config/plugins/pi-agents-mcp/` |
| 个人模型配置 | `~/.config/pi-agents-mcp/config.json` |
| 会话与本地输出 | `~/.local/state/pi-agents-mcp/` |

支持 `XDG_CONFIG_HOME`、`XDG_STATE_HOME`。安装时可以指定其他配置文件：

```bash
npm run install:agy -- --config /absolute/path/my-config.json
```

安装目录是副本，不是指向源码的链接；独立 bundle 不依赖 checkout 的位置。修改源码后需要重新安装。**不要在插件安装目录里保存个人模型配置**，那里会在更新时被替换。

当前源码仓库不直接支持 `agy plugin install <GitHub URL>`，也没有发布 npm 包。请使用上面的构建安装命令；不需要启动 HTTP 服务或配置端口。

## 配置模型

编辑 `~/.config/pi-agents-mcp/config.json`。安装器初始使用以下示例，并把 `pi.command` 解析为本机路径：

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

- provider/model/thinking 分别指定，不绑定 GLM；需要本机 pi 已能使用对应模型。
- API Key 留在 pi 的 `auth.json` 或环境变量中，不放进本项目。
- `pi.agentDir` 可选，指定已有的 pi 配置目录；`stateDir` 可选，指定本项目运行记录目录。相对路径以配置文件所在目录为基准。
- 执行器和 Reviewer **均不加载 pi 扩展及嵌套 MCP**。执行器有完整内置文件与 shell 工具；Reviewer 只有 `read,grep,find,ls`。依赖 provider 扩展才能使用的模型不在当前支持范围内。
- 项目 `AGENTS.md` 等规范仍可读取。执行器可加载正常项目设置与技能；Reviewer 跳过可执行项目配置和技能自动加载。
- 新调用读取最新角色配置；续接执行器保持原会话模型和提示词。更换模型请另开会话。
- 不需要审查器时，设 `"reviewer": { "enabled": false }`，重新连接 MCP/开启新对话以刷新工具列表。
- thinking 档位可能被 pi 或模型服务映射；结果会报告请求档位及可观测到的 pi 实际档位，不宣称已经观测服务端内部计算。

## 两个工具

### execute

参数：`prompt`、绝对路径 `cwd`；可选 `session_id` 续接本工具先前返回的执行器会话。

负责扫描、编码、批量重构、测试和长日志分析。不同会话可并行，不加全局单写限制。主模型协调修改范围和可能的冲突。

### review

参数：`prompt`、绝对路径 `cwd`；可选 `base_ref`（默认 `HEAD`）。

每次使用全新只读上下文。服务端准备当前工作区相对基线的 diff 及未跟踪文件清单，Reviewer 按需读取材料和相关文件。可以通过同一基线一次审查多个相关改动；不强制冻结工作区。

```json
{
  "cwd": "/absolute/path/project",
  "base_ref": "HEAD~3",
  "prompt": "一并审查最近三次修改及当前工作区。原始目标是……，重点检查……。"
}
```

程序返回角色、模型、thinking、会话 ID、最终文本和本地记录路径。`completed` 只表示模型运行完成，不代表代码通过验收。较长答复会明确标记截断，完整答案保存在 `output_path`。

## agy rules 与权限

插件带一条短 `always_on` rule：[pi-delegation.md](integrations/antigravity/rules/pi-delegation.md)。它告诉主模型：

- 保留自己的推理、架构判断、规划、拆分、协调和最终裁决。
- 大范围检索、批量修改、测试和长日志优先找 `execute`；小改动可以自己做。
- 可以先让 `review` 看一个或多个 diff，也可以不调用。
- Browser 和其他原生/第三方 subagent 不受限制，不必额外建立只负责转述 MCP 的中继 agent。

插件没有 agents 或 hooks，不更换主模型、不改写已有全局 rules，也不修改 agy 权限设置。rules 是模型指引，不能保证模型每次都会作出相同的委派选择。

插件里的 MCP server 名为 `pi`；agy 加命名空间后是 `pi-agents-mcp_pi`。工具设为 eager 加载和后台运行，使用 agy 自己的任务机制，不需要轮询接口。

**agy 仍然会按自己的权限规则审批 MCP 调用。** 交互模式按提示授权即可。headless 模式不能弹出审批时，未授权调用会被拒绝；可以只为本次运行放行需要的工具：

```bash
agy --settings '{"permissions":{"allow":["mcp(pi-agents-mcp_pi/review)"]}}' \
  --print '请使用 pi 的 review 审查当前项目……'
```

若希望长期放行，在 `/permissions` 中添加对应规则。`execute` 可执行任意命令，应理解其权限后再放行；安装器不会替你添加规则，也不使用 `--dangerously-skip-permissions`。

在本机 agy `1.5.18` 中，`agy mcp list` 没有列出插件附带的 MCP，但新会话能加载并调用它。检查插件应使用 `agy plugin list --json`、会话中的 `/mcp` 或实际调用，不要因此重复执行 `agy mcp add`。

### 更新、停用与卸载

```bash
# 在源码目录更新并重新安装；保留个人配置
git pull --ff-only
npm ci
npm run install:agy

agy plugin disable pi-agents-mcp
agy plugin enable pi-agents-mcp
agy plugin uninstall pi-agents-mcp
```

停用或卸载后，新会话不再加载该插件的 MCP 与 rules。个人配置和本地会话记录保留，避免卸载时误删。

## 不通过 agy 插件使用

通用 stdio MCP 客户端可以直接运行编译后的入口：

```bash
npm ci
npm run build
node dist/index.js --config /absolute/path/config.json
```

客户端配置示例：

```json
{
  "mcpServers": {
    "pi-agents": {
      "command": "node",
      "args": [
        "/absolute/path/pi-agents-mcp/dist/index.js",
        "--config",
        "/absolute/path/config.json"
      ]
    }
  }
}
```

MCP 进程由客户端启动。长任务需要客户端允许足够的调用时间；agy 专用的 `background`、`eager`、`timeoutSeconds` 设置不要直接套用到其他客户端。

## 开发与验证

```bash
npm run check         # TypeScript 检查
npm test              # 离线测试，不调用模型
npm run validate:agy  # 构建插件并用 agy 严格校验
npm run test:live     # 真实模型烟雾测试，会消耗额度
```

真实测试在临时目录验证写文件、运行测试、执行器续接、Reviewer 找到故意放入的缺陷，以及审查期间文件内容不变。会话与临时证据保留在本地，不提交仓库。

本机已验证：pi `1.5.2`、agy `1.5.18`、GLM-5.3-Flash 执行与 GLM-5.4 只读审查；agy 实际加载 rules 并完成后台 Review。详见 [验证记录](docs/verification.md)。

取消会终止当前 pi 运行并尽力清理其子进程；不承诺清理已主动脱离进程树的外部服务。Reviewer 的只读是工具边界，不是操作系统沙箱。

## 文档

- [设计文档](docs/design.md)
- [验证记录](docs/verification.md)
- [项目开发约定](AGENTS.md)

仓库为私有，项目尚未选择开源许可证或发布 npm 包。生成的插件包含第三方依赖许可声明。
