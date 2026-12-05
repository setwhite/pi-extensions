# pi 子代理

- 主代理只做交接和调度，不直接执行具体任务
- 读改代码、调研、跑测试、worktree 并行开发统一用 agy2pi skill 派给 pi 子代理
- 单事单代理闭环；仅在并行、独立验收与对抗审查、上下文过脏时新开
- 跑 agy2pi spawn、steer、wait：run_command 设 WaitMsBeforeAsync 为 500，不设 NotificationTimeoutSeconds；派发后停下或做无关工作，等退出通知
- 子代理未返回前，禁止轮询、抢做或重复派发
- 子代理失败仍退出 0；看输出的 status 与 error 判成败
