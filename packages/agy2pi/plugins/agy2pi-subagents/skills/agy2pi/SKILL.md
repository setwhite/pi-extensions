---
name: agy2pi
description: 经 herdr 后台 run_command 派发、追问、查看、停止跑在 herdr pane 里的 pi 子代理。读改代码、跑测试、worktree 并行开发时使用。
---

# agy2pi

agy2pi 是无宿主 CLI：短命进程，经 herdr 后台 run_command 派发、追问、查看、停止跑在 herdr pane 里的 pi 子代理。调用前确认 HERDR_SOCKET_PATH 已设置；缺省时 spawn / steer / wait / stop 报 not_in_herdr 退出 1，inspect 降级为纯读盘。HERDR_WORKSPACE_ID 可选。状态落在 PI_CODING_AGENT_DIR（默认 ~/.pi/agent）下，跨进程接管靠这份盘上状态。

## 命令速查

### spawn

```bash
agy2pi spawn --id <id> (--objective <text> | --objective-file <path> | --objective-stdin) \
  [--context <text> | --context-file <path>] [--cwd <dir>] [--worktree] \
  [--tools a,b] [--skills a,b] [--model <m>] [--thinking <t>] [--no-wait]
```

- `--id`：必填，子代理短名，匹配 ^[a-z][a-z0-9_-]{0,31}$。同 cwd 有活跃同名子代理时报 duplicate_id 退出 1。
- `--objective` / `--objective-file` / `--objective-stdin`：三选一且必填，任务正文；同时传多个报 invalid_args。
- `--context` / `--context-file`：可选，接力用的上下文，两者互斥。
- `--cwd`：子代理工作目录，默认当前目录。
- `--worktree`：布尔，默认 false；为真时在独立 git worktree 中跑。
- `--tools`、`--skills`：逗号分隔，限定子代理可用工具与 skill。
- `--model`、`--thinking`：默认不传，沿用 pi 本机默认配置。
- `--no-wait`：默认阻塞等待本回合结算；传了立刻打印 runKey 与 status: running 并退出 0。

### steer

```bash
agy2pi steer <target> (--message <text> | --message-file <path> | --message-stdin) [--no-wait]
```

`<target>` 填 runKey 或短 id。三选一必填，同时传多个报 invalid_args。默认阻塞等待本回合结算并打印新信封。`--no-wait` 只跳过等待新回合：运行中转向会先完成打断、把新 prompt 真正投出并落盘 running，再打印 runKey 与 status: running 退出 0。若投递前就结算（如打断后重开 pane 失败），直接打印该结算信封（如 failed）退 0，不会挂死。子代理处于 starting 或 cancelled 时报 not_ready / cancelled 退出 1。新进程会接管该 run。

### wait

```bash
agy2pi wait <target>
```

无必填参数。盘上已终态（done / needs_input / failed / cancelled）时直接渲染已有信封退出 0，不重开 pane。活跃态时先确认 pane 仍在，再接管并阻塞到结算；pane 已消失则落盘 failed 并输出失败信封退出 0。stalled 只打一行软提醒，进程继续等待。

### inspect

```bash
agy2pi inspect [target] [--all]
```

无 target 时列当前 cwd 的记录，`--all` 列全部目录记录，无记录输出 (no runs)。有 target 时输出单条白名单视图：runKey、id、status、cwd、worktree、full text。pane 已消失的活跃记录附注 (pane gone)，不改盘。

### stop

```bash
agy2pi stop <target> [--remove-worktree]
```

默认保留 worktree，输出 worktreeCleanup: kept。传 `--remove-worktree` 才回收。重复调用幂等，退出 0。

## 长文本

不要把多行任务塞进 `--objective`，shell 转义会吃掉内容。用 `--objective-file` / `--message-file` 传文件，或用 stdin：

```bash
agy2pi spawn --id task-1 --objective-stdin < task.md
```

## 默认模型

默认不传 `--model` 和 `--thinking`，沿用 pi 本机默认配置。仅用户明确点名模型或思考强度时才指定。

## 后台等待

调 spawn / steer / wait 时给 run_command 设 WaitMsBeforeAsync: 500。需要长时间静默提醒时再配 NotificationTimeoutSeconds。派发后结束本轮或继续无关工作，等系统退出通知自动唤醒。禁止手动轮询，禁止重复执行已派发的任务。

## 值看摘要，传靠指针

不把子代理大段输出粘进对话。下游接力时只把上游信封里的 full text 路径与 worktree 路径传进 `--context`，让下一个子代理自己读文件。

## 任务单模板

```text
目标：
允许修改的文件范围：
必须跑通的验收命令：
期望交付内容：
```

填好后写成文件，用 `--objective-file` 或 `--objective-stdin` 传给 spawn。

## 结果处理

- needs_input：主代理能拍板就直接 `agy2pi steer <runKey> --message "..."`；需人决断先问用户，拿到答复再 steer。
- failed 且 errorKind 为 rate_limited：严禁立即重试。先退避，或汇报用户拍板。
- failed 其它原因：读 full text 定位原因，改任务单后重派，或上报用户。
- worktree：验收合并前不删。确认废弃或合并完毕后再执行 `agy2pi stop <runKey> --remove-worktree`。

## 输出判读

- 首行 `[subagent <id>] <status>`：子代理状态，取值含 done、needs_input、failed、cancelled。
- `runKey: <runKey>`：本次运行句柄，后续 steer、wait、inspect、stop 都用它。
- `error: <errorKind> (<hint>)`：仅失败时打印。
- 摘要行：子代理的 summary，可能被截断；出现截断提示就去 full text 指向的文件读全文。
- `? <question> (<context>) [opt1 | opt2]`：子代理的提问与候选答案。
- `worktree: <path>`：子代理工作目录，仅使用 worktree 时打印。
- `full text: <path>`：完整输出文件路径，仅在有输出时打印。
- stalled 单行：`[subagent <id>] running (stalled, runKey: <runKey>, silent <seconds>s; pane still open)`。只是软提醒，进程仍在等；不要重派。
- superseded 单行：`[subagent <id>] superseded (runKey: <runKey>)`。别的进程已接管该 run，本进程让位退出，无需处理。
- 退出码 0：CLI 正常完成，子代理 failed 也算 0。退出码 1：调用层错误，如 invalid_args、not_in_herdr、invalid_id、duplicate_id、unknown_id、ambiguous_id、max_concurrent、not_ready、cancelled、herdr 不可达。判断成败读信封，不看退出码。
- 错误打到 stderr，格式 `<code>: <message>`。
- SIGINT / SIGTERM 只关 CLI 连接，不杀子 pane、不改盘上状态。中断后用 inspect 或 wait 重新接管。
