# protocol

- 父子两侧共用的信封与落盘契约，只 import Node 内置模块。零 pi、零 `typebox`、零第三方依赖。
- `paths.ts` 是目录约定的唯一来源：产物在 `runs/<runKey>/`，会话在 `sessions/<runKey>/session.jsonl`。
- 子侧唯一结果出口是 `writeChildResult`；父侧只读 `readChildResult`，不自己拼路径。
- `output-<seq>.md` 的 `seq` 就是该回合 `result.json` 的 `seq`，两者由同一次写入决定（[DEC-0082](../decisions/0082-per-turn-output-file.md)）。
- `questions.json` 存在时 `state` 恒为 `needs_input`，续写回合不覆盖（[DEC-0072](../decisions/0072-pending-questions-file.md)）。
- `result.json`、`questions.json`、输出文件和每条结算都走 `writeAtomic`，读者不会读到半截文件。
- 新的待投递结算各自存在 `<dataDir>/outbox.json.d/`。历史 `outbox.json` 只读；确认旧条目时在相邻目录留凭证，重启不再补投（[DEC-0086](../decisions/0086-outbox-per-settlement.md)）。
- `runKeyOf` 是纯函数，时钟与随机源从参数注入。
- `Envelope` 只带父代理要动手的路径（`worktree`、`output`）；run 目录与会话文件不进模型面（[DEC-0074](../decisions/0074-model-face-without-paths.md)）。
