# pi-download-more-ram

[English](README.md) | 简体中文

pi 在窗口填满时才压缩，只留一条短摘要。本扩展改成换页：切点之前的历史换到本地冷页，热区原样留着，摘要带上冷页路径。系统提示词一个字节不改，也不注册任何工具。

## V1 交付的能力

- 只在水位线处换页。线下不写文件、不加条目、不改上下文，`turn_end` 只异步触发预热。
- 冷页落盘：`<agent-dir>/pi-download-more-ram/pages/<session>/<kind>-<entry>-<fingerprint>.md` 保存一页的完整 Markdown。一页是一轮对话（`turn-`）、一条被 `context_edit` 换掉的超大工具输出（`entry-`），或一段早期阶段（`phase-`）。kind 进文件名，同一个条目 ID 只有一种语义。原件用 `link` 只写一次，绝不覆盖；旁边的预热缓存是派生文件，用 `rename` 原子覆盖，坏缓存在下次重算时自愈；并发写同一目标时按路径排队，`rename` 的瞬态失败会退避重试。
- 切点处只有一份摘要：归档声明、可核对的事实、按本次落盘结果渲染的 `## Pages` 段（目录一行，加每轮一条指针，上限 8 条，超出汇总成一行），可选附一份 `git status` 快照。模型只写事实，路径与 topic 都取自磁盘；`details` 是同一份索引 `{ directory, pages }`。
- 摘要由独立后台模型写，可以提前算好。预热与正式压缩各持一份冷却与熔断状态，投机性预热失败不会挡住正式压缩。用户手动 `/compact` 每次仍放行一次探测，冷却期同样放行。
- 失败先分类：确定性客户端错误（4xx、缺会话头、鉴权）当场收手，超时、网络错误、408、429、5xx 才按 `retries` 重试。原因只在刚失败时提示一次，之后常驻 `/ram-status`。
- 准入判定在落盘之前：冷却期、熔断期或该侧没有可用模型时一个字节都不写；未配模型的提醒每个会话只弹一次。
- 热区硬顶：热区里的超大工具输出先换成它自己的摘要加本地路径，全替换完仍越顶才缩轮。
- `/tree` 与 `/fork` 每次现读分支，旧分支的预热产物不会落到新分支。

## 安装

```bash
pi install npm:pi-download-more-ram              # npm
pi install /path/to/pi-download-more-ram         # 本地检出
pi -e /path/to/pi-download-more-ram/src/index.ts # 只在本进程加载
```

需要 Node `>= 22.19`。

## 命令

`/ram-status` 输出四行：生效水位线与宿主报告的用量（压缩刚结束宿主返回 `null` 时按条目估算并标 `(estimated)`）、预热产物就绪与在途的条数、预热健康、压缩健康。两条健康行都带失败数、剩余冷却时间与最近一次失败原因。不写任何条目，也不记用量。没有活动会话时同样是四行，原因写在第一行。

`/ram-status <重点>` 直接发起一次手动压缩，并把重点文本带进摘要提示词。扩展在位时，pi 自己的 `/compact [focus]` 走同一条管线，带重点同样生效。

摘要就是磁盘上的文本。摘要指到某份冷页时，由主模型自己去读；本扩展不调用模型回读冷页。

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

`summarizer.reasoning` 可选且没有默认值，所以不在上面的示例里。取值是 pi 的思考级别：`off`、`minimal`、`low`、`medium`、`high`、`xhigh`、`max`。不写或写 `off` 表示不发级别、沿用 provider 默认。其他取值算配置错误。级别发给每一次后台调用，预热和压缩一样，但只在模型声明 `reasoning: true` 时才发；pi 会按模型的 `thinkingLevelMap` 收敛到模型支持的档位；例如 `opencode-go/deepseek-v4.1-flash` 只支持 `low`、`high`、`max`，`medium` 会变成 `high`。调用经 `streamSimple` 发出，每条都带模型的 `maxTokens` 作为输出上限。

文件必须是标准 JSON。注释、尾逗号、重复键都算错误，示例之外的任何字段也算错误。坏文件一次报出全部错误：绝对路径之下，每条一行 `字段路径: 原因`，顺序固定，跟随示例的组序。数值是非负整数；`watermark.tokens`、`summarizer.timeoutMs`、`summarizer.chunkMaxTokens`、`prewarm.maxConcurrency` 必须大于 0。`storage.pageRetentionMs: 0` 表示不清理。`guidance.referenceTemplate` 必须同时含 `{topic}` 与 `{path}`。`summarizer.models` 每项是非空、不重复、且首尾不带空格的字符串。

配置只在启动时读一次。改完执行 `/reload` 或重启 pi。

## 限制

- 系统提示词零改动，不注册自定义工具。
- V1 一次压缩只留一份摘要。追加式分段链与二层合并留到后续版本。
- 没有自定义 UI：状态走文本，不挂浮窗。
- 不注册读冷页、搜冷页的工具，也不把冷页自动升回热页。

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
