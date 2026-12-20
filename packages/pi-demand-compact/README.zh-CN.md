# pi-demand-compact

Pi 扩展：把大工具输入输出与冷会话历史落盘为本地按需文件，让长会话保持轻量且随时可回读。

[English](README.md) | 简体中文

**目录**

- [安装](#安装)
- [快速开始](#快速开始)
- [为什么](#为什么)
- [功能](#功能)
- [使用](#使用)
- [配置](#配置)
- [文档](#文档)
- [开发](#开发)
- [许可证](#许可证)

## 安装

```bash
pi install npm:pi-demand-compact                  # npm
pi install ./packages/pi-demand-compact           # 从工作区安装
pi -e ./packages/pi-demand-compact/src/index.ts   # 只在本进程加载
```

需要 Node `>= 22.19` 与 pi。升级用 `pi update --extensions`，卸载用 `pi remove <source>`。

用 `pi list` 确认已安装：

```text
User packages:
  npm:pi-demand-compact
    <agent-dir>/npm/node_modules/pi-demand-compact
```

## 快速开始

像平时一样启动 pi 对话；上下文未接近水位线（默认 `131072` token）前，扩展零干预。

接近水位线时，后台预热会在对话通知区报告进度，每个 `turn_end` 都检查水位，无需等待 Agent 停止：

```text
Compact · Preparing 2 pages, 3 tools…
Compact · 2 pages ready
```

随时运行 `/compact` 可立即把冷历史归档为本地页并生成目录。

## 为什么

- 长开发会话很快会被大文件读取、测试日志和大段写入撑满上下文。
- 有损摘要会丢掉命令、行号和关键决策，后面需要核对时无从查起。
- 每轮重复携带庞大历史会挤压前缀缓存空间，也会稀释模型注意力。

## 功能

每次 `turn_end` 只做一次检查；低于预热起点时不注册自定义工具，也不改系统提示词或工具权限。

```mermaid
flowchart TD
  A["turn_end 检查"] --> B{"上下文用量"}
  B -->|低于预热起点| A
  B -->|距水位线 leadTokens 内| P["后台预热：新增冷页提示、<br/>工作记忆、冷页大工具提示"]
  B -->|到达水位线| E["等在途预热，<br/>按需补一次冷页缺页"]
  E --> F["写干净冷页与大工具文件<br/>按安全切点保留热区"]
  F --> G["提交工作记忆与目录<br/>赶在下一轮之前"]
  P -.-> E
```

1. **水位线之下不打扰。** 不注册自定义工具、不改系统提示词、不改工具权限，每次 `turn_end` 只检查用量。
2. **临近水位线后台预热。** 用量进入 `prewarm.leadTokens` 范围后，复用当前会话的消息前缀缓存，为新增冷页及其大工具输入输出准备提示与工作记忆；此时不写盘，也不改热区消息。末尾指令只要求摘要、不继续干活，不改工具权限，原样复用的系统消息可能携带工具定义。
3. **到线只分页。** 先等在途预热，再按同一份快照补一次冷页缺页；切点与原文覆盖检查通过后写干净冷页：剔除 `thinking`，大工具输入输出抽成独立文件，优先在用户轮边界封页，并写下工作记忆与目录。
4. **不缩小也不改写热区。** 按原有安全切点保留默认 16K 热区，最新一段本身过大也不截断消息。压缩后仍达到水位线就跳过，不缩小热区，也不追加 `context_edit`。
5. **工具文件按内容哈希落盘。** 存于 `<session8>/<owner16>/tools/<toolName>/<hash8>.md`，同内容自动去重，`/tree` 切分支后仍可用。
6. **存活文件受保护。** 开启过期清理时，跨分支与 `details.toolFiles` 引用到的冷页、目录索引和工具文件都不会被删。历史 `context_edit` 引用仍作为宿主数据保护，不再生产新条目。

手动 `/compact` 按需走同一条分页路径；等待时按 `Esc` 会中止本轮，不提交半成品。

## 使用

本扩展不注册自定义工具，不改系统提示词或工具权限。

| 操作 | 行为 |
| --- | --- |
| 每轮结束 | 达到水位线时，等待预热并补齐缺失冷页，保留热区并在下一轮前分页压缩冷历史；压缩后仍达到水位线则跳过。 |
| `/compact` | 接管手动压缩，等待在途预热或补齐缺页，走同一条分页路径写入工作记忆与冷页目录。 |
| 运行或等待预热时按 `Esc` | 停止运行，不提交等待中的压缩。停下后若仍达到水位线，提示使用 `/compact`。 |

### 压缩后如何续做

默认先看工作记忆和较新的消息。预热时，扩展会请模型记下方案理由、改过的文件、验证结果，以及下一步要动的具体位置。比如：“已在 config.test.ts 补空路径用例，仍失败。下一步修改 src/config.ts 的 parseDir，再跑配置测试。”

只有缺少证据时才需要回读。核对当前实现看源码；追溯历史先搜索相关页，再读命中片段。工作记忆默认限 1,024 tokens，不额外发起总结请求。

模型漏写进度时，扩展会尝试补上新冷页中最近一次成功的 `edit` 或 `write` 路径。没有新冷页时，补写旧页提示不会改动工作记忆。

想排查反复回读，在配置中设置 `"log": { "level": "debug" }`。预热成功后会显示输入、输出与缓存用量。一次运行中有归档回读时，结束后会显示类似 `archive reads: 4, distinct files: 2, returned ~8600 tokens` 的统计。它只统计成功的 `read`（含嵌套调用），不统计 shell 读取。返回文本量是估算值，不是实际计费量。

### 本地文件

文件默认存于 `<agent-dir>/pi-demand-compact/`（配置 `pages.dir` 时写到指定目录）：

- `<session8>/<leaf8>/p001-t1-12-<hash8>.md` — 不可变冷对话页，页号在会话内单调递增。
- `<session8>/<leaf8>/index-001.md` — 目录超 `index.budgetTokens` 预算时搬出的索引分段。
- `<session8>/<owner16>/tools/<toolName>/<hash8>.md` — 按内容哈希存放的大工具原始输入与输出。

## 配置

唯一全局文件：`<agent-dir>/pi-demand-compact/config.json`（`<agent-dir>` 默认 `~/.pi/agent`，跟随 `PI_CODING_AGENT_DIR`）。每次 `session_start` 重新加载；缺失时先读旧版 `pi-download-more-ram/config.json`，两者都没有时使用默认值。

```json
{
  "watermark": { "tokens": 131072, "reserveTokens": 16384 },
  "hotZone": { "tokens": 16384 },
  "tools": {
    "enabled": true,
    "maxOutputTokens": 4096,
    "maxInputTokens": 4096,
    "excludeTools": []
  },
  "pages": { "minTokens": 4096, "maxTokens": 16384, "retentionDays": 0 },
  "ui": { "notices": true }
}
```

`hotZone.tokens` 控制保留热区大小（默认 16384）；`tools.enabled`、`maxInputTokens`、`maxOutputTokens` 与 `excludeTools` 控制冷页大工具输入输出抽成独立文件。

严格 JSON：未知键、类型错或越界会在加载时一次性报错。完整默认值见 [defaults.ts](src/config/defaults.ts)，校验规则见 [docs/modules/config.md](docs/modules/config.md)。

可在同一配置文件中单独替换预热时的回读提示要求（页面和工具共用）和工作记忆要求：

```json
{
  "prompt": {
    "prewarm": "Focus on failed tests and their causes.",
    "memory": "Keep unresolved questions and verified fixes."
  }
}
```

两项都是普通字符串，无需写占位符。扩展自动添加清单、输出格式和长度限制。将 `index.memoryTokens` 设为 `0` 可关闭工作记忆。

## 文档

| 文档 | 内容 |
| --- | --- |
| [ARCHITECTURE](docs/ARCHITECTURE.md) | 模块边界、依赖方向与不变量 |
| [GLOSSARY](docs/GLOSSARY.md) | 领域术语唯一命名来源 |
| [Modules](docs/modules/) | 代码读不出的模块说明 |
| [Decisions](docs/decisions/) | 架构决策记录 |
| [Spec 0001](docs/specs/0001-demand-paging-compaction.md) | 初版按需分页压缩契约 |
| [Research](docs/research/) | 运行时实测与调研结论 |

## 开发

```bash
pnpm --filter pi-demand-compact check     # lint + 依赖图 + tsc + 单元测试
pnpm --filter pi-demand-compact test:e2e  # 真机端到端测试
```

## 许可证

MIT License，Copyright (c) 2026 setwhite。见 [LICENSE](LICENSE)。
