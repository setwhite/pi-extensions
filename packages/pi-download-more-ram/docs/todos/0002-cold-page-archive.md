- [x] 已完成
- Spec: docs/specs/0001-pi-download-more-ram.md
- 验收: AC3、AC4

## 交付物

- `src/cold-page/index.ts`：模块入口，只导出落盘、读回、清理与指纹四类能力
- `src/cold-page/page.ts`、`fingerprint.ts`、`paths.ts`、`expiry.ts`：纯核，收 `agentDir`、`sessionKey`、`now` 参数。类型放 `page.ts`，不用被禁的 `types.ts` 命名；`render.ts` 未建，原件 Markdown 的渲染属 draft 拼装，AC3 与 AC4 没有规定其结构
- `src/cold-page/store.ts`：写同目录临时文件再 `link` 到目标，目标已存在时文件系统回 `EEXIST`，同主键幂等与并发竞争都不靠先查后写；`cache.ts` 管预热缓存与损坏容错；`inventory.ts` 管目录清单与删除。`node:fs/promises` 只在这三个文件里，依赖白名单按目录放行
- `src/cold-page/prune.ts`：启动惰性清理，`pageRetentionMs: 0` 时跳过
- `test/cold-page/fingerprint.test.ts`、`paths.test.ts`、`expiry.test.ts`、`store.test.ts`、`prune.test.ts`，全部用真临时目录

## 前置

- 依赖 todo 0001 的 `config` 与包骨架。
- 路径与指纹规则以 spec 的冷页一节为准，不在代码里另起一套。
