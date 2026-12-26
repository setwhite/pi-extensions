# pi-demand-compact

Pi 扩展：把大工具输入输出与冷会话历史落盘为本地按需文件，让长会话保持轻量且可回读。

[English](README.md) | 简体中文

<!-- generated:docs -->
[安装](#安装) · [快速开始](#快速开始) · [使用](#使用) · [配置](#配置) · [安全与隐私](#安全与隐私) · [排错](#排错) · [文档](#文档) · [开发](#开发)

源码: [src/index.ts](src/index.ts) · [测试](test/) · [E2E](test/e2e/) · `pnpm -C packages/pi-demand-compact check`
<!-- /generated:docs -->

## 安装

```bash
pi install npm:pi-demand-compact                  # npm
pi install ./packages/pi-demand-compact           # 从工作区安装
pi -e ./packages/pi-demand-compact/src/index.ts   # 只在本进程加载
```

需要 Node `>= 22.19` 与 pi。用 `pi list` 确认安装；升级用 `pi update --extensions`，卸载用 `pi remove <source>`。

## 快速开始

像平时一样启动 pi。上下文未接近水位线（默认 `131072` token）前，扩展保持静默。接近水位线时，后台预热在对话区报告进度：

```text
Compact · Preparing 2 pages, 3 tools…
Compact · 2 pages ready
```

预热完成后可以运行 `/compact` 提前提交。

## 使用

| 操作 | 行为 |
| --- | --- |
| 每轮结束 | 到 `watermark.tokens - hotZone.tokens` 时在后台发起一次压缩请求，用户继续对话。到水位线时等待并替换成冷页目录加热区。 |
| `/compact` | 只复用本周期结果，或等待已经发出的请求。没有可用结果时取消，不让 Pi 隐式发起第二次请求。 |
| 等待时按 `Esc` | 中止请求，关闭本会话自动压缩，不写盘；提示始终显示。 |

触发时把触发点之前的全部消息做成冷页，触发点之后新增的消息作为热区原样保留。单轮直接跨过两条线时，尝试保留最后一个完整轮次；该轮次超过 `hotZone.tokens` 就一起算进冷页，热区为空。压缩后只保留目录和热区，页与大工具文件按需回读。

预热和提交压缩是两步。预热会在写入压缩记录前请求模型。它沿用会话缓存键，但不续写主对话。Codex 预热走 SSE，不占用主对话的 WebSocket。服务商仍可能淘汰缓存。

每个压缩周期只在首个达到预热线的回合结束时请求一次模型。单轮跨过两条线也只请求一次。失败、超时、输出不完整或取消都不重试。编辑上下文会让旧结果失效，不会增加请求次数。`compaction.takeoverAuto: false` 关闭扩展自动预热与提交。

压缩后先看工作记忆和较新的消息。代码核对当前源码；只有缺少证据时才搜索相关页并只读命中片段。工作记忆由程序按新到旧保留本次压缩范围内的用户请求原文，用消息序号标识请求，每条默认上限 1,024 token（`index.recentUserTokens`），合计默认上限 4,096 token（`index.recentUserTotalTokens`）；单条超长或旧请求超过总量时截断并附本地页路径和分卷号，截断说明计入预算。其余由模型在 `index.memoryTokens` 内自由书写，截断标记同样计入预算。预热线下有余量时，再按新到旧继承上轮连续的用户原文块，最多 256 个估算 token，与本轮共用总预算。遇到后续编辑或放不下的块即停止；更早的请求仍在冷页。不额外发起请求。

冷页在工具调用和结果上保留调用 ID，包括改写成文件指针的条目。`isError` 是工具返回的错误标记，不代表操作是否生效。重试前请核对对应回合。

### 本地文件

文件默认存于 `<agent-dir>/pi-demand-compact/`（配置 `pages.dir` 时写到指定目录）：

- `<session8>/<leaf8>/p001-t1-12-<hash8>.md` — 不可变冷对话页。
- `<session8>/<leaf8>/index-001.md` — 目录超预算时的搬运分段。
- `<session8>/<owner16>/tools/<toolName>/<hash8>.md` — 按内容哈希存放的大工具原始输入与输出。

## 配置

唯一全局文件：`<agent-dir>/pi-demand-compact/config.json`。`<agent-dir>` 默认 `~/.pi/agent`，跟随 `PI_CODING_AGENT_DIR`。每次 `session_start` 重新加载；文件缺失时使用默认值。

```json
{
  "watermark": { "tokens": 131072, "reserveTokens": 16384, "enabled": true },
  "hotZone": { "tokens": 16384 },
  "tools": { "enabled": true, "maxOutputTokens": 4096, "maxInputTokens": 4096, "excludeTools": [] },
  "pages": { "minTokens": 4096, "maxTokens": 16384, "maxBytes": 49152, "maxLines": 1900, "splitByUserTurn": true, "stripThinking": true, "dir": "", "retentionDays": 0 },
  "index": { "recentUserTokens": 1024, "recentUserTotalTokens": 4096, "memoryTokens": 1024, "budgetTokens": 8192, "maxAnchorChars": 40, "maxPointerChars": 60 },
  "prewarm": { "waitMs": 30000 },
  "compaction": { "takeoverAuto": true, "takeoverManual": true, "reopenAutoOnManual": true },
  "ui": { "notices": true },
  "log": { "level": "warn" }
}
```

上面是默认值。可在同一文件覆盖提示要求：

```json
{
  "prompt": {
    "prewarm": "Focus on failed tests and their causes.",
    "memory": "Keep unresolved questions and verified fixes."
  }
}
```

两项都是普通文本，不是模板；扩展自动添加清单、输出格式和长度限制。全部默认值与所有提示模板见 [src/config/defaults.ts](src/config/defaults.ts)。

校验采用严格 JSON：未知键、类型错误或越界值会在加载时一次报出全部字段。已删除的旧配置键会作为未知字段报错，需要从配置中删除。`pages.dir` 为空表示使用 agent 目录；`~` 展开家目录，相对路径按进程 cwd 解析，拒绝 `~user`。`pages.retentionDays: 0` 永久保留；正数清理过期且无引用的文件。`index.recentUserTokens: 0` 或 `index.recentUserTotalTokens: 0` 关闭压缩范围内的用户请求区块；`compaction.reopenAutoOnManual` 控制手动 `/compact` 成功后是否恢复自动压缩；`pages.maxBytes` 和 `pages.maxLines` 不能超过宿主读取上限；`index.memoryTokens: 0` 关闭模型自由工作记忆。

## 安全与隐私

- 归档是明文，不加密也不脱敏。页含对话原文，可能包含 API key、私有路径或工具输出；工具文件保留完整大载荷。请保护归档目录，不要提交或同步它。
- `pages.stripThinking: true` 只从页中移除 thinking 块；设为 false 可保留。正文与工具载荷仍会落盘。
- 过期清理只删除已过期且未被当前会话各分支、待提交草稿、`details.toolFiles` 或历史宿主 `context_edit` 引用的文件。仍被引用的文件会长期保留。
- 扩展不注册工具，不改系统提示词或工具权限。预热复用当前会话前缀并发给已配置的模型提供方；原样复用的系统消息可能包含既有工具定义。末尾请求只要求摘要，不增加工具权限。
- 生成的路径会先清洗会话、分支、owner 与工具名片段。

## 排错

- **配置在会话开始时失败**：错误列出所有非法字段路径。修正文件后，下次 `session_start` 重新加载。
- **查看归档回读**：设置 `"log": { "level": "debug" }`。调试输出报告投影缺失和每次运行的归档 `read` 次数、不同文件数和估算返回 token。不记录响应原文或路径。
- **没有触发压缩**：触发阈值是 `min(watermark.tokens, contextWindow - reserveTokens) - hotZone.tokens`。水位线按完整上下文计算，包含系统提示与工具定义；如果固定上下文、摘要加热区估算仍达到水位线，会跳过压缩。一次压缩后实际用量仍不低于水位线时关闭本会话自动压缩，不反复提交。检查 `watermark.enabled` 和水位线是否高于固定开销。本会话自动压缩关闭、没有安全切点、冷消息覆盖不全或分支源缺失时会跳过归档。打开调试日志可排查分支源缺失。
- **失败与恢复**：`prewarm.waitMs` 限制单次请求时间。预热失败、超时或按 Esc 会关闭本会话自动压缩，并始终提示。需要主动压缩时，用 `/compact 保留当前任务和证据`。带指令的手动压缩、溢出恢复、宿主重试或未接管的压缩由 Pi 处理，可能调用模型。
- **写盘失败**：错误提示指出失败的页。已写入的不可变文件保留，本次结果丢弃，不本地重建。同一路径内容冲突会中止本次提交。

## 文档

| 文档 | 内容 |
|---|---|
| [ARCHITECTURE](docs/ARCHITECTURE.md) | 模块、不变量与维护约束 |
| [CHANGELOG](CHANGELOG.md) | 发布记录 |

## 开发

测试命令与前置条件统一由[仓库根 README](../../README.zh-CN.md#开发)维护。

## 许可证

MIT，见 [LICENSE](LICENSE)。
