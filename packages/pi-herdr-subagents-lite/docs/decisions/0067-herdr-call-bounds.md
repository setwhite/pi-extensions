# 0067 herdr 调用有边界

每条 herdr 命令都有超时：查询 20 秒，变更 120 秒。工具调用的 abort 信号一路传到 `execFile`。

不设上限时 herdr 卡住会吃掉整轮工具调用；工具调用的 `signal` 被丢掉时，用户按 Esc 后 `agent start` 照样跑完、pane 照样建出来。

- 查询超时当这一拍没数据，下一拍重来，不通知。
- 变更超时报 `herdr_timeout`，文案写“可能已经生效，先去 tab 确认”。不复用 herdr 的 `timeout`，那个 code 专指 `agent start` 等 idle 等超了。
- abort 与父会话关闭走同一条 `cancelled()`：关掉已建的 pane，释放 run 记录。
- 两个数值是常量，不进配置。

代价：变更超时后状态不确定，用户要自己去 tab 看；120 秒对已经死掉的 herdr 仍然长，但它是兜底。
