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
Compact · Offloaded 3 tools · freed 72K
```

随时运行 `/compact` 可立即把冷历史归档为本地页并生成目录。

## 为什么

- 长开发会话很快会被大文件读取、测试日志和大段写入撑满上下文。
- 有损摘要会丢掉命令、行号和关键决策，后面需要核对时无从查起。
- 每轮重复携带庞大历史会挤压前缀缓存空间，也会稀释模型注意力。

## 功能

- 零注册工具、零改系统提示词，低于水位线时不打扰正常对话。
- 同一水位线做两级阶梯降级：冷区大工具足以释放一半以上窗口时，先用 `context_edit` 换出大工具输入输出，完整保留对话原文。
- 纯对话本身已很重时跳过一级直接进二级压缩，生成干净冷页（剔除 thinking、抽离大工具）并优先按用户轮边界封页。
- 独立工具文件按内容哈希存于 `<session8>/<owner16>/tools/<toolName>/<hash8>.md`，同内容自动去重且兼容 `/tree` 切分支。
- 后台预热复用当前会话消息前缀缓存，一次产出冷页提示、工作记忆与大工具语义提示。
- 开启过期清理时，跨分支保护存活冷页、目录索引与 `context_edit` 引用的全部工具文件。

## 使用

本扩展不注册自定义工具，低于水位线时无任何改动。

| 操作 | 行为 |
| --- | --- |
| 每轮结束 | 达到水位线时，若满足 `tools.minSavingsTokens` 与 `tools.targetTokens` 就卸载冷区大工具；否则等待预热并补齐缺页，压缩后再进入下一轮。 |
| `/compact` | 接管手动压缩，等待在途预热或补齐缺页，写入工作记忆与冷页目录。 |
| 运行或等待预热时按 `Esc` | 停止运行，不提交等待中的压缩。停下后若仍达到水位线，提示使用 `/compact`。 |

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
  "hotZone": { "tokens": 16384, "maxToolResultTokens": 4096 },
  "tools": {
    "maxOutputTokens": 4096,
    "maxInputTokens": 4096,
    "minSavingsTokens": 65536,
    "targetTokens": 65536
  },
  "pages": { "minTokens": 4096, "maxTokens": 16384, "retentionDays": 0 },
  "ui": { "notices": true }
}
```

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
