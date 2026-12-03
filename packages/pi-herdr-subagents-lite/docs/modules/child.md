# child

子代理侧的独立入口。只注册 `request_input`，每个 `turn_end` 原子写结果。

## 结构

| 文件 | 职责 |
|---|---|
| `index.ts` | `registerChild(pi, deps)`：`PI_SUBAGENT_RUN_DIR` 缺失时什么都不注册；注册工具、挂 `turn_end` 落盘 |
| `tool.ts` | `request_input` 的 `typebox` schema 与 `execute`：写 `questions.json` 与 `needs_input` |

## 用法

~~~ts
import { registerChild } from "../child/index.ts";

registerChild(pi, {
	runDir: process.env.PI_SUBAGENT_RUN_DIR,
	depth: Number(process.env.PI_SUBAGENT_DEPTH ?? 0),
});
~~~

根入口 `src/index.ts` 按 `PI_SUBAGENT_DEPTH` 动态加载这个模块：深度 >= 1 只加载它，主侧模块不进子进程。

## 不变量

- 只依赖 `protocol`；宿主面仅 pi 的类型与 `typebox` schema。不 import `herdr`、`run`、`tool`、`extension`；`test/boundary.test.ts` 强制。
- `turn_end` 读 `event.outcome` 与 `event.message`：`completed` 写 `turn_end`，`aborted` / `error` 写 `state: "error"` 加 `errorKind`（[DEC-0080](../decisions/0080-structured-child-error.md)）。
- 非空回复一律落 `output-<seq>.md`，空回复不写文件（[DEC-0082](../decisions/0082-per-turn-output-file.md)）。
- `questions.json` 还在时仍写 `needs_input`，续写回合不覆盖问题（[DEC-0072](../decisions/0072-pending-questions-file.md)）。
- `PI_SUBAGENT_RUN_DIR` 是子侧身份，缺失即不注册。`PI_SUBAGENT_DEPTH` 只作深度 1 护栏，子侧不据它决策。
- 落盘失败只报一条 `notify`，不重试、不写别的文件：父侧的超时兜底会收口。

## 取舍

- 子侧不做调度、不读 herdr、不碰 run 状态表。它的全部工作是「把这一回合写成文件」。
- 不弹 UI：问题经 `request_input` 落盘，由父代理合并成一次 `ask`。
- 复用 `protocol` 而不是自己拼路径：目录约定只有一处，父侧读的与子侧写的是同一份。
