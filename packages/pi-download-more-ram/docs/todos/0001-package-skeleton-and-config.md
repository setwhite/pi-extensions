- [x] 已完成
- Spec: docs/specs/0001-pi-download-more-ram.md
- 验收: AC1、AC2

## 交付物

- `package.json`：`pi.extensions` 指 `./src/index.ts`，脚本 `lint`、`check:imports`、`typecheck`、`test`、`test:e2e`、`check`，devDependencies 与 `pi-todo-lite` 同版本
- `tsconfig.json`、`vitest.config.ts`、`vitest.e2e.config.ts`、`biome.json`、`CHANGELOG.md`
- `scripts/import-graph.mjs`：5 个模块的 `edges` 与 `singleImport`，与 `docs/ARCHITECTURE.md` 第 3 节一致
- `test/boundary.test.ts`：依赖方向、单一出口、fs 与宿主白名单、禁跨模块深引
- `src/config/index.ts`、`types.ts`、`reader.ts`：6 组默认值、严格 JSON、一次报全错误
- `README.md` 与 `README.zh-CN.md`：配置节列出全部字段与默认值
- `test/config/config.test.ts`、`test/docs.test.ts`

## 前置

无。新增 devDependencies 会动锁文件，执行前单独确认。
