# cli

`agy2pi` 无宿主命令行的全部实现。参数与契约见 [Spec 0003](../../../pi-herdr-subagents-lite/docs/specs/0003-agy2pi-cli.md)，不变量见 [ARCHITECTURE 第 4 节](../ARCHITECTURE.md)；这里写结构、用法与取舍。

## 结构

| 文件（`bin.ts` 在 `src/`，其余在 `src/cli/`） | 职责 |
|---|---|
| `bin.ts` | 可执行入口：`process.exitCode = await main(argv, processDeps())` |
| `index.ts` | `main(argv, deps)`：先解析命令，再建 runtime，`finally` 里 `dispose`；`processDeps` 接上真实环境、stdin、时钟、信号与退出码 |
| `args.ts` | `node:util` `parseArgs` 的严格解析与共享校验，命令联合类型 |
| `types.ts` | `CliDeps`、`CliIo`、`TextSource`：测试替换的唯一 seam |
| `errors.ts` | `CliError` 与 `fail(io, error)`：`<code>: <message>`，退出 1 |
| `runtime.ts` | 配置与目录、懒建 herdr 客户端（缺 Socket 报 `not_in_herdr`）、`track` / `dispose`、信号 |
| `control.ts` | 用 `aggregateWindowMs: 0` 建 `RunService`，把 `onRecordChange` 写成 `run.json`，`isSuperseded` 读盘比代次；`settle` 把信封与「让位」竞速 |
| `resolve.ts` | `<target>` 的五级解析，歧义报 `ambiguous_id` |
| `meta-record.ts` | `run.json` 与内存记录互转；`takeOver` 先递增代次并原子写盘 |
| `envelope.ts` / `view.ts` | 结算信封、卡死单行、让位行与 inspect 视图 |
| `panes.ts` | 僵尸判定：盘上活跃但 pane 不在 `listPanes()` |
| `child.ts` | 本地子进程命令适配：pi argv 与 `PI_SUBAGENT_*` env |
| `exec.ts` | 真实子进程边界：`execFile` 跑外部命令，非 0 退出转成结果，只有 ENOENT reject |
| `install.ts` | `install-plugin`：用 `import.meta.url` 向上找到包内插件目录（兼容 `src/cli` 与打包后的 `dist`），全局交给 `agy plugin install`，`--workspace` 复制到 `.agents/plugins/` |
| `spawn.ts` `steer.ts` `wait.ts` `stop.ts` `inspect.ts` | 每个命令一个文件，各自导出 `parseX` 与 `xCommand` |

## 用法

~~~bash
agy2pi spawn --id alpha --objective "修复登录" --worktree
agy2pi wait alpha
agy2pi steer alpha --message "改用 B 方案" --no-wait
agy2pi inspect --all
agy2pi inspect --history
agy2pi stop alpha --remove-worktree
agy2pi install-plugin
agy2pi install-plugin --workspace
~~~

`package.json` 的 `bin.agy2pi` 指向 `prepack` 里 esbuild 打出的 `./dist/bin.js`：单文件、零运行时依赖，`pi-herdr-subagents-lite` 在 `devDependencies` 并被并进 bundle。不发 `src/` 是因为 Node 22 禁止执行 `node_modules` 下的 `.ts` 文件。开发与测试仍直接跑源码：`node src/bin.ts`。CLI 与 pi 扩展共享 Core，但互不 import：`cli` 不加载宿主包、`typebox`、`tool`、`extension`。

## 取舍

- 用 `node:util` `parseArgs`，不引 CLI 框架：五个命令的选项面用标准库就够。
- 不建全局索引：跨进程只靠 `runs/<runKey>/run.json`，扫描一层目录即可。
- 不复用 `extension/pi-child.ts` 与 `extension/result-message.ts`：边界不允许 `cli` 进 pi 薄壳，于是本地各留一份薄适配。
- 懒建客户端：`wait` 对终态任务只读 `result.json`，在 herdr 之外也能用。
- `--workspace` 不走 `agy plugin install`：AGY CLI 没有工作区参数，`.agents/plugins/` 是它自己的发现约定。
- 外部命令一律过 `CliDeps.runCommand`：命令函数不碰 `node:child_process`，测试注入替身即可。
