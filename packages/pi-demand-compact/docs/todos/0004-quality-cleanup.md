- [x] 已完成
- Spec: docs/specs/0001-demand-paging-compaction.md
- 验收: AC3、AC4、AC7、AC9 回归；新增 pages / config / boundary / extension 测试

## 交付物

- `config/`：删除重复 `LoadOptions`；`pages.dir` 非空时加载期转绝对路径。
- `pages/`：`INDEX_FILE` 与 index 引用解析支持 4 位以上序号；导出 `indexNumberOf`、`pageNumbersIn` 供 `prewarm/` 复用。
- `prewarm/`：`assemble` 改用 pages 的解析函数，删本地正则；`PrewarmController.start` 返回在途 promise。
- `extension/`：`settle` 与 `compact` 共用写页失败提示；`offload` 与 `prewarm` 共用页条目映射与 `PageWriteTarget`；删被 `withPrevious` 覆盖的 previous 链；`session_start` 重读配置；预热完成清状态；`project` 缺源条目时跳过。

## 前置

0001-0003 完成。第二批（settle/compact 准入去重、产物字段收窄）另开 todo。
