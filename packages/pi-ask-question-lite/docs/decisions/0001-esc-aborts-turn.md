# 0001 Esc 整次中止

Esc 调 `ctx.abort()`，工具结果带 `terminate: true`，`details.answers` 清空，`aborted: true`。

实测：只 `ctx.abort()` 还会多一次 provider 请求；只 `terminate` 时同批有别的工具就不生效；两个一起才 1 次请求结束本轮。

半成品答案只从 `keys.submitEarly` 出去。Esc 若也带回部分答案，“取消”就变成“部分提交”。

代价：会话里留一条工具结果，文案要写清“用户整次放弃，不要原样重问”；同批未开始的工具会被取消。
