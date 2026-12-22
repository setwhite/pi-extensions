# keyboard

- 键位表只覆盖 US 布局。`type` 逐字符模式直接把字符放进 `text`，不模拟 Shift；大小写与符号由字符本身决定。
- 每个键一对事件：keyDown 带 `text`，随后 keyUp 不带 `text` 与 `commands`。
- 快捷键用 `rawKeyDown` 且不带 `text`，否则 `Ctrl+A` 会把 `A` 插进页面。修饰键顺序 Meta、Ctrl、Alt、Shift，松开反过来。修饰键的 `modifiers` 只带此前已按住的位；Control 按下若自带 Ctrl 位，Chrome 会吞掉这次 keydown。
- `replace` 用 Chrome 的 `selectAll` 编辑命令选中，再发 Delete，不按平台区分 Ctrl 或 Cmd。
- 不 `replace` 时先发 `End` 把光标移到末尾；焦点不在可编辑元素上就不挪光标。
- `type` 和 `fill` 的非空文本默认每个字段一次 `Input.insertText`，避免逐字符往返。只有 `type` 的 `perCharacter: true` 发逐字符按键。
- `fill` 是逐字段“点击聚焦 → 整体替换”；带 ref 的字段在点击前才解坐标。`type` 和 `press` 传定位时也先点击，不传则作用于当前焦点。
- 单字符键按 `KeyboardEvent.key` 原样发，不统一转大写；`Space` 的 `key` 是空格。
- 表外的键名对 `page.key` 和 `page.type` 的 `key` 是 `bad_args`；表外的字符对 `type` 合法。
