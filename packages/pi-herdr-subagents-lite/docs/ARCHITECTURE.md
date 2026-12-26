# 架构 · pi-herdr-subagents-lite

本包是 pi 扩展：主代理通过一个工具把任务交给运行在 herdr 标签页里的独立 pi 子进程，结果稍后作为消息回来。历史决策、规格、研究和模块页已移出工作树，需要时查 Git；本文只保留维护当前代码需要的边界与理由。用法、配置和安全说明见 [README](../README.md) 与 [README.zh-CN](../README.zh-CN.md)。

## 分层与模块

三层按宿主依赖划分，不是三个包；`agy2pi` 只复用 Core 的公开出口。

| 层 | 模块 | 约束 |
|---|---|---|
| Core | `config`、`herdr`、`protocol`、`run` | 零宿主依赖，不 import pi、`typebox` 或第三方运行时库 |
| pi 薄壳 | `tool`、`extension` | 只做 schema、注册、pi 生命周期、投递与 pi CLI 适配 |
| 子侧入口 | `child` | 只依赖 `protocol` 与类型；不碰 herdr、run 状态机或主侧模块 |

| 模块 | 职责 |
|---|---|
| `index.ts` | 按 `PI_SUBAGENT_DEPTH` 动态加载 `child` 或 `extension`；`PI_SUBAGENT_RUN_DIR` 只用于子侧身份 |
| `config` | 单一全局配置的严格读取与路径计算；`agy2pi` 注入 agent 目录与 home，Core 不读环境变量 |
| `herdr` | 本地 Socket 客户端，逐请求 NDJSON；命令参数与结果解析集中在此 |
| `protocol` | 父子共用的路径、原子写、`result.json`、`questions.json`、输出文件、`run.json` 与 outbox |
| `run` | run 状态机、spawn/steer/stop/watch、结算信封与模型面白名单投影 |
| `tool` | 唯一主工具（`spawn`/`steer`/`inspect`/`stop`）的 schema、注册与错误文本 |
| `extension` | pi 装配：配置读一次、outbox 投递、合并窗口、会话收尾、`pi-child.ts` 启动适配 |
| `child` | 子进程只注册 `request_input`，并在 `turn_end` 把每回合结果落盘 |

模块名用职责的小写单数名词；对外只经模块 `index.ts`，测试可直接 import 模块文件作为 seam。模块内一件事一个文件，单文件约 150 行上限；类型放在使用它的模块。

## 运行与数据流

1. `spawn` 校验 `id` 与 `maxConcurrent`，生成唯一 `runKey`（`<13 位毫秒>-<8 位 base36 随机>-<id>`），建目录与 herdr 标签页（`worktree: true` 时建独立 checkout），等 herdr `interactive_ready` 后提交任务，立即返回 `running`。
2. 子进程在每回合 `turn_end` 原子写 `<runDir>/result.json`，非空回答另写 `output-<seq>.md`；`seq` 单调递增，摘要按 `summaryMaxChars` 截断，完整文本留在文件。`request_input` 写 `needs_input` 与 `questions.json`，续写回合在问题被回答前保持 `needs_input`。
3. 父侧每个 run 只有一个 watcher。它用 `agent.wait` 等 `idle`/`done`/`blocked`，再读 `result.json`；不解析终端文本，也不从会话尾部猜完成。`blocked` 只上报并提示去 pane 处理，不盲发按键。
4. 结算先独立落盘到 `<dataDir>/outbox.json.d/`，再按合并窗口投递。空闲时 `sendMessage` 唤醒主代理；忙时下一次 `turn_end` 把本会话条目组成 `custom_message` 注入当前工具循环（`continue: true`），`aborted` 回合不注入；`agent_settled` 与 `session_start` 兜底。
5. 结果文件位置在 `<dataDir>/runs/<runKey>/`，子会话在 `<dataDir>/sessions/<runKey>/session.jsonl`，两棵树共用 `runRetentionMs`。旧 `<dataDir>/outbox.json` 只读兼容，新结算不再写它。

`agy2pi` 跨进程使用 `<runDir>/run.json` 交接所有权与 `generation`；pi 扩展不跨进程，但 `run` 服务保留同一套校验与接管让位接口。

## 不变量与安全边界

- 依赖方向由 `scripts/import-graph.mjs` 与 `test/boundary.test.ts` 强制；Core 零宿主依赖，子侧零主侧依赖。改 import 图先改这两处。
- 模型面只经白名单投影：`spawn`/`inspect`/`stop` 只给 `id`、状态、`cwd`、worktree 路径及清理结果；错误里的本机路径与 pane id 替换成 `<path>`/`<pane>`。`sessionFile`、`runDir`、`paneId`、`workspaceId` 不进模型面。这不是沙箱，父代理仍能直接读盘或调 herdr，边界只阻止顺手读取子会话。
- 会话与产物分家；run 目录只放可交给父代理的产物。父子目录名由 `runKey` 决定，同名 id 在不同父会话或并行 spawn 中不会读到旧 `result.json`。
- `result.json` 的 `seq` 递增是结算唯一依据；`output-<seq>.md` 与该回合 `seq` 一致，后续 `steer` 不覆写前序答案。坏 JSON 或非法字段让 run 立即 `failed` 并释放槽位，不让没有 watcher 的记录留在表里。
- 结构化失败写 `state: "error"` 与 `errorKind`：`rate_limited`（只认明确 429/限流/配额特征）、`aborted`、`error`。父侧结算 `failed`，保留 pane，不自动重试或换模型。
- `stallWarnMs` 是 `agent.wait` 的 `timeout_ms`，到点只投一次 `stalled` 软提醒，不杀 pane、不改状态、不结算；新回合活动或 `steer` 重置静默窗口。
- 活跃 run 的 pane 变更、超时重开与结算只在 watcher 单循环里发生；`steer` 只写 `pendingSteer`/`interruptDeadline` 并唤醒长等。每次重开或重问递增 `generation`，旧长等与旧回调作废；所有 `await` 后复查 `generation`、取消与 `state.stopped`。
- 会话结束或 run 取消后，`spawn`/`steer` 直接返回 `cancelled`。关闭全部子 pane 先取消所有 run，再并行 `pane.close`；单个关闭失败保留句柄供下次 `stop` 重试，不阻塞其他 pane。
- `steer` 前先查 `agent.get`：已 `idle`/`done` 不发 `esc`；查不到状态只报问题，不向去向不明的 pane 盲发按键。打断超过 `interruptGraceMs` 时关旧 pane、按原 session 重开并投递；旧 pane 关不掉就直接 `failed`，不把转向送进旧 pane。pane/agent 明确消失导致 `failed` 时清掉旧句柄，后续 `steer` 按原 session 重开；断连等不确定错误保留句柄。
- worktree 默认永不自动删；`done`、`failed` 与普通 `stop` 都保留。只有显式 `removeWorktree: true` 才回收：先 `worktree.remove`，失败且为 `workspace_not_found` 时回退 `git worktree remove --force`，最后才关 pane，因为关掉 workspace 最后一个 pane 会连 workspace 一起销毁。spawn 只在投递前失败或明确未送达时回滚 worktree。提交未确认时报 `submission_unconfirmed`，继续观察，不重发。投递阶段被取消只关 pane，保留可能已有改动的 checkout。
- 环境身份只认 `PI_SUBAGENT_DEPTH`、`PI_SUBAGENT_RUN_DIR`、`PI_SUBAGENT_ID` 与 `HERDR_SOCKET_PATH`；不看 TTY 或进程名。默认工作目录取所属 pi 会话的 `cwd`，不是进程 `cwd`；相对 `cwd` 也按会话目录解析。
- 配置只有 `<agent-dir>/pi-herdr-subagents-lite/config.json` 一份，启动读一次；未知键、类型或范围错误直接阻止加载。`guidance` 按固定工具 id `subagent` 与 `request_input` 分组覆盖内置文案，子侧不读配置文件，父侧把 `guidance.request_input` 序列化进 `PI_SUBAGENT_GUIDANCE`。
- outbox 每条独立文件，身份是 `sessionId + runKey + seq + status`（卡死提醒再追加窗口时间）；只投递并确认本会话条目，旧格式只读，总量上限 64 且按 `runRetentionMs` 清理。写入、投递与确认串行化；确认只针对本次读到的条目，新到条目继续留盘。
- 扩展零 UI 渲染，零逐轮上下文注入；除结算投递外不把子会话内容塞回主上下文。模型面历史通知标 `historical`，重载后不接管旧 run，旧 id 不得 `steer`/`stop`。

## 外部协议事实与测试

- herdr 走本地 Socket，每请求一条连接；Windows `HERDR_SOCKET_PATH` 是管道名，连接前补 `\\.\pipe\`。不用 `events.subscribe`（pane 失效会关整条连接），完成用每条 run 一个 `agent.wait`。
- 只有 `agent.get` 推进 herdr 托管 agent 的启动状态，因此 `spawn`/`steer` 每 100ms 轮询到 `interactive_ready`，总预算 30 秒；等待可被取消立即打断。
- 刚建的 pane 上 `agent.start` 可能回 `agent_pane_busy`，按 100ms 退避重试，预算 5 秒；`pane.close` 把 `pane_not_found` 当成功，天然幂等；`agent.wait` 的超时错误是普通 `timeout`，不是断连。
- 测试按模块放在 `test/<module>/`，mock 只有注入的 `HerdrClient` 与 fake pi API，不 mock 模块内部或 Node fs；真实 herdr e2e 在 `test/e2e/`。检查与真机测试命令统一见仓库根 [README](../../../README.md)（中文见 [README.zh-CN](../../../README.zh-CN.md)）。
