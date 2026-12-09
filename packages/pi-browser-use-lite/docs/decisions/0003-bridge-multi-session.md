# 0003 本地桥保留多会话共享

多个 pi 进程要共用一条 Chrome 连接。`pi-herdr-subagents-lite` 会起独立 pi 进程，每个进程都加载本扩展并想绑 17318；没有共享，子代理全用不了 chrome 工具。

保留 server/client 双模式：先绑端口的进程当 server，其他进程经 `POST /command` 转发；owner 消失时 client 抢端口升为 server。

成本约 130 行，占桥类的 30%。测试只多一个 client 模式用例。去掉共享或让第二个会话不注册工具都不可行。
