# 0016 输出格式与字符预算

快照元素清单、日志、`eval` 返回值与 CDP 结果能一次吃掉整个上下文。预算放宿主算，配置项是 `output.refsChars`（默认 8000）、`output.textChars`（默认 4000）与 `output.evalChars`（默认 4000）。

一行元素最后长什么样只有宿主的 `format/elementLine` 知道。扩展拿不到成品长度，自己估就得抄一份拼法，改字段顺序或引号后会静默不准。元素清单裁过必须补一行 hint，写明是哪个配置裁的，避免模型把“只看到 40 个”当成“页面只有 40 个”。

模型可见 JSON 只输出紧凑形式，不自动缩进。`fitJson` 超限先缩短长字符串并更新已有同名 `Truncated` 标记；字符串本身是 JSON 容器时按结构递归剪；再丢数组开头旧项、保留最新记录，根对象标 `_truncated: true`；结构放不下时只回截断标记。发生数据损失时设 `details.truncated`。

日志列表不返回 JSON 记录数组：宿主把控制台与网络记录压成行，控制台 `level text`，网络 `id status method shortUrl [耗时] [redirected]`；空列表给 `no records`，说明放在 `note:` 行。超限保留较新记录，首行给 `[truncated: N earlier records omitted]`。单条网络请求详情仍走 `fitJson`。

日志受 32,000 字符正文预算约束。`chrome_cdp` 复用 `output.evalChars`，不单开配置项。`eval` 只在模型可见正文截断，`details.value` 保留原值。
