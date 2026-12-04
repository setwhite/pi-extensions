# run

子代理的生命周期：内存状态表、状态机、spawn / steer / stop / 结算。宿主无关，只认注入的 `HerdrClient` 与 `protocol` 的落盘契约。

## 结构

| 文件 | 职责 |
|---|---|
| `rules.ts` | 纯函数：id 正则、状态迁移表、占槽判定、启动前检查、摘要截断 |
| `state.ts` | `RunRecord` / `RunState` / `BatchState` / `Wake` 类型，`targetOf` / `wakeWatch` / `clearInterrupt` / `slottedCount` / `superseded` 与落盘闸门 `persist` |
| `record.ts` | 按 runKey 组装 `RunRecord`：产物目录、会话文件、子进程命令参数 |
| `spawn.ts` | 校验、建 pane（含 worktree 分支）、启动 agent、首轮 prompt、取消复查与失败回滚 |
| `watch.ts` | 每个 run 一个 watcher：`agent.wait` 长等（可 abort，带 `stallWarnMs` 原生超时）、读 `result.json`、`stalled` 软提醒、超时重开、结算或失败 |
| `interrupt.ts` | 运行中 `steer`：确认状态后按需 esc、排队投递，投递前复查所有权 |
| `reopen.ts` | 原地投递失败或打断超时：关旧 pane、按原 session 重开再投一次，仍失败才判 `failed` |
| `settle.ts` | 结算与失败信封：`needs_input`、`done`、`state: "error"` 收口为 `failed`、blocked 上报 |
| `steer.ts` / `stop.ts` | 对外动作，含幂等、槽位检查与 `removeWorktree` 出口 |
| `errors.ts` | 把 `HerdrError` 渲染成带错误码的模型可读文本 |
| `pane.ts` | 就绪轮询（可取消）、重开 pane、关 pane |
| `face.ts` | 模型面白名单投影：`spawn` / `steer` / `stop` / `inspect` 四类返回结果 |
| `child.ts` | 子进程命令边界：`kind` / `args` / `env` 三个位置由调用方注入，本文件只拼装载荷 |
| `task.ts` | `resolveCwd` / `promptText`：把任务、上下文与 cwd 规则拼成首轮 prompt |
| `batch.ts` / `prune.ts` | 结算合并窗口与收尾丢弃、过期 run 目录清理 |

路径拼装、原子写与结果文件读写不在本模块：它们在 `protocol`，`run` 只调它。

## 用法

~~~ts
const service = createRunService({ client, child, runsDir, sessionsDir, maxConcurrent: 16, excludeTools: ["ask"], summaryMaxChars: 2000, aggregateWindowMs: 500, interruptGraceMs: 3000, stallWarnMs: 900000, onProblem });
service.onBatch(deliver);
await service.spawn({ id: "alpha", objective: "review the diff" });
~~~

## 不变量

- 新建 tab 显式传调用方进程的 `HERDR_WORKSPACE_ID`：这个字段缺省时 herdr 把 tab 放进它自己认为聚焦的 workspace，不是调用方所在的（[DEC-0022](../decisions/0022-tab-placement.md)）。
- 只有 `run` 模块改状态表；`spawn` / `steer` / `stop` 都是直白 `async/await`。
- 槽位由状态派生，`starting` / `running` / `interrupting` 占槽，没有单独的释放调用。
- 完成只认 `result.json` 的 `seq` 递增，不认 herdr 的 `done`（它实际不会出现），也不读终端文本。`state: "error"` 也是结果：直接结算 `failed`，保留 pane，信封带 `errorKind` 与精简原因（[DEC-0080](../decisions/0080-structured-child-error.md)）。
- prompt 发出后 agent 可能还停在旧 `idle`：`agent.wait` 会立刻回 `agent_info`，此时没有新 `seq`。watcher 每 300ms 重读，连续 30 秒没有新 `seq` 才判 `failed`。
- 刚 `agent.start` 的 pane 要等 herdr 把托管 agent 从启动中推进到可交互（实测约 3 秒）。这个推进只发生在 `agent.get` 里，所以 `pane.ts` 先按 100ms 轮询 `getAgent` 到 `interactiveReady`（总预算 30 秒，`agent_not_found` / `agent_not_ready` 都算还在起），再 prompt。轮询接受 `aborted` 回调：`spawn` / `steer` 等就绪期间收到 `stop` / `shutdown` 立即退出（[DEC-0083](../decisions/0083-cancellable-readiness-wait.md)）。见 [DEC-0073](../decisions/0073-agent-get-readiness-poll.md)。
- `stallWarnMs` 是 `agent.wait` 的原生 `timeout_ms`，不是失败超时：到点投递一次 `notice: "stalled"`（`id`、`status`、`silentMs`），不杀 pane、不改状态、不结算，随后立刻重新挂 wait。herdr 超时回 `error code: "timeout"`，按窗口到期处理；`steer` 续跑重置计时（[DEC-0079](../decisions/0079-stall-warning.md)）。
- 把答案 steer 回 `needs_input` 的 run 之前先删 `questions.json`，否则子侧下一回合仍会写 `needs_input`（[DEC-0072](../decisions/0072-pending-questions-file.md)）。
- 活跃 run 的 pane 变更、超时重开与结算只有 `watch` 一个执行体：`steer` 只写 `pendingSteer` / `interruptDeadline` 并唤醒长等，不再另起 `setTimeout` 兜底。
- `steer` 前先查一次 `agent.get`：子代理已 `idle` / `done` 就不发 `esc`，直接排队等 watcher 投递；查询异常按忙碌处理，宁可多按一次 esc。
- 进入 `interrupting` 时 watcher 可能正阻塞在上一轮长等：`wake` 与 `interruptDeadline` 都经 `Promise.race` 打断这一轮。超过 `interruptGraceMs` 仍未 idle，由 watcher 关 pane、按原 session 重开并投递。
- `readChildResult` 之后、`settleRun` 之前重查 `generation` / 状态 / `pendingSteer`：有排队消息就先吃掉当前 `seq` 再投递，不把旧回合结算成 `done`。
- 跨进程接管要先校验再动手：`persist` 写盘前、`settleRun` 关 pane 前、`submitPending` 递增 `generation` 与发 prompt 前都查一次 `isSuperseded`。代次一旦先撞平就查不出接管，所以校验必须排在递增之前。被接管时既不写 `run.json`，也不发对应信封。
- `promptWhenReady` 原地投递失败先重开续跑一次（复用原 `sessionFile`），重开重发都失败才判 `failed`。
- 同一个 run 同时只有一个 watcher；重开 pane 或重新提问用 `generation` 让旧长等结果作废。
- 模型面只给结果：`sessionFile` / `runDir` / `paneId` / `workspaceId` 不出现在任何模型可见的返回里，投影在 `run/face.ts`（[DEC-0074](../decisions/0074-model-face-without-paths.md)）。服务层仍保留这些字段寻址。
- 会话与产物分家：产物在 `runs/<runKey>/`（`result.json`、`questions.json`、每回合的 `output-<seq>.md`），子会话在 `sessions/<runKey>/session.jsonl`；父代理拿到的路径只落在前者（[DEC-0075](../decisions/0075-child-session-outside-run-dir.md)）。两棵树共用 `pruneAgedDirs` 与 `runRetentionMs`。
- 非空回合一律落 `output-<seq>.md`，`seq` 与 `result.json` 一致，`steer` 多轮不覆写；摘要仍按 `summaryMaxChars` 截断（[DEC-0082](../decisions/0082-per-turn-output-file.md)）。
- 每次 spawn 生成唯一 `runKey`（`<13 位毫秒时间戳>-<8 位 base36 随机串>-<id>`，`protocol` 的 `runKeyOf`）：同名 id 在另一个父会话或并行 spawn 里从空目录与空会话起步，读不到上一轮的 `result.json`。runKey 只进 `RunRecord`，不进模型面；同一次 run 的 reopen 与 steer 续跑复用记录里的 runKey。
- `spawn` 在 `createTab` / `startAgent` / `promptWhenReady` 之后、置 `running` 之前复查 `cancelled` 与 `stopped`：命中就关 pane、撤 worktree、删记录，按 `cancelled` 上报，不留运行中的 pane。
- `steer` 续跑在第一个 `await` 之前置 `starting` 占槽并递增 `generation`；每个 `await` 之后复查代次与 `stopped`，被取消或抢占就关掉新开的 pane 退出，不投递、不落结果。
- `stop` 默认只关 pane、不动 worktree（`done` / `failed` 同样不删）。显式 `removeWorktree: true` 且记录里有 `workspaceId` 时，先调 `removeWorktree` 再关 pane（避免先关最后一个 pane 触发 herdr 销毁空 workspace）；若返回 `workspace_not_found`，回退执行 `git worktree remove --force` 清理磁盘 checkout，回报 `worktreeCleanup: "removed" | "kept" | "failed" | "not_applicable"`；非 worktree 的 run 传 `true` 得到 `not_applicable`，无副作用（[DEC-0081](../decisions/0081-stop-worktree-cleanup.md)、[research/0010](../research/0010-worktree-remove-and-pane-busy.md)）。
- 子进程命令由调用方注入：`run/child.ts` 只声明 `kind` / `args` / `env` 三个位置，pi 的具体 argv 与 `PI_*` 值来自 `extension/pi-child.ts`。`run` 不 import pi，也不读 `PI_*`（[DEC-0078](../decisions/0078-three-layer-boundaries.md)）。
- 结算信封带 `runKey` 与 `seq`：投递侧按它给每条结算一个身份，同一份 `result.json` 只投一次（[DEC-0077](../decisions/0077-outbox-before-delivery.md)）。这两个字段不进模型面。
- 父会话收尾（`shutdown` / `closeChildren`）先摘掉 `onBatch`、取消合并窗口并丢弃 pending，再唤醒 watcher 或关 pane；`enqueue` 在 `stopped` 后直接丢弃，不向已关闭的会话投递。已经进 outbox 的结算不在这里丢，由下一次 `session_start` 补投。
- watcher 每轮把 `AbortController.signal` 传给 `agent.wait`；被 `wake`、打断截止时刻、`stalled` 提醒或 stop / closeChildren 抢先时，在 `finally` 立刻 abort，销毁在途 socket，不把长等挂到超时。
- 结果文件与 outbox 的落盘规则在 `protocol`：`run` 不自己拼路径，也不直接写文件。
- 不做跨会话状态持久化：父会话重载后从空表起步。
