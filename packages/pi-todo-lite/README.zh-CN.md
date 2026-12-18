# pi-todo-lite

模型在角落浮窗里维护一张有序任务表，不占对话行数。

[English](README.md) | 简体中文

> 作者提醒：强模型用这个会多出工具调用轮次。在意成本可以不装。

![pi-todo-lite：角落浮窗里的任务表，旁边是一次正在跑的工具调用](https://raw.githubusercontent.com/setwhite/pi-extensions/main/packages/pi-todo-lite/assets/cover.png)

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
pi install npm:pi-todo-lite                  # npm
pi install ./packages/pi-todo-lite           # 从工作区安装
pi -e ./packages/pi-todo-lite/src/index.ts   # 只在本进程加载
```

需要 Node `>= 22.19`。本包没有运行时依赖。升级用 `pi update --extensions`，卸载用 `pi remove <source>`。

用 `pi list` 确认装上：

```text
User packages:
  npm:pi-todo-lite
    <agent-dir>/npm/node_modules/pi-todo-lite
```

## 快速开始

在任意会话里提一句：

```text
Record three tasks with todo: write the README, run the tests, tag the release. Mark the second in progress.
```

调用之后，表格出现在右上角，对话行数不变：

```text
Todo 0/3 · 1 doing
[ ] Write the README
[-] Run the tests
[ ] Tag the release
```

按 `alt+t` 折成一行，再按一次展开。压缩、切分支或 `--continue` 之后表格照旧回来。

## 为什么

- 写进对话的计划会被后续消息顶走，几次工具调用后模型就找不到了。
- 写进文件计划要改一次读一次，还占两份上下文。
- 表格要能扛过压缩、切分支和 `--continue`，不能每次让模型重发。

## 功能

一次 `todo(tasks)` 调用按这个顺序走：

```mermaid
flowchart TD
  A["todo(tasks)"] --> B{"整表有效?"}
  B -->|否| B1["整次调用报错，旧表不动"]
  B -->|是| C["先落快照，再替换旧表"]
  C --> D{"ui.mode"}
  D -->|overlay（默认）| E["角落浮窗，永不抢焦点"]
  D -->|status| F["底栏一行"]
  E --> G["alt+t 折成一行；<br/>窄终端只留一行底栏"]
  F --> H["alt+t 展开全表"]
  C --> I["lifecycle.onFinish；<br/>压缩、切分支、--continue 后回放"]
```

1. **模型每次提交整张表。** 只有一个工具 `todo(tasks)`。类型错、未知键、坏任务或超限都会让整次调用失败，旧表保持原样；`tasks: []` 清空。
2. **有效调用替换旧表。** 先落快照，成功后才改内存里的表；恢复时最后一条有效快照获胜。
3. **按 `ui.mode` 渲染。** `overlay`（默认）把表放角落浮窗，永不抢键盘焦点；`status` 只往底栏写一行，按 `alt+t` 才展开全表。未完成任务先占可用行，其余空位按表序补给已完成项；超过 `ui.widget.maxLines` 的部分折成 `+N more`。
4. **浮窗在窄终端让位。** 终端窄于 `ui.overlay.minTerminalWidth` 时只留一行底栏。`alt+t` 把浮窗折成一行（表头加第一条进行中的任务），再按恢复，数据不动。
5. **完成后按 `lifecycle.onFinish` 处理。** `clear`（默认）等全部完成后的下一条消息清空；`model` 交给模型自己清；`keep` 留到命令或下一次调用。压缩、切分支与 `--continue` 后表自动回放。
6. **四个命令操作同一张表。** `/todos` 显示，`/todos clear` 清空，`/todos export` 导出 Markdown 清单且不覆盖已有文件，`/todos import <file>` 从清单替换空表。

## 使用

### 工具

`todo`

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `tasks` | array | 是 | 整张表，最多 `plan.maxTasks` 条（默认 20）。`[]` 清空。 |
| `tasks[].content` | string | 是 | 任务文本，一行，去空白后非空。 |
| `tasks[].status` | string | 是 | `pending`、`in_progress` 或 `completed`。 |

`content` 拒收控制字符、行分隔符与不可见（零宽）字符，最多 `plan.maxSubjectChars` 个字符（默认 120，按 code point 计）。`plan.requireSingleInProgress: true` 时每次调用只许一条 `in_progress`。

类型不符、未知键、超出条数、坏任务或不是对象的项，整次调用失败，表保持原样。

### 命令

| 命令 | 动作 |
| --- | --- |
| `/todos` | 以通知形式显示整张表。 |
| `/todos clear` | 清空表。 |
| `/todos export` | 把表按 Markdown 清单写进 `commands.export.dir`。 |
| `/todos import <file>` | 用 Markdown 清单替换整张表。要求表是空的。 |

`/todos export` 按 `commands.export.fileNamePattern` 命名，`{timestamp}` 展开为 `YYYYMMDD-HHmm`。重名时依次试 `stem-2.md`、`stem-3.md`…最多 100 个，再不行就报错。它从不覆盖已有文件。模式算出来的名字为空、为 `.`、`..` 或含路径分隔符时，导出失败。

`/todos import <file>` 只读 `- [ ]` 与 `- [x]` 行：`x` 记为 `completed`，其他标记记为 `pending`。其他行忽略。表必须为空，先跑 `/todos clear`。

`/todos` 会补全参数。开始敲 `clear`、`export` 或 `import` 时列表弹出，按 Tab 选中。`/todos import ` 之后列出会话目录下的文件与目录，目录以 `/` 结尾，带空格的路径自动加引号。

别的扩展也可能注册 `/todos`，例如 `@ssk_dev/rpiv-todo-lean`，两者只能留一个。工具名可配，命令名不可配。

### 快捷键

| 键 | 动作 |
| --- | --- |
| `alt+t` | `overlay` 模式：把浮窗折成一行，再按展开。`status` 模式：开或关整张表。 |
| `q` / `Esc` | 关闭弹出的表（`status` 模式）。 |

`alt+t` 是 `ui.shortcut.toggle` 的默认值。设成 `off` 就不注册按键。

## 配置

一个全局文件：`<agent-dir>/pi-todo/config.json`。`<agent-dir>` 默认 `~/.pi/agent`，跟随 `PI_CODING_AGENT_DIR`。目录名是 `pi-todo`，不是包名。扩展只读不写。文件不存在时全部用默认值。

改完跑 `/reload` 或重启 pi。

```jsonc
{
  "tools": { "todo": { "name": "todo" } },           // tool name
  "plan": {
    "maxTasks": 20,                                  // max tasks per table, clamped to 1–200. More tasks fail the call
    "maxSubjectChars": 120,                          // max characters per task, clamped to 20–400
    "requireSingleInProgress": false                 // true = only one in_progress task
  },
  "ui": {
    "mode": "overlay",                               // overlay (corner table) / status (one footer line)
    "widget": {
      "enabled": true,                               // draw the table at all
      "maxLines": 9,                                 // max lines, clamped to 3–10
      "showCompleted": true,                         // list completed tasks individually
      "header": "Todo {done}/{total} · {doing} doing", // header template: {done} {total} {doing}
      "glyphs": { "pending": "[ ]", "inProgress": "[-]", "completed": "[x]" }, // per-status glyphs
      "completedStyle": "strikethrough"              // strikethrough / dim / plain
    },
    "overlay": {
      "anchor": "top-right",                         // top-left … bottom-right (nine anchors)
      "width": 36,                                   // columns, or a percentage like "40%" (at most "100%")
      "minTerminalWidth": 100,                       // narrower than this: hide, keep one footer line
      "margin": { "top": 1, "right": 2, "bottom": 3, "left": 1 } // insets from the terminal edge
    },
    "shortcut": { "toggle": "alt+t" }                // fold key like alt+t or ctrl+shift+p. off = don't register
  },
  "lifecycle": { "onFinish": "clear" },              // model / keep / clear
  "commands": {
    "todos": { "enabled": true },                    // /todos
    "export": {
      "enabled": true,                               // /todos export
      "dir": "",                                     // output dir, empty = project root
      "fileNamePattern": "todo-{timestamp}.md"       // file name template. Retries with -2, -3…; never overwrites
    },
    "import": { "enabled": true }                    // /todos import <file>
  },
  "guidance": {                                      // what the model sees. Per-key override, empty values included
    "description": "Replace the session's todo list.", // tool description. Empty = empty description
    "promptSnippet": "",                             // the tool-list line. Empty = omitted (same as missing)
    "promptGuidelines": [                            // guidelines. Empty array = omitted
      "tool-name: Use for work with 3+ steps.",
      "tool-name: When all tasks are done, send `tasks: []`."
    ]
  }
}
```

`lifecycle.onFinish` 决定最后一条任务完成后怎么办：

- `clear`（默认）：表留着，等你发下一条消息时清空。
- `model`：什么都不自动清。默认指引让模型在计划做完时提交 `tasks: []`，自己清。
- `keep`：什么都不自动清，也去掉清空提示。表一直留到 `/todos clear` 或下一次调用替换它。

`tools.todo.name` 必须匹配 `^[A-Za-z][A-Za-z0-9_]*$`。命令名固定是 `/todos`。

`plan.maxTasks`、`plan.maxSubjectChars` 与 `ui.widget.maxLines` 越界只夹到边界。`ui.overlay.width` 收正整数，或 `1%` 到 `100%` 的百分比，超过上限直接抛错。`ui.shortcut.toggle` 收 `alt+t` 这类键名，或 `off`。

报错带绝对路径，每个毛病一行 `path: reason`。这些情况会抛：JSON 非法、未知键、类型不符、枚举值不对、数字不是整数、`minTerminalWidth` 非正、边距为负、宽度或快捷键非法。被删掉的键（例如 `ui.widget.placement`）抛错时会给出替代键名。

## 文档

| 文档 | 内容 |
| --- | --- |
| [ARCHITECTURE](docs/ARCHITECTURE.md) | 模块、依赖方向、不变量与测试点 |
| [GLOSSARY](docs/GLOSSARY.md) | 术语 |
| [Modules](docs/modules/) | 代码读不出的内容 |
| [Specs](docs/specs/) | 契约、验收标准与零高度 UI 规格 |
| [Decisions](docs/decisions/) | 一条决策一份文件 |
| [Research](docs/research/) | 宿主浮窗实测 |
| [CHANGELOG.md](CHANGELOG.md) | 发布记录 |

## 许可证

MIT，见 [LICENSE](LICENSE)。
