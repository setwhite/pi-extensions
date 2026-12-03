# protocol

父子两侧共用的信封与落盘契约：run 路径、原子写、子侧结果文件读写、outbox 队列。宿主无关，只认 Node 内置模块。

## 结构

| 文件 | 职责 |
|---|---|
| `paths.ts` | `runKeyOf`、`runDirOf`、`sessionDirOf`、`sessionFileOf`、`resultPath`、`questionsPath`、`outputPath(runDir, seq)`、`ensureDir` |
| `atomic.ts` | `writeAtomic`：唯一临时名 + 原子替换，Windows 上 `EPERM` / `EBUSY` 有限退避重试 |
| `result.ts` | `ChildResult` / `ChildResultState` / `ErrorKind` / `Envelope` 类型，`readChildResult` |
| `child-result.ts` | `writeChildResult`：seq 单调、`questions.json` 保 `needs_input`、非空文本落 `output-<seq>.md`；`clearChildQuestions` |
| `status.ts` | `RunStatus` 联合类型 |
| `outbox.ts` | 待投递结算的纯函数去重 / 过期 / 分会话上限，加原子读写 store |
| `index.ts` | 模块出口 |

## 用法

~~~ts
import { outputPath, readChildResult, writeAtomic, writeChildResult } from "../protocol/index.ts";

const seq = await writeChildResult(runDir, { state: "turn_end", text });
const file = outputPath(runDir, seq);
~~~

- 子侧唯一的结果出口是 `writeChildResult`：`request_input` 与 `turn_end` 都经过它。
- 父侧只读 `readChildResult`，不自己拼结果文件路径。
- `paths.ts` 是目录约定的唯一来源：产物在 `runs/<runKey>/`，会话在 `sessions/<runKey>/session.jsonl`。
- `Envelope` 是父子之间唯一的消息形状：`id`、`status`、`summary?`、`paths`、`questions?`、`errorKind?`、`notice?`。
- outbox 在 `run` 之外单独可测：纯函数管去重与上限，store 管原子读写，投递时机由 `extension` 决定。

## 不变量

- 只 import Node 内置模块。零 pi、零 `typebox`、零第三方运行时依赖；不 import `config`、`herdr`、`run`、`tool`、`extension`、`child`。
- `output-<seq>.md` 的 `seq` 就是该回合 `result.json` 的 `seq`，两者由同一次 `writeChildResult` 决定（[DEC-0082](../decisions/0082-per-turn-output-file.md)）。
- `questions.json` 存在时 `state` 恒为 `needs_input`，续写回合不覆盖（[DEC-0072](../decisions/0072-pending-questions-file.md)）。
- `result.json` / `questions.json` / `output-<seq>.md` / `outbox.json` 全走 `writeAtomic`：并发写同名目标不互相删临时文件。
- `runKeyOf` 是纯函数，时钟与随机源从参数注入，单测不碰真实时间与 `Math.random`。
- `Envelope` 只带父代理要动手的路径（`worktree`、`output`）；run 目录与会话文件不进模型面（[DEC-0074](../decisions/0074-model-face-without-paths.md)）。
