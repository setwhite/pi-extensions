# exec

- 每条命令带 `sessionKey`（`ctx.sessionManager.getSessionId()`）。target 在扩展侧按会话分，换会话就换 key。
- 可选 `tab` 为空白时视为省略，批量步骤继承顶层值。`switch` 和 `close` 拒绝空白。纯数字的 `tab` 只按标签 id 匹配，不回退 URL 或标题。
- `scroll`、`upload` 可选 `ref` 或 `selector`，二者不能同传，也不接受 x/y；预检在发命令前拒绝。`eval` 支持 `timeout`。
- 定位方式支持 `ref`、`selector`、`label` 与 `x`+`y`；`scroll` / `upload` 拒绝坐标与 `label`。`label` 先查 `page.snapshot`，按名称精确、文本精确、名称子串、文本子串分层找唯一命中；多候选或无命中都带候选与 ref 报 `bad_args`，不执行动作。
- 变更量与变更行由扩展在同一次动作里给。单步动作在未传 `see` 时把 `changed.lines` 缩进附在判定行后；`batch` 步骤只留变更计数。动作带 `see` 时把快照模式与上限随动作命令传给扩展，复用同一次采集；带 `selector` 时动作后改走 `page.snapshot`。`see` 可用模式字符串或 `{ mode, query, selector, offset, limit }` 对象，`query` 支持字符串或非空字符串数组。快照失败正文写 `snapshot unavailable`，`details.snapshotError` 记原因，不把动作判失败。
- `eval` 默认 30 秒，`timeout` 覆盖并把桥期限加 2 秒；`batch` 整批仍是 30 秒，步骤期限被剩余预算夹住。`wait` 默认 15 秒不变。
- 错误分类收在 `classify()`：`BridgeError` 认自己的类别与 `execution`，叶子模块的 `<class>: ` 前缀认前缀，其余归 `page_error`。类别与 hint 从 `protocol/` 取；`not_executed` 在正文标注，`unknown` 用固定的先查状态提示；`batch` 的 `optional` 不跳过结果未知的步骤。
- 从未见过的扩展给 2 秒首次轮询宽限，之后报 `extension_missing`，不等 30 秒。见过但过期的立即报。
- `batch` 共用一个截止时刻：查标签、动作、附带快照都只取剩余预算。扩展侧的导航与等待超时也受它约束。到期主动取消仍在桥里排队的步骤，避免过期后投递。批量结果带 `completed` 与 `skipped`；失败正文保留已完成步骤结果、已完成数量与失败位置；输出超过正文预算时按完整步骤截断，注明省略步数并标 `details.truncated`。
- 嵌套 `batch` 在执行器再拒一次，并点出第几步。schema 与执行器之间只靠一层守不够。
- `see` 在单动作与 `batch` 共用同一段追加逻辑。动作结果渲染非零变更行；`type` 判定行不回显输入文本；`scroll` 报实际位移。
- 日志列表由 `logsText` 压成行：控制台 `level text`，网络 `id status method shortUrl [耗时] [redirected]`，URL 经 `shortUrl` 截到 180 字符；空列表给 `no records`，扩展给的 `note` 另起一行。超限保留较新记录并注明丢弃数。`logs: network` 的 `query` 与 `since: action` 转给扩展，带过滤的 `clear` 只清命中项。
- 单条网络请求详情与 `eval`、`cdp` 共用紧凑 JSON 与 `fitJson` 预算；列表走正文预算 32,000。
- `text` 的 `offset`/`limit` 转给扩展；返回 `nextOffset` 时正文末尾给续读提示，`details` 也保留该字段。
- 截图落盘函数可注入，默认 `src/fs/`；测试不碰磁盘。
- 元素字符预算在宿主算，因为一行最后长什么样只有 `format/` 知道。裁过由 `snapshotOf` 补一行 hint。
