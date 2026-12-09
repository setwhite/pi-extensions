# handlers

- 命中后直接产出正文（github 调 `gh`），或只换域名（reddit 换 redlib）再交给提取器链。跳过时返回 `skipped` 和原因，工具层注明后顺延。
- `tree` 取整仓递归列表，子目录靠 `<path>/` 前缀裁到目录边界，`src` 不会命中 `srcs`。标题要补子目录，否则子目录页看起来像仓库根。
- `compare` 的 basehead 是单个路径段：`#`、`?`、空格与中文要逐段 `encodeURIComponent`，斜杠仍作分隔。任一侧含 `..` 就判不命中，防路径穿越。
- 分支名含 `/` 会被解析错，请求失败后顺延；`/releases/latest` 只支持 `/releases/tag/<tag>`。
- reddit 只换域名，正文仍由全局 `fetch.extractors` 抓。媒体域 `i.redd.it` / `v.redd.it` / `preview.redd.it` 不改写。redlib 的挑战页是 HTTP 200 且字数够，会被当成成功。
- `gh` 可用性只缓存定论：`ENOENT` / `EACCES` 与未登录进缓存；超时和其它退出码不缓存，下次重探。调用方取消以 `AbortError` 上抛，不记成 not-found。
- 代理故障可能被 `gh` 误报成凭据失效；这类结论不缓存，网络恢复后会重探。
