# 0074 模型面只给结果，不给路径

模型面不带 `sessionFile` / `runDir` / `paths.session` / `paneId`。`run/face.ts` 按白名单投影四个动作的结果，服务层新增字段默认不外泄。

模型面保留 `id`、`status`、`cwd`，有 worktree 时加 `worktree`；结算加 `summary`、`questions`，summary 截断时加 `output.md` 路径。

拿到路径，父代理就会去读子会话正文，顶掉自己的上下文，还容易把中间计划当结论。`session.jsonl` 是日志不是接口，格式随宿主演进，依赖它不会报错，只会安静读到半截。

服务层的 `Spawned` 与 `RunView` 仍带内部字段，它们不是模型面。`Envelope.paths` 只有 `worktree` 与 `output`。按目录约定找文件：`<agent-dir>/pi-herdr-subagents-lite/runs/<runKey>/`。

这不是围栏：父代理仍能在 `runs/` 下按 id 后缀找目录，或直接调 herdr。关掉的是“顺手就能读”。
