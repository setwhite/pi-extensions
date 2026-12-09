# view

入口是 `src/view/index.ts`：`renderPanel`、`callLabels` / `resultLines` / `expandedLines`、`summarize`。宽度与高度都由调用方传入。

## 用法

- `renderPanel(session, layout, style)` 只读状态，返回字符串行；不挂组件、不读终端。
- 并排预览的两列各至少 12 列，分隔符是两个空格加 `│`；列宽由内容与可用宽度共同决定。
- 高度不够时先丢 reason / note 行，再按与焦点的距离选保留哪几组选项。
- 聊天记录一行调用、每题一行结果；`Ctrl+O` 展开走 `expandedLines`。
- `summarize` 产出给模型的英文摘要。

## 取舍

- 只 `import type` 拿 `schema/` 与 `state/` 的形状，运行时零依赖，所以能脱离宿主单测。
- `isAnsweredAt` 在 view 内保留一份：运行时不 import `state/`，避免把状态机拖进渲染层。
- 预览的 Markdown 缓存住在入口组件里，键是 `(text, width)`；`view/` 不持有跨帧状态。

## 测试

`test/view/view.test.ts` 只经 `renderPanel`、记录行函数与 `summarize` 测；宽度用固定值。
