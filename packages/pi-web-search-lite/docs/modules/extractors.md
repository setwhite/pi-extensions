# extractors

- 调用方中断立刻上抛，不顺延。继续试会把“用户取消”伪装成“全链失败”。
- 默认链里的 `jina` 会把目标 URL 交给 `r.jina.ai`。在意隐私就把它移出 `fetch.extractors`。
- 本地 `html` 先剥注释、内联 svg 与 nav/footer/aside。剥完没正文时退回未剥版本；正文恰好在 `aside` 里的页面会被削掉。
- `parallel` 要 `advanced_settings.full_content` 才返回整页 markdown，单 URL 失败在 `errors[]` 里；走 v1，v1beta 的顶层 `full_content` 会 422。
- `keenable` 固定 `live=true`，按 `fetch.live` 单独计费。默认档只给索引副本，未索引的 URL 直接报错。
- 六家需要 key 的提取器各自手写 `unavailableReason` 是有意的：文案已被测试锁住，抽 helper 不会改变行为。第 7 家出现时再抽。
