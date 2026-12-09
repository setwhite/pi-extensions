# 0060 关闭按 pane，不按 tab

> 投递判据（尾部换过没有）已被 [DEC-0062](0062-turn-event-contract.md) 取代。关闭仍按 pane。

关闭只发 `pane close <paneId>`，不再核对 tab 里有几个 pane。`pane_not_found` 视为已关掉，关闭幂等。

旧实现关 tab 前查两次快照，两次是独立采样；子代理刚结束回合时 herdr 正在重登记 pane，`pane list` 少报一条就返回 `kept`。`kept` 被丢弃后没有通知、没有重试，tab 永久留下。按 pane 关只有一条命令，没有快照可撕裂。

判据看尾部换过没有：文本或 session 文件字节数任一变化，就算换了一条消息。session 文件只追加，字节数单调增。代价是同一 turn 的尾部投递后又被追加非 assistant 内容，会重复投一次；多投一次比静默丢结果便宜。

关 pane 失败不结算，保留 live 并补一条 `close_failed`；子代理随后死亡时再关一次。依据见[研究 0006](../research/0006-herdr-pane-close.md)。
