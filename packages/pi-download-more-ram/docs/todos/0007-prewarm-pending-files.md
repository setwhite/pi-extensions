- [x] 已完成
- Spec: docs/specs/0001-demand-paging-compaction.md
- 验收: AC7、AC9、AC13
- 审计: [验收报告](../audit/0007-prewarm-pending-files.md)

## 问题

同分支上，第二份就绪产物继承第一份的页和 index 指针，却没有继承对应的待写文件。连续两次预热再压缩，摘要引用 p001 和 p002，磁盘只有 p002。

## 交付物

- 继承指针时一并继承仍需提交的文件。保留每个文件原来的落盘位置；增量预热不重做已生成的目录组。
- 再次搬运时，先用尚未落盘的旧 index 内容。用新 index 完整替代它后，不额外写已无引用的旧 index。
- 只在现有压缩提交边界写文件。不要在替换就绪产物时提前落盘。成功提交后作废就绪产物，后续预热从会话继承旧页与 index，不再提交已写文件。

## 回归测试

用 `test/boundary.test.ts` 的 `createWiring` 事件边界。用 fake stream 和真实临时目录，不发真实模型请求。固定水位线为 1000、热区为 300、宿主报告用量为 1500；每条消息约 100 token。两次预热都完成，且同分支追加消息后确实有新的冷区。

- AC7：六条消息预热得到 p001，再加两条触发 p002。提交前页目录不存在；提交后摘要引用的两个页和 `details.pages` 中的路径都能读到，包含各自的原文。上一轮已提交并被清理的文件不重新生成。
- AC9：第一份产物先搬运出尚未落盘的 index。第二份产物若沿用该指针，提交后要能在旧路径读到文件；若再次搬运，新 index 须包含原有搬运行和新增搬运行。
- AC13：第二份就绪后，在提交开始前触发 Esc。无压缩草稿、无页、无 index、无页号计数器、无用量记录。保留等待中 Esc 的回归。

收尾跑 `pnpm --filter pi-download-more-ram check` 和 `pnpm --filter pi-download-more-ram test:e2e`。

## 开发验证

- 包内 `check` 通过，139 项测试通过。`test:e2e` 通过，1 项测试通过。
- 全仓 `pnpm check` 停在 lint，报 `ERR_PNPM_RECURSIVE_FAIL`。失败包：`pi-browser-use-lite`、`pi-herdr-subagents-lite`、`pi-web-search-lite`。本轮未修改这些包。
- 提交前复跑：全仓 `pnpm check` 与本包 `test:e2e` 均通过。

## 前置

[0006](0006-remaining-debts.md) 验收完成。

## 不做的

不修复已经写入会话的悬空指针，不更改保留期、落盘格式、压缩接管或用量统计。不处理目录搬运丢失原生摘要的问题。
