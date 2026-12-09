# view

入口是 `src/view/index.ts`：浮窗与状态行的 `renderWidget` / `renderStatus` / `renderList`，以及 `toMarkdown`、`parseChecklist`、`exportFileName`。

## 用法

- 宽度与高度一律由调用方传入。这里不读 `process.stdout`，也不 import 宿主。
- `WidgetConfig` 是渲染参数的唯一形状；任务数据只从 `plan/` 取类型。
- 浮窗只画传入的任务，不决定何时挂载。挂载与卸载在 `src/index.ts`。

## 取舍

- 假定 `content` 已是单行纯文本，这里不再清控制字符（由 `plan/` 保证）。
- 表头与进度行各留一份模板，不抽公共格式化器；重复到第三次再抽。
- 导出文件名按本地时间生成，模式串由配置给。

## 测试

`test/view/view.test.ts` 只经三个渲染函数与导出/解析函数测，宽度用固定值。
