# agy2pi 架构

`agy2pi` 是无宿主 CLI：通过窄包出口复用 `pi-herdr-subagents-lite` 的 Core，把短命命令行当作 AGY 的异步派发通道。契约见 [Spec 0003](../../pi-herdr-subagents-lite/docs/specs/0003-agy2pi-cli.md)。

## 1. 模块

| 位置 | 职责 |
|---|---|
| `src/bin.ts` | 进程边界：`process.exitCode = await main(argv, processDeps())` |
| `src/cli/` | CLI 全部实现：参数解析、目标定位、接管、结算渲染 |

`src/cli/` 内一个文件一件事：`index` `args` `types` `errors` `exec` `runtime` `control` `resolve` `meta-record` `panes` `view` `envelope` `child` 加每个命令一个文件（`spawn` `steer` `wait` `stop` `inspect` `install`）。用法见 [cli.md](cli.md)。

包内另有 `plugins/agy2pi-subagents/`：给 AGY 用的 `plugin.json`、`rules/AGENTS.md` 与 `skills/agy2pi/SKILL.md`，不进 import 图；`install-plugin` 把它装到 AGY 的全局或工作区插件目录。

## 2. 依赖方向

~~~text
bin -> cli
cli -> cli
cli -> pi-herdr-subagents-lite/config
cli -> pi-herdr-subagents-lite/herdr
cli -> pi-herdr-subagents-lite/protocol
cli -> pi-herdr-subagents-lite/run
~~~

- 包外只认这四个窄出口与 `node:*`；禁止 `pi-herdr-subagents-lite` 根入口、`extension`、`tool`、`child`、`@earendil-works/pi-coding-agent`、`typebox`。
- run 记录的读写只经 `protocol` 的 `readTextFile` / `writeRunMeta` / `readRunMeta` / `listRunMetas`。插件目录是包内静态资源，`install.ts` 用 `node:fs` 复制它；`exec.ts` 用 `node:child_process` 跑 `agy`。除这两处外 CLI 不直接碰文件与子进程。
- `node:util` 的 `parseArgs` 是唯一参数解析器。
- 上述边由 `scripts/import-graph.mjs`（`pnpm check:imports`）与 `test/boundary.test.ts` 执行：前者查模块边与包外白名单，后者直接断言源码里的 import 字面量与 150 行上限。改边界先改本文档。

## 3. 状态与接管

跨进程只靠 `runs/<runKey>/run.json`（`RunMeta`），不设全局索引。

- 接管：`takeOver` 把 `generation` 加一并原子写盘，盘上先行宣告所有权；旧等待进程在 `isSuperseded` 读盘后让位退出 0。
- 落盘：`control` 把 Core 的 `onRecordChange` 接到 `writeRunMeta`，每次状态迁移都写 `run.json`。
- 结算：`service.onBatch` 收到信封；`stalled` 只打单行，其余交给 `settle` 竞速让位信号。
- 模型面白名单在 `view.ts` / `envelope.ts`：绝不输出 `sessionFile`、`runDir`、`workspaceId`。

## 4. 测试 seam

| seam | 用法 | 覆盖 |
|---|---|---|
| `cliEnv` + fake `HerdrClient` + 真实临时目录 | 注入环境、标准流、时钟与信号；两个 `cliEnv` 共用一个根目录即两个进程 | `spawn` 落盘与白名单、跨进程 `steer` / `stop` 接管、`wait` 终态与 `stalled`、信号不关子 pane、错误码与僵尸槽位 |
| `commandFake`（`CliDeps.runCommand`） | 记录外部命令调用并返回预设 `code` / `stdout` / `stderr`，不真跑子进程 | `install-plugin` 的全局与工作区两条路径、`agy` 缺失与非 0 退出 |
| `test/boundary.test.ts` | 读源码 import 字面量与行数 | 包外白名单、零宿主依赖、单文件 150 行 |

mock 只有两处：注入的 `HerdrClient` 与 `runCommand`。不 mock 模块内部，不 mock Node fs。

## 5. 约束

- 单文件 150 行上限，含测试文件。
- 包外依赖只有 `pi-herdr-subagents-lite`（`workspace:*`，在 `devDependencies`，打包时并进 bundle）与 Node 内置模块；不新增第三方运行时依赖。
- 退出码 0 覆盖子代理业务结果与让位，1 只表示调用层错误。

## 6. 发布产物

- `prepack` 用 esbuild 把 `src/bin.ts` 打成单文件 `dist/bin.js`（`--platform=node --format=esm --target=node22`），`bin.agy2pi` 指向它，`files` 只带 `dist` 与 `plugins`。
- 零运行时依赖：`pi-herdr-subagents-lite` 在 `devDependencies`，打包时并进 bundle。
- 不直接发 `src/`：Node 22 禁止执行 `node_modules` 下的 `.ts` 文件。
- 开发与测试仍直接跑 `src/`；`install.ts` 从自身目录向上找插件根，`src/cli/` 与 `dist/` 两种布局都能命中。
