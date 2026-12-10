# 0004 模型面提示词重设计

## 问题

模型自己发明等待：`sleep` 加 `inspect` 循环。两处提示词都只写「别做什么」，没写「结果怎么回来」。

- [pi-herdr-subagents-lite](../../README.md)：`spawn` 立即返回，结算由 outbox 以消息投递（[DEC-0084](../decisions/0084-turn-end-injection.md)），但 description、guideline 与 spawn 结果行都没说这件事。
- [agy2pi](../../../agy2pi)：`rules/AGENTS.md` 的 `wait` 只在命令枚举里出现一次，没说什么情况下用它。
- agy2pi 插件是中文，根 [DEC-0003](../../../../docs/decisions/0003-model-facing-prompts.md) 要求英语。
- `model` / `thinking` 无描述，模型自己加 `thinking: "high"`。不传时子代理用 pi 设置的默认档，不继承父代理。
- v2 删掉了 `prompts` 键，用户改不了文案；同仓四个包已有 `guidance`。

## 契约

### 1. 配置 `guidance`

新增顶层键，按工具 id 分组。id 固定为 `subagent` 与 `request_input`，不随 `toolName` 改名。

```json
{
  "guidance": {
    "subagent": {
      "description": "Run pi subagents in herdr panes. Results arrive as messages.",
      "promptSnippet": "",
      "promptGuidelines": [
        "tool-name: After spawn, do not wait or poll.",
        "tool-name: Delegate long, noisy, or parallel work. Keep quick checks local.",
        "tool-name: On needs_input, reply with steer. Ask the user first if it is their decision."
      ],
      "spawnNote": "Do not duplicate; do other work or end the turn."
    },
    "request_input": {
      "description": "Send questions to the parent agent. Answers arrive as messages.",
      "promptSnippet": "",
      "promptGuidelines": [
        "tool-name: Ask independent questions together. Do not ask in prose."
      ]
    }
  }
}
```

- 逐字段覆盖，缺省回退。`""` 清空文本字段，`[]` 清空规则。
- `tool-name` 占位符在注册时替换为实际工具名。
- `spawnNote` 只作用于 `spawn` 成功结果那一行。
- `guidance` 内的未知键在加载时报错。
- 子侧入口读同一份配置，把 `guidance.request_input` 传给 `createRequestInputTool`；配置非法时用默认文案，子代理照常启动。
- 每条事实只写一次：交付模型写在 description，禁令写在 guideline，next step 写在结果行。

### 2. 父工具 `subagent`

文案见上。隔离、清理与模型设置的字段描述：

```text
model:          Omit unless the user named a model; the child then uses the default from pi settings.
thinking:       Omit unless the user asked for a level; the child then uses the default from pi settings.
worktree:       Create a separate Git worktree. Omit to run in cwd.
removeWorktree: Default false. Removal may discard unmerged changes.
```

`tools`、`skills`、`steer.message` 也带描述。规则封顶三条。

`thinking` 不列取值：pi 按模型能力 clamp，集合随模型变化；这里只要求缺省不传。

### 3. 子工具 `request_input`

description 与 guideline 见上。另两处：

- `questions[].options` 描述：`Put the recommended option first.`
- 成功结果行：`recorded (seq <n>). End the turn.`

### 4. `rules/AGENTS.md`

全文替换为英语，常驻 20 行以内：

```md
# pi subagents

- Delegate code reading, edits, test runs and worktree work to a pi child through the `agy2pi` skill; leave light read-only exploration to the built-in research.
- One task per child. Open another only for parallel work, independent review, or a context that has grown too long.
- Run `agy2pi spawn`, `steer` and `wait` through `run_command` with `WaitMsBeforeAsync: 500`. Do not set `NotificationTimeoutSeconds`.
- After dispatch, end the turn or do unrelated work. The exit notification wakes you. Do not sleep, poll with `inspect`, or dispatch twice.
- After a `stalled` notification, run `agy2pi wait <runKey>` only if you still need the result.
- A failed child still exits 0. Read the status line and the `error:` line.
```

### 5. `skills/agy2pi/SKILL.md`

全文替换为英语：

````md
---
name: agy2pi
description: Dispatch, steer, inspect and stop pi subagents.
---

# agy2pi

## Commands

```bash
agy2pi spawn --id <id> (--objective <text> | --objective-file <path> | --objective-stdin) \
  [--context <text> | --context-file <path>] [--cwd <dir>] [--worktree] \
  [--tools a,b] [--skills a,b] [--model <m>] [--thinking <t>]
agy2pi steer <runKey|id> (--message <text> | --message-file <path> | --message-stdin)
agy2pi wait <runKey|id>
agy2pi inspect [runKey|id] [--history] [--all]
agy2pi stop <runKey|id> [--remove-worktree]
```

`spawn`, `steer` and `wait` wait for the child to settle or report `stalled`. `--id` matches `^[a-z][a-z0-9_-]{0,31}$`.

## Rules

- Pass multi-line text with `--*-file` or stdin, never in argv.
- Pass `--model` or `--thinking` only when the user named one.
- Hand down paths. Put the upstream `full text` and `worktree` into `--context`, never the text.
- Keep the worktree until the branch is merged or dropped. `stop` keeps it unless you pass `--remove-worktree`.

Task sheet:

```text
Goal:
Files you may change:
Commands that must pass:
Expected deliverable:
```

## Output

```text
[subagent alpha] done
runKey: 1796463455247-r1msspcy-alpha
? Drop the legacy flag? (src/cli/flags.ts) [yes | no]
full text: <agent-dir>/pi-herdr-subagents-lite/runs/1796463455247-r1msspcy-alpha/output-2.md
```

The status line comes first, then `runKey:`, then whichever exist: `error: <kind> (<hint>)`, the summary, `? <question> (<context>) [<option> | ...]`, `worktree:`, `full text:`, a truncation note. Status is one of `starting`, `running`, `interrupting`, `needs_input`, `done`, `failed`, `cancelled`.

`stop` prints `worktreeCleanup:` as `removed`, `kept`, `failed` or `not_applicable`.

## Notifications and next actions

- `running (stalled, ...)`: the pane stays open. Do not spawn the child again.
- `superseded`: another process took over waiting. Do not wait here again.
- `needs_input`: answer with `steer` when you can decide; ask the user first when you cannot.
- `failed` with `error: rate_limited`: report to the user.

## Errors

Exit 1 prints `<code>: <message>`; a failure without a code prints `error: <message>`.

- `invalid_args`: a required flag is missing. Read the usage line.
- `invalid_id`: the id breaks the pattern above. Rename it.
- `duplicate_id`: the id is taken in this directory. Pick another.
- `unknown_id`: no run matches. Run `agy2pi inspect` first.
- `ambiguous_id`: the short id matches several runs. Pass the runKey.
- `max_concurrent`: wait for one run to settle or stop one.
- `not_ready`: the child is still starting. Retry the same command.
- `cancelled`: the run is already stopped. Do not steer it.
- `read_failed`: a `--*-file` path could not be read. Check the path.
- `agy_missing`: antigravity is not installed. Stop and tell the user.
- `not_in_herdr`: this shell is not inside a herdr pane. Stop and tell the user.
````

### 6. 与 spec 0003 §8 的四处差异

- `NotificationTimeoutSeconds`：0003 允许可选，本 spec 一律不设。
- AGY 内置 research：0003 要求写、实物漏了，本 spec 并进第一条规则。
- 行数口径：0003 写「< 20 行」，本 spec 写「20 行以内」，实现时统一。
- 适用范围：0003 枚举的是工具面文本，不含插件 md。本 spec 把插件 md 按同一规范写，理由是它们同样是模型可见的常量文本。

## 验收

- AC1 配置：新增 `test/config/guidance.test.ts`。只覆盖 `spawnNote` 时其余回退；`[]` 清空规则；未知键报错且含键名；改名后每条 guideline 以自定义名开头。
- AC2 父工具文案：`test/tool/schema.test.ts` 断言 description、三条 guideline、默认 `promptSnippet`，且 `described()` 排序后为 `message, model, removeWorktree, skills, thinking, tools, worktree` 七项；`test/tool/tool.test.ts` 断言结果尾行随 `spawnNote` 覆盖变化。
- AC3 子工具文案：改 `test/child/tool.test.ts`（文件已存在），断言 description、唯一 guideline、`options` 描述与结果行；新增一条坏的 `PI_SUBAGENT_GUIDANCE`，断言回退默认文案且不抛错。
- AC4 插件文本：新增 `packages/agy2pi/test/plugin-text.test.ts`。`rules/AGENTS.md` 不超过 20 行且含 `agy2pi wait`、`WaitMsBeforeAsync`；两个 md 不含中日韩字符；`SKILL.md` 覆盖五条命令与 `ambiguous_id`、`rate_limited`、`invalid_id`。
- AC5 全量：`pnpm -C packages/pi-herdr-subagents-lite check` 与 `pnpm -C packages/agy2pi check` 全绿。

## 不做的

- 不加 pi 侧 `wait` 动作：DEC-0030 只做异步交付。
- 不改结算块、`stalled`、`superseded` 的行形状。
- 不列 `write_failed`、`install_failed`：环境故障，模型无可行动作。
- 不改 `--no-wait` 的输出，也不在 SKILL 里教它：AGY 侧靠 `run_command` 的退出通知，`spawn` 默认阻塞已够。参数留给人工。
- 不在 SKILL 里写 `install-plugin`：安装是人工步骤。
- 不做项目级提示词配置。
- 不改子代理任务包装文本（`# Objective` / `# Context`）。
- 不校验 `thinking` 取值：pi 会 clamp。
