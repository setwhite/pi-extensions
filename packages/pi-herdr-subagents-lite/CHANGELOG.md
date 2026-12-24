# CHANGELOG

本文件记录用户可见变更；未发版的小节标「未发布」。更细的过程见 git log。破坏性变更标 **BREAKING**。0.5.2 及更早的变更见旧仓 `setwhite/pi-herdr-subagents-lite` 的 tag `v0.3.0`–`v0.5.2`。

## 0.16.4 — 2026-12-24

- 修：`subagent` 参数的 JSON Schema 去掉根部 `oneOf`，兼容 opencode/gpt-6.3 等按默认 strict 编译工具定义的 OpenAI Responses 网关；各动作缺少必填字段时返回 `invalid_params`。此改动对旧会话不生效，旧会话中已记录的旧工具声明仍需新开会话替换。

## 0.16.3 — 2026-12-24

- 修：子代理默认工作目录取所属 pi 会话目录，不再取进程 cwd；相对 cwd 也按会话目录解析。
- 修：会话结束或 run 取消后，`spawn` / `steer` 直接以 `cancelled` 拒绝。关闭全部子 pane 先取消所有 run，再并行关闭；单个关闭失败不阻塞其余，并保留句柄供下次 `stop` 重试。
- 修：`result.json` 损坏或格式非法时立即结算 `failed` 并释放并发槽，不再留下没有 watcher 的运行记录；`questions.json` 的坏格式或读取错误不再被静默吞掉。
- 修：打断超时后旧 pane 关不掉时直接 `failed`，不把转向送进旧 pane；查不到 agent 状态时只报问题，不盲发 `esc`。
- 修：spawn 投递阶段被会话收尾取消时只关 pane，不自动删除可能已有改动的 worktree；显式 `removeWorktree: true` 仍先删 worktree 再关 pane。
- 改：真机 e2e 缺前置条件直接报错，不再整组跳过；子进程默认目录和模型选择按 Pi 设置与会话 cwd 对齐。

## 0.16.2 — 2026-12-13

- 修：正常完成时先保存结果再关闭 pane。保存失败时报告错误并保留 pane。续跑会等上一轮清理结束。
- 修：回合结束时保留其他扩展的消息。并行确认批量结果，部分确认失败时仍交付整批消息。
- 改：重载后只补投通知，不接管旧任务。历史结果标记为 `historical`，避免误操作同名新任务。
- 改：提示主代理把占用大量上下文的探索交给子代理，优先传路径，按需读取全文。

## 0.16.1 — 2026-12-11

- 改：缩短 Pi 启动等待。会话启动时异步读取配置，照常补投结算。
- 改：首次在 herdr 中调用子代理工具时，才清理过期目录并初始化 Socket 客户端。

## 0.16.0 — 2026-12-11

**BREAKING**：直接使用 `./protocol` 的调用方改用 `OutboxStore.acknowledge(keys)`，只确认已投递的结算。Pi 中的 `subagent` 工具调用方式不变。

- 修：结算单独落盘，多个会话同时写入或在合并窗口内退出都不会丢已收到的结果。
- 修：关闭 pane 失败后，再次执行 `stop` 会重试。
- 修：配置和运行数据目录跟随 Pi，支持 `PI_CODING_AGENT_DIR` 中的 `~/`。
- 新版能补投旧发件箱。回退旧版前，先补投新发件箱中的待投结果。

## 0.15.1 — 2026-12-10

- 修：`subagent` 在 Anthropic 请求里保留 `action`、`id` 等参数声明。Pi 仍按动作校验，调用格式不变。
- 改：父侧和子侧提示词更短。说明 `worktree` 创建独立工作树，以及 `removeWorktree` 可能丢失未合并改动。

## 0.15.0 — 2026-12-10

- 新增配置 `guidance`：按固定工具 id 分组覆盖模型面提示词（DEC-0085）。`subagent` 支持 `description`、`promptSnippet`、`promptGuidelines`、`spawnNote`，`request_input` 支持前三项。逐字段回退内置文案，`""` 清空文本，`[]` 清空规则，未知键加载报错，默认规则里的 `tool-name` 换成实际工具名。
- 提示词改写（spec 0004）：description 写明「子代理跑在 herdr pane，结果稍后以消息送达」；规则改为「spawn 立刻返回，不要 wait、sleep 或轮询」「长活、噪音大的活、可并行的活才拆分」「needs_input 用 steer 答，拿不准先问用户」；spawn 结果尾行改为 `Do not duplicate; do other work or end the turn.`
- `spawn` 的 `model` 与 `thinking` 补说明：用户没点名就不传，子代理用 pi 设置的默认档，不继承父代理当前档位。`stop` 的 `removeWorktree` 补说明：默认 `false`，传 `true` 才在关 pane 后删 worktree。
- 子侧 `request_input` 描述改为「问发起你的代理，答案会以消息到达」；`questions[].options` 补「recommended first」；成功结果行改为 `recorded (seq <n>). End the turn.`
- 父侧把 `guidance.request_input` 序列化进 `PI_SUBAGENT_GUIDANCE`，子代理不读配置文件，运行期边界不变；只新增 `child` 对 `config` 的类型依赖。

## 0.14.2 — 2026-12-10

- 无运行时变更：README 与文档按统一格式改写，术语和模块页对齐。

## 0.14.1 — 2026-12-05

- 修：stall 静默提醒的累计时长在定时器提前约 1ms 触发时少算一格，第二次提醒会显示 59 秒而不是 60 秒。第 n 次提醒的下界现在钳到 `n * stallWarnMs`。

## 0.14.0 — 2026-12-04

- 修：主代理连续工具调用期间，子代理结算要等到 `agent_settled` 才回，循环查 `inspect` 时一直看不到结果。现在忙时由 `turn_end` 把 outbox 里的本会话结算合成一条 `custom_message` 注入当前循环（`continue: true`），空闲仍用 `sendMessage` 唤醒；两者共用消费锁与消息构造，`aborted` 回合不注入，`agent_settled` 兜底（DEC-0084）。
- 架构：源码收成三层——宿主无关的 `config` / `herdr` / `protocol` / `run`，pi 薄壳 `tool` / `extension`，子侧独立入口 `child`。子侧只注册 `request_input` 并在 `turn_end` 落盘，不再 import herdr 客户端与 run 状态机。根入口按 `PI_SUBAGENT_DEPTH` 只加载其中一侧，边界由 `scripts/import-graph.mjs` 与 `test/boundary.test.ts` 机器强制。仍是单包，安装方式不变。
- 新增配置 `stallWarnMs`（默认 900000，范围 0..86400000 毫秒，`0` = 关闭）：它作为 `agent.wait` 的原生超时。到点投递一条 `stalled` 提醒，带 `id`、当前状态与已静默时长；不关 pane、不改 run 状态，接着重新挂 wait。每个静默窗口只提醒一次，`steer` 续跑重置计时。
- 修：子代理遇 HTTP 429 / rate limit / quota，或自己中止回合时，父侧以前把空正文当 `done`。现在子侧 `turn_end` 读 `event.outcome` 与 `stopReason` / `errorMessage`，写 `state: "error"` 与 `errorKind`（`rate_limited` / `aborted` / `error`）；父侧直接结算 `failed`、保留 pane，信封带 `errorKind` 与精简原因。不自动切模型，也不自动重试。
- `stop` 新增可选参数 `removeWorktree`（默认 `false`）：只有显式传 `true` 且该 run 关联了 worktree 时，才在关 pane 后回收它，并在结果里回报 `worktreeCleanup`：`removed` / `kept` / `failed` / `not_applicable`。`done`、`failed` 与默认 `stop` 照旧绝不删 worktree。
- 修：非空回复改为每回合原子写 `<runDir>/output-<seq>.md`。此前 `steer` 的第二轮会覆盖 `output.md`。现在信封的 `paths.output` 对非空回复始终带本回合文件的绝对路径，内联摘要仍按 `summaryMaxChars` 截断；空回复不写文件，过期清理按 run 目录整体做，多轮文件一起清掉。
- 修：`awaitAgentReady` 的就绪轮询接受取消信号。`spawn` / `steer` 等就绪期间收到 `stop` 或会话关闭时立即退出，不再空等 30 秒预算。`spawn` 仍是同步 `promptWhenReady`，快速失败语义不变。

## 0.13.4 — 2026-12-04

- 修：同一个 id 在不同会话里复用时，会读到上一次的 run 目录与会话文件。现在 `runs/` 与 `sessions/` 都用 `<时间戳>-<短随机>-<id>` 作键，两棵树同键且仍是单层（DEC-0075）。
- 修：`steer` 与 `spawn` 的竞态。被 `stop` 打断后不再把消息投进已关闭的 pane，也不再留下半成品记录。
- 修：父会话关闭后，不再把排队中的结算投递到已结束的会话。
- 修：`waitAgent` 支持取消。`stop` 或关闭会话时立刻断开长连接，不再挂到 herdr 超时。
- 修：运行产物改为原子写，临时文件名带 pid 与序号，`EPERM` / `EBUSY` 重试；`output.md` 同样原子落盘。
- 修：`PI_CODING_AGENT_DIR` 为空串时回落默认目录；Windows 管道名前缀不再重复拼接。
- 修：子代理完成通知不再依赖宿主的 followUp 内存队列。父代理忙时那条队列会丢消息、延迟 8 分钟以上、或重复投递。现在结算先写 `<dataDir>/outbox.json`，只在空闲（`agent_settled` / `session_start`）且已无在跑回合时整批投递，`sendMessage` 失败留待下次重试（DEC-0077）。
- 修：outbox 按会话分账。多个 pi 会话共享同一份文件时，一个会话只投递并清除自己的通知，不会把别人的通知送错会话。

## 0.13.3 — 2026-11-30

- 修：子代理 tab 现在总是开在调用方所在的 herdr workspace。此前 `tab create` 不带 `workspace_id`，herdr 会把 tab 放进它当前聚焦的 workspace，于是从 A 项目发出的子代理会出现在 B 项目的 tab 栏里（DEC-0022）。

## 0.13.2 — 2026-11-29

- 修：不在 herdr pane 里启动 `pi` 时，扩展不再在 `session_start` 抛 `HERDR_SOCKET_PATH is not set`。`subagent` 工具照常注册，调用时返回 `not_in_herdr`，每个会话启动不再刷一条红色错误。`HERDR_ENV=1` 但缺 `HERDR_SOCKET_PATH` 仍按失败处理。

## 0.13.1 — 2026-11-28

- 修：子代理刚写完结果或正在结算时 `steer` 会撞车。现在发 `esc` 前先查 `agent.get`，子代理已经 `idle` / `done` 就不发 `esc`；watcher 读完 `result.json` 后、结算前重查排队消息，有 `pendingSteer` 就先吃掉旧 `seq` 再投递，不会把旧回合结算成 `done` 并关掉 pane（DEC-0076）。
- 修：打断超时兜底、原地投递失败后的重开都收口到同一个 watcher 循环，不再有后台 `setTimeout` 与 watcher 抢同一个 pane。`prompt` 原地失败先按原 `sessionFile` 重开续跑一次，重开重发都失败才判 `failed`，不再直接失败并留下 pane（DEC-0076）。

## 0.13.0 — 2026-11-28

- `spawn` 成功结果在 JSON 后追加一句 `Dispatched. Do not duplicate; end turn or continue other work.`；`promptGuidelines` 第 1 条改为 `spawn is async; do not repeat the work or poll.`。两句都只为拦住「父代理重做子代理的活」，条数仍是 3。
- 错误文本统一过 `errorText`：pane id 抹成 `<pane>`，绝对路径（含 Windows 盘符路径）抹成 `<path>`，只留错误码与形状（DEC-0074）。
- **BREAKING**：模型面不再出现子会话、run 目录与 pane id。`spawn` 结果去掉 `sessionFile` 与 `paneId`，`inspect` 视图去掉 `sessionFile`、`runDir` 与 `paneId`，结算消息去掉 `session:` 行，`spawn_failed` 不再附 pane id。模型面改由 `src/tool/face.ts` 白名单投影，服务层新增字段默认不外泄（服务层返回值本身照旧带 `sessionFile` / `runDir` / `paneId`，供本包寻址与测试使用）。父代理拿不到这些就不会去读子会话正文，上下文隔离靠机制而非文案（DEC-0074，恢复 DEC-0061）。
- **BREAKING**：子会话搬出 run 目录，改放 `sessions/<id>/session.jsonl`。父代理会拿到 `output.md` 的路径，原来 `ls` 一下那个目录就能看到 `session.jsonl`，模型面删掉的路径从旁边又被捡回来。两棵树共用 `runRetentionMs` 清理（DEC-0075）。

## 0.12.2 — 2026-11-28

- `tools` 参数的说明补一句「有 codemode 就保留」：纯名字列表会整份替换默认工具集，读说明的模型做只读委派时以前照字面写 `read,bash`，子代理就丢了 codemode。无运行时变更。

## 0.12.1 — 2026-11-28

- 无运行时变更：0.12.0 的 npm 产物取自拆分前的提交，CHANGELOG 还标着「未发布」。本版按最终提交重发，差别只在内部文件拆分。

## 0.12.0 — 2026-11-28

按 v2 契约重写，模块只剩 `config` / `herdr` / `run` / `tool` / `extension`。

- **BREAKING**：工具动作改为 `spawn` / `steer` / `inspect` / `stop`，参数是 `id` 而非 `name` / `profile`。老写法 `run` / `send` 不再存在。
- **BREAKING**：删掉 profile 模块。不再有 `profiles/*.md`、全局与项目两层查找、`auto-exit`、`system-prompt`、示例落盘。子代理的身份改由 `spawn` 参数与 `PI_SUBAGENT_*` 决定。
- **BREAKING**：删掉 `herdrBin`、`maxResultChars`、`closeOnFailure`、`inboxPollMs`、`livenessPollMs`、`prompts` 六个配置键，出现即加载失败。新增 `summaryMaxChars`（默认 2000）、`interruptGraceMs`（默认 3000）。
- herdr 改走本地 Socket 的 NDJSON 接口，不再起 `herdr` CLI 子进程。唯一的轮询是启动就绪：100ms 查一次 `agent.get`，30 秒预算（DEC-0073）。
- 完成通知改成每条 run 一个 `agent.wait` 长请求，不用 `events.subscribe`（DEC-0071）。完成判定只认 `result.json` 的 `seq` 递增。
- 新增 `worktree: true`：给可并发的写任务单独 checkout，失败自动回滚 worktree。
- 新增配置 `excludeTools`（默认 `["ask"]`）：子代理启动时按它拼 `--exclude-tools`，空数组不传该参数，元素支持 `mcp__*` 这类模式。
- 子代理不注册 `ask`：提问用 `request_input` 写进 `result.json`，不在子 pane 弹对话框。待答问题另存 `questions.json`，提问后的续写回合不会把它盖成完成（DEC-0072）。
- 新增真机 e2e：`pnpm test:e2e` 自起隔离 herdr session，覆盖 pane 中途被关、提问闭环、运行中转向三条链路，不进 `pnpm check`。
- 修：真机上 `spawn` 必然 30 秒超时 `spawn_failed: agent_not_ready`。herdr 0.9.5 只在 `agent.get` 里推进托管 agent 的启动状态（`agent.list` 与 `agent.prompt` 都不推进），现在先轮询到 `interactive_ready` 再 prompt（DEC-0073）。e2e 的临时 agent dir 也装上 herdr 的 pi 集成，跑的和真机同一条上报路径。

## 0.11.2 — 2026-11-25

- 无运行时变更：README 封面图挪到标题下面，语言切换挪到封面之后。
- 语言切换不再用加粗表示当前页：当前语言写成纯文本排第一，另一个才是链接，如 `English | [简体中文](README.zh-CN.md)`。

## 0.11.1 — 2026-11-25

- 无运行时变更：README 加封面图，截的是 `subagent` 的 `run` 在独立 herdr 标签页起 worker-2、立即返回 `{state: running}` 那一下。
- 封面链接用 `raw.githubusercontent.com` 绝对地址：`assets/` 不在 `files` 里，相对路径在 npm 页面上是死链。

## 0.11.0 — 2026-11-24

- **BREAKING**：删掉 bridge。本包不再监听 `ui_prompt_*`，不再 emit `herdr:blocked`，`bridge` 配置键变成未知键（老配置加载失败）。要上报 blocked，装会开模态对话框并自己 emit `herdr:blocked` 的扩展（DEC-0070）。
- 修：`pi-todo-lite` 的装饰 overlay 走 `ctx.ui.custom`，pi 对非捕获 overlay 也发 `ui_prompt_start`，bridge 把它翻成 `herdr:blocked`，pane 从 pi 启动起一直红，`herdr agent start` 还以 `agent_not_ready` 拒绝它。

## 0.10.0 — 2026-11-21

- **BREAKING**：profile 里出现不认识的字段不再忽略。该 profile 不加载，`run` 返回 `profile_invalid` 并指出字段（DEC-0069）。拼错 `auto_exit` 这类键以前是静默失效。
- **BREAKING**：新增配置 `runRetentionMs`（默认 30 天，`0` = 永不清理）。`runs/` 下的 brief、identity、inbox、回合事件、artifact 按修改时间在会话启动时清理（DEC-0068）。过期后结果消息里的 `Full result:` 路径失效。
- 修：子代理还在启动（pane 或 agent 没就绪）时，存活对账会提前判它失去联系，父模型收到一条假的 `lost contact; no result`。run 新增 `starting` 状态（DEC-0066）。
- 修：回合已收尾的子代理随后退出，会再给父模型补一条「stopped before reporting a result」。现在只静默关 pane。
- 修：用户中止工具调用时，启动流程照旧跑完并建出 pane，父侧却记为中止。abort 信号现在贯穿到 herdr 调用（DEC-0067）。
- 修：herdr CLI 卡住会吃掉整轮工具调用。查询 20 秒、变更 120 秒上限，变更超时报 `herdr_timeout` 并提示可能已生效。
- 修：并行两条 `send` 打同一个待重启的 run 会在同一个 pane 上起两次 agent。第二条现在报 `spawn_failed`。
- 修：会话关闭时聚合器还会把排队结果投给已经结束的会话。
- 修：`listAgents` 慢于轮询间隔时存活对账会叠加，把缺席多记一遍，三拍就误判。
- `turn` 模块拆成 `classify.ts`（纯判定）与 `store.ts`（读写），`send` 拆出 `resume.ts`，启动的换名重试拆出 `retry.ts`。

## 0.9.0 — 2026-11-12

- **BREAKING**：完成不再从 session 尾部推断。子代理在每个 `agent_settled` 写一个回合事件（`<runBase>.turns/<n>.json`），父代理只认这个文件。失败轮、中断轮不会再被当成完成；消息明确写 `failed` / `interrupted`，并附已有部分文本。
- **BREAKING**：子代理不再自杀。`auto-exit` 变成父代理的关闭判据：`done` 且没有活着的子代理才关。删掉 `PI_SUBAGENT_AUTO_EXIT`。
- **BREAKING**：配置项 `pollIntervalMs` 与 `idlePollIntervalMs` 删除，改为 `livenessPollMs`（默认 15000）。`closeChildrenOn` 默认改为 `["quit", "reload"]`，新增 `closeOnFailure`（默认 false）。
- 不再每秒起 `herdr agent list` 进程。回合用 500ms 一次本地目录扫描；存活只对进行中的 run 每 15 秒对账，连续三次缺席才判失去联系。
- 并发上限只数进行中的回合。收工等 `send` 的子代理不再占槽。
- 关 pane 重试 3 次、间隔 250ms；失败只通知一次。

## 0.8.0 — 2026-11-03

- 模型不再看到子 session 路径与 pane id：`run` 与 `send` 的工具返回只剩 `state` 与 `name`，`paneId` 与 `sessionFile` 留在 `details`。`unknown` 结果消息不再附 `Session file:`。`send` 的错误只报子代理名。目的是不让父代理顺着路径去读子会话正文。
- **BREAKING**：文件位置改了。子 session 落在父会话桶的 `runs/` 子目录，brief、identity、inbox、exit 回执、结果 artifact 落在 `<agent-dir>/pi-herdr-subagents-lite/runs/` 一层平铺，共用 `<name>-<runId>` 前缀。超长结果的 `Full result:` 指向新位置。路径只影响新 run。
- 修：子代理收工、会话关掉后 tab 留在原地。关闭改用 `pane close`，不再先核对 tab 里只有一个 pane —— 那个核对撞上 herdr 重登记 pane 的窗口就会静默放弃。同 tab 里人开的 pane 不受影响。
- 关 pane 失败不再是终态：补一条 `close_failed`，子代理死亡时再关一次。
- 修：新回合写出和上一轮逐字相同的答案时，结果被当成重复丢掉，也不关 tab。判据改成「session 文件尾部换过没有」。

## 0.7.2 — 2026-11-03

- 内置工具文案改为讲用法：`description` 说何时用 `run`、何时用 `send`。
- 删掉 guideline 里 "The parent handles user interaction, cross-task synthesis, and decisions; subagents execute." 一行。剩下三条讲 `run` 与 `send` 的语义，最后一条列 profile。

## 0.7.1 — 2026-11-03

- 发布：`CHANGELOG.md` 进 `files`。此前 tarball 里没有它，pi 更新扩展后看不到变更。本版起补上。首次更新到本版时，"Extension Updates" 下只有这一条。

## 0.7.0 — 2026-11-02

- **BREAKING**：`profiles/examples/` 每次加载都镜像到包内示例。自带文件重写，多余文件与子目录删除。这个目录是分发物。自己的 profile 放在 `profiles/`，不放 `examples/`。
- 自带示例改名为 `worker`：`description` 是 `General purpose.`，body 两条——需要设计决策时停下并报告、简洁报告改了什么/还剩什么/卡在哪。
- 示例把 `skills` 注释掉，默认继承技能。原来写 `skills: []`，子代理拿不到任何技能。
- 示例的 `auto-exit` 改为 `true`：收工后子进程 shutdown、父侧关 tab，槽位不再被占。再 `send` 时重启一个 pane，续同一个 session。

## 0.6.0 — 2026-11-01

- **BREAKING**：源码并入 [setwhite/pi-extensions](https://github.com/setwhite/pi-extensions)，只从 npm 安装。pi 的 git 安装只认仓库根，指不到子目录。`git:` 安装留在旧仓，不再更新。
- 开发：CI、发布、提交前闸、lockfile 与行尾策略收成仓库一份。提交前闸改跑全部三个包。
