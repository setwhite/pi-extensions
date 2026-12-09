# 0081 stop 加可选 removeWorktree，默认永不删

`stop` 增加 `removeWorktree?: boolean`，默认 `false`。`done`、`failed` 与默认 `stop` 绝不自动删 worktree。

显式 `true` 且该 run 有内部 `workspaceId` 时，关 pane 后调 `removeWorktree(workspaceId)`，回报 `worktreeCleanup: "removed" | "kept" | "failed" | "not_applicable"`。`workspaceId` 留在 Core 内部，不进模型面（[DEC-0074](0074-model-face-without-paths.md)）。

worktree 里可能有没合并的改动，自动删就是删掉工作。清理又确实是父代理的动作：diff 已合并、任务收尾后，留着只是占盘。给显式开关，默认安全。回报四种结果而不是一个 `ok`，父代理才知道 worktree 还在不在。

代价：多一条分支与四种回报；`removeWorktree` 失败时 pane 已关，只能如实回报，不能回滚。
