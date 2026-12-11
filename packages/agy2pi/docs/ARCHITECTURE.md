# 架构 · agy2pi

本文件写模块边界、依赖方向、不变量与测试 seam。模块页只写代码读不出的内容，见 [modules/cli.md](modules/cli.md)，契约见 [Spec 0003](../../pi-herdr-subagents-lite/docs/specs/0003-agy2pi-cli.md)。

`agy2pi` 是无宿主 CLI：通过窄包出口复用 `pi-herdr-subagents-lite` 的 Core，把短命命令行当作 AGY 的异步派发通道。

## 1. 命名与拆分规则

- `src/cli/` 是一个模块，对外只经 `index.ts`。`src/bin.ts` 是进程边界，不算模块。
- 模块内一个文件一件事：命令按命令分文件，运行时、渲染、解析各自独立。
- 单文件 150 行上限，含测试文件，由 `test/boundary.test.ts` 执行。
- 模块文档放 `docs/modules/<module>.md`。
- 仓库级规则见 [DEC-0002](../../../docs/decisions/0002-package-conventions.md)。

## 2. 模块

| 位置 | 职责 |
|---|---|
| `src/bin.ts` | 进程边界：`process.exitCode = await main(argv, processDeps())` |
| [`src/cli/`](modules/cli.md) | CLI 全部实现：参数解析、目标定位、接管、结算渲染 |

`src/cli/` 的文件职责与用法见 [modules/cli.md](modules/cli.md)。

包内另有 `plugins/agy2pi-subagents/`：给 AGY 用的 `plugin.json`、`rules/AGENTS.md` 与 `skills/agy2pi/SKILL.md`，不进 import 图；`install-plugin` 把它装到 AGY 的全局或工作区插件目录。

## 3. 依赖方向

依赖只有一条：`bin -> cli`，包外只认 Core 的四个窄出口与 `node:*`。这张表由 `scripts/import-graph.mjs` 与 `test/boundary.test.ts` 执行；改边先改脚本，本节不复述。

非推断项：run 记录的读写只经 `protocol`；插件目录复制用 `node:fs`（`install.ts`），`agy` 子进程用 `node:child_process`（`exec.ts`），其余文件不碰文件与子进程。

## 4. 不变量

### 4.1 接管与让位

- 跨进程只靠 `runs/<runKey>/run.json`（`RunMeta`），不设全局索引。
- 接管先写盘：`generation` 递增并原子写 `run.json`，旧等待进程读盘发现代次更大就输出 `superseded` 退出 0，不关 pane、不改状态。
- `--no-wait` 只跳过等新回合：先等打断完成、prompt 真正投出并落盘 `running`；投递前就结算（如重开 pane 失败）就直接打印该结算信封退 0，不挂死。
- 传给 Core 的内存状态与盘上状态分开：`steer` 用原状态走 `running` 分支，`stop` 用原状态才会关 pane。

### 4.2 命令行为

- `inspect` 默认只留在办的记录：活跃态与有未清理 worktree 的记录；`--history` 才带终态历史，按 `updatedAt` 降序最多 20 条，超出时补一行 `(showing 20 of <total>)`。视图截断只管展示，不删盘上任何目录。
- 模型面只输出白名单字段：`runKey`、`id`、`status`、`summary`、`worktree`、`full text`、问题与错误提示；绝不输出 `sessionFile`、`runDir`、`workspaceId`。
- 退出码 0 覆盖子代理 `done` / `needs_input` / `failed` 与让位；调用层错误（参数、环境、解析、槽位、状态）恒为 1。
- 信号只关连接，不关子 pane、不写 `cancelled`，按 `SIGINT` / `SIGTERM` 退出 130 / 143：子代理的存亡只由 `stop` 决定。

### 4.3 插件安装

- `install-plugin` 与 herdr 无关：不读 `HERDR_SOCKET_PATH`，任何终端都能跑。
- 插件目录从本文件所在目录逐层向上找含 `plugins/agy2pi-subagents/plugin.json` 的包根：源码在 `src/cli/` 上溯两级，打包后在 `dist/` 上溯一级，两者指向同一份插件，不看 `cwd`。
- 全局安装幂等：重复调用 `agy plugin install` 覆盖旧安装；`--workspace` 先删 `<cwd>/.agents/plugins/agy2pi-subagents` 再整目录复制，不留旧文件。
- `agy` 不在 PATH 报 `agy_missing`，非 0 退出报 `install_failed`（带 stderr），都是退出 1。

## 5. 测试 seam

测试只经 `src/cli/` 的公开入口；seam 与覆盖见 `test/` 下的文件名。mock 只有注入的 `HerdrClient` 与 `runCommand`，不 mock 模块内部，不 mock Node fs。

## 6. 文档职责

| 文件 | 只写 | 不写 |
|---|---|---|
| `README.md` / `README.zh-CN.md` | 是什么、安装、用法、文档指针 | 模块签名、决策理由 |
| `docs/ARCHITECTURE.md` | 模块、依赖方向、不变量、seam、本表 | 字段表、模块用法 |
| `docs/modules/cli.md` | 代码读不出的原因、顺序、副作用、不变量与取舍 | 依赖方向、契约字段表 |
| `docs/GLOSSARY.md` | 术语的唯一命名来源 | 实现细节 |
| `../../pi-herdr-subagents-lite/docs/specs/0003-agy2pi-cli.md` | CLI 契约与验收 | 决策理由、内部签名 |

## 7. 约束

- 单文件 150 行上限，含测试文件。
- 包外依赖只有 `pi-herdr-subagents-lite`（`workspace:*`，在 `devDependencies`，打包时并进 bundle）与 Node 内置模块；不新增第三方运行时依赖。
- `prepack` 用 esbuild 把 `src/bin.ts` 打成单文件 `dist/bin.js`（`--platform=node --format=esm --target=node22`），`bin.agy2pi` 指向它，`files` 只带 `dist` 与 `plugins`。
- 不直接发 `src/`：Node 22 禁止执行 `node_modules` 下的 `.ts` 文件。
- 开发与测试仍直接跑 `src/`；`install.ts` 从自身目录向上找插件根，`src/cli/` 与 `dist/` 两种布局都能命中。
- 交付前跑 `pnpm --filter agy2pi check` 与 `pnpm --filter agy2pi build`。
