# format

入口是 `src/format/index.ts`。把结构化结果转成模型可读的纯函数，无依赖。

## 用法

- `changedLine` / `openedLine` / `tabsText` / `candidatesText` 各自负责一种结果形状。
- `evalText` / `cdpText` 按字符预算截断，超限时保留可读的前缀与说明。
- `snapshot` 的元素裁剪走 `limitElements`，不在这里决定抓多少。

## 取舍

- 纯函数、无 IO；预算值由调用方传，模块不读配置。
- 模型文案用英文，注释与文档用中文。

## 测试

`test/format/` 表驱动测各形状与截断边界。
