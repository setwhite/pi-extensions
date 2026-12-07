- [ ] 未开始
- Spec: docs/specs/0001-pi-download-more-ram.md
- 验收: AC11、AC12、AC13

## 交付物

- `src/index.ts`：约 20 行，只动态加载 `extension`
- `src/extension/index.ts`、`types.ts`、`main.ts`、`events.ts`、`commands.ts`、`git.ts`：事件接线、命令转发、`git status` 快照，唯一 runtime 导入宿主的地方
- `test/extension/events.test.ts`、`draft.test.ts`、`tree.test.ts`、`commands.test.ts`
- `test/e2e/turn.test.ts`：跑在 `vitest.e2e.config.ts` 上，fake pi API 跑完整回合，覆盖低水位零改动、达线提交、命令
- `test/index.test.ts`：入口只装配 `extension`

## 前置

- 依赖 todo 0001 到 0004 全部完成。
- `/tree` 与 `/fork` 的事件名与 `getBranch()` 形状先按 `docs/research/0006-pi-runtime-capabilities.md` 核对。
