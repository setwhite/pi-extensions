# CHANGELOG

本文件记录用户可见变更；未发版的小节标「未发布」。更细的过程见 git log。破坏性变更标 **BREAKING**。0.5.2 及更早的变更见旧仓 `setwhite/pi-herdr-subagents-lite` 的 tag `v0.3.0`–`v0.5.2`。

## 未发布

- 新增 `after`：子代理可以等另一些做完再开始，并直接拿到它们的结果，中间结果不进主会话。流水线、汇总、评审返工都用它写。
- 新增 `subagents`：给子代理派人的名额，整棵树共用 `maxConcurrent`。不给名额时仍不能派。
- 新增 `cwd: "@id"`：在另一个子代理的目录或 worktree 里接着干。
- **BREAKING** 超过 `maxConcurrent` 时排队，不再返回 `max_concurrent`。
- **BREAKING** `closeChildrenOn` 默认改为 `["quit"]`。`/reload` 或 pi 崩溃后重开会话，会接回还在跑的子代理和排队的任务；退出后恢复会话，可以用 `steer` 续上没做完的。
- `inspect` 新增在等谁、跑了多久、最近说的话、输出文件和它派出的子代理。
- 新增 `/subagents` 命令和状态栏计数。
- codemode 脚本里工具返回对象，不用再解析文本。
- `stop` 会一起取消等着它的排队任务并列出来；别的子代理还在用的 worktree 不能删，返回 `worktree_in_use`。

## 0.16.6 — 2026-12-27

- 修：投递确认丢失时不再回收 worktree 或重发消息。遇到 `submission_unconfirmed` 先用 `inspect` 核实。

## 0.16.5 — 2026-12-26

- 修：pane 或 agent 明确报不存在时清掉旧 pane 句柄，后续 `steer` 按原 session 重开；断连等结果不确定时保留句柄。
- 修：通知回调在会话初始化前使用安全默认值，避免提前调用时报错。
- 文档：同步生成导航和索引，裁剪旧版变更日志。

## 0.16.4 — 2026-12-24

- 修：`subagent` 参数的 JSON Schema 去掉根部 `oneOf`，兼容 opencode/gpt-6.3 等按默认 strict 编译工具定义的 OpenAI Responses 网关；各动作缺少必填字段时返回 `invalid_params`。此改动对旧会话不生效，旧会话中已记录的旧工具声明仍需新开会话替换。
