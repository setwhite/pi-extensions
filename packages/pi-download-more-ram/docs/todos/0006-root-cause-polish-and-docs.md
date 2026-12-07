- [x] 已完成
- Spec: docs/specs/0001-pi-download-more-ram.md
- 验收: AC1–AC13 回归、`pnpm --filter pi-download-more-ram check`、`pnpm --filter pi-download-more-ram test:e2e`、根 `pnpm check`

## 根因修复

1. `src/extension/before-compact.ts`：`session_before_compact` 只在未达生效水位线时返回 `{ cancel: true }`。已达线但 `planCompaction` 返回 `undefined`（整段历史落热区）时返回 `undefined`，交回 pi 原生压缩兜底，不再卡死。
2. `src/extension/model.ts`：`UsageCapture` 从覆写单一 `last` 槽改成跨调用累加全部 `input` / `output` / `cacheRead` / `cacheWrite` / `totalTokens` / `cost`，保留最近有效 `provider` / `model`。多块压缩记账不再丢前几块，并发预热仍然完全隔离。
3. `src/cold-page/store.ts`、`cache.ts`、`paths.ts`：原件 `.md` 保持 `link()` 不可变首次写入；派生缓存 `.summary.json` 改用同目录临时文件加 `rename()` 原子覆盖，坏缓存重算后自愈；`segment()` 把单段截断到 64 字符，从根源消掉 Windows 260 字符路径越界。
4. `src/summary/`：`SummaryOutcome` / `SummaryResult` 新增 `aborted` 变体，外部主动取消与整链失败在类型层分开，extension 对 `aborted` 静默收手；`health.ts` 冷却期内 `manual` 与 `circuit_open` 一样放行一次；`record.ts` 与 `prompt.ts` 取第一个非空 `topic`、清洗并截断 80 字符，模型抄写指针按模板结构过滤。
5. `src/extension/branch.ts`：`estimateTokens` 按 CJK 字符 1 token、ASCII 1/4 token 估算，中文不再低估。
6. `src/compaction/`：`draft.ts` 空白 `note` 回退默认说明、`details.pages` 按首次出现去重；`prewarm.ts` 的 `settle()` 只允许 `pending` 走向终态；`index.ts` 删掉确无外部调用的导出。
7. `src/config/fields.ts`：`summarizer.reasoning` 提供但空白即报错；`summarizer.models` 任一项含首尾空格即报错。
8. 代码小整洁：删除 `src/cold-page/page.ts` 无人使用的 `SummaryRecord` 别名；`src/extension/before-settle.ts` 直接复用 `CompactionDraft`；`src/extension/commit.ts` 把 `coldPage` 改名 `primaryColdPage`。

## 文档与测试收口

- `README.md` 与 `README.zh-CN.md`：删掉「后续版本再落地」的占位说明，写清 V1 能力、安装、`/ram-status` 与 `/compact [focus]`、完整配置块
- `docs/specs/0001-pi-download-more-ram.md`：冷页落盘文案、AC 命令、回退与冷却口径、`aborted`、冷却期手动放行、AC5 分块与 AC9 前置历史
- `docs/todos/0003`、`docs/todos/0005`：补全交付物清单
- `scripts/import-graph.mjs`、`vitest.e2e.config.ts`：过期注释
- `test/cold-page/`：`afterEach` 清理临时目录
- `test/docs.test.ts`：严格解析 README 配置块（拦重复键），校验全部配置块
- `test/boundary.test.ts`：禁 `Date.now` / `process.env` / `homedir` 的守卫扩到 4 个非壳模块
- `test/summary/`：`parseStoredRecord` 畸形字段矩阵、`aborted`、冷却期手动放行
- `test/extension/`：多块累加用量与并发预热、超线无计划让位 pi、`getSystemPrompt()` 前后 SHA-256 字节不变

## 本次不做

- 先记账再返回草稿（用户已确认维持现状）
- 预热失败后本会话重试（用户已确认维持现状）
- 热区替换按 64 token 估算（用户已确认维持现状）
- 仓库根共享脚本 `scripts/check-imports.mjs`

## 实跑

- `pnpm --filter pi-download-more-ram check`：biome `Checked 85 files`、`ok: 53 files`、`tsc --noEmit` 干净、25 文件 239 测试全绿
- `pnpm --filter pi-download-more-ram test:e2e`：1 文件 1 测试全绿
- 根 `pnpm check`：退出码 0，本包 lint / check:imports / typecheck / test 四段 `Done`
- 临时目录：`test/cold-page` 与 `test/config` 跑前跑后条数不变，零新增残留
- `src` 最长文件 `src/compaction/prewarm.ts` 117 行，全部低于 150
