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
| 每轮结束 | 接近水位线时只发起一次后台预热。到线时直接用预热结果，不再请求模型。如果一轮跨过两条线，到线时才发起这一次请求。 |
| `/compact` | 复用已有结果或等待在途请求。只有本周期尚未发过请求才启动一次。 |
| 等待时按 `Esc` | 停止本轮或等待，不提交半成品归档。仍达到水位线时提示运行 `/compact`。 |

预热开始时固定归档切点。之后新增的消息全部保留原文，即使保留量超过 `hotZone.tokens`。例如模型窗口足够大时，默认在约 96K 开始预热，到 128K 压缩。原有约 16K 热区加上新增的 32K，压缩后会保留约 48K 原文，另加目录和工作记忆。

压缩成功后开始新周期。压缩后仍会达到水位线、没有安全切点或冷消息覆盖不全时，扩展跳过并把恢复交给 Pi。溢出、自动重试和带自定义指令的压缩始终交给 Pi 原生压缩；扩展不再追加 `context_edit`。

等待超时或预热失败时，扩展在本地生成目录，不重试。旧配置中的 `prewarm.retries` 和 `prewarm.backoffMs` 可删除，保留也不生效。截止时间由 `prewarm.waitMs` 控制（默认 30 秒）。按 `Esc` 或切换会话/分支会取消且不写盘。

压缩后先看工作记忆和较新的消息。代码核对当前源码；只有缺少证据时才搜索相关页并只读命中片段。工作记忆默认限 1,024 token，不额外发起请求；模型漏写进度时回退到页内请求摘录或最近一次成功的 `edit`/`write` 路径。

### 本地文件

文件默认存于 `<agent-dir>/pi-demand-compact/`（配置 `pages.dir` 时写到指定目录）：

- `<session8>/<leaf8>/p001-t1-12-<hash8>.md` — 不可变冷对话页。
- `<session8>/<leaf8>/index-001.md` — 目录超预算时的搬运分段。
- `<session8>/<owner16>/tools/<toolName>/<hash8>.md` — 按内容哈希存放的大工具原始输入与输出。

## 配置

唯一全局文件：`<agent-dir>/pi-demand-compact/config.json`。`<agent-dir>` 默认 `~/.pi/agent`，跟随 `PI_CODING_AGENT_DIR`。每次 `session_start` 重新加载；文件缺失时回退读取旧版 `pi-download-more-ram/config.json`。

```json
{
  "watermark": { "tokens": 131072, "reserveTokens": 16384, "enabled": true },
  "hotZone": { "tokens": 16384 },
  "tools": { "enabled": true, "maxOutputTokens": 4096, "maxInputTokens": 4096, "excludeTools": [] },
  "pages": { "minTokens": 4096, "maxTokens": 16384, "maxBytes": 49152, "maxLines": 1900, "splitByUserTurn": true, "stripThinking": true, "dir": "", "retentionDays": 0 },
  "index": { "memoryTokens": 1024, "carryConstraints": true, "budgetTokens": 8192, "maxAnchorChars": 40, "maxPointerChars": 60 },
  "prewarm": { "leadTokens": 32768, "waitMs": 30000 },
  "compaction": { "takeoverAuto": true, "takeoverManual": true },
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

校验采用严格 JSON：未知键、类型错误或越界值会在加载时一次报出全部字段。`pages.dir` 为空表示使用 agent 目录；`~` 展开家目录，相对路径按进程 cwd 解析，拒绝 `~user`。`pages.retentionDays: 0` 永久保留；正数清理过期且无引用的文件。`index.memoryTokens: 0` 关闭工作记忆。旧配置中的 `compaction.maxSkips` 可以删除。正整数仍能通过校验，但不再生效。

## 安全与隐私

- 归档是明文，不加密也不脱敏。页含对话原文，可能包含 API key、私有路径或工具输出；工具文件保留完整大载荷。请保护归档目录，不要提交或同步它。
- `pages.stripThinking: true` 只从页中移除 thinking 块；设为 false 可保留。正文与工具载荷仍会落盘。
- 过期清理只删除已过期且未被当前会话各分支、待提交草稿、`details.toolFiles` 或历史宿主 `context_edit` 引用的文件。仍被引用的文件会长期保留。
- 扩展不注册工具，不改系统提示词或工具权限。预热复用当前会话前缀并发给已配置的模型提供方；原样复用的系统消息可能包含既有工具定义。末尾请求只要求摘要，不增加工具权限。
- 生成的路径会先清洗会话、分支、owner 与工具名片段。

## 排错

- **配置在会话开始时失败**：错误列出所有非法字段路径。修正文件后，下次 `session_start` 重新加载。
- **查看预热与归档回读**：设置 `"log": { "level": "debug" }`。调试输出报告提示命中、工作记忆字段、预热 token 与缓存用量、本地回退告警，以及每次运行的归档 `read` 次数、不同文件数和估算返回 token。不记录响应原文或路径。
- **没有触发压缩**：生效水位线是 `min(watermark.tokens, contextWindow - reserveTokens)`。检查 `watermark.enabled`。压缩后仍达到水位线时，调低 `hotZone.tokens` 或调高 `watermark.tokens`。没有安全切点、冷消息覆盖不全或分支源缺失时会跳过归档。打开调试日志可排查分支源缺失。
- **等待或超时**：进度提示显示 `Waiting for archive…` 与 `Esc` 提示。超时或失败时告警并回退到本地页目录。设置 `ui.notices: false` 隐藏进度提示；配置与写盘错误仍会显示。
- **写盘失败**：错误提示指出失败的页。已写入的不可变文件保留，本次预热结果丢弃，后续回合用新页号在本地重建。同一路径内容冲突会中止本次提交。

## 文档

维护者设计说明见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 开发

测试命令与前置条件统一由[仓库根 README](../../README.md#development)维护。

## 许可证

MIT License，Copyright (c) 2026 setwhite。见 [LICENSE](LICENSE)。
