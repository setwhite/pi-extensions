# agy2pi

让 Antigravity CLI（AGY）把任务派给跑在 herdr pane 里的 pi 子代理。

## 工作原理

AGY 用后台 `run_command` 调 `agy2pi`，命令立刻返回。`agy2pi` 经 herdr Socket 建 pane、起一个独立的 pi 进程、投递任务。子代理结算后进程退出，AGY 收到退出通知，从 stdout 拿结果。

三件套分工：

| 部分 | 管什么 |
|---|---|
| Rule `rules/AGENTS.md` | 纪律：什么时候派、派完别抢 |
| Skill `skills/agy2pi/SKILL.md` | 手册：命令怎么写 |
| CLI `agy2pi` | 桥接：真去起进程、等结算 |

CLI 与 [pi-herdr-subagents-lite](../pi-herdr-subagents-lite) 的 pi 扩展共用一份盘上状态：两边都读写 `runs/<runKey>/run.json`，所以 CLI 挂掉后用扩展、扩展挂掉后用 CLI 都能接着管同一个子代理。

## 前置条件

- Node `>= 22.19`。npm 包内置打包好的 JS；在仓库里直接跑 TypeScript，不用 build
- pnpm
- 已安装并正在运行 herdr
- 本机 pi 已装 `pi-herdr-subagents-lite` 扩展与 herdr 的 pi 集成
- 派发子代理的终端在 herdr pane 内，即设了 `HERDR_SOCKET_PATH`（`inspect` 与 `install-plugin` 不需要）

## 安装 CLI

外部用户从 npm 全局安装，再装 AGY 插件：

```bash
pnpm add -g agy2pi
agy2pi install-plugin
agy2pi inspect
```

在仓库里开发时，从本地路径装，源码直接跑 TypeScript：

```bash
pnpm install
pnpm add -g <repo-abs-path>/packages/agy2pi
```

`inspect` 不需要 herdr Socket：没有它也能读盘上记录，只是不标 `(pane gone)`。

pnpm 12 去掉了 `pnpm link --global`，全局装本地包改用 `pnpm add -g <path>`。

不想动全局环境，就直接调入口文件：

```bash
node <repo-abs-path>/packages/agy2pi/src/bin.ts inspect
```

自建 shim 也行，指向上面的 `bin.ts`。

## 挂载 AGY Plugin

插件在包内 `plugins/agy2pi-subagents`。装到 AGY 全局配置：

```bash
agy2pi install-plugin
```

只要当前项目生效就加 `--workspace`：复制到 `<cwd>/.agents/plugins/agy2pi-subagents`，AGY 在工作区里自己发现它。重复执行幂等。

```bash
agy2pi install-plugin --workspace
```

也可以交给 AGY 自己装（读远端仓库，不依赖本地包）：

```bash
agy plugin install https://github.com/setwhite/pi-extensions/tree/main/packages/agy2pi
```

开发插件本身时，直接在 `~/.gemini/config/plugins.json` 里挂仓库路径，省掉每次复制：

```json
{
  "entries": [
    {
      "path": "<repo-abs-path>/packages/agy2pi/plugins"
    }
  ]
}
```

插件内置两份提示词：

- `rules/AGENTS.md`：默认规定主代理只做交接和调度，不直接执行具体任务
- `skills/agy2pi/SKILL.md`：命令写法与状态处理

这版 Rule 是按「主代理调度、子代理执行」写的。不符合你的习惯就直接改 `rules/AGENTS.md`，插件不校验内容。

## 命令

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
| `spawn` | 建 pane、起子 pi、投递任务；默认阻塞到子代理结算 |
| `steer` | 打断当前回合，投递新消息 |
| `wait` | 等已有 run 结算；对终态只读盘，herdr 外也能跑 |
| `inspect` | 看状态；不带 target 时列当前目录的记录 |
| `stop` | 取消并关 pane；带 `--remove-worktree` 顺带删 checkout |
| `install-plugin` | 装 AGY 插件；默认装到全局，`--workspace` 装到当前项目的 `.agents/plugins/` |

常这样用：

- 多行任务写进文件，用 `--objective-file task.md` 或 `--objective-stdin`，不塞进命令行参数
- 并行改代码加 `--worktree`，每个子代理独占一个 checkout
- 不想让 CLI 阻塞就加 `--no-wait`，之后再 `wait` 取结果
- `inspect` 默认只列活跃态与还有未清理 worktree 的记录；加 `--history` 带上终态历史，按时间倒序最多 20 条，超出时末尾补 `(showing 20 of <total>)`
- `--all` 跨目录，可与 `--history` 叠加
- `--remove-worktree` 只在确认合并或废弃后用；默认不删，免得丢掉未合并改动

## 状态目录与配置

CLI 与 pi 扩展共用 `${PI_CODING_AGENT_DIR:-~/.pi/agent}/pi-herdr-subagents-lite/`：

| 路径 | 内容 |
|---|---|
| `runs/<runKey>/run.json` | CLI 写的跨进程状态，`inspect` 与 `wait` 靠它 |
| `runs/<runKey>/result.json` | 子代理每回合的结算信号，带 `seq` |
| `runs/<runKey>/output-<seq>.md` | 该回合非空回复的全文 |
| `runs/<runKey>/questions.json` | 子代理提的问题 |
| `sessions/<runKey>/session.jsonl` | 子会话正文，不交给模型 |
| `config.json` | 与 pi 扩展共用：并发上限、摘要长度、保留天数等 |

配置项见 [pi-herdr-subagents-lite 的说明](../pi-herdr-subagents-lite/README.md#configuration)。

## 退出码

- 0：命令正常结束。子代理 `done`、`needs_input`、`failed` 与让位都是 0，看 stdout 的 `status` 判成败
- 1：调用层错误。stderr 一行 `<code>: <message>`，如 `invalid_args`、`not_in_herdr`、`duplicate_id`、`agy_missing`、`install_failed`
- 130 / 143：Ctrl-C 与 SIGTERM。只收自己的连接，不关子代理 pane，也不改 `run.json`

## 排查

- `not_in_herdr`：`HERDR_SOCKET_PATH` 没设，把命令放回 herdr pane 里跑
- `agy_missing`：`agy` 不在 PATH，先装 Antigravity CLI
- `install_failed`：`agy plugin install` 非 0 退出，stderr 带上 agy 的原始报错
- `duplicate_id`：同一目录下同名子代理还活着，先 `stop` 或换个 `--id`
- `ambiguous_id`：多个 run 匹配同一个短 id，用 `runKey` 精确定位
- 中断后接管：先 `inspect` 看状态，还活着就 `wait` 接着等，不要重新 `spawn`
- 行尾出现 `(pane gone)`：盘上活跃但 pane 没了，`wait` 会落 `failed`，`stop` 收尾即可

## 测试

```bash
pnpm -C packages/agy2pi check
```

## 文档

- [docs/cli.md](docs/cli.md)：模块职责、不变量与取舍
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)：依赖方向、状态接管与测试 seam

## License

MIT, see [LICENSE](LICENSE).
