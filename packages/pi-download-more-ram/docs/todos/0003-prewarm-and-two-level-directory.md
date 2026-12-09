- [x] 已完成
- Spec: docs/specs/0001-demand-paging-compaction.md
- 验收: AC9、AC12、AC13、AC14、AC15、AC17

## 交付物

- `src/prewarm.ts`：组装 `messages`（主会话 `llmMessages` 原样 + 末尾一条 `user`）、`streamSimple` 调用（同 `sessionId`、不传 `cacheRetention: "none"`）、退避重试、失败分类、`AbortController`、等待与超时；成功后写页、写 index、清理过期页。
- 搬运：目录超 `index.budgetTokens` 时写出 `index-NNN.md`，目录里换成一行指针。原行全部进文件。
- 页号计数器：保留 `<pages.dir>/<session8>/.next-page`；清理过期页时不得删除或回退它。
- 覆盖上限：`details.pages` 累积；压缩切点越过已落盘页覆盖的条目时跳过，不丢原文。
- 守卫：连续跳过达 `compaction.maxSkips` 后放行原生压缩；`session_before_switch` / `session_before_fork` / `session_shutdown` 时 `abortAll()`。
- 一行状态与失败提示。
- `test/prewarm.test.ts`（请求形状、重试、打断、等待）、`test/index-file.test.ts`（两级目录搬运与继承）、`test/pages.test.ts`（页清单读回、计数器、清理）、`test/e2e/fetch.test.ts`（fetch 级断言请求形状）。

## 前置

0002 完成。目录渲染与 boundary 提交可用。
