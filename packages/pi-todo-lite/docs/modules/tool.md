# tool

把模型给的 `tasks` 校验成计划快照。只管工具注册与入参，不画界面。

## 结构

- `index.ts`：`registerTodoTool(pi, deps)`，拼工具描述、guidelines 与 `execute`。
- `schema.ts`：工具参数 schema，所有对象都关 `additionalProperties`。

## 用法

`execute` 先经 `validateTasks` 校验，再调 `commit` 落快照，最后用 `formatTasks` 回一段模型可读的文本。校验失败直接抛，不改任何状态。

## 不变量

- 非法入参不产生副作用：`commit` 只在校验通过后调用。
- `lifecycle.onFinish` 不是 `model` 时，含清空提示的 guideline 从工具描述里过滤掉。
- schema 与 `plan/` 的未知键拒绝保持一致，不在这里放宽。

## 取舍

- 工具的显示文本由 `view/` 生成，工具模块只负责选择和提交。
- 不单独测 `execute`；入口测试从注册的 `ToolDefinition` 调它，覆盖真实组合。
