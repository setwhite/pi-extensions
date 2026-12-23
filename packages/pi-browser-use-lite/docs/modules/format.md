# format

- `fitJson` 在输出副本上裁剪长字段，优先保留近期记录。[裁剪取舍](../decisions/0016-output-char-budgets.md)。
- `logsText` 将控制台和网络日志压成单行记录，超限时保留较新的记录并标注省略数。网络行保留 HTTP 状态码。仍在传输或传输失败时附 `pending` 或 `failed`，没有状态码时直接写在状态码位置。两者都未知时显示 `-`。
- 默认工具由 `src/tools/browser/page.ts` 渲染控件和正文，`run.ts` 控制整批预算。旧版快照和标签列表格式只用于兼容入口。
