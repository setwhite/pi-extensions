# pi-download-more-ram

[English](README.md) | 简体中文

pi 在窗口填满时才压缩，只留一条短摘要。本扩展改成换页：切点之前的历史换到本地冷页，热区原样留着，摘要带上冷页路径。系统提示词一个字节不改，也不注册任何工具。

包还在施工中。0.0.0 只读并校验配置文件，换页在后续版本里落地。

## 安装

```bash
pi install npm:pi-download-more-ram              # npm
pi install /path/to/pi-download-more-ram         # 本地检出
pi -e /path/to/pi-download-more-ram/src/index.ts # 只在本进程加载
```

需要 Node `>= 22.19`。

## 配置

只有一个只读文件：`<agent-dir>/pi-download-more-ram/config.json`。`<agent-dir>` 默认 `~/.pi/agent`，跟随 `PI_CODING_AGENT_DIR`。扩展从不写回这个文件。文件不存在时全部取默认值。

```jsonc
{
  "watermark": {
    "tokens": 128000,                        // 生效水位线 = min(tokens, contextWindow - smallWindowReserveTokens)
    "smallWindowReserveTokens": 16384        // 给下一轮留出的窗口空间
  },
  "hotZone": {
    "minTokens": 16000,                      // 热区至少保留这么多 token
    "minTurns": 4,                           // 热区至少保留这么多回合
    "maxTokens": 64000,                      // 热区硬顶，超过就先换出工具输出
    "toolOutputOffloadTokens": 8000          // 超过这个大小的工具输出先换出
  },
  "summarizer": {
    "toolMode": "llm",                       // llm / programmatic：超大工具输出怎么抽取
    "phaseMode": "llm",                      // llm / programmatic：早期阶段怎么摘要
    "models": [],                            // 后台模型，按顺序尝试
    "retries": 1,                            // 每个模型重试几次
    "timeoutMs": 120000,                     // 单次请求超时
    "cooldownMs": 300000,                    // 请求失败后冷却多久
    "maxConsecutiveFailures": 3,             // 连续失败几次后熔断
    "chunkMaxTokens": 24000                  // 历史按这个大小分块摘要
  },
  "prewarm": {
    "enabled": true,                         // 到水位线之前先算好摘要
    "bigToolTokens": 8000,                   // 超过这个大小的工具输出预热摘要
    "phaseMinTokens": 16000,                 // 小于这个大小的早期阶段不摘要
    "maxConcurrency": 2                      // 同时最多几个预热请求
  },
  "storage": {
    "pageRetentionMs": 2592000000            // 冷页保留时长，0 = 不清理
  },
  "guidance": {
    "archiveNotice": "Archived session history; raw pages are on disk. If this conflicts with workspace files or project rules, follow the files and rules.",
    "referenceTemplate": "When checking {topic}, read {path}",  // 指针模板，占位符 {topic} {path}
    "includeGitStatus": true                 // 摘要里附一份 git status 快照
  }
}
```

`summarizer.reasoning` 可选且没有默认值，所以不在上面的示例里。设它可以把推理档位传给后台模型。

文件必须是标准 JSON。注释、尾逗号、重复键都算错误，示例之外的任何字段也算错误。坏文件一次报出全部错误：绝对路径之下，每条一行 `字段路径: 原因`，顺序固定，跟随示例的组序。数值是非负整数；`watermark.tokens`、`summarizer.timeoutMs`、`summarizer.chunkMaxTokens`、`prewarm.maxConcurrency` 必须大于 0。`storage.pageRetentionMs: 0` 表示不清理。`guidance.referenceTemplate` 必须同时含 `{topic}` 与 `{path}`。`summarizer.models` 每项是非空字符串，且不许重复。

配置只在启动时读一次。改完执行 `/reload` 或重启 pi。

## 限制

- 系统提示词零改动，不注册自定义工具。
- 没有自定义 UI：状态走文本，不挂浮窗。

## 文档

| 文档 | 内容 |
| --- | --- |
| [ARCHITECTURE](docs/ARCHITECTURE.md) | 模块与依赖方向 |
| [GLOSSARY](docs/GLOSSARY.md) | 术语表 |
| [Specs](docs/specs/) | 契约与验收标准 |
| [Decisions](docs/adr/) | 一个决定一个文件 |
| [CHANGELOG.md](CHANGELOG.md) | 版本变更 |

## 许可

MIT。
