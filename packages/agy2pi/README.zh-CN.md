# agy2pi

[English](README.md) | 简体中文

一个独立 CLI：把 Antigravity CLI（AGY）的任务交给跑在 herdr pane 里的 pi 子代理。它不是 pi 扩展，不往 pi 会话里注册任何东西，宿主也不加载它。

## 功能

- 子代理在后台运行。`spawn` 建一个 herdr pane，在里面启动独立的 `pi` 进程，投递任务，并等待它结算。加 `--no-wait` 立即返回，之后再 `wait` 取结果。
- 它是一个普通的 Node 程序：不用 `pi install`，不注册工具，不调用宿主 API。CLI 以库的形式复用 [pi-herdr-subagents-lite](../pi-herdr-subagents-lite) 的 herdr 核心代码，`prepack` 用 esbuild 打包进 `dist/bin.js`。
- `run.json` 是 CLI 独占的跨进程状态。只有 `agy2pi` 进程写 `runs/<runKey>/run.json`，后续每个 `agy2pi` 进程都读它。重启或新启动的 agy2pi 进程通过递增 `generation` 接管已有的 run；仍在等待的旧进程打印 `superseded` 并退出 0。pi 扩展从不写 `run.json`，所以它接管不了 CLI 的 run；`agy2pi` 也接管不了扩展在 pi 里起的 run。
- `result.json`、`questions.json` 与 `output-<seq>.md` 由子 pi 进程写。两边都读这些文件，谁都不需要对方的进程活着。
- 长文本不放进命令行参数：任务用 `--objective-file` 或 `--objective-stdin`，背景用 `--context-file`，追问用 `--message-file` 或 `--message-stdin`。
- `--worktree` 给每个子代理独立 checkout，并行写代码不会互相覆盖。

插件分三部分：

| 部分 | 作用 |
|---|---|
| Rule `rules/AGENTS.md` | 规则：何时派发，以及派发后不要抢子代理的工作 |
| Skill `skills/agy2pi/SKILL.md` | 命令参考 |
| CLI `agy2pi` | 连接：建 pane、启动子进程、等待结算 |

## 安装

```bash
npm i -g agy2pi
agy2pi install-plugin
```

`install-plugin` 调用 `agy plugin install <包>/plugins/agy2pi-subagents`，打印作用域与来源路径。安装后运行一次 `agy2pi inspect`，确认 CLI 能读状态目录。

只对当前项目生效时，加 `--workspace`：插件复制到 `<cwd>/.agents/plugins/agy2pi-subagents`，AGY 会在工作区里发现它。重复执行不会产生副作用。

```bash
agy2pi install-plugin --workspace
```

也可以不用本地包，让 AGY 直接读远端仓库：

```bash
agy plugin install https://github.com/setwhite/pi-extensions/tree/main/packages/agy2pi
```

`pnpm add -g agy2pi` 同样可用。

前置条件：

- Node `>= 22.19`。
- herdr 已安装并正在运行。
- 本机 pi 已安装 `pi-herdr-subagents-lite` 与 herdr 的 pi 集成。子 `pi` 进程靠这个包写结算。
- `agy` 在 `PATH` 上，只有 `install-plugin` 需要它。
- 执行派发命令的终端在 herdr pane 内，即已设置 `HERDR_SOCKET_PATH`。`inspect` 与 `install-plugin` 不需要 herdr；对已经结束的 run 执行 `wait` 也只读磁盘。

升级用 `npm i -g agy2pi@latest`。卸载 CLI 用 `npm rm -g agy2pi`，卸载插件用 `agy plugin uninstall agy2pi-subagents`。删除工作区安装的插件，直接删 `<cwd>/.agents/plugins/agy2pi-subagents`。

## 使用

```bash
agy2pi spawn --id <id> (--objective <text> | --objective-file <path> | --objective-stdin) \
  [--context <text> | --context-file <path>] [--cwd <dir>] [--worktree] \
  [--tools a,b] [--skills a,b] [--model <m>] [--thinking <t>] [--no-wait]
agy2pi steer <runKey|id> (--message <text> | --message-file <path> | --message-stdin) [--no-wait]
agy2pi wait <runKey|id>
agy2pi inspect [runKey|id] [--history] [--all]
agy2pi stop <runKey|id> [--remove-worktree]
agy2pi install-plugin [--workspace]
```

| 命令 | 做什么 |
|---|---|
| `spawn` | 建 pane、起子进程、投递任务；默认阻塞到子代理结算 |
| `steer` | 打断当前回合，再投递新消息 |
| `wait` | 等已有 run 结算；最终状态的 run 只读磁盘 |
| `inspect` | 看单条 run；不带 target 时列当前目录的 run |
| `stop` | 取消并关 pane；带 `--remove-worktree` 顺带删 checkout |
| `install-plugin` | 安装 AGY 插件：默认全局，`--workspace` 安装到当前项目 |

要点：

- 没有 `--help`，也没有 `--version`。无参数、`--help`、`--version` 都是把 usage 打到 stderr 并退出 1。
- `<runKey|id>` 两种写法都接受。runKey 精确命中一个目录；短 id 先在当前目录找，再跨全部 run 找。命中多条就报 `ambiguous_id`，这时改传 runKey。
- `inspect` 不带 target 时列当前目录的活跃 run，加上任何 worktree 仍在磁盘上的 run。加 `--history` 带上最终状态记录，按时间倒序最多 20 条，超出时补一行 `(showing <n> of <total>)`。`--all` 跨目录，可与 `--history` 叠加。
- 盘上还在跑、pane 却没了（CLI 没见过的强杀）时，`inspect` 补 `(pane gone)`。`wait` 把这种 run 记为 `failed`，`stop` 关闭它。
- 只有 `--remove-worktree` 会删 checkout。确认合并或废弃之前别删。
- `spawn --no-wait` 与 `steer --no-wait` 打印 `[subagent <id>] running` 与 runKey，随即退出 0。steer 的 run 若在投递完成前就结算，改为打印结算块。

### 输出

`spawn`、`steer` 与 `wait` 向 stdout 输出一个结算块：

```text
[subagent alpha] done
runKey: 1796463455247-r1msspcy-alpha
full text: <agent-dir>/pi-herdr-subagents-lite/runs/1796463455247-r1msspcy-alpha/output-2.md
```

状态行是 `starting`、`running`、`interrupting`、`needs_input`、`done`、`failed`、`cancelled` 之一。下面是 `runKey:`，以及存在的字段：`error: <kind>`（`rate_limited` 与 `aborted` 附一句括号提示）、内联摘要、每个待答问题一行 `? <question>`、`worktree: <path>`、`full text: <path>`，被截断时还有 `(summary truncated; the full text is in the file above)`。

CLI 阻塞期间，结算块可能被这两种单行替代：

```text
[subagent alpha] running (stalled, runKey: 1796463455247-r1msspcy-alpha, silent 900s; pane still open)
[subagent alpha] superseded (runKey: 1796463455247-r1msspcy-alpha)
```

- `stalled` 是提醒，不是失败。pane 继续运行，run 状态不变，wait 重新挂上，CLI 继续阻塞。不要重新派发。
- `superseded` 表示另一个 `agy2pi` 进程接管了这个 run。已经没有可等的结果，忽略它，或者再 `inspect` 一次。

`stop` 打印 `[subagent <id>] cancelled`、runKey，以及 `worktreeCleanup:`（`removed`、`kept`、`failed` 或 `not_applicable`）。

退出码：

- `0`：命令正常结束。子代理 `done`、`needs_input`、`failed` 和被接管的旧进程都返回 0。判断成败看状态行，不看退出码。
- `1`：调用层错误，stderr 一行。
- `130`、`143`：Ctrl-C 与 SIGTERM。CLI 只关闭自己的连接，子代理 pane 继续运行，`run.json` 保持原样。

### 错误

stderr 一行 `<code>: <message>`，退出码 1。

| code | 何时 |
|---|---|
| `invalid_args` | 未知选项、缺必填选项、同时传两种正文来源、位置参数个数不对 |
| `invalid_id` | `--id` 不符合 `^[a-z][a-z0-9_-]{0,31}$` |
| `duplicate_id` | 同一目录下同名子代理还活着 |
| `unknown_id` | 没有 run 匹配这个 target |
| `ambiguous_id` | 多个 run 匹配同一个短 id，改用 runKey |
| `max_concurrent` | 已有 `maxConcurrent` 个 run 在跑；等一个或停一个 |
| `not_ready` | `steer` 打到还在 `starting` 的 run |
| `cancelled` | `steer` 打到已停止的 run；重新 `spawn` |
| `not_in_herdr` | `HERDR_SOCKET_PATH` 没设；把命令放回 herdr pane 里跑 |
| `read_failed` `write_failed` | 文件读或写失败，code 后面跟路径 |
| `agy_missing` | `agy` 不在 `PATH` 上 |
| `install_failed` | `agy plugin install` 非 0 退出，后面跟 agy 的原始报错 |

### 文件位置

`<agent-dir>` 是 `PI_CODING_AGENT_DIR`，没设时是 `~/.pi/agent`。CLI 与扩展共用的东西都在 `<agent-dir>/pi-herdr-subagents-lite/` 下。

| 路径 | 谁写 | 内容 |
|---|---|---|
| `runs/<runKey>/run.json` | `agy2pi` | 跨进程状态：状态、pane、generation。`inspect` 与 `wait` 靠它接管 |
| `runs/<runKey>/result.json` | 子 pi | 每回合的结算信号，带 `seq` |
| `runs/<runKey>/output-<seq>.md` | 子 pi | 该回合非空回复的全文 |
| `runs/<runKey>/questions.json` | 子 pi | 子代理待答的问题 |
| `sessions/<runKey>/session.jsonl` | 子 pi | 子会话正文，不交给父模型 |
| `config.json` | 你 | 与扩展共用 |

`runKey` 每次 spawn 生成，形如 `<毫秒时间戳>-<8 位 base36>-<id>`。同名 id 在别的目录或并行 spawn 里各用一套目录。

## 配置

`agy2pi` 没有自己的配置文件。它读 `<agent-dir>/pi-herdr-subagents-lite/config.json`，和扩展同一份，只认 `maxConcurrent`、`excludeTools`、`summaryMaxChars`、`interruptGraceMs`、`stallWarnMs` 与 `runRetentionMs`。其余键归扩展。文件不存在即全默认值。详见 [pi-herdr-subagents-lite 的说明](../pi-herdr-subagents-lite/README.zh-CN.md#配置)。

每次调用只在启动时读一次，所以用不着重载：下一条命令自然拿到改动。

## 文档

| 文档 | 写什么 |
|---|---|
| [ARCHITECTURE.md](docs/ARCHITECTURE.md) | 模块、依赖方向、不变量、模块出口 |
| [GLOSSARY.md](docs/GLOSSARY.md) | 一个概念只用一个词 |
| [modules/cli.md](docs/modules/cli.md) | 代码读不出的内容 |
| [Spec 0003](../pi-herdr-subagents-lite/docs/specs/0003-agy2pi-cli.md) | CLI 契约 |
| [Rule](plugins/agy2pi-subagents/rules/AGENTS.md) | AGY 拿到的派发纪律 |
| [Skill](plugins/agy2pi-subagents/skills/agy2pi/SKILL.md) | AGY 读的命令手册 |

herdr 内核的文档不在这里，在 [pi-herdr-subagents-lite](../pi-herdr-subagents-lite/README.zh-CN.md)：架构、术语、模块、决策、契约与调研。

## 开发

```bash
pnpm -C packages/agy2pi check
```

四项检查依次运行：lint、依赖图、类型检查、测试。

从本地源码安装 CLI：

```bash
pnpm install
pnpm add -g ./packages/agy2pi
```

pnpm 12 去掉了 `pnpm link --global`，全局安装本地包改用 `pnpm add -g <path>`。源码直接以 TypeScript 运行，不用构建；只有 `prepack` 写 `dist/`。不想改全局环境就直接调用入口：

```bash
node packages/agy2pi/src/bin.ts inspect
```

改插件本身时，在 `~/.gemini/config/plugins.json` 里挂仓库路径，不用每次复制。

## 许可证

MIT，见 [LICENSE](LICENSE)。
