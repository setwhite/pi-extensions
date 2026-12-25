# pi-extensions

简体中文 | [English](README.md)

Pi 的扩展与 CLI。按需安装。Pi 的 Git 安装只读仓库根目录，不能指定子包，请从 npm 安装发布版。

## 安装

```sh
pi install npm:pi-todo-lite
pi list
```

重启 Pi，让它把接下来三件事列入待办。安装其他扩展时，把 `pi-todo-lite` 换成表中的包名。

## 扩展

| 扩展 | 用途 | 使用条件 |
|---|---|---|
| [pi-todo-lite](packages/pi-todo-lite/README.zh-CN.md) | 在对话区外显示有序任务清单 | 浮层需要 Pi TUI |
| [pi-ask-question-lite](packages/pi-ask-question-lite/README.zh-CN.md) | 一次回答最多四道问题，支持选择和批注 | Pi TUI |
| [pi-web-search-lite](packages/pi-web-search-lite/README.zh-CN.md) | 搜索网页，读取公开页面 | 搜索需要服务商密钥 |
| [pi-demand-compact](packages/pi-demand-compact/README.zh-CN.md) | 在本地归档较早的上下文，按需回读 | 本地存储空间 |
| [pi-herdr-subagents-lite](packages/pi-herdr-subagents-lite/README.zh-CN.md) | 在独立窗格中把任务交给其他 Pi 进程 | 在 herdr 内启动 Pi。按用户安装，确保子进程也能加载 |
| [pi-browser-use-lite](packages/pi-browser-use-lite/README.zh-CN.md) | 操作 Chromium 浏览器 | 从 `/chrome status` 显示的目录加载配套扩展，再运行 `/chrome on` |

[agy2pi](packages/agy2pi/README.zh-CN.md) 是独立 CLI，用于把 Antigravity 任务交给 Pi。用 `pnpm add -g agy2pi` 安装，不走 `pi install`。子进程仍需要 herdr 扩展。

## 开发

使用 Node.js ≥ 22.19 和 [package.json](package.json) 指定的 pnpm 版本。

```sh
pnpm install --frozen-lockfile
pnpm -C packages/pi-todo-lite check  # 单包检查
pnpm check                           # 全仓 lint、依赖图、文档、类型和测试
```

模块边界和文档维护见[仓库约定](docs/ARCHITECTURE.md)。各包 README 说明用法与配置。

### 真实模型测试

真实 E2E 通过 Pi 调用真实模型。`pnpm test:e2e` 串行运行**压缩、提问、待办、网页搜索和 herdr** 五组测试；每组都会向真实服务商发送测试提示和工具输出，消耗额度。`pnpm check` 和 [CI](.github/workflows/ci.yml) 都不运行这些测试。

- 先登录 Pi 并选择默认模型。可用 `PI_E2E_MODEL=provider/model` 临时指定模型。缺少凭据会报错。
- 网页搜索还需要配置搜索服务并连接外网。herdr 需要安装 `herdr` 和 `pi`，且 Pi 的 `auth.json` 中有选定服务商的凭据。
- 只测一个包可运行 `pnpm -C packages/pi-todo-lite test:e2e`。[浏览器 E2E](packages/pi-browser-use-lite/README.zh-CN.md#手动测试)是单独的真实测试，不在 `pnpm test:e2e` 内，手动测试说明见该包 README。
- `pnpm -C packages/pi-web-search-lite test:integration` 不用模型，直接检查网络和搜索服务。缺少密钥的服务会跳过。

## 发布

更新改动包的变更日志与版本，运行 `pnpm check`，再推送到 `main`。修改任一 `packages/*/package.json` 会触发 [Publish](.github/workflows/npm-publish.yml)。工作流逐包查询 npm，只对未发布的版本运行测试、核对打包文件，再通过 OIDC 发布。最后核对工作流结果和 npm 版本。

## 许可证

MIT。见各包的 LICENSE。
