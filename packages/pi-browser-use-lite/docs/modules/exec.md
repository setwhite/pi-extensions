# exec

- 每条命令带 `sessionKey`（`ctx.sessionManager.getSessionId()`）。target 在扩展侧按会话分，换会话就换 key。
- 可选 `tab` 为空白时视为省略，批量步骤继承顶层值。`switch` 和 `close` 拒绝空白。宿主把非空值解析成 `tabId`，因此调用多一条 `tab.list`，因为候选文案是模型可见文本，只能由 `tools/` 组装。
- 变更量由扩展在同一次动作里给。宿主再发一次快照会把一次交互拆成两条命令，变化归属也不清。
- 错误分类收在 `classify()`：`BridgeError` 认自己的类别，叶子模块的 `<class>: ` 前缀认前缀，其余归 `page_error`。类别与 hint 从 `protocol/` 取。
- 从未见过的扩展给 2 秒首次轮询宽限，之后报 `extension_missing`，不等 30 秒。见过但过期的立即报。
- `batch` 共用一个截止时刻：查标签、动作、附带快照都只取剩余预算。扩展侧的导航与等待超时也受它约束。到期主动取消仍在桥里排队的步骤，避免过期后投递。
- 嵌套 `batch` 在执行器再拒一次，并点出第几步。schema 与执行器之间只靠一层守不够。
- `see` 在单动作与 `batch` 共用同一段追加逻辑。
- 截图落盘函数可注入，默认 `src/fs/`；测试不碰磁盘。
- 元素字符预算在宿主算，因为一行最后长什么样只有 `format/` 知道。裁过由 `snapshotOf` 补一行 hint。
- `eval` 与 `cdp` 共用 `output.evalChars`。`logs` 使用正文预算 32,000。三者都由 `fitJson` 在预算内生成合法 JSON，列表是 `{ records, note? }`，单条请求直接返回详情对象。
