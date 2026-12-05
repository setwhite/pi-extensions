# cli

`agy2pi` 无宿主命令行。参数、契约与退出码见 [Spec 0003](../../pi-herdr-subagents-lite/docs/specs/0003-agy2pi-cli.md)；这里只讲模块用法与取舍。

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

## 不变量

- 接管先写盘：`generation` 递增并原子写 `run.json`，旧等待进程读盘发现代次更大就输出 `superseded` 退出 0，不关 pane、不改状态。
- `--no-wait` 只跳过等新回合：先等打断完成、prompt 真正投出并落盘 `running`；投递前就结算（如重开 pane 失败）就直接打印该结算信封退 0，不挂死。
- 传给 Core 的内存状态与盘上状态分开：`steer` 用原状态走 `running` 分支，`stop` 用原状态才会关 pane。
- `inspect` 默认视图只留在办的记录：活跃态（`starting` / `running` / `interrupting` / `needs_input`）与有未清理 worktree 的记录（`worktree` 存在且 `worktreeCleanup !== "removed"`）；`--history` 才带终态历史，按 `updatedAt` 降序最多 20 条，超出时补一行 `(showing 20 of <total>)`。视图截断只管展示，不删盘上任何目录。
- 模型面只输出白名单字段：`runKey`、`id`、`status`、`summary`、`worktree`、`full text`、问题与错误提示；绝不输出 `sessionFile`、`runDir`、`workspaceId`。
- 退出码 0 覆盖子代理 `done` / `needs_input` / `failed` 与让位；调用层错误（参数、环境、解析、槽位、状态）恒为 1。
- 信号只关连接，不关子 pane、不写 `cancelled`，按 `SIGINT` / `SIGTERM` 退出 130 / 143：子代理的存亡只由 `stop` 决定。
- `install-plugin` 与 herdr 无关：不读 `HERDR_SOCKET_PATH`，任何终端都能跑。
- 插件目录从本文件所在目录逐层向上找含 `plugins/agy2pi-subagents/plugin.json` 的包根：源码在 `src/cli/` 上溯两级，打包后在 `dist/` 上溯一级，两者指向同一份插件，不看 `cwd`。
- 全局安装幂等：重复调用 `agy plugin install` 覆盖旧安装；`--workspace` 先删 `<cwd>/.agents/plugins/agy2pi-subagents` 再整目录复制，不留旧文件。
- `agy` 不在 PATH 报 `agy_missing`，非 0 退出报 `install_failed`（带 stderr），都是退出 1。

## 取舍

- 用 `node:util` `parseArgs`，不引 CLI 框架：五个命令的选项面用标准库就够。
- 不建全局索引：跨进程只靠 `runs/<runKey>/run.json`，扫描一层目录即可。
- 不复用 `extension/pi-child.ts` 与 `extension/result-message.ts`：边界不允许 `cli` 进 pi 薄壳，于是本地各留一份薄适配。
- 懒建客户端：`wait` 对终态任务只读 `result.json`，在 herdr 之外也能用。
- `--workspace` 不走 `agy plugin install`：AGY CLI 没有工作区参数，`.agents/plugins/` 是它自己的发现约定。
- 外部命令一律过 `CliDeps.runCommand`：命令函数不碰 `node:child_process`，测试注入替身即可。
