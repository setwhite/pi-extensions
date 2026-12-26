# CHANGELOG

本文件记录用户可见变更；未发版的小节标「未发布」。更细的过程见 git log。破坏性变更标 **BREAKING**。

## 0.2.6 — 2026-12-26

- 修：session 元数据写入加文件锁和代次校验；`wait`、`steer`、`stop` 在并发接管后返回冲突或过期，不再覆盖新状态。
- 文档：同步生成导航和索引，裁剪旧版变更日志。

## 0.2.5 — 2026-12-13

- 改：插件引导主代理把占用大量上下文的探索交给子代理。交接时优先传路径，要求返回简明结论和关键证据。
- 改：摘要截断时提示按需读取全文。命令参数和结果字段不变。

## 0.2.4 — 2026-12-11

- 改：`rules/AGENTS.md` 删掉强制派发纪律，改用 pi 的 subagent 工具的说法：``Delegate long, noisy, or parallel work through the `agy2pi` skill. Keep quick checks local.`` 主代理可以自己跑快速检查。
