# handlers/ — 专用页面 handler 层

`web_fetch` 的第 0 步。命中后有两种做法：直接产出正文（github 调 `gh`），或只把 URL 换个域名（reddit 换 redlib）再交给提取器链。命中但跳过（未装 gh、未登录、命令失败、handler 被关掉）时返回 `skipped` 和原因。工具层在结果里注明后顺延。这是透明顺延，不是静默降级。本层不 clone、不落盘、不直接发 HTTP。

支持的 URL 形态、gh 命令计划与字段回退、改写与跳过的规则都在源码里。URL 解析由 `test/handlers/github-url.test.ts` 钉住。

## tree 与 compare 的两个坑

- `tree` 的 gh 命令取整仓递归列表，子目录靠渲染层按 `<path>/` 前缀裁到目录边界（`src` 不会命中 `srcs`）。标题补上子目录，否则子目录页看起来像仓库根。由 `test/handlers/github/tree.test.ts` 钉住。
- `compare` 的 basehead 在 REST 里是单个路径段：URL 解码后拿到的 `#`、`?`、空格与中文必须逐段 `encodeURIComponent` 再拼回，斜杠仍作路径分隔（实测原样与 `%2F` 两种写法都能过 API）。任一侧含 `..` 段判为不命中，交给提取器链：git 的 ref 名禁止 `..`，出现即路径穿越。由 `test/handlers/github/compare.test.ts` 钉住。

## 已知 URL 局限（MVP 有意不处理）

- 分支名含 `/`：`/O/R/blob/feat/x/file.ts` 会被解析成 `ref=feat`、`path=x/file.ts`。gh 请求的其实是错误路径。请求失败后返回 `skipped`，顺延到提取器链。`tree` 同理。
- `/O/R/releases/latest`：只支持 `/releases/tag/<tag>`。`latest` 不命中，直接走提取器链。

## Reddit：只换域名

命中白名单就把域名换成 `handlers.reddit.baseUrl`（默认 `https://redlib.nadeko.net`，可带子路径。baseUrl 自带的路径前缀保留）。正文仍由全局 `fetch.extractors` 抓。结果头多一行 `Rewritten from: <原 URL>`。帖子页 `/r/<sub>/comments/<id>/<slug>/` 与 redlib 路由一一对应，换个域名就能拿到正文。

- 媒体域 `i.redd.it` / `v.redd.it` / `preview.redd.it` 不在白名单，不会被改写。白名单里的 `i.reddit.com` 是站点路由，不是媒体域。
- 不做 handler 专属提取链。要绕实例的反爬（如 Anubis 挑战页），改全局 `fetch.extractors` 或用别的实例。挑战页是 HTTP 200 且字数够 `minChars`，会被当成成功。
- redlib 没有的路由（`/comments/<id>/comment/<cid>`、`/gallery/<id>`）只回一句 `Nothing here`。字数不够 `minChars`，由链顺延并报错。

## 平台差异与坑

- `gh` 缺失或未登录时透传子进程错误，文案含平台细节（如 `spawn gh ENOENT`）。排查以实际平台输出为准。
- 可用性探测按 `command` 进程内缓存一次，但只有定论才进缓存。`gh --version` 失败时看子进程的 `code`：`ENOENT` / `EACCES` 说明没装或不可执行，归 not-found 并缓存；超时（子进程被 `killed`）与其它退出码都可能瞬时恢复，归传输层故障、不缓存、下次重探。`auth` 的未登录结论照旧缓存。gh 子进程继承宿主环境，因此也继承 pi 写进 `process.env` 的 `HTTP(S)_PROXY`；扩展自己不注入、不复核代理（[DEC-0015](../decisions/0015-proxy-follows-pi.md)）。改 `command` 或 `timeoutMs` 后要 `/reload`。
- 调用方取消（`AbortSignal`）不属于上面三类：`execGh` 以 `AbortError` 拒绝并向上抛，探测入口在起子进程之前就拒绝，异常路径还会清掉这条缓存。取消因此不会被记成 not-found，也不会锁死本会话的 GitHub 处理。
- 代理在中间时，gh 的结论会失真：实测代理不通时它能报出 `The token in keyring is invalid.`，把网络故障说成凭据失效。旧版靠直连复核拆穿它，现在没有复核，这类误报会作为 skip 原因直接出现。好在不缓存：网络恢复后下一次会重探。
- 网络故障不是「未登录」。只认明确的未登录证据，其余记 `gh cannot reach GitHub` 且不进缓存。否则一次网络故障会让本会话所有 GitHub 链接都不走 gh。
