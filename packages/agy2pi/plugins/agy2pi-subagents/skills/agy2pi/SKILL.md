---
name: agy2pi
description: 派发、追问、查看、停止 pi 子代理。
---

# agy2pi

## 命令

```bash
agy2pi spawn --id <id> (--objective <text> | --objective-file <path> | --objective-stdin) \
  [--context <text> | --context-file <path>] [--cwd <dir>] [--worktree] \
  [--tools a,b] [--skills a,b] [--model <m>] [--thinking <t>] [--no-wait]
agy2pi steer <runKey|id> (--message <text> | --message-file <path> | --message-stdin) [--no-wait]
agy2pi wait <runKey|id>
agy2pi inspect [runKey|id] [--history] [--all]
agy2pi stop <runKey|id> [--remove-worktree]
```

## 规则

- 多行正文用 --*-file 或 stdin，不塞进命令行参数
- 默认不传 --model、--thinking，仅用户指定时才传
- 接力只传路径：把上游 full text 和 worktree 路径放进 --context，不粘贴大段输出
- 验收合并前不删 worktree；确认合并或废弃后再带 --remove-worktree 停止

任务单写文件传入：

```text
目标：
允许修改的文件范围：
必须跑通的验收命令：
期望交付内容：
```

## 状态处理

- not_in_herdr：不在 herdr pane 内，停止派发并告知用户
- stalled：仍在等待，不要重派
- superseded：新进程已接管，忽略即可
- needs_input：能拍板直接 steer；需人决断先问用户再 steer
- failed：rate_limited 禁止立即重试，先退避或汇报用户；其他原因看 full text 后改单重派或汇报用户
