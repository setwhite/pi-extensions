# plan

入口是 `src/plan/index.ts` 的 `planCompaction(input)` 与几个纯判定函数。没有 fs、没有宿主、没有时钟。

## 用法

- 水位线取 `min(watermark.tokens, contextWindow - reserveTokens)`。
- 切点只在完整回答的 `assistant` 之后，且不能落在列表末尾。
- 冷区切点取不超 `hotZone.tokens` 的最长后缀。
- 超过 `hotZone.maxToolResultTokens` 且未卸载过的 `toolResult` 进卸载项。
- 手动 `/compact` 绕过水位线；自动路径到线才动。

## 取舍

- 决策与执行分开：这里只返回 below / plan / skip，写盘与预热在别的模块。
- `skip` 带原因（没有切点、已过水位线），调用方据此决定是否等预热。

## 测试

`test/plan/plan.test.ts` 只经 `planCompaction` 与导出判定函数测，表驱动。
