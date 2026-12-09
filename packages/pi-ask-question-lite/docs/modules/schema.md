# schema

入口是 `src/schema/index.ts` 的 `parseAskInput(input, limits)`。输出 `Question[]` 是之后所有层的契约。

## 用法

- 题数与选项数受 `limits.maxQuestions` / `limits.maxOptions` 约束，越界即抛。
- 每一层都拒未知键；题干与选项文案必须非空。
- 可选文本会 trim，`preview` 保持原样。错误前缀是 `pi-ask:`，带字段路径。

## 取舍

- 只在这里解析一次。状态机、渲染与工具执行都不再校验，坏数据到不了界面。
- 不在这层做语义判断（比如题干是否重复）；它只保证形状。

## 测试

`test/schema/schema.test.ts` 只经 `parseAskInput` 测，覆盖边界、未知键与错误文案。
