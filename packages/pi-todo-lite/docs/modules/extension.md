# extension

- `commit` 先 `appendEntry` 再改内存快照；写盘失败时内存不动。
- `restore` 只信 `replayTasks` 回放出的最后一条有效快照。
- `session_start` 更新补全用的 `cwd` 后恢复；`session_compact` 与 `session_tree` 只恢复。
- `session_shutdown` 先卸浮窗与 popup，再清 `activeCtx`。
- 所有任务完成且 `lifecycle.onFinish === "clear"` 时才自动清空。
- 共享状态放在一个闭包里，不抽 store 类。
