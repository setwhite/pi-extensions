- [x] 已完成
- Spec: docs/specs/0001-demand-paging-compaction.md
- 验收: AC16、AC2、AC3

## 交付物

- `scripts/import-graph.mjs`：登记本包 6 个文件的依赖白名单，能被根 `scripts/check-imports.mjs` 校验。
- `src/config.ts`：`Config` 类型、`DEFAULTS`、`loadConfig`，严格 JSON，未知字段与越界一次报全，每条带字段路径。路径取 `$PI_CODING_AGENT_DIR/pi-download-more-ram/config.json`，缺文件全默认。
- `src/pages.ts` 的纯划分部分：`planPages(turns, { minTokens, maxBytes })` 返回页边界，边界只落在 pi turn 之后；单轮超限独立成页；token 与字节先到者生效。
- `src/pages.ts` 的落盘部分：`writePage` 渲染页头与 `## t<n>` 正文，原子写，同路径二次写入直接跳过；`readPageMeta` 读回页号、轮次范围、任务行。
- `test/config.test.ts`、`test/pages.test.ts`。

## 前置

无
