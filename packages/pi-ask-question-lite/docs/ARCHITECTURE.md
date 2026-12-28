# 架构 · pi-ask-question-lite

## 模块

| 模块 | 职责 |
|---|---|
| `src/index.ts` | 入口：默认导出扩展，转调 `createExtension`，并导出 `MARKDOWN_CACHE_LIMIT` 供测试 |
| `src/config/` | 读 `<agent-dir>/pi-ask-question-lite/config.json`；默认值、严格校验、按键格式与冲突检查、`maxHeightRatio` 夹取 |
| `src/schema/` | 唯一入参解析入口：生成 `Question[]`，拒绝未知键、空文案、越界与重复选项名，错误带字段路径 |
| `src/state/` | 问答状态机：单选/多选、焦点、备注与自定义草稿、折叠、推进与提交、中止 |
| `src/view/` | 纯渲染与文本：面板行、预览两栏布局、键提示、聊天记录摘要与展开结果 |
| `src/preview/` | 工具调用/结果文本与 `Text` 组件复用、预览 Markdown 缓存 |
| `src/component/` | 交互组件：挂载、按键分发、备注输入与自定义编辑器，确保出口只调用一次 |
| `src/extension/` | 工具注册、参数 schema、`renderCall` / `renderResult`、`execute`、宿主中止与 `herdr:blocked` 配对 |

## 依赖与边界

- 依赖图由 `scripts/import-graph.mjs` 检查（`pnpm check:imports`）。宿主包只在组件、预览、扩展与入口出现；`typebox` 只在 `src/extension/`；`node:` 只在 `src/config/`。
- 渲染层只读状态并接收传入的宽度、高度，不读 `process.stdout`，也不直接触碰宿主。`view/` 不反向调用 `state/` 的实现。
- 只支持交互式 TUI。`session_start` 时不在 TUI 就以 `hidden` 重新注册，模型不会先失败一次。不改激活集，因为它会写进会话，回到 TUI 后工具就没了。`execute` 仍保留检查。不提供 RPC/文件/网络答题通道。
- 问答组件占用编辑器槽位而非 overlay：保留上方对话可读与翻页行为，同时必须按 `ui.maxHeightRatio` 自行裁剪高度。

## 不变量与理由

### 入参与工具声明

- 入参只在 `schema/` 解析一次；下游只接收 `Question[]`，不再校验。题数、选项数受配置上限约束；标签去空白后不得为空或与同题其他选项重复。
- 工具声明 `constrainedSampling: { type: "json_schema", strict: "prefer" }`：支持严格采样的模型在生成阶段就按 schema 产出参数。不要加入严格子集不接受的 `anyOf` 或 `maxItems`；`minItems` 只能为 0 或 1。上限数值写进字段描述，不写进 schema 约束，否则整条工具会静默退回非严格。
- 工具声明 `executionMode: "sequential"`，避免同一轮并发调用把两个对话框叠在一起。

### 状态与出口

- `Answer` 只由 `state/` 的出口构造；`view/` 只读，不拼字段。
- 单选只有一个真值来源：切换到另一个选项或自定义答案时清掉旧选项的勾选、备注与预览；改回选项不携带自定义文本。多选每个选项各自保留备注，取消勾选连同草稿一起删除。
- 切回已答的题时焦点落在答案上（多选落在确认行），回看时按 Enter 不会改动答案。
- 编辑态按 Esc 只退回列表并保留草稿；提交备注使用已确认版本，重开编辑才带出草稿。列表态 Esc 中止整轮；部分提交只走提前提交键与多选确认行。
- `done(outcome)` 只调用一次；组件在结束后忽略后续输入。Esc、宿主 `signal` 与提交都走同一出口。
- Esc 中止同时返回 `terminate: true` 且 `answers` 为空，不把半成品当答案；宿主已经中止时不再重复调用 `ctx.abort()`。会话里会留下这条工具结果，文案需提醒模型不要原样重问。
- 宿主 `signal` 中止时关闭组件；挂载前已中止也要补发关闭。`herdr:blocked` 的 `active: true/false` 只在同一个 `try/finally` 里成对发出。

### 渲染与输入

- 面板宽度与高度一律由调用方传入；组件高度受 `ui.maxHeightRatio` 限制（夹到 0.2–0.8）。
- 并排布局按当前题全部左侧内容与 preview 源码行宽分栏，两栏各不少于 12 列，装不下就堆叠；同一题内左栏宽度固定，滚动或换高亮不改竖线位置。冲突空间时 preview 最多占一半，余列归左栏或右栏。
- 两种布局各自独立裁剪：堆叠先丢 preview、再丢 reason/备注、最后滚动选项窗口；并排左栏先丢 reason/备注再收选项窗口，右栏独立裁 preview，预算只按面板扣一次，互不补偿。右栏与题干顶对齐且不画标头。
- 预览 Markdown 按 `(原文, 列宽)` 缓存在组件实例中，上限 `MARKDOWN_CACHE_LIMIT`，命中移到队尾、超限淘汰队首，`invalidate()` 时重建。键必须同时含文本与列宽，避免旧列宽或旧内容复用到新布局。
- 可打印文本按整段判定：输入法一次提交的多字符、非 BMP 与组合 emoji 整段放行，出现任一 C0/DEL/C1 控制字符则整段拒绝。
- 响铃只在 `ui.bell` 为真且 `process.stdout` 可写时写一次；提交、中止与退出不再响。
- 回放缺少 `questions` 的旧记录时，`renderResult` 只信 `details`，退化成最小渲染而不抛错。

## 配置与排错约束

- 配置只读，加载时一次报全部错误：绝对路径加逐条 `path: reason`。未知键、类型错误、越界整数、非法或冲突的快捷键都抛错；`maxHeightRatio` 是唯一夹取项。只有 `keys.collapse` 接受 `off`。
- 修改配置后需重新加载或重启会话。`keys.submitEarly` 默认 `ctrl+enter`，非 Kitty 协议终端无法区分，会退化成 `Enter`。

## 测试与文档

- 测试在 `test/` 下按模块镜像，入口用 fake api 与 fake ctx；渲染用例把宽高当参数，配置用例注入路径与环境变量，不碰真实 home。
- 测试命令与前置条件统一见仓库根 README。真实 E2E 需要模型与环境，不在常规检查内。
- 文档只维护本架构页与 README/CHANGELOG；历史决策、审计、研究与旧规格由 Git 保留，不再随代码回填。
