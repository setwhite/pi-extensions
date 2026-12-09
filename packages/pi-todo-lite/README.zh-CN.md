# pi-todo-lite

[English](README.md) | 简体中文

![pi-todo-lite：右上角浮窗里的 Todo 表，左边是运行中的工具调用](https://raw.githubusercontent.com/setwhite/pi-extensions/main/packages/pi-todo-lite/assets/cover.png)

默认情况下模型维护一张有序任务表，表显示在角落浮窗里，不占对话行数。compaction、切分支、`--continue` 之后，表照旧回放。本包没有运行时依赖。

## 功能

- 模型侧只有一个工具 `todo(tasks)`。一次调用提交整张表，新表替换旧表。`tasks: []` 清空表。
- 未完成的任务先占行。表超过 `ui.widget.maxLines` 行时，余下的行收成 `+N more`。
- `ui.mode` 选展示方式。`overlay`（默认）把表放在角落浮窗里，永不抢键盘焦点。`status` 只在底栏写一行，按 `alt+t` 才弹出整张表。
- 终端太窄时浮窗自动隐藏，底栏留一行进度。`ui.overlay` 定角落位置、宽度、边距与这个宽度阈值。
- `alt+t` 把浮窗压成一行（表头加第一条进行中的任务），任务数据不变。`status` 档下它开关整张表。`ui.widget` 改字形、表头与完成样式。
- 扩展注册四个命令：`/todos`、`/todos clear`、`/todos export`、`/todos import <file>`。

## 安装

```bash
pi install npm:pi-todo-lite              # npm
pi install /path/to/pi-todo-lite         # 本地检出
pi -e /path/to/pi-todo-lite/src/index.ts # 只对本次进程生效
```

需要 Node `>= 22.19`。

升级用 `pi update --extensions`，卸载用 `pi remove <source>`。

## 使用

### 工具

`todo`

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `tasks` | array | 是 | 整张表，最多 `plan.maxTasks` 条（默认 20）。`[]` 清空表。 |
| `tasks[].content` | string | 是 | 任务文本，一行，去掉首尾空白后不能为空。 |
| `tasks[].status` | string | 是 | `pending`、`in_progress` 或 `completed`。 |

`content` 拒绝控制字符、行分隔符与不可见（零宽）字符，长度受 `plan.maxSubjectChars` 限制（默认 120，按码点计数）。`plan.requireSingleInProgress: true` 时一次调用只准有一条 `in_progress`。

类型错、未知键、表超过上限、任务字段有误或某项不是对象，整次调用都失败。表保持原样。

### 命令

| 命令 | 作用 |
| --- | --- |
| `/todos` | 把表发成一条通知。 |
| `/todos clear` | 清空表。 |
| `/todos export` | 把表写成 Markdown 清单，存到 `commands.export.dir`。 |
| `/todos import <file>` | 用 Markdown 清单替换整张表。要求表为空。 |

`/todos export` 按 `commands.export.fileNamePattern` 命名文件，`{timestamp}` 换成 `YYYYMMDD-HHmm`。同名时依次重试 `stem-2.md`、`stem-3.md`…最多 100 个名字，全占满才报错。任何情况下都不覆盖已有文件。模板生成的名字为空、是 `.`、`..`，或带路径分隔符时，导出报错。

`/todos import <file>` 读 `- [ ]` 与 `- [x]` 行：`x` 记为 `completed`，其他标记记为 `pending`。其余行忽略。表必须为空，先跑 `/todos clear`。

`/todos` 有参数补全。开始输入 `clear`、`export` 或 `import` 时列表弹出。Tab 收下当前项。`/todos import ` 之后列会话目录下的文件与目录。目录带 `/`。带空格的路径自动加引号。

别的扩展也可能注册 `/todos`，例如 `@ssk_dev/rpiv-todo-lean`。两个都装时先卸一个。工具名可改，命令名不可改。

### 快捷键

| 键 | 作用 |
| --- | --- |
| `alt+t` | `overlay` 档：把浮窗压成一行，再按一次展开。`status` 档：开关整张表。 |
| `q` / `Esc` | 关掉弹出的表（`status` 档）。 |

`alt+t` 是 `ui.shortcut.toggle` 的默认值。设成 `off` 就不注册快捷键。

## 配置

只有一个全局文件：`<agent-dir>/pi-todo/config.json`。`<agent-dir>` 默认 `~/.pi/agent`，跟随 `PI_CODING_AGENT_DIR`。目录名是 `pi-todo`，不是包名。扩展只读这个文件，不写。文件不存在时全部取默认值。

修改配置后执行 `/reload` 或重启 pi 生效。

```jsonc
{
  "tools": { "todo": { "name": "todo" } },           // 工具名
  "plan": {
    "maxTasks": 20,                                  // 表里最多几条，夹到 1–200；任务更多时这次调用失败
    "maxSubjectChars": 120,                          // 每条最长多少字符，夹到 20–400
    "requireSingleInProgress": false                 // true = 只准一条 in_progress
  },
  "ui": {
    "mode": "overlay",                               // overlay（角落浮窗）/ status（底栏一行）
    "widget": {
      "enabled": true,                               // 是否画这张表
      "maxLines": 9,                                 // 最多几行，夹到 3–10
      "showCompleted": true,                         // 已完成的任务逐条列出
      "header": "Todo {done}/{total} · {doing} doing", // 表头模板，占位符 {done} {total} {doing}
      "glyphs": { "pending": "[ ]", "inProgress": "[-]", "completed": "[x]" }, // 三种状态的字形
      "completedStyle": "strikethrough"              // strikethrough / dim / plain
    },
    "overlay": {
      "anchor": "top-right",                         // 九宫格：top-left … bottom-right
      "width": 36,                                   // 列数，或百分比字符串如 "40%"（最多 "100%"）
      "minTerminalWidth": 100,                       // 终端窄于此值就收起浮窗，底栏留一行
      "margin": { "top": 1, "right": 2, "bottom": 3, "left": 1 } // 离终端四边的距离
    },
    "shortcut": { "toggle": "alt+t" }                // 折叠键，如 alt+t 或 ctrl+shift+p；off = 不注册
  },
  "lifecycle": { "onFinish": "clear" },              // model / keep / clear
  "commands": {
    "todos": { "enabled": true },                    // /todos
    "export": {
      "enabled": true,                               // /todos export
      "dir": "",                                     // 导出目录；空 = 项目根
      "fileNamePattern": "todo-{timestamp}.md"       // 文件名模板；同名依次用 -2、-3…，从不覆盖
    },
    "import": { "enabled": true }                    // /todos import <file>
  },
  "guidance": {                                      // 模型看到的文案；逐键覆盖，空值也覆盖
    "description": "…",                              // 工具描述；空串 = 空描述
    "promptSnippet": "",                             // 工具清单那一行；空串 = 不出现（缺键同效）
    "promptGuidelines": ["…"]                        // guidelines；空数组 = 不出现
  }
}
```

`lifecycle.onFinish` 决定干完的表怎么处理：

- `clear`（默认）：最后一条任务完成后表留在屏幕上，用户发出下一条消息时清空。
- `model`：不自动清空。默认 guidelines 让模型干完发 `tasks: []`，它可以自己清。
- `keep`：不自动清空，同时删掉发空表这条提示。表一直留着，直到 `/todos clear` 或下一次调用替换它。

`tools.todo.name` 须匹配 `^[A-Za-z][A-Za-z0-9_]*$`。命令名固定是 `/todos`。

`plan.maxTasks`、`plan.maxSubjectChars`、`ui.widget.maxLines` 夹到各自区间。`ui.overlay.width` 收正整数或 `1%` 到 `100%` 的百分比，超过 `100%` 抛错。`ui.shortcut.toggle` 收 `alt+t` 这类键名，或 `off`。

报错时消息带绝对路径，每个错误一行 `字段路径: 原因`。下列情况抛出：JSON 损坏、键名未知、类型错、枚举值错、数字不是整数、`minTerminalWidth` 不是正整数、边距为负、宽度或快捷键非法。已删除的键如 `ui.widget.placement` 会报错并给出替代键名。

## 文档

| 文档 | 内容 |
| --- | --- |
| [ARCHITECTURE](docs/ARCHITECTURE.md) | 模块、依赖方向、不变量与测试边界 |
| [GLOSSARY](docs/GLOSSARY.md) | 术语表 |
| [Modules](docs/modules/) | 各模块用法与取舍 |
| [Specs](docs/specs/) | 契约、验收标准与零行高界面 spec |
| [Decisions](docs/decisions/) | 一条决策一份文件 |
| [Research](docs/research/) | 宿主浮窗能力实测 |
| [CHANGELOG.md](CHANGELOG.md) | 发布记录 |

## 许可证

MIT，见 [LICENSE](LICENSE)。
