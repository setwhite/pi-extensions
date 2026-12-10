- [x] 已完成
- Spec: docs/specs/0001-demand-paging-compaction.md
- 验收: AC3、AC4、AC9、AC14 回归；准入判定抽出后 settle/compact 的跳过计数与返回形状不变；字段收窄后页清单渲染与搬运结果逐字节不变

## 交付物

- `extension/`：新建 `preflight.ts`，承载可用产物之后的共用准入判定（摘要继承、planCompaction、切点存在、覆盖上限）；`settle` 与 `compact` 只保留各自的等待方式、跳过计数、abort 与返回形状。预热状态收尾比对 controller 身份。
- `prewarm/`：`PrewarmJob` 去掉 `carried` 与 `fresh`，产物 `pages` 直接用 `pageRefs`。
- `directory/`：删 `PageListEntry.previous` 与 `withPrevious` 的写值，渲染按相邻页兜底。
- `pages/`：`indexNumberOf` 按 basename 严格匹配；补 assemble 4 位序号回归测试。
- `config/`：`pages.dir` 支持 `~` 展开。
- `docs/`：ARCHITECTURE 不变量 9 与 GLOSSARY 的 `index-NNN.md` 对齐为「至少 3 位」。

## 前置

0004 完成。

## 未做

- `config.log.level` 无消费者、`project` 缺源条目无 debug 记录：等日志通道单独立项。
