# preview

工具调用行、结果行与 preview 的文本渲染。

## 结构

- `index.ts`：模块出口，转出缓存与文本组件。
- `markdown.ts`：`MARKDOWN_CACHE_LIMIT`、LRU 缓存与 Markdown 渲染器工厂。
- `text.ts`：复用宿主 `Text` 组件的 `textComponent`。

## 用法

组件创建时调一次 `createMarkdownCache()`，之后按 `(text, width)` 取行。工具调用与结果渲染用 `textComponent(context.lastComponent)` 复用上一帧的组件。

## 不变量

- 缓存键必须同时带文本与列宽。只按文本缓存会把旧列宽的行画进新列。
- 上限是 `MARKDOWN_CACHE_LIMIT`，命中后把键挪到队尾，超限从队首淘汰。
- 每次缓存未命中才构造 `Markdown`；命中直接返回原来的行数组。

## 取舍

- 缓存挂在组件实例上，不跨会话共享。不同主题与会话互不污染。
- 只缓存 preview 的 Markdown，不缓存面板标题与键提示；那些是纯字符串拼接。
