# target

- 台账写 `storage.session` 与 `storage.local`，读时先 session 再 local。热重载后能接着用，local 里的记录可能很旧。
- 认“本会话的 target”默认要两条同时成立：id 在台账里，且在本会话的窗口里。显式接管的用户标签记在 `target.attached.<sessionKey>`，是唯一例外：它在用户窗口里也可当 target，但不加入 `target.owned`，`tab.close` 与清理都不关它。
- 浏览器启动时整份台账作废：标签 id 与窗口 id 会重新分配，旧 id 可能落在用户的标签上。作废挂在 `onStartup`，扩展重载不触发。
- 建 target 只建空标签，不带 url；`page.navigate` 自己加载页面，init script 因此在唯一那次加载前注册好。
- 顺手建 target 的动作只有 `page.navigate`；`tab.new` 走 `createTarget`，`tab.activate` 走 `switchTarget` 更新 target，`tab.close` 走 `closeSessionTab` 清理被关标签的台账。
- `attachCandidates` 只列其他窗口的 HTTP(S) 页面，排除本会话窗口和所有会话 target / 接管标签。`attachUserTab` 重新核对地址未变、非本会话窗口、未被其他会话控制；换目标时返回旧接管 id 供清日志。`detachUserTab` 只清接管记录和指向它的 target，不关标签。
- `trackedTabIds()` 同时包含 target 与接管标签，防止另一个会话接管同一个用户标签。
- 台账只记本会话建的标签，清理不碰用户的标签；接管记录单独存，清理时释放并报告 `released` 供摘调试器，但永远不关。`closeOwnTabs` 为 false 时只清台账。
- `trackedTabIds()` 供日志抓取筛选，只对 target 与接管标签挂调试器。
- 会话结束时由宿主发 `automation.cleanup`；只在本会话建过 target 或扩展连着时才发。`reload` 交还 target 时不清理标签。
