# pi-extensions

简体中文 | [English](README.md)

Pi 的扩展与 CLI。按需安装。Pi 的 Git 安装只读仓库根目录，不能指定子包，请从 npm 安装发布版。

## 安装

```sh
pi install npm:pi-todo-lite
pi list
```

重启 Pi，让它把接下来三件事列入待办。安装其他扩展时，把 `pi-todo-lite` 换成表中的包名。

## 按任务选包

先读目标包 README 的操作和权限说明。改代码时从表中入口追踪，先跑单包检查。不要用默认测试的结果代替真机验证。

<!-- generated:docs -->
| 包 | 运行方式 | 任务 | 入口 |
|---|---|---|---|
| [agy2pi](packages/agy2pi/README.zh-CN.md) | CLI | 独立 CLI：把 Antigravity CLI 的任务派给跑在 herdr pane 里的 pi 子代理。 | [src/bin.ts](packages/agy2pi/src/bin.ts) |
| [pi-ask-question-lite](packages/pi-ask-question-lite/README.zh-CN.md) | Pi | 模型一次问 1–4 个问题，你用按键作答；按 Esc 中止本轮，模型拿不到答案。 | [src/index.ts](packages/pi-ask-question-lite/src/index.ts) |
| [pi-browser-use-lite](packages/pi-browser-use-lite/README.zh-CN.md) | Pi | 用一个 `browser` 工具驱动本机 Chromium 浏览器。打开页面、操作和读取结果可以一次完成。 | [src/index.ts](packages/pi-browser-use-lite/src/index.ts) |
| [pi-demand-compact](packages/pi-demand-compact/README.zh-CN.md) | Pi | Pi 扩展：把大工具输入输出与冷会话历史落盘为本地按需文件，让长会话保持轻量且可回读。 | [src/index.ts](packages/pi-demand-compact/src/index.ts) |
| [pi-herdr-subagents-lite](packages/pi-herdr-subagents-lite/README.zh-CN.md) | Pi | 每个子代理是一个独立 pi 进程，跑在自己的 herdr 标签页里；结果稍后作为消息回来。 | [src/index.ts](packages/pi-herdr-subagents-lite/src/index.ts) |
| [pi-todo-lite](packages/pi-todo-lite/README.zh-CN.md) | Pi | 模型在角落浮窗里维护一张有序任务表，不占对话行数。 | [src/index.ts](packages/pi-todo-lite/src/index.ts) |
| [pi-web-search-lite](packages/pi-web-search-lite/README.zh-CN.md) | Pi | 两个工具：`web_search` 找页面，`web_fetch` 取页面正文。 | [src/index.ts](packages/pi-web-search-lite/src/index.ts) |
<!-- /generated:docs -->

## 开发

使用 Node.js ≥ 22.19 和 [package.json](package.json) 指定的 pnpm 版本。

```sh
pnpm install --frozen-lockfile
pnpm -C packages/pi-todo-lite check  # 单包检查
pnpm check                           # 全仓 lint、依赖图、文档、类型和测试
```

模块边界和文档维护见[仓库约定](docs/ARCHITECTURE.md)。各包 README 说明用法与配置。

### 真实模型测试

`pnpm test:e2e` 串行运行 [package.json](package.json) 选中的套件。它会向模型服务商发送提示和工具结果，消耗额度。`pnpm check` 和 [CI](.github/workflows/ci.yml) 不运行这些套件。

- 先登录 Pi 并选择默认模型。可用 `PI_E2E_MODEL=provider/model` 临时指定模型。缺少凭据会报错。
- 网页搜索还需要配置搜索服务并连接外网。herdr 需要安装 `herdr` 和 `pi`，且 Pi 的 `auth.json` 中有选定服务商的凭据。
- 单包示例：`pnpm -C packages/pi-todo-lite test:e2e`。浏览器单独运行，见 [Vivaldi 手动测试](packages/pi-browser-use-lite/README.zh-CN.md#手动测试)。
- Compact 决策对照：先用 `pnpm -C packages/pi-demand-compact exec vitest run test/boundary/decision.test.ts` 离线检查合成记录。另行设置 `PI_E2E_DECISION=ondemand` 或 `inline` 后运行 `pnpm -C packages/pi-demand-compact test:e2e decision`。每组 4 个独立会话，使用相同的只读记录。仅 `inline` 在提问时附上记录。比较决策、读取次数与用量，不评估模型生成摘要的质量。
- Compact 的续写测试会运行模型生成的脚本。使用支持 `--allow-net` 的 Node，在隔离环境运行。设置 `PI_E2E_CACHE=1` 并执行 `pnpm -C packages/pi-demand-compact test:e2e cache`，单独对比预热前后的缓存读数。
- `pnpm -C packages/pi-web-search-lite test:integration` 不用模型，直接检查网络和搜索服务。缺少密钥的服务会跳过。

## 发布

更新目标包的版本和 CHANGELOG。运行 `pnpm changelog:trim` 清理已入 Git 的旧记录，运行 `pnpm docs:sync` 同步索引，再跑 `pnpm check`。发布条件和打包步骤以 [Publish](.github/workflows/npm-publish.yml) 为准。发布后核对工作流和 npm 版本。

## 许可证

MIT。见各包的 LICENSE。
