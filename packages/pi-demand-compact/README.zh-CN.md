# pi-demand-compact

Pi 扩展：把大工具输入输出与冷会话历史落盘为本地按需文件，让长会话保持轻量且可回读。

[English](README.md) | 简体中文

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

随时运行 `/compact` 可立即分页归档冷历史。

## 使用

| 操作 | 行为 |
| --- | --- |
| 每轮结束 | 到 `watermark.tokens - hotZone.tokens` 时在后台发起一次压缩请求，用户继续对话。到水位线时等待并替换成冷页目录加热区。 |
| `/compact` | 复用已有结果、等待在途请求或立即发起一次；自动压缩关闭后仍可用，且成功一次后恢复自动压缩。 |
| 等待时按 `Esc` | 中止请求，关闭本会话自动压缩，不写盘；提示始终显示。 |

触发时把触发点之前的全部消息做成冷页，触发点之后新增的消息作为热区原样保留。单轮直接跨过两条线时，尝试保留最后一个完整轮次；该轮次超过 `hotZone.tokens` 就一起算进冷页，热区为空。压缩后只保留目录和热区，页与大工具文件按需回读。

每次请求有单次超时 30 秒（`prewarm.waitMs`）。失败或超时按 1、2、4 秒指数退避重试 3 次；模型输出缺少清单 ID 时下次重试附带纠错。到达水位线时若请求未完成就一直等到有结果。全部失败、超时、等待时按 `Esc`、或一次压缩后实际上下文仍不低于水位线，会关闭本会话自动压缩；手动 `/compact` 成功一次、新会话或重启恢复自动压缩。没有本地拼目录兜底。溢出、自动重试和带自定义指令的压缩始终交给 Pi 原生压缩；扩展不追加 `context_edit`。

压缩后先看工作记忆和较新的消息。代码核对当前源码；只有缺少证据时才搜索相关页并只读命中片段。工作记忆由程序按新到旧保留本次压缩范围内的用户请求原文，用消息序号标识请求，每条默认上限 1,024 token（`index.recentUserTokens`），合计默认上限 4,096 token（`index.recentUserTotalTokens`）；单条超长或旧请求超过总量时截断并附本地页路径和分卷号，截断说明计入预算。其余由模型在 `index.memoryTokens` 内自由书写，截断标记同样计入预算。更早的用户请求仍保存在冷页中。不额外发起请求。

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
- **没有触发压缩**：触发阈值是 `min(watermark.tokens, contextWindow - reserveTokens) - hotZone.tokens`。水位线按完整上下文计算，包含系统提示与工具定义；如果固定上下文、摘要加热区估算仍达到水位线，会跳过压缩。一次压缩后实际用量仍不低于水位线时关闭本会话自动压缩，不反复提交。检查 `watermark.enabled` 和水位线是否高于固定开销。本会话自动压缩关闭、没有安全切点、冷消息覆盖不全或分支源缺失时会跳过归档并交回 Pi。打开调试日志可排查分支源缺失。
- **失败与关闭**：进度提示显示 `Preparing…`、`Waiting for compaction… · Esc to cancel` 与重试次数。失败、超时或 Esc 关闭本会话自动压缩时告警始终显示，不受 `ui.notices: false` 影响。手动 `/compact` 成功一次、新会话或重启恢复自动压缩。
- **写盘失败**：错误提示指出失败的页。已写入的不可变文件保留，本次结果丢弃，不本地重建。同一路径内容冲突会中止本次提交。

## 文档

| 文档 | 内容 |
|---|---|
| [ARCHITECTURE](docs/ARCHITECTURE.md) | 模块、不变量与维护约束 |
| [CHANGELOG](CHANGELOG.md) | 发布记录 |

## 开发

测试命令与前置条件统一由[仓库根 README](../../README.md#development)维护。

## 许可证

MIT，见 [LICENSE](LICENSE)。
