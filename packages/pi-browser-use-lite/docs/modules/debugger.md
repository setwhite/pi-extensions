# debugger

- attach 失败加 `cdp_unavailable: ` 前缀，否则会被归成 `page_error`，而模型该做的是关掉占着调试器的一方。
- attach 缓存只存标签 id，并跟 `chrome.debugger.onDetach` 与 `chrome.tabs.onRemoved` 删除。留着死条目，下次 attach 会被跳过。
- attach 前先看 `getTargets`，有残留 target 先摘掉再挂；扩展重载后 Chrome 偶尔留着半死会话，失败重试一次，第二次才抛。
- 不按空闲摘调试器：日志抓取与输入共用同一条 CDP 会话，摘了 `Runtime.enable` 的事件就断。代价是标签一直挂“正在调试”横幅。
- `detachTab` 只释放指定标签，已断开或标签已关不算失败；用户接管标签释放后走这一条。
- `Detached` 与 `Debugger is not attached` 都自愈：清缓存、detach 残留、重挂、原命令重试一次。
- 自己摘掉的不算会话失效。`releaseAll` 记次数，次数变了就不自愈，否则会接着跑已放弃的命令。
- 不激活标签。`chrome.debugger` 不可用时抛错，不回退到 `chrome.tabs.update`。
- scripting 回退固定落在 MAIN world，只支持 `func` + `args`；`args` 必须可 JSON 序列化。
