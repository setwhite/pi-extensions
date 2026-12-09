# exec

- 每条命令带 `sessionKey`（`ctx.sessionManager.getSessionId()`）。target 在扩展侧按会话分，换会话就换 key。
- `tab` 参数在宿主解析成 `tabId`；带 `tab` 的调用多一条 `tab.list`，因为候选文案是模型可见文本，只能由 `tools/` 组装。
- 变更量由扩展在同一次动作里给。宿主再发一次快照会把一次交互拆成两条命令，变化归属也不清。
- 错误分类收在 `classify()`：`BridgeError` 认自己的类别，叶子模块的 `<class>: ` 前缀认前缀，其余归 `page_error`。类别与 hint 从 `protocol/` 取。
- 从未见过的扩展给 2 秒首次轮询宽限，之后报 `extension_missing`，不等 30 秒。见过但过期的立即报。
- `batch` 把一次调用的 30 秒预算分给各步，每步取剩余时间；`navigate` 与 `wait` 的自身超时也要夹到剩余预算，只夹桥这一侧整批仍会越界。
- 嵌套 `batch` 在执行器再拒一次，并点出第几步。schema 与执行器之间只靠一层守不够。
- `see` 在单动作与 `batch` 共用同一段追加逻辑。
- 截图落盘函数可注入，默认 `src/fs/`；测试不碰磁盘。
- 元素字符预算在宿主算，因为一行最后长什么样只有 `format/` 知道。裁过由 `snapshotOf` 补一行 hint。
- `eval` 与 `cdp` 共用 `output.evalChars`。超预算按结构剪：数组留前几项、对象留前几个键，末尾加 `… N more dropped`，预览仍是合法 JSON。
