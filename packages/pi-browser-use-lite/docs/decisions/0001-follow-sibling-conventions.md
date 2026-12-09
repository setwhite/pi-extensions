# 0001 工程与配置对齐同仓库其他包

新包的工程规范照 `pi-web-search-lite` / `pi-todo-lite`：pnpm、biome、tsc、vitest、`scripts/import-graph.mjs`、`config.json` 契约。

根 `scripts/check-imports.mjs` 与根 `pnpm lint` / `test` / `typecheck` 已按这套驱动；自定规范要改根配置。
