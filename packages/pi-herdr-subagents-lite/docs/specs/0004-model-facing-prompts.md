# 0004 模型面提示词重设计

## 问题

模型自己发明等待：`sleep` 加 `inspect` 循环。两处提示词都只写「别做什么」，没写「结果怎么回来」。

- [pi-herdr-subagents-lite](../../README.md)：`spawn` 发出任务后返回，结算由 outbox 以消息投递（[DEC-0084](../decisions/0084-turn-end-injection.md)），但 description、guideline 与 spawn 结果行都没说这件事。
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
      "description": "Run subagents in isolated contexts. Results arrive as messages.",
      "promptSnippet": "",
      "promptGuidelines": [
        "tool-name: Delegate context-heavy exploration, long-running tasks, and independent work that can run in parallel. Keep small, focused checks local.",
        "tool-name: After spawn, do not wait or poll.",
        "tool-name: On needs_input, reply with steer only for live questions. Ask the user first if it is their decision."
      ],
      "spawnNote": "Do not repeat the delegated work. Do other work or end the turn."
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

优先把占用大量上下文的探索交给子代理。父代理只传必要背景和路径，要求返回简明结论和证据。参数描述：

```text
objective:      State the goal, constraints, and expected deliverable. Ask for concise findings and supporting evidence.
context:        Pass only relevant background. Prefer file paths over pasted content.
model:          Omit unless the user named a model; the child then uses the default from pi settings.
thinking:       Omit unless the user asked for a level; the child then uses the default from pi settings.
worktree:       Create a separate Git worktree. Omit to run in cwd.
removeWorktree: Default false. Removal may discard unmerged changes.
```

`tools`、`skills`、`steer.message` 也带描述。规则封顶三条。两端的截断提示为 `(summary truncated; read the full text only if needed)`，避免父代理默认读回全文。

`thinking` 不列取值：pi 按模型能力 clamp，集合随模型变化；这里只要求缺省不传。

### 3. 子工具 `request_input`

description 与 guideline 见上。另两处：

- `questions[].options` 描述：`Put the recommended option first.`
- 成功结果行：`recorded (seq <n>). End the turn.`

### 4. `rules/AGENTS.md`

常驻规则保持 20 行以内、英语，只写分工与异步纪律。全文见
[`rules/AGENTS.md`](../../../agy2pi/plugins/agy2pi-subagents/rules/AGENTS.md)。这里只记代码读不出的取舍：

- 派发条件与 Pi 一致，不按是否只读划分。
- `spawn` / `steer` / `wait` 走 `run_command` 的 `WaitMsBeforeAsync: 500`，不设 `NotificationTimeoutSeconds`。
- 派发后结束本轮或做无关工作；`stalled` 只软提醒，不重派。
- 子代理 `failed` 仍退出 0，读状态行与 `error:` 行。

### 5. `skills/agy2pi/SKILL.md`

全文见 [`SKILL.md`](../../../agy2pi/plugins/agy2pi-subagents/skills/agy2pi/SKILL.md)。它只写代码读不出的调用纪律：

- 长文本走 `--*-file` 或 stdin，不进 argv。
- 只在用户点名时传 `--model` / `--thinking`。
- 接力只传 `full text` 与 `worktree` 路径，不粘正文。
- 默认保留 worktree，只有显式 `--remove-worktree` 才删。
- 任务单四格：目标、可改文件、必须跑通的命令、交付物。要求简明结论和证据，不回传中间输出。
- 结果按 `needs_input` / `failed` / `stalled` / `superseded` 分派下一步。

命令、参数、状态、错误码与行序不在这里复述：它们由 `packages/agy2pi/test/plugin-text.test.ts` 与 `test/envelope.test.ts` 对代码逐项断言，改代码时测试先红。

### 6. 与 spec 0003 §8 的关系

- `NotificationTimeoutSeconds`：0003 允许可选，本 spec 一律不设。
- 分工：两份规范均按上下文开销、耗时和并行性判断，不要求所有读改代码的任务都派发。
- 行数口径：0003 写「< 20 行」，本 spec 写「20 行以内」，实现时统一。
- 适用范围：0003 枚举的是工具面文本，不含插件 md。本 spec 把插件 md 按同一规范写，理由是它们同样是模型可见的常量文本。

## 验收

- AC1 配置：新增 `test/config/guidance.test.ts`。只覆盖 `spawnNote` 时其余回退；`[]` 清空规则；未知键报错且含键名；改名后每条 guideline 以自定义名开头。
- AC2 父工具文案：`test/tool/schema.test.ts` 断言 description、三条 guideline、默认 `promptSnippet`，且 `described()` 排序后为 `context, message, model, objective, removeWorktree, skills, thinking, tools, worktree` 九项；`test/tool/tool.test.ts` 断言结果尾行随 `spawnNote` 覆盖变化。
- AC3 子工具文案：改 `test/child/tool.test.ts`（文件已存在），断言 description、唯一 guideline、`options` 描述与结果行；新增一条坏的 `PI_SUBAGENT_GUIDANCE`，断言回退默认文案且不抛错。
- AC4 插件文本：新增 `packages/agy2pi/test/plugin-text.test.ts`。`rules/AGENTS.md` 不超过 20 行且含 `agy2pi wait`、`WaitMsBeforeAsync`；两个 md 不含中日韩字符；`SKILL.md` 覆盖五条命令与 `ambiguous_id`、`rate_limited`、`invalid_id`。
- AC5 全量：`pnpm -C packages/pi-herdr-subagents-lite check` 与 `pnpm -C packages/agy2pi check` 全绿。

## 不做的

- 不加 pi 侧 `wait` 动作：DEC-0030 只做异步交付。
- 不改结算块、`stalled`、`superseded` 的行序和字段。
- 不列 `write_failed`、`install_failed`：环境故障，模型无可行动作。
- 不改 `--no-wait` 的输出，也不在 SKILL 里教它：AGY 侧靠 `run_command` 的退出通知，`spawn` 默认阻塞已够。参数留给人工。
- 不在 SKILL 里写 `install-plugin`：安装是人工步骤。
- 不做项目级提示词配置。
- 不改子代理任务包装文本（`# Objective` / `# Context`）。
- 不校验 `thinking` 取值：pi 会 clamp。
