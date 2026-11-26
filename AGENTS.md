# AGENTS.md

## 项目状态

已实现本地 stdio MCP 和 Antigravity App / CLI 插件包装。先阅读 `README.md` 和 `docs/design.md`。不要把尚未验证的平台或模型行为描述成已通过测试。

## 必须保留的产品边界

- 项目是可配置的 pi 执行 / 只读审查 MCP，不是工作流编排平台。
- 主模型决定任务拆分、并行、是否 Review、返修和交付。
- 执行器保留完整执行能力；不要擅自加入文件白名单、强制 worktree、固定单写或逐命令审批。
- Reviewer 使用独立上下文，并在工具层面只读。不能为了补跑测试给它任意 shell 或可写扩展入口。
- 不加入自动 Review、失败计数、错误指纹、固定返修轮次或程序化质量闸门。
- 不绑定具体主模型、provider 或 GLM 型号；模型与 thinking 通过角色配置指定。
- 只提供两个业务工具，通过本机 pi CLI 执行。后台任务使用宿主能力，不建设任务数据库和轮询 API。
- 执行器和 Reviewer 都禁用 pi 扩展及嵌套 MCP；执行器保留完整内置执行工具。不要自动加载微信桥接等扩展。
- agy 集成只包装 MCP 与一条短 rules，不修改主模型，不注册接管型 agent，不添加 hooks，不限制原生 Browser 或其他 subagent。
- 参数解析、stdio 协议、进程退出与取消等必要实现可以正常处理；不要把这些扩展成业务调度策略。

## 实现与验证

- 在开始使用 pi SDK、RPC、扩展或更改 pi 资源加载行为前，读取当前版本的相关官方文档和示例，不照搬过时接口。
- 既有项目 `pi-delegate-mcp` 仅是参考，没有被完整审计或验证兼容性；复制代码时必须遵守原许可与归属要求。
- 不将 API Key、pi 凭据、个人运行日志或会话文件提交到仓库。
- 模型输出、测试执行和审查意见由主模型判断；本工具正常返回不等于代码通过验收。
- `npm test` 为离线测试；`npm run validate:agy` 为插件结构校验；`npm run test:live` 会真实调用模型并消耗额度，需明确告知。
- `npm run install:app` / `node install.cjs` 不依赖 agy CLI；`npm run install:agy` 使用官方 CLI。两者均保留个人配置，不放宽宿主权限。
- 插件模式优先使用宿主注入的 `PLUGIN_DATA`，不猜测其物理位置。`PLUGIN_ROOT` 是可替换代码目录，不存放用户配置。
- 保持发行 ZIP 可移植；仅本机安装副本固定 Node 路径。Windows pi 通过本机 JavaScript 入口或原生可执行文件启动，不拼接任务为 shell 字符串。
- Windows CI、真实 pi CLI 无模型测试、真实模型调用和桌面 App 验收必须分别报告。
