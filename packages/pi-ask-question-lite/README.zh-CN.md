# pi-ask-question-lite

模型一次问 1–4 个问题，你用按键作答；按 Esc 中止本轮，模型拿不到答案。

[English](README.md) | 简体中文

<!-- generated:docs -->
[安装](#安装) · [快速开始](#快速开始) · [使用](#使用) · [配置](#配置) · [安全边界与限制](#安全边界与限制) · [排错](#排错) · [文档](#文档) · [开发](#开发)

源码: [src/index.ts](src/index.ts) · [测试](test/) · [E2E](test/e2e/) · `pnpm -C packages/pi-ask-question-lite check`
<!-- /generated:docs -->

![pi-ask-question-lite：一次 ask 调用问到第 1 题共 2 题，三个选项加 Custom，右侧预览，底部一行键位提示](https://raw.githubusercontent.com/setwhite/pi-extensions/main/packages/pi-ask-question-lite/assets/cover.png)

## 安装

```bash
pi install npm:pi-ask-question-lite                    # npm
pi install ./packages/pi-ask-question-lite             # 从工作区安装
pi -e ./packages/pi-ask-question-lite/src/index.ts     # 只在本进程加载
```

需要 Node `>= 22.19` 与交互式 TUI。升级用 `pi update --extensions`，卸载用 `pi remove <source>`，用 `pi list` 确认安装。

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

## 使用

### 工具

`ask`

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `questions` | array | 是 | 1 到 `limits.maxQuestions` 题（默认 4）。 |
| `questions[].tabLabel` | string | 否 | 标签名。默认 `Q1`、`Q2`… |
| `questions[].question` | string | 是 | 题干，去空白后非空。 |
| `questions[].multiSelect` | boolean | 否 | 默认 `false`。 |
| `questions[].options` | array | 是 | 1 到 `limits.maxOptions` 个选项（默认 6）。 |
| `questions[].options[].label` | string | 是 | 去空白后非空，且同一题内不重复。 |
| `questions[].options[].reason` | string | 否 | 为什么选它。标签本身说清了就省掉。 |
| `questions[].options[].preview` | string | 否 | 在选项旁或下方显示的 Markdown。 |

类型不符、未知键、去空白后为空的标签或重复标签都会让整次调用被拒。超过 9 个选项照样渲染，但只有 1–9 有数字快捷键。

工具声明会让支持严格 JSON schema 的 provider 在生成阶段约束参数；其他模型退回普通工具调用。

带 Markdown 预览的选项在宽终端并排显示（`ui.preview.minSideBySideWidth`），窄终端堆在选项下面。`Ctrl+]` 把面板折成一行，焦点、答案与草稿都保留。`Ctrl+Enter` 提交已答的题，其余记为跳过。

### 快捷键

| 键 | 动作 |
| --- | --- |
| `↑` / `↓` | 在选项、`+ Custom…` 与（多选时）`→ Confirm` 之间移动 |
| `Tab` / `Shift+Tab` / `←` / `→` | 切换题目。回到已答的题时停在答案上，多选题停在确认行。 |
| `1`–`9` | 选中该选项（多选时切换） |
| `Enter` | 单选：选中并进入下一题。多选：切换该选项，或在 `→ Confirm` 上收尾 |
| `e` | 给当前选项加备注（`keys.annotate`） |
| `Ctrl+Enter` | 提前提交（`keys.submitEarly`） |
| `Ctrl+]` | 折叠或展开面板（`keys.collapse`） |
| `Esc` | 中止本轮，或退出当前编辑框 |

## 配置

一个全局只读文件：`<agent-dir>/pi-ask-question-lite/config.json`。`<agent-dir>` 默认 `~/.pi/agent`，跟随 `PI_CODING_AGENT_DIR`。文件不存在时全部用默认值。改完跑 `/reload` 或重启 pi。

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

`tools.ask.name` 必须匹配 `^[A-Za-z][A-Za-z0-9_]*$`。两个上限只收整数。`ui.maxHeightRatio` 越界夹到 0.2–0.8，不抛错。`guidance.promptSnippet` 为空就不注册工具表那一行；`guidance.description` 与每条指引里的 `tool-name` 会替换成工具名。

只有 `keys.collapse` 收 `off`。一个键是按 `ctrl+shift+alt+super` 顺序的修饰键，加一个字母、数字、符号或特殊键名。这些键被占用：方向键、`Tab`、`Shift+Tab`、`Enter`、`Esc`、`Space`、`1`–`9`，以及老终端别名 `ctrl+m`、`ctrl+j`、`ctrl+i`、`ctrl+[`、`ctrl+h`。任意两个键不能重复。

报错带绝对路径，每个毛病一行 `path: reason`。这些情况会抛：JSON 非法、未知键、类型不符、整数低于下限、工具名不合模式、键名格式错误、键与对话框已用的键冲突、键与另一个键重复。

## 安全边界与限制

- 工具只在交互式 TUI 里可用。其他模式下会话开始时就撤下工具，模型改用文字提问；没有 RPC、文件或其他回退答题通道。
- `Esc` 中止整轮并丢弃半成品答案。只有 `Ctrl+Enter` 与多选的 `→ Confirm` 行能部分提交。
- 扩展只读配置文件，不写回。答案不落盘，只通过工具结果返回。

## 排错

- **启动时报配置错误：** 按列出的 `path: reason` 修改，或删掉文件使用默认值，然后重新加载会话。
- **模型没有弹出对话框，直接用文字提问：** 当前不在 TUI。换到交互式 pi 会话。
- **`Ctrl+Enter` 表现同 `Enter`：** 终端不上报 Kitty 键序列。把 `keys.submitEarly` 改成终端支持的键。
- **自定义键被拒：** 对照修饰键顺序、保留键，以及三个可配键之间的重复。
- **没有出现预览：** 当前选项没有 `preview`，或终端太窄；有预览时会堆叠在选项下方。

## 文档

| 文档 | 内容 |
|---|---|
| [ARCHITECTURE](docs/ARCHITECTURE.md) | 模块、不变量与维护约束 |
| [CHANGELOG](CHANGELOG.md) | 发布记录 |

## 开发

测试命令与前置条件统一由[仓库根 README](../../README.zh-CN.md#开发)维护。

## 许可证

MIT，见 [LICENSE](LICENSE)。
