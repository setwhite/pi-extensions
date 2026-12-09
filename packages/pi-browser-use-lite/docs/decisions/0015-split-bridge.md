# 0015 拆 bridge

`src/bridge/index.ts` 一个类扛命令队列、waiter 唤醒、端口选举、抢端口、超时和版本闸，是全包唯一有真并发的地方。

按职责拆成门面加三个文件：`index.ts` 只剩公开 API，`queue.ts` 不认识 HTTP，`ownership.ts` 不认识命令，`http.ts` 不认识端口选举。

公开 API、协议与超时数值不变，`test/bridge/` 一行没改。没拆 `version.ts`：版本闸只有两处赋值，一个字段比一个模块便宜。没换端点、没换 HTTP 框架、没动长轮询。
