- [x] 已完成
- Spec: docs/specs/0002-rolling-chunk-map-reduce.md
- 验收: AC4、AC5

## 交付物

- `src/summary/contract.ts`、`src/summary/prompt.ts`、`src/summary/record.ts`：拆分 Map 单块与 Reduce 合流提示词和数据结构；Map 移除 `previous` 广播，单块限 12 条事实并真实解析 `open`（<= 5）与 `done`（<= 5），过滤模型抄写指针行
- `src/summary/llm.ts`、`src/summary/engine.ts`、`src/summary/chunk.ts`：多块 Map 按 `maxConcurrency` 并发执行并按原序合并，透传独立取消信号与健康状态
- `src/summary/merge.ts`、`src/summary/programmatic.ts`、`src/summary/index.ts`：实现 `reduceSummaries`——单块无上代摘要无 `focus` 且事实 <= 25 时零模型调用直出；其余发 1 次轻量 Reduce 调用（事实硬上限 25、新状态覆盖旧状态）；Reduce 失败或 `phaseMode === "programmatic"` 时回退程序归一化去重并按最新优先截断至 25 条
- `test/summary/prompt.test.ts`、`test/summary/record.test.ts`、`test/summary/chunk.test.ts`、`test/summary/merge.test.ts`、`test/summary/programmatic.test.ts`：补齐 AC4、AC5 测试

## 前置

无
