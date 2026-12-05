# pi-ask-question-lite

[English](README.md) | 简体中文

![pi-ask-question-lite：ask 正在问第 1 题（共 2 题），三个选项加 Custom，右边是所选选项的预览，底部一行是按键提示](https://raw.githubusercontent.com/setwhite/pi-extensions/main/packages/pi-ask-question-lite/assets/cover.png)

默认情况下模型问 1–4 题，每题 2–6 个选项，用户一次按键就给结论。Esc 整次中止本轮，模型不会再来一句，也拿不到半成品答案。本包没有运行时依赖。

## 功能

- 单选：`Enter` 选中当前项，数字键直接选第 N 项；随后自动跳到下一道未答题。
- 多选：`Enter` 勾选/取消当前项，数字键勾选/取消第 N 项。走到 `→ Confirm` 按 `Enter` 收题。
- 每题都有 `+ Custom…` 自由输入行。`Shift+Enter` 换行，`Enter` 提交。
- 焦点行用 `›` 标。底部提示行只列当前模式真能用的键，`ui.showHints: false` 关掉这一行。
- `e` 在当前选项上就地写补充说明。单选只为选中项保留一条；多选每个选项各记一条，取消勾选就一起清掉。
- `Ctrl+Enter` 提交已答的题，其余标成 skipped。
- `Esc` 中止。本轮立刻结束，模型拿不到任何答案。
- Tab 栏用 `title`（缺省 `Q1`、`Q2`…）当标签并高亮当前题；完整 `question` 始终在下方按宽折行显示。
- `Ctrl+]` 把面板折叠成一行进度，再按一次展开；焦点、答案与草稿都保留。改 `keys.collapse` 换键，设 `off` 关闭。
- 选项可以带 Markdown 的 `preview`。宽终端显示在选项右侧，窄终端堆叠在下方。
- 聊天记录里调用行是 `Ask <title1 · title2>`。每题一行 `✓ <title>: <answer>`，补充说明写成 `<label> (note: …)`；没答的题 dim 标 `skipped`。按 `Ctrl+O` 展开成完整题干加逐条选项。
- 对话框占编辑器槽位，不盖对话区。高度上限由 `ui.maxHeightRatio` 决定。

## 安装

```bash
pi install npm:pi-ask-question-lite              # npm
pi install /path/to/pi-ask-question-lite         # 本地检出
pi -e /path/to/pi-ask-question-lite/src/index.ts # 只对本次进程生效
```

需要 Node `>= 22.19`，并且要在交互式 TUI 里跑。非 TUI 下 `ask` 抛错，并告诉模型不要重试。

升级用 `pi update --extensions`，卸载用 `pi remove <source>`。

## 使用

模型调用工具，你在对话框里作答。

### 工具

`ask`

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `questions` | array | 是 | 1 到 `limits.maxQuestions` 题（默认 4）。 |
| `questions[].title` | string | 否 | 题目 tab 的短标签。缺省用 `Q1`、`Q2`… |
| `questions[].question` | string | 是 | 题干。去掉首尾空白后不能为空。 |
| `questions[].multiple` | boolean | 否 | 允许多选。默认 `false`。 |
| `questions[].options` | array | 是 | 2 到 `limits.maxOptions` 个选项（默认 6）。 |
| `questions[].options[].label` | string | 是 | 选项名。去掉首尾空白后不能为空。 |
| `questions[].options[].detail` | string | 否 | 选项名下方一行补充。 |
| `questions[].options[].preview` | string | 否 | 显示在选项旁的 Markdown。 |

任意层级出现类型错或未知键，整次调用都被拒绝。选项超过 9 个仍能显示，但只有 1–9 有数字热键。

### 快捷键

| 键 | 作用 |
| --- | --- |
| `↑` / `↓` | 在选项、`+ Custom…` 与（多选）`→ Confirm` 之间移动 |
| `Tab` / `Shift+Tab` / `←` / `→` | 切题 |
| `1`–`9` | 选第 N 个选项（多选时切换勾选） |
| `Enter` | 单选：选中并推进；多选：勾选/取消，或在 `→ Confirm` 上收题 |
| `e` | 给当前选项写补充说明（`keys.annotate`） |
| `Ctrl+Enter` | 提前提交（`keys.submitEarly`） |
| `Ctrl+]` | 折叠 / 展开面板（`keys.collapse`） |
| `Esc` | 中止本轮，或退出当前编辑 |

## 配置

只有一个全局文件：`<agent-dir>/pi-ask-question-lite/config.json`。`<agent-dir>` 默认 `~/.pi/agent`，跟随 `PI_CODING_AGENT_DIR`。扩展只读这个文件，不写。文件不存在时全部取默认值。

修改配置后执行 `/reload` 或重启 pi 生效。

```jsonc
{
  "tools": { "ask": { "name": "ask" } },             // 工具名
  "limits": {
    "maxQuestions": 4,                               // 每次最多几题（整数 >= 1）
    "maxOptions": 6                                  // 每题最多几个选项（整数 >= 2）
  },
  "ui": {
    "maxHeightRatio": 0.45,                          // 对话框高度占比，夹到 0.2–0.8
    "bell": true,                                    // 弹窗挂载时响一次
    "showHints": true,                               // 是否画底部快捷键行
    "preview": { "minSideBySideWidth": 100 }         // 窄于此宽度时预览改为堆叠（整数 >= 20）
  },
  "keys": {
    "annotate": "e",                                 // 在当前选项上写补充说明
    "submitEarly": "ctrl+enter",                     // 提交已答的题，其余跳过
    "collapse": "ctrl+]"                             // 折叠成一行；"off" 关闭
  },
  "guidance": {                                      // 模型看到的文案；`tool-name` 换成工具名
    "description": "Ask structured questions when user intent or trade-offs are unclear.",
    "promptSnippet": "",                             // 工具清单那一行；空串 = 不出现
    "promptGuidelines": [
      "tool-name: Check code, docs, or tools first; only ask when user intent or trade-offs are unclear.",
      "tool-name: Ask only independent questions together; defer follow-ups that depend on earlier answers.",
      "tool-name: Put the recommended option first, keep `label` short, and explain trade-offs in `detail`.",
      "tool-name: Put concrete examples, code, or layouts in `preview` when options differ in behavior.",
      "tool-name: Set `multiple: true` only when choices are not mutually exclusive."
    ]
  }
}
```

`tools.ask.name` 须匹配 `^[A-Za-z][A-Za-z0-9_]*$`。两个 limits 键只收整数。`ui.maxHeightRatio` 超出 0.2–0.8 时夹到边界，不报错。

`guidance.promptSnippet` 为空串时不注册工具清单那一行。`guidance.description` 与每条 guideline 里的 `tool-name` 都会换成工具名。

只有 `keys.collapse` 另收 `off`。严格按键是修饰键按 `ctrl+shift+alt+super` 顺序，后面接单个字母、数字、符号或特殊键名。对话框已占用的键一律保留：方向键、`Tab`、`Shift+Tab`、`Enter`、`Esc`、`Space`、`1`–`9`，含老终端别名 `ctrl+m`、`ctrl+j`、`ctrl+i`、`ctrl+[`、`ctrl+h`。两个键也不能重复。

报错时消息带绝对路径，每个错误一行 `字段路径: 原因`。下列情况抛出：JSON 损坏、键名未知、类型错、整数低于下限、工具名不符合规则、按键格式非法、占用对话框已用的键、键位冲突。

`keys.submitEarly` 默认 `ctrl+enter`，只有 Kitty 协议的终端能区分。老终端发裸 `\r`，这个键等同 `Enter`。介意就换一个。

## 文档

| 文档 | 内容 |
| --- | --- |
| [ARCHITECTURE](docs/ARCHITECTURE.md) | 模块、依赖规则、测试边界 |
| [GLOSSARY](docs/GLOSSARY.md) | 每个词指什么 |
| [Decisions](docs/decisions/README.md) | 一条决策一份文件 |
| [Spec](docs/specs/0001-pi-ask-question-lite.md) | 契约、验收标准、不做的 |
| [Research](docs/research/) | Esc 中止与按键识别背后的宿主机实测 |
| [Audit](docs/audit/) | 一次一份验收记录 |
| [Todos](docs/todos/) | 实施清单 |
| [CHANGELOG.md](CHANGELOG.md) | 发布记录 |

## 许可证

MIT，见 [LICENSE](LICENSE)。
