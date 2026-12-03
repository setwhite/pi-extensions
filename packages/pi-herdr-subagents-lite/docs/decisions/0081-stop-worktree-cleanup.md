# 0081 stop 加可选 removeWorktree，默认永不删

## 决定

- `subagent` 的 `stop` 增加可选参数 `removeWorktree?: boolean`，默认 `false`。
- `done`、`failed` 与默认 `stop` 绝不自动删 worktree。
- 显式 `true` 且该 run 有内部 `workspaceId` 时，关 pane 后调 `removeWorktree(workspaceId)`，结果回报 `worktreeCleanup: "removed" | "kept" | "failed" | "not_applicable"`。
- `workspaceId` 严格留在 Core 内部记录，不进模型面（[DEC-0074](0074-model-face-without-paths.md)）。

## 为什么

worktree 里可能有没合并的改动。自动删就是删掉工作，而父代理没机会在删之前看一眼。

清理又确实是父代理的动作：diff 已合并、任务收尾后，留着 worktree 只是占盘。给显式开关，默认安全，需要时一句话回收。回报四种结果而不是一个 `ok`，父代理才知道 worktree 还在不在。非 worktree 的 run 传 `true` 得到 `not_applicable`，无副作用。

## 代价

- 同一个动作多一条分支与四种回报，测试要覆盖 `true` / `false` / 非 worktree / 删除失败四条路径。
- `removeWorktree` 失败时 pane 已关，只能如实回报，不能回滚。
- 参数进模型面等于父代理可以删工作。这是它显式要求的动作，不是默认行为。

## 否决的替代

- **`done` 后自动删 worktree**：未合并的改动被静默丢掉。
- **永远保留，只让人类清理**：并发任务多时清理成本全转给人类。
- **让父代理自己调 herdr 删**：要把 `workspaceId` 暴露到模型面，违反 [DEC-0074](0074-model-face-without-paths.md)，而且绕开 run 状态表。
- **新增第五个动作或独立工具**：模型面仍是一个工具（[DEC-0034](0034-single-tool.md)），清理属于 stop。
