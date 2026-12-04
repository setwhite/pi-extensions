# 术语 · pi-herdr-subagents-lite

一个概念一个词。出现同义词时，改成本表的词。

| 术语 | 指什么 | 不是什么 |
|---|---|---|
| **herdr** | 终端 workspace / tab / pane / agent 宿主，本包唯一的进程托管方 | 不是 pi 扩展 |
| **Core** | 宿主无关的三层之一：`config`、`herdr`、`protocol`、`run`，零 pi、零 `typebox`、零第三方运行时依赖 | 不是目录名，也不是独立发布的包 |
| **pi 薄壳** | 三层之一：`tool` 与 `extension`，只做工具注册、pi 生命周期装配、投递与 pi CLI 适配 | 不是另一个 package |
| **子侧入口** | `src/child/`：子进程唯一加载的入口，只注册 `request_input` 与 `turn_end` 落盘 | 不是 `extension` 里的深度分支，也不是第二个包 |
| **无宿主 CLI** | `packages/agy2pi`：`agy2pi` 的实现，只依赖 Core 的窄出口与 Node 内置模块 | 不是 pi 薄壳，也不加载宿主包 |
| **protocol** | 父子共用的信封与落盘契约模块：run 路径、原子写、结果文件读写、outbox | 不是调度层，也不碰 pi 与 herdr |
| **Socket** | herdr 的本地 NDJSON 接口，入口是 `HERDR_SOCKET_PATH` | 不是 CLI，也不是 HTTP |
| **run** | 一个子代理从 spawn 到结算的记录，`id` 在父会话内唯一 | 不是 herdr 的 agent 定义 |
| **id** | `^[a-z][a-z0-9_-]{0,31}$`，同时是 herdr agent name 与 tab label，父会话内唯一 | 不是 profile 名，也不是目录名 |
| **runKey** | 每次 spawn 生成的目录名：`<13 位毫秒时间戳>-<8 位 base36 随机串>-<id>`，`runs/<runKey>/` 与 `sessions/<runKey>/` 都按它拼 | 不是 id 的别名，也不进模型面 |
| **子代理** | 深度 >= 1 的 pi 进程，禁止再派生 | 不是同进程的 conversation |
| **深度** | `PI_SUBAGENT_DEPTH`。0 是主代理，>= 1 是子代理，进程级身份；入口只据它分流模块，深度 1 只是护栏 | 不是 TTY 猜测，也不是父进程名 |
| **启动就绪** | herdr 托管 agent 的 `interactive_ready`；只有 `agent.get` 会推进，spawn 后按 100ms 轮询到它就绪再 prompt | 不是 `agent_status`，也不是 pane 出现 |
| **run 目录** | `<agent-dir>/pi-herdr-subagents-lite/runs/<runKey>/`，放 `result.json`、`questions.json` 与每回合的 `output-<seq>.md` | 不是父 session 文件所在目录，也不放子会话 |
| **sessions 目录** | `<agent-dir>/pi-herdr-subagents-lite/sessions/<runKey>/session.jsonl`，只给人调试 | 不是 run 目录的子目录 |
| **result.json** | 子侧唯一的完成信号：`{seq, state, text?, questions?, output?, errorKind?, errorMessage?}`，`state` 为 `turn_end` / `needs_input` / `error`，`seq` 单调递增 | 不是终端输出，也不是 session 文件 |
| **errorKind** | 子侧结构化失败分类：`rate_limited` / `aborted` / `error`，随 `state: "error"` 写入 | 不是 run 状态，也不是重试依据 |
| **rate_limited** | 有明确 HTTP 429 / rate limit / quota 特征的错误分类，父代理不应盲目重试 | 不是刮终端猜出来的结论 |
| **output-<seq>.md** | `<runDir>/output-<seq>.md`：某回合非空回复的全文，`seq` 与该回合 `result.json` 一致 | 不是固定名 `output.md`，也不是会话文件 |
| **questions.json** | 待答问题的标记文件，`request_input` 写、父侧回答前删；只要它在，`turn_end` 也写 `needs_input` | 不是第二个结果文件，父侧不读它 |
| **结算** | 父侧读完 `result.json` 后改状态、按需关 pane、合并投递 | 不是子进程退出 |
| **合并窗口** | `aggregateWindowMs` 内多个结算合成一条消息 | 不是自定义消息队列 |
| **outbox** | `<dataDir>/outbox.json`：待投递结算的落盘暂存，所有会话共用一份，条目带 `sessionId`，投递成功后只清本会话的 | 不是 run 状态表，也不在 run 目录里 |
| **投递** | 忙时由 `turn_end` 把 outbox 结算作为 `custom_message` 插进当前回合，空闲时用 `sendMessage` 唤醒主代理 | 不是工具的同步返回值，也不是宿主 `followUp` 队列代管 |
| **槽位** | `maxConcurrent` 的一个名额，只有 `starting` / `running` / `interrupting` 占槽 | 不是 herdr 的 pane 数 |
| **run 状态** | `starting` / `running` / `interrupting` / `needs_input` / `done` / `failed` / `cancelled` | 不是 herdr 的 `agent_status` |
| **steer** | 给已有 run 追加消息。运行中先打断再投递 | 不是 spawn |
| **打断** | 向运行中的子代理发 `esc`，等它回到 idle | 不是关 pane |
| **打断兜底** | 超过 `interruptGraceMs` 还没 idle 时关 pane、按原 session 重开 | 不是重试 `esc` |
| **stallWarnMs** | 卡死提醒窗口，默认 `900000`ms，范围 `0..86400000`，`0` 关闭；作为 `agent.wait` 的原生 `timeout_ms` | 不是失败超时，也不改 run 状态 |
| **卡死提醒** | 静默窗口到点时投递一次 `notice: "stalled"` 信封（`id`、`status`、`silentMs`），只提醒不结算 | 不是 `failed`，也不是关 pane |
| **blocked** | 子 pane 里有审批或提问界面。只上报，不盲发按键 | 不是 `needs_input` |
| **needs_input** | 子代理通过 `request_input` 提了问题，pane 保留等人或主代理回答 | 不是 herdr 的 `blocked` |
| **inspect** | 主代理按需取运行状态，是唯一的进度查询面 | 不是每轮上下文注入 |
| **agy2pi** | 无宿主 CLI：`spawn` / `steer` / `wait` / `stop` / `inspect`，只经 Core 读写 `run.json`，可在 herdr 之外等待终态 | 不是 pi 工具，也不是新的调度层 |
| **接管让位** | 盘上 `generation` 大于本进程记录时，旧等待者输出 `superseded` 退出 0：不关 pane、不改状态 | 不是失败，也不是取消 |
| **worktree** | `worktree.create` 出来的独立 checkout，作为并发可写任务的 cwd | 不是 branch，也不是 stash |
| **worktree 清理** | `stop({ id, removeWorktree: true })` 先 `worktree.remove`（遇 `workspace_not_found` 回退 `git worktree remove --force`）再关 pane，回报 `removed` / `kept` / `failed` / `not_applicable` | 不是默认行为，`done` / `failed` 也从不自动删 |
| **v1** | profile、inbox 文件协议、turn 事件、轮询存活检测 | 已被 v2 取代 |
