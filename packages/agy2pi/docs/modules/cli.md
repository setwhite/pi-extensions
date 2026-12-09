# cli

- 用 `node:util` `parseArgs`，不引 CLI 框架。
- 不建全局索引：跨进程只靠 `runs/<runKey>/run.json`，扫描一层目录即可。
- 懒建 herdr 客户端：`wait` 对终态任务只读 `result.json`，在 herdr 之外也能用。
- `takeOver` 先递增代次并原子写盘；`isSuperseded` 读盘比代次。
- 僵尸判定：盘上活跃但 pane 不在 `listPanes()`。
- `--workspace` 不走 `agy plugin install`：AGY CLI 没有工作区参数，`.agents/plugins/` 是它自己的发现约定。
- 外部命令一律过 `CliDeps.runCommand`，命令函数不碰 `node:child_process`。
- 只有 `ENOENT` reject；非 0 退出转成结果。
- 发布物是 esbuild 打出的 `dist/bin.js`：单文件、零运行时依赖，不发 `src/`。开发与测试直接跑 `node src/bin.ts`。
- `cli` 不加载宿主包、`typebox`、`tool`、`extension`；与 pi 扩展共享 Core，但互不 import。
