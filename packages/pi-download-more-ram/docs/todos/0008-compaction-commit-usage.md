- [x] 已完成
- Spec: [docs/specs/0001-demand-paging-compaction.md](../specs/0001-demand-paging-compaction.md)
- 验收: AC18、AC19
- 验收报告: [通过](../audit/0008-compaction-commit-usage.md)

## 问题

见 [0006 的范围外缺陷](0006-remaining-debts.md#不在本-todo) 中「手动压缩接管」与「用量统计」。

## 交付物

- [x] 先让 AC18 在真实 Pi 上失败，再修手动接管。替换事件边界测试中要求同时取消和提交压缩结果的断言。
- [x] 再让 AC19 在真实 Pi 上失败，修正手动与回合结束两条路径的用量统计。同步受影响的边界测试与[扩展模块页](../modules/extension.md)。
- [x] 跑 `pnpm check` 和 `pnpm --filter pi-download-more-ram test:e2e`。

## 回归边界

在 `test/e2e/` 驱动 Pi 1.8.0 的公开会话接口。使用临时会话和页目录，仅替换外部模型调用。不伪造宿主事件，不注入预热产物。

## 开发验证

- [真实宿主回归](../../test/e2e/host.test.ts)：AC18 修前报 `Compaction cancelled`。AC19 两条路径修前总计 30 token，修后均为 15 token。
- 全仓 `pnpm check` 通过，本包 138 项测试通过。端到端测试 4 项通过，其中 3 项使用真实 Pi 宿主。

## 前置

[0007](0007-prewarm-pending-files.md) 已完成。

## 不做的

不改现有的水位线、等待、取消和原生回退条件。不回写历史用量，不改变未采纳预热的记账策略。不处理原生摘要继承、页保留期或发版。
