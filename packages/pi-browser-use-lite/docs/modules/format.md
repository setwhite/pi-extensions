# format

- `fitJson` 在输出副本上裁剪长字段，优先保留近期记录。[裁剪取舍](../decisions/0016-output-char-budgets.md)。
- `logsText` 将控制台和网络日志压成单行记录，超限时保留较新的记录并标注省略数。
- 默认工具由 `src/tools/browser/page.ts` 渲染控件和正文，`run.ts` 控制整批预算。旧版快照和标签列表格式只用于兼容入口。
