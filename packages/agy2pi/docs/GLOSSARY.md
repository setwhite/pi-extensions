# 术语 · agy2pi

一个概念一个词。出现同义词时，改成本表的词。

| 术语 | 指什么 | 不是什么 |
|---|---|---|
| **agy2pi** | 本包的无宿主 CLI，把短命命令行当作 AGY 的异步派发通道 | 不是 pi 扩展，也不加载宿主包 |
| **Core** | `pi-herdr-subagents-lite` 的 `config`、`herdr`、`protocol`、`run` 四个窄出口 | 不是本包的目录，也不是独立 package |
| **无宿主** | 只依赖 Core 窄出口与 Node 内置模块，不 import `@earendil-works/pi-coding-agent` | 不是"没有配置"，也不是不连 herdr |
| **run** | 一个子代理从 spawn 到结算的记录，`id` 在父会话内唯一 | 不是 herdr 的 agent 定义 |
| **id** | 用户给的目标名，`^[a-z][a-z0-9_-]{0,31}$`，父会话内唯一 | 不是 runKey，也不是目录名 |
| **runKey** | 每次 spawn 生成的目录名：`<13 位毫秒>-<8 位 base36>-<id>` | 不是 id 的别名，也不进模型面 |
| **run 记录** | `runs/<runKey>/run.json`，跨进程唯一的状态来源 | 不是全局索引，也不是内存表 |
| **generation** | run 记录里的代次，接管时递增并原子写盘 | 不是重试次数，也不是版本号 |
| **接管** | 新进程把 `generation` 加一并写盘，宣告自己拥有该 run | 不是抢 pane，也不改子代理状态 |
| **让位** | 旧等待进程读盘发现代次更大，输出 `superseded` 退出 0 | 不是失败，也不关 pane |
| **槽位** | Core 的 `maxConcurrent` 名额，只有活跃态占槽 | 不是 herdr 的 pane 数 |
| **僵尸槽位** | 盘上记录活跃，但 pane 已不在 `listPanes()` | 不是 `failed`，也不是让位 |
| **结算信封** | Core 回传的 `state` / `text` / `questions` / `error` 结构 | 不是子进程退出码 |
| **白名单字段** | 允许进模型面的字段：`runKey`、`id`、`status`、`summary`、`worktree`、全文、问题与错误提示 | 不是完整 run 记录 |
| **install-plugin** | 把包内 `plugins/agy2pi-subagents` 装到 AGY 的全局或工作区插件目录 | 不是 herdr 命令，也不读 `HERDR_SOCKET_PATH` |
| **插件根** | 从源码或 `dist/` 向上找到的、含 `plugins/agy2pi-subagents/plugin.json` 的包根 | 不是 `cwd` |
