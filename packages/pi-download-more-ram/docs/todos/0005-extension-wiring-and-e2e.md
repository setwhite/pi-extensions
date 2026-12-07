- [x] 已完成
- Spec: docs/specs/0001-pi-download-more-ram.md
- 验收: AC11、AC12、AC13

## 交付物

- `src/index.ts`：约 20 行，只动态加载 `extension`
- `src/extension/index.ts`、`main.ts`、`events.ts`：装配、事件接线、唯一读环境变量与 `process.env` 的地方
- `src/extension/host.ts`：宿主面，直接取 pi 1.8.0 的方法与返回值类型，不手写副本
- `src/extension/branch.ts`、`text.ts`、`line.ts`：现读分支、取消息正文、读水位判定所需的窗口与用量
- `src/extension/before-settle.ts`、`before-compact.ts`：`agent_before_settle` 提交 draft，`session_before_compact` 分流
- `src/extension/commit.ts`、`summary-input.ts`、`archive.ts`、`prewarm-plan.ts`：压缩管线、摘要输入、冷页落盘、预热任务与协调器
- `src/extension/model.ts`、`git.ts`：`ctx.modelRegistry` 桥接与用量记录、`git status --short` 快照
- `src/extension/scope.ts`：会话壳，装配置、摘要器、预热协调器与取消信号，`generation` 一换旧 ctx 作废
- `src/extension/commands.ts`：`/ram-status` 三段状态与带 focus 的手动压缩
- `test/extension/events.test.ts`、`draft.test.ts`、`tree.test.ts`、`commands.test.ts`
- `test/e2e/turn.test.ts`：跑在 `vitest.e2e.config.ts` 上，fake pi API 跑完整回合，覆盖低水位零改动、达线提交、命令
- `test/index.test.ts`：入口只装配 `extension`

## 前置

- 依赖 todo 0001 到 0004 全部完成。
- `/tree` 与 `/fork` 的事件名与 `getBranch()` 形状先按 `docs/research/0006-pi-runtime-capabilities.md` 核对。
