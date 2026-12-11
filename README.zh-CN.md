# pi-extensions

[English](README.md) | 简体中文

六个独立发布的包：五个 pi 扩展，一个独立 CLI。按需安装，扩展之间互不依赖。

## 包

| 包 | 做什么 | 额外要求 |
|---|---|---|
| [pi-web-search-lite](packages/pi-web-search-lite/README.zh-CN.md) | `web_search` 加 `web_fetch`，搜索源与抓取链可配 | 一个搜索源的 key |
| [pi-todo-lite](packages/pi-todo-lite/README.zh-CN.md) | 角落浮窗里一张有序任务表，不占对话行数 | 无 |
| [pi-herdr-subagents-lite](packages/pi-herdr-subagents-lite/README.zh-CN.md) | 在 herdr pane 里跑 pi 子代理，结果稍后作为消息回来 | herdr，父会话跑在 herdr pane 里 |
| [pi-browser-use-lite](packages/pi-browser-use-lite/README.zh-CN.md) | 五个 `chrome_*` 工具，经本地桥驱动你已登录的真实浏览器 | Chromium 系浏览器，手动加载包内扩展 |
| [pi-ask-question-lite](packages/pi-ask-question-lite/README.zh-CN.md) | `ask` 一次问 1–4 题：单选、多选、就地补充。Esc 中止本轮 | 无 |
| [agy2pi](packages/agy2pi/README.zh-CN.md) | 独立 CLI：把 Antigravity CLI 的任务派给跑在 herdr pane 里的 pi 子代理。不是 pi 扩展 | herdr，本机 pi 已安装 `pi-herdr-subagents-lite` |

## 安装

```sh
pi install npm:<包名>                    # 包名见上表
pi install ./packages/pi-todo-lite       # 从工作区安装，不经过 npm
npm i -g agy2pi && agy2pi install-plugin # CLI，它不是 pi 包
```

注意：

- `pi-herdr-subagents-lite` 不能加 `-l`。`-l` 只写项目设置，在别处启动的子进程就不会加载本包。
- `pi-browser-use-lite` 的 Chrome 扩展要手动安装一次：跑 `/chrome status`，在 `chrome://extensions` 里加载它打印的目录，再对每个要用工具的会话执行 `/chrome authorize on`。
- `agy2pi` 全局安装，不往 pi 里注册任何东西。本机 pi 未安装 `pi-herdr-subagents-lite` 时，它的子代理写不出结算。
- pi 的 git 安装只认仓库根，指不到子目录。所以发布版只能从 npm 安装。

升级扩展用 `pi update --extensions`，卸载用 `pi remove <source>`。

## 开发

### 环境

需要 Node `>= 22.19` 与 pnpm。根 `package.json` 的 `packageManager` 固定 pnpm 版本。

```sh
pnpm install # 在仓库根安装一次，六个包共用 pnpm-lock.yaml
```

### 全仓检查

五项检查都在仓库根跑。

```sh
pnpm check         # 下面五项按顺序运行
pnpm lint          # biome 查格式与 lint，warning 也算失败
pnpm check:imports # 按各包 scripts/import-graph.mjs 校验依赖方向与模块出口
pnpm check:docs    # 查链接、模块页与智能体文档间的重复段落
pnpm typecheck     # 各包 tsc --noEmit
pnpm test          # vitest 跑测试，全程不访问网络
```

格式与 lint 可自动修正：

```sh
pnpm -r --no-bail lint:fix
```

### 单包与 E2E

只改一个包时，优先在那个包里跑它自己的四项检查：

```sh
pnpm -C packages/<pkg> check # 该包的 lint、imports、typecheck 与测试
```

只有改根配置（`package.json`、`biome.json`、`tsconfig`）、共享脚本（`scripts/`、`.githooks/`）或 `pnpm-lock.yaml` 时，才回根跑 `pnpm check`。

```sh
pnpm -C packages/pi-todo-lite test                 # 只跑单包测试
pnpm -C packages/pi-web-search-lite test:e2e       # 真实网络，需要 provider key
pnpm -C packages/pi-herdr-subagents-lite test:e2e  # 自起隔离 herdr session，需要 herdr、pi 与 auth
pnpm -C packages/pi-browser-use-lite test:e2e      # 已打开的浏览器 + 已安装的扩展
```

E2E 不进 `pnpm check`，也不进 CI。web-search 的 e2e 需要 provider key 和外网。herdr 的 e2e 自起隔离的命名 session 与临时 agent 目录，只覆盖三条真实链路：pane 中途被关、提问往返、运行中转向；缺 herdr、pi 或 auth.json 时整组跳过。browser-use 的 e2e 不启动浏览器，只连接一个已经打开并手动加载扩展的浏览器。

```sh
export PI_E2E_MODEL=<model> # e2e 换模型
export PI_E2E_KEEP=1        # 保留 e2e 临时目录
```

### 钩子与 CI

```sh
git config core.hooksPath .githooks # 启用提交钩子
```

pre-commit 只跑四项静态检查（`pnpm lint`、`pnpm check:imports`、`pnpm check:docs`、`pnpm typecheck`），不跑测试。提交前想连测试一起过，先跑 `pnpm -C packages/<pkg> check`。

CI 在 Linux（Node 22 与 24）与 Windows（Node 22）上跑完整五项检查，见 [ci.yml](.github/workflows/ci.yml)。

## 发布

六个包各自独立发布。修改 `packages/<pkg>/package.json` 的 `version`，然后推 main：[npm-publish.yml](.github/workflows/npm-publish.yml) 运行六个包的矩阵，逐个包查询 registry，只发布缺少的版本。

- `agy2pi` 只发布 `dist/` 与 `plugins/`，所以它的 `prepack` 用 esbuild 打包 `src/bin.ts`，整个 CLI 打进 `dist/bin.js`。另外五个包直接发布 `src/` 的 TypeScript。
- 每个包发布前都用真实 tarball 核对 `package.json` 的 `files` 条目。少写一个目录会让发布任务失败，而不是等用户安装后才出错。
- 发布走 npm 可信发布（OIDC）。全新包的第一次发布仍要手动 `npm publish`。

## 文档

每个包的 `docs/` 跟代码同仓，不进 npm 包，只在 GitHub 读。

| 包 | ARCHITECTURE | GLOSSARY | modules | decisions | specs | research | audit | todos |
|---|---|---|---|---|---|---|---|---|
| `agy2pi` | ✓ | ✓ | ✓ | — | — | — | — | — |
| `pi-web-search-lite` | ✓ | ✓ | ✓ | ✓ | — | — | — | — |
| `pi-todo-lite` | ✓ | ✓ | — | ✓ | ✓ | ✓ | — | — |
| `pi-herdr-subagents-lite` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — | — |
| `pi-browser-use-lite` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — | — |
| `pi-ask-question-lite` | ✓ | ✓ | — | ✓ | ✓ | ✓ | ✓ | ✓ |

| 位置 | 写什么 |
|---|---|
| `docs/ARCHITECTURE.md` | 模块、依赖方向、不变量与测试点 |
| `docs/GLOSSARY.md` | 术语的唯一命名来源 |
| `docs/modules/` | 代码读不出的内容 |
| `docs/decisions/` | 一条决策一份文件 |
| `docs/specs/` | 对外契约 |
| `docs/research/` | 外部实测记录 |
| `docs/audit/` | 验收记录，一次一份 |
| `docs/todos/` | 实施清单 |

仓库级决策在 [docs/decisions/](docs/decisions/)：为什么把包合成一个仓库。

约定：每个包都有中英两版 README。`docs/` 用中文。模型可见文案用英文。决策一条一文件，正文引用写 `DEC-0001`；每个 `decisions/` 目录自带 `README.md` 索引。

## 许可证

MIT。每个包目录下各有自己的 LICENSE。
