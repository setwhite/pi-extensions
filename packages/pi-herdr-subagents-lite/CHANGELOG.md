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
