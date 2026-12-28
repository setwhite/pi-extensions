# pi-todo-lite

模型在角落浮窗里维护一张有序任务表，不占对话行数。

[English](README.md) | 简体中文

<!-- generated:docs -->
[安装](#安装) · [快速开始](#快速开始) · [使用](#使用) · [配置](#配置) · [状态、上下文与安全边界](#状态上下文与安全边界) · [排错](#排错) · [文档](#文档) · [开发](#开发)

源码: [src/index.ts](src/index.ts) · [测试](test/) · [E2E](test/e2e/) · `pnpm -C packages/pi-todo-lite check`
<!-- /generated:docs -->

> 作者提醒：强模型用这个会多出工具调用轮次。在意成本可以不装。

![pi-todo-lite：角落浮窗里的任务表，旁边是一次正在跑的工具调用](https://raw.githubusercontent.com/setwhite/pi-extensions/main/packages/pi-todo-lite/assets/cover.png)

## 安装

```bash
pi install npm:pi-todo-lite                  # npm
pi install ./packages/pi-todo-lite           # 从工作区安装
pi -e ./packages/pi-todo-lite/src/index.ts   # 只在本进程加载
```

需要 Node `>= 22.19`。本包没有运行时依赖。升级用 `pi update --extensions`，卸载用 `pi remove <source>`，用 `pi list` 确认安装。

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

## 使用

### 工具

`todo`

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `tasks` | array | 是 | 整张表，最多 `plan.maxTasks` 条（默认 20）。`[]` 清空。 |
| `tasks[].content` | string | 是 | 任务文本，一行，去空白后非空。 |
| `tasks[].status` | string | 是 | `pending`、`in_progress` 或 `completed`。 |

`content` 拒收控制字符、行分隔符与不可见（零宽）字符，最多 `plan.maxSubjectChars` 个字符（默认 120，按码点计）。`plan.requireSingleInProgress: true` 时每次调用只许一条 `in_progress`。

类型不符、未知键、超出条数、坏任务或不是对象的项都会让整次调用失败，表保持原样。`/todos import` 适用同一套校验。重复提交非空且完全相同的表不产生变化。

### 命令

| 命令 | 动作 |
| --- | --- |
| `/todos` | 以通知形式显示整张表。 |
| `/todos clear` | 清空表。 |
| `/todos export` | 把表按 Markdown 清单写进 `commands.export.dir`。 |
| `/todos import <file>` | 用 Markdown 清单替换空表。 |

`/todos export` 对进行中写 `- [-]`，待办写 `- [ ]`，完成写 `- [x]`。它按 `commands.export.fileNamePattern` 命名，`{timestamp}` 展开为 `YYYYMMDD-HHmm`。重名时依次试 `stem-2.md`、`stem-3.md`…最多 100 个，再不行就报错。它从不覆盖已有文件。模式算出的名字为空、为 `.`、`..` 或含路径分隔符时，导出失败。

`/todos import <file>` 读取 `- [ ]`、`- [-]` 与 `- [x]` 行：`x` / `X` 记为 `completed`，`-` 记为 `in_progress`，其他标记记为 `pending`。其他行忽略。表必须为空，先跑 `/todos clear`。文件里没有任何清单项时给出警告，表保持原样。

`/todos` 会补全参数。开始敲 `clear`、`export` 或 `import` 按 Tab 选中。`/todos import ` 之后列出会话目录下的文件与目录，目录以 `/` 结尾，带空格的路径自动加引号。

别的扩展也可能注册 `/todos`，例如 `@ssk_dev/rpiv-todo-lean`，两者只能留一个。工具名可配，命令名不可配。

### 快捷键

| 键 | 动作 |
| --- | --- |
| `alt+t` | `overlay` 模式：把浮窗折成一行，再按展开。`status` 模式：开或关整张表。 |
| `q` / `Esc` | 关闭弹出的表（`status` 模式）。 |

`alt+t` 是 `ui.shortcut.toggle` 的默认值。设成 `off` 就不注册按键。

## 配置

一个全局只读文件：`<agent-dir>/pi-todo/config.json`。`<agent-dir>` 默认 `~/.pi/agent`，跟随 `PI_CODING_AGENT_DIR`。目录名是 `pi-todo`，不是包名。文件不存在时全部用默认值。改完跑 `/reload` 或重启 pi。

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
- `model`：什么都不自动清。默认指引让模型在计划做完时提交 `tasks: []`。
- `keep`：什么都不自动清，也去掉清空提示。表一直留到 `/todos clear` 或下一次调用替换它。

`tools.todo.name` 必须匹配 `^[A-Za-z][A-Za-z0-9_]*$`。命令名固定是 `/todos`。

`plan.maxTasks`、`plan.maxSubjectChars` 与 `ui.widget.maxLines` 越界只夹到边界。`ui.overlay.width` 收正整数，或 `1%` 到 `100%` 的百分比，超过上限直接抛错。`ui.shortcut.toggle` 收 `alt+t` 这类键名，或 `off`。

报错带绝对路径，每个毛病一行 `path: reason`。这些情况会抛：JSON 非法、未知键、类型不符、枚举值不对、数字不是整数、`minTerminalWidth` 非正、边距为负、宽度或快捷键非法。被删掉的键（例如 `ui.widget.placement`）抛错时会给出替代键名。

## 状态、上下文与安全边界

- 任务表只写本扩展自己的会话快照条目：先落快照再改内存，压缩、切分支与 `--continue` 后从最后一条有效快照回放。清空会写空表快照，不只是隐藏界面。
- 模型可见历史缺少当前表时，扩展补一条隐藏的纯数据提示，带上当前清单，不出现在对话里。它按表的写入时间固定位置，不会让后续回合的 prompt cache 失效。模型已看过当前表，或做完的表刚被清空时不补。
- 扩展只读配置文件，不写回。除显式 `/todos import` 与 `/todos export` 的路径外，不读写项目文件，也没有网络访问。
- 浮窗只在有任务、未折叠且有 UI 时挂载；窄终端降级为底栏一行。`status` 模式常驻底栏一行，按 `alt+t` 打开完整表。浮窗不抢键盘焦点，也不替换宿主 footer。

## 排错

- **启动时报配置错误：** 按 `path: reason` 修改，或删掉文件使用默认值。被删掉的键（如 `ui.widget.placement`）会提示替代键。
- **`/todos` 与别的扩展冲突：** 卸载其中一个注册 `/todos` 的扩展；命令名不可配。
- **`/todos import` 拒绝文件：** 先清空当前表，并确认文件里至少有一个清单项。坏任务会让整次导入失败。
- **`/todos export` 失败：** 检查目录可写以及文件名模式能生成合法名字；已有文件不会被覆盖，重名最多重试 100 个。
- **无界面环境里什么都看不到：** 没有 UI 时表仍更新并写入会话，但只有 TUI 能画浮窗与底栏行。

## 文档

| 文档 | 内容 |
|---|---|
| [ARCHITECTURE](docs/ARCHITECTURE.md) | 模块、不变量与维护约束 |
| [CHANGELOG](CHANGELOG.md) | 发布记录 |

## 开发

测试命令与前置条件统一由[仓库根 README](../../README.zh-CN.md#开发)维护。

## 许可证

MIT，见 [LICENSE](LICENSE)。
