# CHANGELOG

本文件记录用户可见变更；未发版的小节标「未发布」。更细的过程见 git log。破坏性变更标 **BREAKING**。

## 0.2.5 — 2026-12-13

- 改：插件引导主代理把占用大量上下文的探索交给子代理。交接时优先传路径，要求返回简明结论和关键证据。
- 改：摘要截断时提示按需读取全文。命令参数和结果字段不变。

## 0.2.4 — 2026-12-11

- 改：`rules/AGENTS.md` 删掉强制派发纪律，改用 pi 的 subagent 工具的说法：``Delegate long, noisy, or parallel work through the `agy2pi` skill. Keep quick checks local.`` 主代理可以自己跑快速检查。

## 0.2.3 — 2026-12-11

- 改：SKILL.md 补 `error: aborted` 的处置。pane 会保留，需要结果时再跑 `agy2pi wait <runKey>`。
- 改：插件文本的校验改为从代码常量推导，不再靠人工维护命令、错误码与状态清单。
