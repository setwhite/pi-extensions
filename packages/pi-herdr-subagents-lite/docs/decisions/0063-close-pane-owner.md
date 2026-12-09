# 0063 关 pane 只由父代理做

删除子代理自杀。`auto-exit` 从“子代理自己 `ctx.shutdown()`”改成“父代理收到 `done` 后关 pane”。`PI_SUBAGENT_AUTO_EXIT` 与 `auto-exit.ts` 一并删除。

关闭判据：`done` 且 `autoExit` 关；`done` 非 `autoExit` 不关，等 `send`；`error` / `aborted` 默认不关，可续；`quit` 关；无事件且 agent 连续缺席三次关；父会话按 `closeChildrenOn` 退出关。`children > 0` 时推迟关闭。

关的人必须比被关的活得久。子代理关自己，关闭命令可能随进程消失，失败也无法重试。旧实现有两个主人，收件箱检查与 `ctx.shutdown()` 之间有 TOCTOU，父代理塞进来的消息会落进死会话。

代价：父代理关 pane 是杀进程，不是优雅退出；`agent_settled` 后 session 已落盘、回合事件已写完，可接受。关失败重试 3 次、间隔 250ms，仍失败就记录并通知一次。
