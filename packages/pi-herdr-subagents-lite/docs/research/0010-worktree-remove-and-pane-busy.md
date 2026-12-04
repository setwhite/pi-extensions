# 0010 worktree 回收遇 workspace_not_found、agent.start 遇 agent_pane_busy

目的：记录真机验证中撞到的两处平台边界 —— 前者解释「`stop --remove-worktree` 之后磁盘上还剩一份 checkout」，后者解释「并发 spawn 偶发 `spawn_failed: agent_pane_busy`」。

环境：Windows 真机，herdr + pi 的实机运行（本包 e2e 之外）。两条都是真机验证撞出来的，不是 herdr 文档里的约定，报错原文在下面各节。

## 事实一：关掉 workspace 最后一个 pane，workspace 自己消失，磁盘 checkout 还在

[0006](0006-herdr-pane-close.md) 记过「关掉 tab 里最后一个 pane，tab 自己消失」；[0004](0004-herdr-workspace-create.md) 记过「关掉最后一个 tab，workspace 从 list 里消失」。这次是同一件事的下一个台阶：`pane.close` 关掉 workspace 的最后一个 pane，herdr 直接销毁这个空 workspace。

`spawn --worktree` 建出来的 workspace 正好只有一个 pane：`worktree.create` 的 root pane 建好就关掉，只留带 env 的 split pane。于是在这个 run 上：

```text
pane.close w9:p2          -> {"result":{"type":"ok"}}         # 空 workspace w9 同时消失
worktree.remove w9        -> {"error":{"code":"workspace_not_found", ...}}
ls <worktree path>        -> 目录还在，git worktree 登记也还在
```

herdr 只销毁 workspace，不碰 git checkout。所以旧顺序（先关 pane 再 `worktree.remove`）在真机上必报 `workspace_not_found`：

- `done` 落完就自动关 pane（[DEC-0047](../decisions/0047-close-on-done-default-keep.md)），之后父代理再 `stop --remove-worktree`；
- `stop` 先关 pane 再删 worktree；
- spawn 半路失败的回滚同样先关 pane。

三种路径都留下一份删不掉的磁盘 checkout，`worktreeCleanup` 报 `failed`。

### 应对

1. 需要删 worktree 时把顺序倒过来：先 `worktree.remove {workspace_id, force}`（此刻 workspace 还活着），再幂等 `pane.close`。`pane_not_found` 已在 herdr client 里吞掉，重复关闭不是错误。
2. pane 必须照样关：`src/run/worktree.ts` 的 `reclaimWorktree` 用 `finally` 收尾，删失败不影响关 pane。
3. `worktree.remove` 回 `workspace_not_found` 时回退清磁盘：`git -C <record.cwd> worktree remove --force <worktree.path>`。目标路径已经不存在就当作已清理（幂等），返回 `removed`。
4. 兜底实现是 `removeWorktreeDir`，`RunDeps` / `RunServiceDeps` 留了同名的可选注入点，单测换成替身就不真跑 git。

不新增「workspace 还在不在」的预检：多一次往返，而 workspace 消失只发生在关掉最后一个 pane 之后，按顺序删本来就不会撞上。

## 事实二：刚 tab.create 出来的 shell 还不是 available shell

真机并发 `tab.create`（连续 spawn 几个子代理）时，Windows 上新 shell 进程还没回到 prompt，紧跟着的 `agent.start` 偶发：

```text
agent_pane_busy: agent target pane w3:p7 is not an available shell
```

pane 就摆在那儿、id 也对，错的只是「shell 还没就绪」这个瞬间状态；重试几百毫秒就正常。旧实现把它当普通失败：`spawn` 立刻 `spawn_failed`，刚建好的 pane 与 worktree 一起回滚，父代理只看到一句失败。

### 应对

`src/run/start.ts` 的 `startAgentWhenReady` 统一包住 `agent.start`，`spawn` 与 `pane.ts` 的 `ensurePane` 都走它：

- 只对 `agent_pane_busy` 重试，100ms 一拍，预算 5000ms（复用 `state.delay`，不新增轮询库）。
- 其它错误与预算用光时原样抛出，错误码与消息不改写。
- 每拍复查调用方的 `aborted`（`spawn` 的 stopped、重开的 stale）：取消立刻收手，返回后由调用方的下一处检查判定，不在退避里干等。

不重试 `agent_not_ready` / `agent_not_found`：那是「agent 还没被 herdr 认出来」，已有 `agent.get` 轮询负责（[0009](0009-agent-start-readiness.md)）。两条错误的成因不同，混在一个重试里只会把 30 秒预算叠成两次超时。

## 回归保护

- `test/run/worktree.test.ts`：stop 的兜底（`workspace_not_found` → 磁盘清理 → `removed`）、兜底失败回报 `failed` 且 pane 仍关、rollback 的先后顺序与兜底。
- `test/run/worktree-dir.test.ts`：`removeWorktreeDir` 真跑 git，含「目标路径已不存在」的幂等分支。
- `test/run/stop.test.ts`：`removeWorktree` 的调用顺序（`worktree.remove` 早于 `pane.close`）。
- `test/run/start.test.ts`：`agent_pane_busy` 重试成功、其它错误直通、5 秒预算用光、取消即退，以及 `spawn` 借这条路径活下来。
