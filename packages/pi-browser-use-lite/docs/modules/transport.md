# transport

- 端口取 `chrome.storage.local` 的 `bridge.port`，默认 17318，与宿主的 `bridge.port` 必须一致。
- 地址在第一次请求前才读，且不缓存；改 storage 后下一次轮询就换过去。
- 首次安装把默认端口写进 `bridge.port`，已有值不动。读不到或值非法都回落默认端口。
- 循环出事就结束，不自己重试；重起交给入口的 1 秒定时器与 alarm。
- 单次请求 45 秒。桥只挂 25 秒，超过 45 秒说明连接半死。
- 拿到命令立刻再问一次，没命令等 100 毫秒。
- 版本不一致先 abort 自己的循环再 `chrome.runtime.reload()`；重载只做一次，记在 `storage.local`。同一期望版本再来就抛错，让人手动刷新。
- dispatch 抛错也回 `ok: false`，并在这一层把 `<class>: ` 前缀折成 `{ class, message }`。
- 一条命令最多占用循环 `remainingMs`。到期先 `releaseAll` 摘调试器，再回 `timeout:`。
- 回传结果失败就结束循环，继续轮询只会把队列越积越深。
