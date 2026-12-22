# format

- 纯函数，无 IO。预算值由调用方传，模块不读配置。
- 元素裁剪走 `limitElements`，这里不决定抓多少。
- `fitJson` 只输出紧凑 JSON。超限时先缩短长字符串并更新已有的同名 `Truncated` 标记；字符串本身是 JSON 容器时按结构递归剪，二次解析仍合法。有数组时先保住记录再丢旧项（至少留最新一项），根对象标 `_truncated`，还不够再缩到 1 字符或清空数组。只处理输出副本，见 [DEC-0016](../decisions/0016-output-char-budgets.md)。
- `logsText` 把日志清单压成行：控制台一条一行 `level text`（换行转义），网络每条 `id status method shortUrl [耗时] [redirected]`；空清单输出 `no records`，`note` 另起一行；超限保留较新的记录，首行标注 `[truncated: N earlier records omitted]`。
- 快照文本省略空字段：有 `tabId` 时首行给 `tab: <id>`；`changes` 不重复 url/title，宿主渲染 `refs` 的 query 结果也走 queryOnly 隐藏 url/title；元素行并入 checked/disabled/selected/expanded/filled 状态、`href` 与 `frame`；字段不再单列，值不出现。标签清单首行标 `target: <id|none>`，每行标出 target 与 active；候选列表与元素候选共用最多 5 行与总数提示。`shortTitle`/`shortUrl` 压空白并截到 96/180 字符，复用于快照页头、标签列表、导航结果与网络列表 URL。
- `errorText` 只在 hint 非空时输出第二行。
- 模型文案用英文，注释与文档用中文。
