# pi-extensions

七个已发布的 pi 包放在一个仓库里：六个扩展，一个独立 CLI。

[English](README.md) | 简体中文

## 目录

- [安装](#安装)
- [快速开始](#快速开始)
- [为什么](#为什么)
- [功能](#功能)
- [使用](#使用)
- [配置](#配置)
- [文档](#文档)
- [开发](#开发)
- [发布](#发布)
- [许可证](#许可证)

## 安装

各包装各的，互不依赖。

```sh
pi install npm:<包名>                    # 下表任一包
pi install ./packages/pi-todo-lite       # 从工作区安装，不经过 npm
npm i -g agy2pi && agy2pi install-plugin # CLI，它不是 pi 包
```

用 `pi list` 确认装上：

```text
User packages:
  npm:pi-todo-lite
    <agent-dir>/npm/node_modules/pi-todo-lite
```

升级扩展用 `pi update --extensions`，卸载用 `pi remove <source>`。

## 快速开始

装一个包，当场用起来：

```sh
pi install npm:pi-todo-lite
```

让模型排个计划：

```text
Record three tasks with todo: write the README, run the tests, tag the release.
```

右上角出现任务表，`alt+t` 折成一行，对话行数不变。另外六个包同样起步，各自的 README 有各自的快速开始。

## 为什么

- 共用一套工具链的包，用一份 lockfile 和一套检查，不用把同样的配置抄七份。
- 包之间保持独立：没有包 import 另一个包，每个包各自发版。
- 包级文档与决策跟代码放在一起，改一个包不会拖上另外六个。

## 功能

- 六个 pi 扩展加一个独立 CLI，每个都能单独安装。
- 扩展之间零依赖；`agy2pi` 只在构建期把 `pi-herdr-subagents-lite` 当库用，运行时不依赖。
- 七个包共用一份 `pnpm-lock.yaml`，由 `packageManager` 固定版本。
- 仓库根五项检查：lint、依赖图、文档、typecheck、测试。
- 每个包都有中英两版 README，`docs/` 用中文，模型可见文案用英文。
- 每个包按 `packages/<pkg>/package.json` 的版本各自发布。

## 使用

| 包 | 做什么 | 额外要求 |
|---|---|---|
| [pi-web-search-lite](packages/pi-web-search-lite/README.zh-CN.md) | `web_search` 加 `web_fetch`，搜索源与抓取链可配 | 一个搜索源的 key |
| [pi-todo-lite](packages/pi-todo-lite/README.zh-CN.md) | 角落浮窗里一张有序任务表，不占对话行数 | 无 |
| [pi-herdr-subagents-lite](packages/pi-herdr-subagents-lite/README.zh-CN.md) | 在 herdr pane 里跑 pi 子代理，结果稍后作为消息回来 | herdr，父会话跑在 herdr pane 里 |
| [pi-browser-use-lite](packages/pi-browser-use-lite/README.zh-CN.md) | 用 `browser` 一次完成开页、操作和读取结果 | Chromium 系浏览器，手动加载包内扩展 |
| [pi-ask-question-lite](packages/pi-ask-question-lite/README.zh-CN.md) | `ask` 一次问 1–4 题：单选、多选、就地补充。Esc 中止本轮 | 无 |
| [pi-demand-compact](packages/pi-demand-compact/README.zh-CN.md) | 大工具输入输出与冷会话历史落盘为本地按需文件，到水位线时压缩并生成回读目录 | 无 |
| [agy2pi](packages/agy2pi/README.zh-CN.md) | 独立 CLI：把 Antigravity CLI 的任务派给跑在 herdr pane 里的 pi 子代理。不是 pi 扩展 | herdr，本机 pi 已安装 `pi-herdr-subagents-lite` |

注意：

- `pi-herdr-subagents-lite` 不能加 `-l`。`-l` 只写项目设置，在别处启动的子进程就不会加载本包。
- `pi-browser-use-lite` 的 Chrome 扩展要手动安装一次：跑 `/chrome status`，在 `chrome://extensions` 里加载它打印的目录，再对每个要用工具的会话执行 `/chrome authorize on`。
- `agy2pi` 全局安装，不往 pi 里注册任何东西。本机 pi 未安装 `pi-herdr-subagents-lite` 时，它的子代理写不出结算。
- pi 的 git 安装只认仓库根，指不到子目录。所以发布版只能从 npm 安装。

## 配置

每个扩展只读一个 JSON 文件，没有别的开关。`<agent-dir>` 取 `PI_CODING_AGENT_DIR`，未设时为 `~/.pi/agent`。文件不存在就全用默认值；未知键或类型不对会让会话启动失败，并列出全部坏字段。

| 包 | `<agent-dir>` 下的文件 |
|---|---|
| `pi-web-search-lite` | `pi-web-search-lite/config.json` |
| `pi-todo-lite` | `pi-todo/config.json` |
| `pi-herdr-subagents-lite` | `pi-herdr-subagents-lite/config.json` |
| `pi-browser-use-lite` | `pi-browser-use-lite/config.json` |
| `pi-ask-question-lite` | `pi-ask-question-lite/config.json` |
| `pi-demand-compact` | `pi-demand-compact/config.json` |

`agy2pi` 没有自己的文件，每次调用读 `pi-herdr-subagents-lite/config.json`。

各包 README 里有带全部默认值的完整示例。文件只在会话启动时读一次，不做监听，所以改动在下一个会话生效；`agy2pi` 则是下一条命令。运行状态也放在配置旁边：超大结果溢出到 `pi-web-search-lite/spill/`，运行目录在 `pi-herdr-subagents-lite/runs/`。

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
| `pi-demand-compact` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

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

## 开发

### 环境

需要 Node `>= 22.19` 与 pnpm。根 `package.json` 的 `packageManager` 固定 pnpm 版本。

```sh
pnpm install # 在仓库根安装一次，七个包共用 pnpm-lock.yaml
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
pnpm -C packages/pi-browser-use-lite test:smoke    # 固定浏览器动作，不调用模型
pnpm -C packages/pi-browser-use-lite test:e2e      # 真实模型额度 + 已运行的 Vivaldi 桥
pnpm -C packages/pi-demand-compact test:e2e       # 真机端到端测试，不访问网络
```

E2E 不进 `pnpm check`，也不进 CI。web-search 的 e2e 需要 provider key 和外网。herdr 的 e2e 自起隔离的命名 session 与临时 agent 目录，只覆盖三条真实链路：pane 中途被关、提问往返、运行中转向；缺 herdr、pi 或 auth.json 时整组跳过。[browser-use 的手动测试](packages/pi-browser-use-lite/README.zh-CN.md#手动测试)使用已打开的浏览器。只有 `test:e2e` 会把本地测试内容发送给模型供应商。demand-compact 的 e2e 在已安装的 pi 宿主上用假模型运行。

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

七个包各自独立发布。修改 `packages/<pkg>/package.json` 的 `version`，然后推 main：[npm-publish.yml](.github/workflows/npm-publish.yml) 运行七个包的矩阵，逐个包查询 registry，只发布缺少的版本。

- `agy2pi` 只发布 `dist/` 与 `plugins/`，所以它的 `prepack` 用 esbuild 打包 `src/bin.ts`，整个 CLI 打进 `dist/bin.js`。另外六个包直接发布 `src/` 的 TypeScript。
- 每个包发布前都用真实 tarball 核对 `package.json` 的 `files` 条目。少写一个目录会让发布任务失败，而不是等用户安装后才出错。
- 发布走 npm 可信发布（OIDC）。全新包的第一次发布仍要手动 `npm publish`。

## 许可证

MIT。每个包目录下各有自己的 LICENSE。
