- [x] 已完成
- Spec: docs/specs/0001-pi-download-more-ram.md
- 验收: AC5、AC6、AC7

## 要点

- 路径指针由程序拼，不交模型：模型只产出 `{topic}` 与事实。`When checking {topic}, read {path}` 的 `{path}` 按本次冷页实际落盘结果确定性拼接，提示词不要求模型写路径；历史里已有的指针仍要求原样保留。
- 依据见 [0007 调研](../research/0007-billion-context-lsm.md) 第 12 节对照表，不复述。

## 交付物

- `src/summary/index.ts`：模块入口，只导出类型与 `createSummarizer`，后者提供生成摘要与查询健康状态两个能力
- `src/summary/contract.ts`、`chunk.ts`、`prompt.ts`、`merge.ts`、`record.ts`：纯核，无宿主类型，`now`、`complete` 与冷页 `path` 全部收参数。`contract.ts` 放数据形状，不用被禁的 `types.ts` 命名；`prompt.ts` 渲染提示词与指针，`record.ts` 组装记录：`{topic}` 取模型文本，`{path}` 只取冷页落盘结果
- `src/summary/engine.ts`：`createSummarizer` 的实现，管模式分支、分块循环、回退链接线与健康状态迁移；`index.ts` 只把它转出，保持入口最小
- `src/summary/health.ts`：`SummarizerHealth` 与 `SummaryOutcome` 状态机，纯函数迁移
- `src/summary/programmatic.ts`：显式纯程序抽取，只在 `toolMode` 或 `phaseMode` 为 `"programmatic"` 时启用
- `src/summary/complete.ts`：薄壳，管超时、回退链与单次请求
- `test/summary/chunk.test.ts`、`prompt.test.ts`、`health.test.ts`、`merge.test.ts`、`programmatic.test.ts`、`unconfigured.test.ts`

## 前置

- 依赖 todo 0001 的 `config`、todo 0002 的冷页路径与缓存格式。
- 注入的 `complete` 形状以 `docs/ARCHITECTURE.md` 第 3 节白名单为准，核不 import 宿主类型。
