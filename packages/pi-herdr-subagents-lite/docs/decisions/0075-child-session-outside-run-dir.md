# 0075 子会话与 run 产物分家，目录名用 runKey

子会话不住在 run 目录里：产物在 `<dataDir>/runs/<runKey>/`，会话在 `<dataDir>/sessions/<runKey>/session.jsonl`。两棵树同形（都是 `<runKey>/` 一层），同一套保留期清理跑两遍。`runRetentionMs` 到期时一起删。

`runKey` 由 `runKeyOf`（`run/paths.ts`）在每次 spawn 时生成：`<13 位毫秒时间戳>-<8 位 base36 随机串>-<id>`。同一次 run 的 reopen 与 steer 续跑只读记录里的 runKey，目录与会话文件都不变。

## 为什么

父代理会拿到 `output.md` 的路径（summary 被截断时的全文入口，见 [DEC-0074](0074-model-face-without-paths.md)）。只要会话和产物同目录，父代理 `ls` 一下那个目录就看到 `session.jsonl`——模型面删掉的路径，从文件名旁边又被捡回来。

两棵树的名字就是边界：`runs/` 里放的都是「能交给父代理的」，`sessions/` 是「只给人调试的」。父代理手上的任何路径都落在 `runs/` 下，顺着它往上或往下都碰不到会话。

## 为什么目录名是 runKey 而不是 id

id 只在父会话内唯一。同一个 id 换个父会话（重载后状态表从空起步）、或者两个父会话并行 spawn 同名任务时，按 id 拼路径就会复用同一个 `runs/<id>/` 与 `sessions/<id>/session.jsonl`：

- 上一轮的 `result.json` 还躺在目录里，新 run 的 watcher 读到它的 `seq` 与 `text`，会把别人的结果结算成自己的。
- 两个并行 run 交替覆盖同一个 `result.json`，谁结算到谁看时序。
- 子会话被两个进程追加写，历史串在一起。

runKey 让每次 spawn 都从空目录与空会话起步，同一次 run 内的重开仍然指向同一份文件。

格式上的三个要求：

- **唯一**：毫秒时间戳 + 8 位 base36（36^8 ≈ 2.8e12）随机串，同毫秒内的并行 spawn 靠随机串分开。
- **可排序**：时间戳补零到定宽 13 位，字典序即先后顺序，人工翻目录按时间就不会乱。
- **可读**：末尾保留 id，一眼看出是哪个任务；只含 `[0-9a-z_-]`，两个平台都是合法文件名。

`runKeyOf` 是纯函数，时钟与随机源都从参数注入，单测不碰真实时间与 `Math.random`。

## 保持 `--session` 而不是 `--session-dir`

`steer` 续跑与打断兜底都会关掉 pane 再用 `record.args` 重开（`run/pane.ts`），必须指回同一个会话文件才能接着聊。`--session-dir` 让 pi 自己命名，重开就等于新建会话，上下文丢失。所以每次 run 的会话路径固定为 `sessions/<runKey>/session.jsonl`，重开时照旧复用。

## 否决的替代

- **用 id 直接命名**（`runs/<id>/`）：跨会话与并行 spawn 会共用目录与会话，旧结果被新 run 读走（见上）。
- **放任 pi 的默认位置**（`<agent-dir>/sessions/<cwd 桶>/`）：子会话与父会话同级。`listSessionsFromDir` 只读一层，子会话会混进人类的 `/resume` 列表；`continueRecent` 取该桶最新会话，子代理结束得更晚，`pi --continue` 会接上子代理的上下文。
- **`--session-dir` 指到我们的根**：pi 负责命名，但重开 pane 会新建会话（见上）。
- **会话放在宿主 sessions 树的下层**（v1 的 [DEC-0053](0053-session-dir.md)）：那要用 cwd 算桶名，而清理时 cwd 已经不在手上，只能在 run 目录里补一份元数据。而且我们的清理不该伸进人类的会话库。
- **按 id 再套一层父会话标识**（`runs/<父会话>/<id>/`）：要么两棵树都下沉，pruneAgedDirs 变成两级遍历；要么再补一份「谁在跑」的元数据。runKey 让两棵树都还只扫一层。

后续调整见 [DEC-0082](0082-per-turn-output-file.md)。
