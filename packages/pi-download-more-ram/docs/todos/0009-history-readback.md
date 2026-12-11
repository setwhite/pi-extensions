- [x] 已完成
- Spec: [docs/specs/0001-demand-paging-compaction.md](../specs/0001-demand-paging-compaction.md#验收)
- 验收: AC20、AC21
- 验收报告: [通过](../audit/0009-history-readback.md)

## 问题

- [0006「目录搬运」](0006-remaining-debts.md#不在本-todo) 已复现：第二次搬运后，原生摘要既不在新摘要，也不在索引文件。
- 后续压缩的过期清理可能删除仍被目录引用的页。配置省略保留期也会触发清理。

## 交付物

- [x] 先让 AC20 复现丢失，再修原生摘要继承。保留 [0007](0007-prewarm-pending-files.md) 的索引搬运回归。
- [x] 让 AC21 复现默认清理，再改为默认关闭。保留显式开启时的行为，同步配置测试。
- [x] 跑 `pnpm check` 和 `pnpm --filter pi-download-more-ram test:e2e`。

## 回归边界

复用 [test/boundary.test.ts](../../test/boundary.test.ts) 的 `createWiring` 事件边界、`SessionManager` 和临时目录。用固定模型响应走实际预热，不注入预热产物。用生成的摘要和磁盘文件判定结果。

## 开发验证

- AC20：索引待提交和已提交两种场景，修前第二次搬运的摘要都从 `## Pages` 开头，原生段落缺失。修后均保留原文，新索引可读到两轮目录组。
- AC21：修前省略保留期时，读旧页报 `ENOENT`。修后原文和修改时间均未变，显式设置 7 天的对照仍会清理。
- 全仓 `pnpm check` 通过，本包 142 项测试通过。`pnpm --filter pi-download-more-ram test:e2e` 的 4 项测试通过。

## 前置

[0008](0008-compaction-commit-usage.md) 已完成。

## 不做的

不补写已丢的摘要或页，不迁移旧会话，不追踪页引用。不改索引格式、压缩准入或用量统计。真实 Pi 的 Esc 与重开验收、真实模型服务试跑及发版留到后续。
