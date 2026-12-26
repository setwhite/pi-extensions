# agy2pi

独立 CLI：把 Antigravity CLI 的任务派给跑在 herdr pane 里的 pi 子代理。

[English](README.md) | 简体中文

<!-- generated:docs -->
[安装](#安装) · [快速开始](#快速开始) · [为什么](#为什么) · [功能](#功能) · [使用](#使用) · [配置](#配置) · [文档](#文档) · [开发](#开发)

源码: [src/bin.ts](src/bin.ts) · [测试](test/) · `pnpm -C packages/agy2pi check`
<!-- /generated:docs -->

它不是 pi 扩展：不往 pi 会话里注册任何东西，宿主也不会加载它。

```text
$ agy2pi
invalid_args: usage: agy2pi <spawn|steer|wait|inspect|stop|install-plugin> [options]
  spawn --id <id> (--objective <text> | --objective-file <path> | --objective-stdin) [--no-wait]
  steer <target> (--message <text> | --message-file <path> | --message-stdin) [--no-wait]
  wait <target>
  inspect [target] [--all] [--history]
  stop <target> [--remove-worktree]
  install-plugin [--workspace]
```

## 安装

```bash
npm i -g agy2pi
agy2pi install-plugin
```

`install-plugin` 跑 `agy plugin install <package>/plugins/agy2pi-subagents`，并打印作用域与源路径。

只想装进一个项目就加 `--workspace`：插件复制到 `<cwd>/.agents/plugins/agy2pi-subagents`，AGY 从那里发现它。重复执行是幂等的。

```bash
agy2pi install-plugin --workspace
```

想让 AGY 直接读仓库里的插件而不是本地副本：

```bash
agy plugin install https://github.com/setwhite/pi-extensions/tree/main/packages/agy2pi
```

`pnpm add -g agy2pi` 也行。

要求：

- Node `>= 22.19`。
- herdr 已安装并在运行。
- 本机 pi 已安装 `pi-herdr-subagents-lite`，并装了 herdr 的 pi 集成。子 `pi` 进程靠它写出结算。
- `agy` 在 `PATH` 上，只给 `install-plugin` 用。
- 发起命令的终端在 herdr pane 里，这样 `HERDR_SOCKET_PATH` 才有值。`inspect` 与 `install-plugin` 从不需要 herdr；对着已经到终态的 run 跑 `wait` 也只用磁盘。

用 `agy2pi inspect` 确认装上。干净状态下它打印：

```text
(no runs)
```

升级用 `npm i -g agy2pi@latest`。删 CLI 用 `npm rm -g agy2pi`，删插件用 `agy plugin uninstall agy2pi-subagents`。工作区安装直接删掉 `<cwd>/.agents/plugins/agy2pi-subagents`。

## 快速开始

在 herdr pane 里，且本机 pi 已装 `pi-herdr-subagents-lite`：

```bash
agy2pi spawn --id alpha --objective "Read README.md and answer with its first heading."
```

新的 herdr pane 打开，子 `pi` 进程在其中启动，命令阻塞到第一轮结算：

```text
[subagent alpha] done
runKey: 1796463455247-r1msspcy-alpha
full text: <agent-dir>/pi-herdr-subagents-lite/runs/1796463455247-r1msspcy-alpha/output-2.md
```

看状态行，不看退出码：子代理以 `done`、`needs_input` 或 `failed` 结算，退出码都是 0。

加 `--no-wait` 立刻返回，之后再 `agy2pi wait alpha` 收结果。

## 为什么

- AGY 没有办法把长任务交给一个自带上下文的 pi agent。
- 藏在一次阻塞请求后面的子进程，人既看不到，也无法中途接手或转向。
- 只活在父进程里的结果会随父进程一起消失；结算得落盘，下一个进程才读得到。

## 功能

一次 `spawn` 从 AGY 派发走到打印结算：

```mermaid
sequenceDiagram
  participant A as AGY 或终端
  participant L as agy2pi CLI
  participant C as herdr pane 里的子 pi
  participant D as 运行目录
  A->>L: spawn --id alpha --objective ...
  L->>L: 校验参数、id 与槽位
  L->>C: 开 pane、起 pi、送任务
  L-->>A: --no-wait：running 与 runKey
  C->>D: result.json、questions.json、output-seq.md
  L->>D: 盯 result.json（spawn / wait）
  Note over L: 沉默到超时 → 打印 stalled，继续等
  D-->>L: 下一个 seq 结算
  L-->>A: 结算块，退出 0
  Note over L,D: 另一个 agy2pi 递增 generation → 旧等待者打印 superseded
```

1. **`spawn` 开 pane、起子 `pi`。** CLI 是 esbuild 打出的普通 Node 程序，把 [pi-herdr-subagents-lite](../pi-herdr-subagents-lite) 的 herdr 核心当库复用；不需要 `pi install`，不注册工具。它校验参数、id 与槽位，打开 herdr pane，起一个独立的 `pi` 进程，把任务送进去。
2. **子代理自己跑。** 子 `pi` 进程写 `result.json`、`questions.json` 与 `output-<seq>.md`；两边都读这些文件，谁都不需要对方的进程活着。`--worktree` 给每个子代理一份独立检出。
3. **CLI 等待或立刻返回。** 不加 `--no-wait` 时，`spawn` 阻塞到第一轮结算，打印结算块：状态行、`runKey`、摘要与 `full text:` 路径；加 `--no-wait` 打印 `running` 与 runKey 就退出。`wait` 以后再收；已经到终态的运行只读盘。
4. **长文本不走 argv。** 任务用 `--objective`、`--objective-file` 或 `--objective-stdin`，背景用 `--context-file`，追问用 `--message-file` 或 `--message-stdin`。
5. **第二个 CLI 经 `run.json` 接管。** `run.json` 是 CLI 独有的跨进程状态：重启后的或新起的 CLI 递增 `generation` 接管已有的 CLI run，旧等待者打印 `superseded` 并退出 0。pi 扩展从不写 `run.json`，所以接管不了 CLI 的 run。
6. **`steer`、`inspect`、`stop` 管理运行。** `steer` 打断当前回合再送出消息，`inspect` 显示单个运行或当前目录下的运行，`stop` 取消并关 pane，`--remove-worktree` 删除检出。看状态行，不看退出码：`done`、`needs_input`、`failed` 与让位都退 0。

插件由三部分组成：

| 部分 | 职责 |
|---|---|
| 规则 `rules/AGENTS.md` | 纪律：什么时候派发，派完怎么让路 |
| 技能 `skills/agy2pi/SKILL.md` | 参考：CLI 怎么调 |
| CLI `agy2pi` | 桥：开 pane、起子进程、等结算 |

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
| `spawn` | 开 pane、起子进程、送任务文本。除非加 `--no-wait`，否则阻塞到结算。 |
| `steer` | 打断当前回合，再送新消息。 |
| `wait` | 等一个已有的 run 结算。已到终态的 run 只用磁盘。 |
| `inspect` | 看一个 run；不给目标时看当前目录的 run。 |
| `stop` | 取消、关 pane；加 `--remove-worktree` 连检出一起删。 |
| `install-plugin` | 把插件装进 AGY：默认全局，`--workspace` 装进当前项目。 |

注意：

- 没有 `--help`，也没有 `--version`。不带参数、`--help`、`--version` 都是把用法块打到 stderr 并退出 1。
- `<runKey|id>` 两种形式都收。runKey 精确命中一个目录；短 id 先在当前目录找，再全局找。命中多个报 `ambiguous_id`，这时给 runKey。
- `inspect` 不给目标时列出当前目录的活跃 run，外加 worktree 还在盘上的 run。`--history` 追加已结束的 run，新的在前，最多 20 条，被截断时带 `(showing <n> of <total>)`。`--all` 覆盖所有目录，可与 `--history` 叠加。
- run 在盘上还是活跃态、pane 却已经不在时，`inspect` 追加 `(pane gone)`：这是一次 CLI 没看见的 kill。`wait` 会把这种 run 记为 `failed`；`stop` 把它关掉。
- `--remove-worktree` 是唯一会删检出的东西。没合并或没丢弃之前别用。
- `spawn --no-wait` 与 `steer --no-wait` 打印 `[subagent <id>] running` 和 runKey，退出 0。转向的 run 在投递落地前就结算时，改为打印结算块。

### 输出

`spawn`、`steer` 与 `wait` 往 stdout 打一个结算块：

```text
[subagent alpha] done
runKey: 1796463455247-r1msspcy-alpha
full text: <agent-dir>/pi-herdr-subagents-lite/runs/1796463455247-r1msspcy-alpha/output-2.md
```

状态行取 `starting`、`running`、`interrupting`、`needs_input`、`done`、`failed`、`cancelled` 之一。下面是 `runKey:`，再下面按存在与否给出：`error: <kind>`（`rate_limited` 与 `aborted` 带括号提示）、内联摘要、每个待答问题一行 `? <question>`、`worktree: <path>`、`full text: <path>`，以及 `(summary truncated; read the full text only if needed)`。

CLI 阻塞期间，可能用两行单行输出替代结算：

```text
[subagent alpha] running (stalled, runKey: 1796463455247-r1msspcy-alpha, silent 900s; pane still open)
[subagent alpha] superseded (runKey: 1796463455247-r1msspcy-alpha)
```

- `stalled` 是提醒，不是失败。pane 继续跑，run 状态不变，等待重新武装，CLI 继续阻塞。不要重新 spawn。
- `superseded` 说明另一个 `agy2pi` 进程接管了这个 run。没有东西可等了，忽略它或重新 `inspect`。

`stop` 打印 `[subagent <id>] cancelled`、runKey，以及 `worktreeCleanup:`，取 `removed`、`kept`、`failed` 或 `not_applicable`。

退出码：

- `0`：命令正常结束。子代理以 `done`、`needs_input` 或 `failed` 结算，以及接管，都是 0。看状态行，不看退出码。
- `1`：调用级错误，stderr 一行。
- `130` 与 `143`：Ctrl-C 与 SIGTERM。CLI 只断自己的连接，子 pane 继续跑，`run.json` 保持原样。

### 错误

stderr 一行，`<code>: <message>`，退出码 1。

| 错误码 | 什么时候 |
|---|---|
| `invalid_args` | 未知参数、缺必填参数、同时给两个文本来源、位置参数个数不对 |
| `invalid_id` | `--id` 不合 `^[a-z][a-z0-9_-]{0,31}$` |
| `duplicate_id` | 同一目录下同名 id 还活着 |
| `unknown_id` | 没有 run 匹配这个目标 |
| `ambiguous_id` | 多个 run 匹配这个短 id；给 runKey |
| `max_concurrent` | 已有 `maxConcurrent` 个 run 在跑；等一个或停一个 |
| `not_ready` | `steer` 碰到还在 `starting` 的 run |
| `cancelled` | `steer` 碰到已停的 run；重新 spawn |
| `not_in_herdr` | `HERDR_SOCKET_PATH` 没设；在 herdr pane 里跑 |
| `read_failed` `write_failed` | 文件读写失败；错误码后跟路径 |
| `agy_missing` | `agy` 不在 `PATH` 上 |
| `install_failed` | `agy plugin install` 非零退出；后面跟 agy 自己的消息 |

### 文件位置

`<agent-dir>` 是 `PI_CODING_AGENT_DIR`，未设时为 `~/.pi/agent`。CLI 与扩展共享的一切都在 `<agent-dir>/pi-herdr-subagents-lite/` 下。

| 路径 | 谁写 | 内容 |
|---|---|---|
| `runs/<runKey>/run.json` | `agy2pi` | 跨进程状态：状态、pane、generation。`inspect` 与 `wait` 靠它交接 run |
| `runs/<runKey>/result.json` | 子 pi | 每轮结算，带 `seq` |
| `runs/<runKey>/output-<seq>.md` | 子 pi | 该轮完整文本 |
| `runs/<runKey>/questions.json` | 子 pi | 子代理待答的问题 |
| `sessions/<runKey>/session.jsonl` | 子 pi | 子会话转写，从不交给父模型 |
| `config.json` | 你 | 与扩展共用 |

`runKey` 每次 spawn 现生成：`<毫秒时间戳>-<8 位 base36>-<id>`。同名 id 在别的目录或并行 spawn 里各有目录。

## 配置

`agy2pi` 没有自己的配置文件。它读 `<agent-dir>/pi-herdr-subagents-lite/config.json`，与扩展同一份，认 `maxConcurrent`、`excludeTools`、`summaryMaxChars`、`interruptGraceMs`、`stallWarnMs` 与 `runRetentionMs`。其余键属于扩展。文件不存在时全部用默认值。见[配置](../pi-herdr-subagents-lite/README.zh-CN.md#配置)。

每次调用启动时读一次文件，没有 reload 这回事：下一条命令就读到改动。

## 文档

| 文档 | 内容 |
|---|---|
| [ARCHITECTURE.md](docs/ARCHITECTURE.md) | 模块、依赖方向、不变量与模块出口 |
| [GLOSSARY.md](docs/GLOSSARY.md) | 一个概念一个名字 |
| [CHANGELOG](CHANGELOG.md) | 发布记录 |
| [modules/cli.md](docs/modules/cli.md) | 代码读不出的内容 |
| [规则](plugins/agy2pi-subagents/rules/AGENTS.md) | 告诉 AGY 怎么派发 |
| [技能](plugins/agy2pi-subagents/skills/agy2pi/SKILL.md) | AGY 读的命令参考 |

共享运行逻辑见 [herdr 架构](../pi-herdr-subagents-lite/docs/ARCHITECTURE.md)。

## 开发

```bash
pnpm -C packages/agy2pi check
```

四项检查，按顺序：lint、依赖图、typecheck、测试。

把工作区版本装成全局命令：

```bash
pnpm install
pnpm add -g ./packages/agy2pi
```

pnpm 12 已经没有 `pnpm link --global`，本地全局安装走 `pnpm add -g <path>`。源码直接以 TypeScript 运行，从不需要构建；只有 `prepack` 会写 `dist/`。不想污染全局环境就直接调入口：

```bash
node packages/agy2pi/src/bin.ts inspect
```

改插件本体时，把 `~/.gemini/config/plugins.json` 指向仓库，而不是每次重拷。

## 许可证

MIT，见 [LICENSE](LICENSE)。
