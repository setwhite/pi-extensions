# 0002 参考仓库留在包内 _repos/

`_repos/pi-chrome` 与 `_repos/bladebro` 合计约 68 MB，留在 `packages/pi-browser-use-lite/_repos/`。

- 根 `.gitignore` 已列 `_repos/`，biome 的 `vcs.useIgnoreFile` 会跳过。
- `tsconfig.json` 只 include `src/`、`test/` 与配置，并显式 exclude `_repos`。
- `files` 不列 `_repos`，不进发布产物。
