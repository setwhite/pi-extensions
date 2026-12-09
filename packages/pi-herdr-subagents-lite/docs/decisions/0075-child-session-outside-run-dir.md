# 0075 子会话与 run 产物分家，目录名用 runKey

产物在 `<dataDir>/runs/<runKey>/`，会话在 `<dataDir>/sessions/<runKey>/session.jsonl`。两棵树同形，共用 `runRetentionMs` 清理。

父代理会拿到 `output.md` 路径。会话和产物同目录时，父代理 `ls` 一下就看到 `session.jsonl`，模型面删掉的路径又捡回来。两棵树的名字就是边界：`runs/` 里的能交给父代理，`sessions/` 只给人调试。

runKey 由 `runKeyOf` 在每次 spawn 时生成：`<13 位毫秒>-<8 位 base36>-<id>`。id 只在父会话内唯一；换父会话或并行 spawn 同名任务时，按 id 拼路径会复用旧目录，新 run 会读到上一轮的 `result.json`。runKey 让每次 spawn 从空目录与空会话起步；同一次 run 的 reopen 与 steer 复用记录里的 runKey。

保持 `--session` 而不是 `--session-dir`：`steer` 续跑与打断兜底会关掉 pane 再重开，必须指回同一个会话文件。
