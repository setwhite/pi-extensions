# pi-ask-question-lite

模型一次问 1–4 个问题，你用按键作答；按 Esc 中止本轮，模型拿不到答案。

[English](README.md) | 简体中文

![pi-ask-question-lite：一次 ask 调用问到第 1 题共 2 题，三个选项加 Custom，右侧预览，底部一行键位提示](https://raw.githubusercontent.com/setwhite/pi-extensions/main/packages/pi-ask-question-lite/assets/cover.png)

## 目录

- [安装](#安装)
- [快速开始](#快速开始)
- [为什么](#为什么)
- [功能](#功能)
- [使用](#使用)
- [配置](#配置)
- [文档](#文档)
- [许可证](#许可证)

## 安装

```bash
pi install npm:pi-ask-question-lite                    # npm
pi install ./packages/pi-ask-question-lite             # 从工作区安装
pi -e ./packages/pi-ask-question-lite/src/index.ts     # 只在本进程加载
```

需要 Node `>= 22.19` 与交互式 TUI。不在 TUI 里时 `ask` 抛错，并告诉模型不要重试。

升级用 `pi update --extensions`，卸载用 `pi remove <source>`。

用 `pi list` 确认装上：

```text
User packages:
  npm:pi-ask-question-lite
    <agent-dir>/npm/node_modules/pi-ask-question-lite
```

## 快速开始

对模型说：

```text
Ask me which test runner to use, and which CI provider.
```

对话框占编辑区，不占对话：

```text
Test runner | CI provider
Which test runner should the new package use?

› 1. vitest      Runs the existing suites unchanged
  2. node:test   No dependency, slower to set up
  3. + Custom…

↑↓ move · Tab switch · Enter pick · e note · Ctrl+] fold · Esc abort
```

第一题按 `Enter` 或 `1`，再答第二题。对话里每题一行：

```text
Ask Test runner · CI provider
✓ Test runner: vitest
✓ CI provider: GitHub Actions
```

改按 `Esc`，本轮立刻结束：模型拿不到答案，也没有第二次回复。

## 为什么

- 问题混在正文里容易被顺手带过，答案也不好解析回来。
- 模型已经给出三个选项时，让人手打一长串太慢。
- 中止不了的对话框会让模型干等一个你不想给的答案。

## 功能

一次 `ask` 调用按这个顺序走：

```mermaid
flowchart TD
  A["ask(questions)"] --> B["校验 1 到 limits.maxQuestions 题，<br/>每题 1 到 limits.maxOptions 个选项"]
  B --> C["对话框占编辑区，<br/>高度受 ui.maxHeightRatio 限制"]
  C --> D["直接作答：<br/>1–9 选中或切换，Enter 前进，<br/>e 加备注，+ Custom… 自由输入"]
  D -->|Ctrl+]| E["折成一行；<br/>焦点、答案与草稿都留着"]
  E --> D
  D --> F{"出口"}
  F -->|Ctrl+Enter| G["提交已答的题，<br/>其余记为跳过"]
  F -->|Esc| H["中止本轮：<br/>没有答案，也没有第二次回复"]
  G --> I["对话：每题一行结果；<br/>Ctrl+O 展开完整结果"]
```

1. **调用打开一个对话框。** 模型一次最多问 `limits.maxQuestions` 题（默认 4 题），每题 1 到 `limits.maxOptions` 个选项（默认 6 个）。对话框占编辑区、不占对话行数，高度受 `ui.maxHeightRatio` 限制。
2. **在面板里直接作答。** 单选与多选并存：数字键 `1`–`9` 选中或在多选里切换，`Enter` 选中并前进（多选里切换，停在 Confirm 上结束），`Tab` 与方向键切题。每题都带 `+ Custom…` 自由输入行，按 `e` 给当前选项加备注。
3. **选项可带 Markdown 预览。** 终端宽度达到 `ui.preview.minSideBySideWidth` 时预览与选项并排，窄终端堆在下面。
4. **折叠不丢状态。** `Ctrl+]` 把面板折成一行，焦点、答案与草稿都留着，再按恢复。`Ctrl+Enter` 提交已答的题，其余记为跳过。
5. **两个出口。** `Esc` 中止整轮，模型既拿不到答案也不会收到第二次回复；否则对话里每题一行结果，调用本身只占一行，`Ctrl+O` 展开完整结果。
6. **非 TUI 直接拒绝。** 不在交互式 TUI 里时 `ask` 抛错，并告诉模型不要重试。

## 使用

模型调用工具，你在对话框里作答。

### 工具

`ask`

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `questions` | array | 是 | 1 到 `limits.maxQuestions` 题（默认 4）。 |
| `questions[].tabLabel` | string | 否 | 标签名。默认 `Q1`、`Q2`… |
| `questions[].question` | string | 是 | 题干，去空白后非空。 |
| `questions[].multiSelect` | boolean | 否 | 默认 `false`。 |
| `questions[].options` | array | 是 | 1 到 `limits.maxOptions` 个选项（默认 6）。 |
| `questions[].options[].label` | string | 是 | 去空白后非空。 |
| `questions[].options[].reason` | string | 否 | 为什么选它。标签本身说清了就省掉。 |
| `questions[].options[].preview` | string | 否 | Markdown。 |

任一层出现类型不符或未知键，整次调用被拒。超过 9 个选项照样渲染，但只有 1–9 有数字快捷键。

模型支持严格工具 schema 时，provider 在生成阶段就把参数约束到这份 schema，坏调用到不了。其他模型退回普通工具调用。

### 快捷键

| 键 | 动作 |
| --- | --- |
| `↑` / `↓` | 在选项、`+ Custom…` 与（多选时）`→ Confirm` 之间移动 |
| `Tab` / `Shift+Tab` / `←` / `→` | 切换题目 |
| `1`–`9` | 选中该选项（多选时切换） |
| `Enter` | 单选：选中并进入下一题。多选：切换该选项，或在 `→ Confirm` 上收尾 |
| `e` | 给当前选项加备注（`keys.annotate`） |
| `Ctrl+Enter` | 提前提交（`keys.submitEarly`） |
| `Ctrl+]` | 折叠或展开面板（`keys.collapse`） |
| `Esc` | 中止本轮，或退出当前编辑框 |

## 配置

一个全局文件：`<agent-dir>/pi-ask-question-lite/config.json`。`<agent-dir>` 默认 `~/.pi/agent`，跟随 `PI_CODING_AGENT_DIR`。扩展只读不写。文件不存在时全部用默认值。

改完跑 `/reload` 或重启 pi。

```jsonc
{
  "tools": { "ask": { "name": "ask" } },             // tool name
  "limits": {
    "maxQuestions": 4,                               // max questions per call (integer >= 1)
    "maxOptions": 6                                  // max options per question (integer >= 2)
  },
  "ui": {
    "maxHeightRatio": 0.45,                          // dialog height share, clamped to 0.2–0.8
    "bell": true,                                    // ring once when the dialog appears
    "showHints": true,                               // draw the bottom key hint line
    "preview": { "minSideBySideWidth": 100 }         // below this width the preview stacks (integer >= 20)
  },
  "keys": {
    "annotate": "e",                                 // note editor on the focused option
    "submitEarly": "ctrl+enter",                     // submit answered, skip the rest
    "collapse": "ctrl+]"                             // collapse to one line; "off" disables
  },
  "guidance": {                                      // what the model sees; `tool-name` becomes the tool name
    "description": "Show a question form in the interactive terminal.",
    "promptSnippet": "",                             // tool-list line; empty = omitted
    "promptGuidelines": [
      "tool-name: Check code, docs, or tools first. Ask only when intent or trade-offs are unclear.",
      "tool-name: Ask independent questions together. Defer follow-ups.",
      "tool-name: Put the recommended option first.",
      "tool-name: Use `preview` when options differ in behavior."
    ]
  }
}
```

`tools.ask.name` 必须匹配 `^[A-Za-z][A-Za-z0-9_]*$`。两个上限只收整数。`ui.maxHeightRatio` 越界夹到 0.2–0.8，不抛错。

`guidance.promptSnippet` 为空就不注册工具表那一行。`guidance.description` 与每条指引里的 `tool-name` 会替换成工具名。

只有 `keys.collapse` 收 `off`。一个键是按 `ctrl+shift+alt+super` 顺序的修饰键，加一个字母、数字、符号或特殊键名。这些键被占用：方向键、`Tab`、`Shift+Tab`、`Enter`、`Esc`、`Space`、`1`–`9`，以及老终端别名 `ctrl+m`、`ctrl+j`、`ctrl+i`、`ctrl+[`、`ctrl+h`。任意两个键不能重复。

报错带绝对路径，每个毛病一行 `path: reason`。这些情况会抛：JSON 非法、未知键、类型不符、整数低于下限、工具名不合模式、键名格式错误、键与对话框已用的键冲突、键与另一个键重复。

`keys.submitEarly` 默认 `ctrl+enter`，只有支持 Kitty 协议的终端报得出这个键。老终端发的是普通 `\r`，于是它等同 `Enter`。介意就换一个键。

## 文档

| 文档 | 内容 |
| --- | --- |
| [ARCHITECTURE](docs/ARCHITECTURE.md) | 模块、依赖方向、不变量与测试点 |
| [GLOSSARY](docs/GLOSSARY.md) | 术语含义 |
| [Modules](docs/modules/) | 代码读不出的内容 |
| [Decisions](docs/decisions/README.md) | 一条决策一份文件 |
| [Spec](docs/specs/0001-pi-ask-question-lite.md) | 契约、验收标准与不做的 |
| [Research](docs/research/) | Esc 中止与按键识别的宿主实测 |
| [Audit](docs/audit/) | 验收记录，一次一份 |
| [Todos](docs/todos/) | 实施清单 |
| [CHANGELOG.md](CHANGELOG.md) | 发布记录 |

## 许可证

MIT，见 [LICENSE](LICENSE)。
