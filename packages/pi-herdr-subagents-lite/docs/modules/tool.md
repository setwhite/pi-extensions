# tool

模型面主工具。主侧只有 `subagent`（`spawn` / `steer` / `inspect` / `stop`）；子侧的 `request_input` 在 [`child`](child.md)。

## 结构

| 文件 | 职责 |
|---|---|
| `index.ts` | `createSubagentTool(deps)`：注册工具、调 `run` 服务、把返回包成 `content` + `details` |
| `schema.ts` | `typebox` 参数 schema：四个动作合成一个 `oneOf` |
| `text.ts` | 工具名、描述、`promptGuidelines`、`SPAWN_NOTE` |

`face.ts` 不在这里：模型面白名单投影在 `run/face.ts`，服务层新增字段默认不外泄（[DEC-0074](../decisions/0074-model-face-without-paths.md)）。

## 用法

~~~ts
import { createSubagentTool } from "../tool/index.ts";

pi.registerTool(createSubagentTool({ config, service: () => service, inHerdr }));
~~~

- `execute` 只做两件事：调 `run` 服务、把返回包成 `content` + `details`。
- `ToolError` 渲染成 `"<code>: <message>"`，`isError: true`；其它异常直接抛出。`ToolError` 的 message 由服务层用 `run/errors.ts` 的 `errorText` 拼：pane id 与本机路径替换成 `<pane>` / `<path>`（[DEC-0074](../decisions/0074-model-face-without-paths.md)）。
- `spawn` 的 `content` 是 JSON 一行加一句 `SPAWN_NOTE`：id / status 之后立刻提醒「别重复干活」。其它动作只回 JSON。
- 不在 herdr 里（入口判定后传入的 `inHerdr` 为假）时返回 `not_in_herdr`，没有降级路径。工具本身不读环境变量，也不碰 Socket。
- `stop` 接受可选 `removeWorktree`，默认 `false`；结果带 `worktreeCleanup: "removed" | "kept" | "failed" | "not_applicable"`（[DEC-0081](../decisions/0081-stop-worktree-cleanup.md)）。

## 取舍

- `content` 只放白名单投影后的 JSON（`run/face.ts`）：`paneId`、`runDir`、`sessionFile`、`workspaceId` 一律不外泄，服务层加字段默认不露面（[DEC-0074](../decisions/0074-model-face-without-paths.md)）。`details` 与 `content` 同一份 payload，今天没有渲染方。
- 失败信封只带 `errorKind` 与精简原因，不带原始终端文本：父代理据此决定重试还是收工，不靠猜（[DEC-0080](../decisions/0080-structured-child-error.md)）。
- 子代理默认不注册 `ask`：`spawn` 按配置 `excludeTools`（默认 `["ask"]`）拼 `--exclude-tools`，空数组时不传，从源头防止子 pane 弹表单打断人类。
- 模型面仍是一个工具加四个动作：清理 worktree 挂在 `stop` 上，不新增动作（[DEC-0034](../decisions/0034-single-tool.md)）。
