# 0070 删掉 bridge

删掉 `bridge` 模块、`bridge` 配置键与 `herdr:blocked` 上报。本包不再监听 `ui_prompt_*`。取代 DEC-0040 与 DEC-0049。

pi 的 `withUIPrompt` 按“调了 `ctx.ui`”发事件，不按“挡住用户”发：`custom` 一进 `withUIPrompt` 就发 `ui_prompt_start`，不看 `nonCapturing`。装饰用的非捕获 overlay 会一直不结束，pane 从启动挂到退出都是红的，`herdr agent start` 还以 `agent_not_ready` 拒绝它。

- 谁开模态对话框，谁 emit `herdr:blocked`。
- 本包只读 `agent_status`，不推断、不上报。
- `bridge` 从配置键消失，老配置写它等于未知键，加载失败。

代价：破环性变更，`bridge` 配置要删；只装本包时，子代理弹对话框不再让 pane 变红，要这个行为得装会 emit 的交互扩展。
