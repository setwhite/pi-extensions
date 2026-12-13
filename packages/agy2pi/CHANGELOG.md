# CHANGELOG

本文件记录用户可见变更；未发版的小节标「未发布」。更细的过程见 git log。破坏性变更标 **BREAKING**。

## 0.2.5 — 2026-12-13

- 改：插件引导主代理把占用大量上下文的探索交给子代理。交接时优先传路径，要求返回简明结论和关键证据。
- 改：摘要截断时提示按需读取全文。命令参数和结果字段不变。

## 0.2.4 — 2026-12-11

- 改：`rules/AGENTS.md` 删掉强制派发纪律，改用 pi 的 subagent 工具的说法：``Delegate long, noisy, or parallel work through the `agy2pi` skill. Keep quick checks local.`` 主代理可以自己跑快速检查。

## 0.2.3 — 2026-12-11

- 改：SKILL.md 补 `error: aborted` 的处置。pane 会保留，需要结果时再跑 `agy2pi wait <runKey>`。
- 改：插件文本的校验改为从代码常量推导，不再靠人工维护命令、错误码与状态清单。

## 0.2.2 — 2026-12-10

- 无用户可见变更。

## 0.2.1 — 2026-12-10

- 改：插件把 `stalled` 写成子代理仍在运行时发出的通知。按提示等待，不重复启动子代理。

## 0.2.0 — 2026-12-10

- 插件提示词改为英语，与仓库的提示词规范 [DEC-0003](../../docs/decisions/0003-model-facing-prompts.md) 对齐。`rules/AGENTS.md` 与 `skills/agy2pi/SKILL.md` 都换了内容：前者 6 条常驻纪律，后者补全命令速查、规则、任务单、输出形状、状态处置与可行动错误码。
- `rules/AGENTS.md` 补上取得结果的方式：`agy2pi wait <runKey>`。此前只禁止轮询，没给替代动作，模型只能靠 `inspect` 循环等待。
- `SKILL.md` 不再教 `--no-wait`：`spawn` 与 `steer` 默认阻塞到结算，通过 `run_command` 的退出通知取结果即可。CLI 参数保留，给人工使用。
- `SKILL.md` 补上 `--id` 的命名规则、结算块字段顺序与 11 个可行动错误码；`errorKind: rate_limited` 的写法改为实际输出里的 `error: rate_limited`。
- 新增 `test/plugin-text.test.ts`：守住常驻行数、`wait` 指向、英语要求与命令覆盖。
- 经 `agy2pi` 派发的子代理现在也吃父侧配置里的 `guidance.request_input`：CLI 把它序列化进 `PI_SUBAGENT_GUIDANCE`，此前该配置在 CLI 侧被静默忽略。
