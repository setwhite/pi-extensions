# agy2pi

面向 Antigravity CLI（AGY）的无宿主 CLI 与配套 AGY Plugin，用于通过 `herdr` 后台 `run_command` 派发、追问、查看与停止跑在 `herdr` pane 里的 pi 子代理。

## 要求

- Node `>= 22.19` 与 `pnpm`
- 已安装并运行 `herdr`，且调用环境在 `herdr` pane 内（设置了 `HERDR_SOCKET_PATH`）
- 本机 `pi` 已安装 `pi-herdr-subagents-lite` 扩展与 `herdr` 的 pi 集成

## 安装 CLI

在仓库根目录执行：

```bash
pnpm install
pnpm -C packages/agy2pi link --global
```

验证：

```bash
agy2pi inspect
```

## 挂载 AGY Plugin（`agy2pi-subagents`）

插件位于 [plugins/agy2pi-subagents](plugins/agy2pi-subagents)。在 `~/.gemini/config/plugins.json` 中登记本地目录即可全局生效：

```json
{
  "entries": [
    {
      "path": "<repo-abs-path>/packages/agy2pi/plugins"
    }
  ]
}
```

## 常用命令

```bash
agy2pi spawn --id <id> (--objective <text> | --objective-file <path> | --objective-stdin) [--worktree] [--no-wait]
agy2pi steer <target> (--message <text> | --message-file <path> | --message-stdin) [--no-wait]
agy2pi wait <target>
agy2pi inspect [target] [--all]
agy2pi stop <target> [--remove-worktree]
```

详细用法见 [docs/cli.md](docs/cli.md)，架构与包边界见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 测试

```bash
pnpm -C packages/agy2pi check
```
