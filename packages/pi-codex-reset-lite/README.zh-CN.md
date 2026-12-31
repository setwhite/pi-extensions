# pi-codex-reset-lite

选中 Codex 模型时，在底栏显示已预告和已完成的 Codex 额度重置。

[English](README.md) | 简体中文

<!-- generated:docs -->
[安装](#安装) · [使用](#使用) · [数据与隐私](#数据与隐私) · [排错](#排错) · [文档](#文档) · [开发](#开发)

源码: [src/index.ts](src/index.ts) · [测试](test/) · `pnpm -C packages/pi-codex-reset-lite check`
<!-- /generated:docs -->

## 安装

```bash
pi install npm:pi-codex-reset-lite                  # npm
pi install ./packages/pi-codex-reset-lite           # 本地仓库
pi -e ./packages/pi-codex-reset-lite/src/index.ts   # 只在本次进程加载
```

需要 Node `>= 22.19` 和 Pi 1.12+。没有运行时依赖，也没有配置项。

## 使用

选中 `openai-codex` 的模型，底栏就会按本机时区显示当前最该看的消息：

```text
reset possible 1/11 01:00–15:30 · card use by 1/20 08:00
```

切到其他 provider 后文字消失，检查也停止。

`reset` 是直接恢复额度；`card` 是要自己兑换的重置卡，只在有当前消息时出现。

| 命令 | 作用 |
| --- | --- |
| `/codex-reset` | 立即检查，显示详情、原帖和链接。任何模型下都能用。 |

| 状态 | 含义 |
| --- | --- |
| `possible` | 时间是大概的或推算的。由 AIHOT 推算时，`/codex-reset` 会注明。 |
| `planned`、`by` | 原帖给了时间，或给了截止时间。 |
| `announced` | 已预告，没给时间。 |
| `not confirmed` | 今天已过预告时间，还没有确认。 |
| `in progress`、`started`、`mostly done` | 下发进展。`in progress` 不代表已经启动。 |
| `partial`、`done` | 今天的结果：部分账号已核实到账，或来源确认完成。 |
| `canceled` | 预告在今天撤回。 |
| `pending` | 有更新，但结果不明确。 |
| `use by` | 公布的重置卡兑换期限，不代表你的账号有卡。 |
| `last` | 没有当前消息，这是已知最近一次重置。 |

这里只有公开消息，不能判断你自己的额度是否已重置。看账号额度请用 `@narumitw/pi-usage` 这类扩展，两者可以同时装。

## 数据与隐私

- 数据来自第三方服务 [AIHOT](https://aihot.news/codex-reset)。帖子是公开的，但时间和分类可能有误。
- 只向 `aihot.news` 发匿名 GET 请求，不读取也不发送 Pi 的凭据、提示词或账号数据。
- 选中 Codex 模型期间，每 10 分钟查一次版本，变了才下载正文。所有 Pi 进程共用 `<agent-dir>/pi-codex-reset-lite/cache.json`，可以随时删除。
- 模型看不到这些消息。扩展不加工具，也不加上下文。
- [AIHOT 使用规则](https://aihot.news/terms)允许个人非商业和组织内部免费使用；商业产品需要书面授权。MIT 许可证只覆盖本扩展代码，不覆盖 AIHOT 数据。

## 排错

- **底栏没有内容**：确认 provider 是 `openai-codex`，经其他 provider 使用同一个模型不算。print 和 JSON 模式没有底栏。
- **`reset unavailable`**：最近一次检查失败，并且没有六小时内的消息。运行 `/codex-reset` 看原因。断网一分钟后重试；服务器报错十分钟后重试，服务器要求更久时照办。
- **`reset no news`**：来源正常响应，但没有相关事件。

## 文档

| 文档 | 内容 |
|---|---|
| [ARCHITECTURE](docs/ARCHITECTURE.md) | 模块、不变量与取舍 |
| [CHANGELOG](CHANGELOG.md) | 发布记录 |

## 开发

命令见[仓库根 README](../../README.zh-CN.md#开发)。

## 许可证

MIT，见 [LICENSE](LICENSE)。
