# pi-demand-compact

Pi 扩展：把当前分支较早的消息归档为单个纯文本文件，并留下确定性回读，包含归档路径和被保留的用户请求。

[English](README.md) | 简体中文

<!-- generated:docs -->
[安装](#安装) · [快速开始](#快速开始) · [使用](#使用) · [配置](#配置) · [安全与隐私](#安全与隐私) · [排错](#排错) · [文档](#文档) · [开发](#开发)

源码: [src/index.ts](src/index.ts) · [测试](test/) · `pnpm -C packages/pi-demand-compact check`
<!-- /generated:docs -->

## 安装

```bash
pi install npm:pi-demand-compact
```

需要 Node `>= 22.19` 与 pi 1.12+。本地加载可用 `pi -e ./packages/pi-demand-compact/src/index.ts`。

## 快速开始

正常使用 Pi。Pi 触发压缩时，扩展把当前分支较早的消息写入单个纯文本归档，并返回确定性的回读：包含归档路径、改过的文件和从归档部分保留的用户请求。最近消息保持不变，扩展不调用模型。

## 使用

| 操作 | 行为 |
| --- | --- |
| 自动压缩 | 何时压缩由 Pi 决定。扩展返回确定性回读，不调用模型。 |
| `/compact` | `compaction.takeoverCompact` 为 true（默认）时走同一路径；自定义指令不会触发模型调用。 |
| 压缩后 | 需要旧决定、工具结果或证据时，用普通 `read` 或 `grep` 查回读中的归档路径。 |

回读包含归档路径、本分支用 `write` / `edit` 成功改过的文件，以及预算内的归档用户消息。每条用户消息标出它在归档中的行号，例如 `[L42]`，可直接用 `read` 跳过去。命令行改动的文件不在列表里。归档是每次压缩时的全量静态快照，之后保持不变；旧归档文件保留到按期限清理。

## 配置

配置文件：`<agent-dir>/pi-demand-compact/config.json`（默认 `<agent-dir>` 为 `~/.pi/agent`，或 `PI_CODING_AGENT_DIR`）。每次 `session_start` 重新加载；文件缺失时使用默认值。

```json
{
  "watermark": {
    "enabled": true,
    "threshold": 131072,
    "reserveTokens": 16384,
    "models": {}
  },
  "archive": { "dir": "", "stripThinking": true, "retentionDays": 30 },
  "retain": { "userTokens": 1024, "userTotalTokens": 4096 },
  "compaction": { "takeoverAuto": true, "takeoverCompact": true },
  "ui": { "notices": true }
}
```

- `watermark.threshold`：正整数 token 数，或表示上下文窗口百分比的字符串（如 `"60%"`）；实际触发线为 `min(原始阈值, contextWindow - reserveTokens)`（默认 131072 token / 16384 reserve）。
- `watermark.models`：按 `provider/modelId` 配置的模型级覆盖，每项可单独设置 `threshold` 和/或 `reserveTokens`。
- `watermark.enabled`：设为 false 关闭扩展的额外触发；Pi 自身阈值仍可能触发压缩，接管规则照常生效。水位线在整轮结束后检查，不会在单个连续工具循环中打断。
- `archive.dir`：为空表示 `<agent-dir>/pi-demand-compact/`；相对路径按进程 cwd 解析；`~` 展开家目录。
- `archive.retentionDays`：会话开始时只删除超过该天数、能识别为本扩展快照的 `archive.md`，保留当前会话目录。不会递归清理配置文件或其他文件；`0` 关闭清理（默认 30）。
- `archive.stripThinking`：为 true 时归档不包含 thinking 块。
- `retain.userTokens` / `retain.userTotalTokens`：回读中保留归档用户请求的单条和总估算 token 预算；超长的单条只截断自己，不挤掉更早的请求。`0` 关闭保留。
- `compaction.takeoverAuto` / `compaction.takeoverCompact`：设为 false 时，自动压缩或 `/compact` 交给 Pi 原生行为（会调用模型）。默认都为 true。
- `ui.notices`：显示错误通知（配置非法或写盘失败）。

未知键和非法值会在校验时一次报出全部字段路径。

## 安全与隐私

- 归档是明文、不加密，包含消息文本和工具输出，可能有密钥或私有路径。请保护归档目录。
- 只归档当前分支。每次压缩写入独立快照，即使回到同一个分支节点也不会覆盖旧文件。
- 新归档和回读按压缩时当前分支的最新 `context_edit` 替换或跳过对应消息。后续编辑不会更新已生成的快照或回读，直到下次压缩才会生成新版本。原始记录和旧快照仍可能包含旧内容。
- 归档保留 `!` 命令及其输出，跳过 `!!` 命令、系统消息和旧压缩记录；默认不写 thinking。
- 扩展不注册工具、不改系统提示词或工具权限，也不自行发起模型请求。

## 排错

- **会话开始报配置错误**：按报错路径修正 JSON；扩展在会话开始时通知，并在压缩时取消而不是改走模型。
- **压缩仍然调用了模型**：只可能是显式关闭了 `takeoverAuto` 或 `takeoverCompact`。
- **需要旧内容**：用 `grep` 搜索回读中的归档路径，再用 `read` 读命中行范围。
- **写盘失败**：检查归档目录权限和磁盘；此时取消压缩。下一轮正常结束且仍达到水位线时会重新尝试。

## 文档

| 文档 | 内容 |
| --- | --- |
| [ARCHITECTURE](docs/ARCHITECTURE.md) | 模块、流程与不变量 |
| [CHANGELOG](CHANGELOG.md) | 发布记录 |

## 开发

在仓库根目录运行 `pnpm -C packages/pi-demand-compact check`。

## 许可证

MIT，见 [LICENSE](LICENSE)。
