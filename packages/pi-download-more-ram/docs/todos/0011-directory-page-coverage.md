- [x] 已完成
- Spec: [0001 按需调用的上下文压缩](../specs/0001-demand-paging-compaction.md#验收)
- 验收: AC22
- 验收报告: [通过](../audit/0011-directory-page-coverage.md)

## 问题

真实试跑的第二次压缩写了新页，但最新目录只指向旧页。模型重开会话后找不到另一条原文。

## 交付物

- 从本次的写入计划生成新页的指针。模型仅为新页写查找提示，未提供提示的页沿用任务行。
- 保留旧目录、页格式、搬运、压缩时机和 Esc 行为。不回填旧版本已漏掉的指针。
- 在 [重开回归](../../test/boundary/index.test.ts) 中让第二次整理仅返回旧页提示。重开后根据目录核对两个不同路径的原文。

## 开发验证

- 旧实现：两次压缩重开后，目录指针序列为 p001、p001；修复后为 p001、p002。
- `pnpm check` 通过，本包 136 项测试通过。`pnpm --filter pi-download-more-ram test:e2e` 通过 7 项。
- 隔离的真实 Pi 1.8.0 与 OpenCode Go DeepSeek V4.1 Flash：两次压缩后重开，两次 read 均成功。最终内容由子代理比对。
