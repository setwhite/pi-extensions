# transport

`browser-extension/background/transport.js`

## 取舍

- 端口取 `chrome.storage.local` 的 `bridge.port`，默认 17318，与宿主的 `bridge.port` 必须一致。改端口时两侧一起改，步骤见 [README](../../README.zh-CN.md) 的配置段。
- 地址在第一次请求前才读，且不缓存：安装后改 storage 里的端口，下一次轮询就换过去，不用重载扩展。
- 首次安装（`chrome.runtime.onInstalled`）把默认端口写进 `bridge.port`，用户打开存储就能看到该改哪个键。已有值不动。
- 读不到、值不是 1 到 65535 的整数都回落默认端口；写不进只留一条控制台日志。端口配置不该挡住轮询。
- 循环出事就结束，不自己重试：重起交给入口的 1 秒定时器与 alarm，退避策略只有一处。请求失败与超时走同一条路。
- 单次请求 45 秒：桥只挂 25 秒，超过 45 秒说明连接半死（机器睡眠、桥进程被冻住），不会再有应答。
- 拿到命令立刻再问一次，没命令等 100 毫秒：短间隔只用于连发，空闲时的等待在桥那侧。
- 版本不一致先 abort 自己的循环再 `chrome.runtime.reload()`：重载会带走这个循环，不先停就会向后来的自己发请求。
- 重载只做一次，记在 `storage.local` 的 `transport.reloadedFor`：磁盘上仍是旧代码时重载换不来新版本。同一期望版本再来就抛错，让人手动刷新。
- dispatch 抛错也照常回 `ok: false`，并在这一层把 `<class>: ` 前缀折成信封的 `{ class, message }`：只解析一次，桥认不出类别时才归 `page_error`。
- 一条命令最多占用循环 `remainingMs`：桥在 `/next` 里把剩余预算扣掉回传时间后一起给。到期先 `releaseAll` 摘掉调试器（在等的 CDP 调用会以 `Detached` 失败），再回 `timeout:`。不给上限的话，一次卡住的 CDP 调用会把整个轮询钉死，后面所有命令都取不走。
- 回传结果失败就结束循环：结果送不到，继续轮询只会把队列越积越深。
