# 0083 就绪等待可取消

`awaitAgentReady` 的轮询循环接受 `aborted` 回调。`spawn` / `steer` 等 `interactiveReady` 期间收到 `stop` 或 `shutdown`，立即退出，不再空等 30 秒。

30 秒就绪预算（[DEC-0073](0073-agent-get-readiness-poll.md)）是给慢启动的，不是给已取消的 run。等待结束后还会建 pane、发 prompt，留下没人认领的子代理。

取消优先于就绪：同一轮里既被发现取消、又已就绪时，按取消收尾并关掉刚建的 pane。

代价：轮询多一个退出条件，取消路径从两处变四处；取消与就绪同时到达的先后要定死，否则同一个 run 可能既 prompt 又关 pane。
