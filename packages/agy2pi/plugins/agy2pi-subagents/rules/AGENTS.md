# pi 子代理调度纪律

- 读改代码、跑测试、worktree 并行开发：优先用 agy2pi skill 委派给 pi 子代理。
- 轻度只读探索：留给 AGY 内置 research。
- 派发前确认 HERDR_SOCKET_PATH 已设置。
- 调 agy2pi spawn / steer / wait：一律经 run_command 挂后台运行，WaitMsBeforeAsync 设 500。
- 派发后结束本轮或做无关工作，等系统退出通知自动唤醒。
- 禁止手动轮询子代理状态。
- 禁止重复执行已派发的任务。
- 子代理 failed 仍是退出码 0；判断成败看信封里的 status 与 error。
