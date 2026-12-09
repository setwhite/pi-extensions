# directory

入口是 `src/directory/index.ts`：`parseDirectory`、`renderPageList`、`buildTailInstruction`、`renderDirectory`、`inheritSummary`、`directoryBudget`。

## 用法

- 模型输出先过 `parseDirectory`，坏行不抛，归到兜底组。
- 目录每组两行：页清单加组摘要。页号只在页清单与程序之间流转，组行不带页号。
- 新摘要继承上一条本扩展 compaction 的 `summary`，旧行由程序抄，不经过模型。
- 超过 `index.budgetTokens` 时由 `directoryBudget` 判定搬走最旧的组。

## 取舍

- 纯逻辑，不碰 fs、不碰宿主，测试不需要临时目录。
- 指针条数不设上限，只留预算一个触发器。

## 测试

`test/directory/directory.test.ts` 只经导出函数测。
