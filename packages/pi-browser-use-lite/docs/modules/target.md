# target

- 台账写 `storage.session` 与 `storage.local`，读时先 session 再 local。热重载后能接着用，local 里的记录可能很旧。
- 认“本会话的 target”要两条同时成立：id 在台账里，且在本会话的窗口里。
- 浏览器启动时整份台账作废：标签 id 与窗口 id 会重新分配，旧 id 可能落在用户的标签上。作废挂在 `onStartup`，扩展重载不触发。
- 建 target 只建空标签，不带 url；`page.navigate` 自己加载页面，init script 因此在唯一那次加载前注册好。
- 顺手建 target 的动作只有 `page.navigate`；`tab.new` 走 `createTarget`，`tab.activate` 走 `switchTarget` 更新 target，`tab.close` 走 `closeSessionTab` 清理被关标签的台账。
- 台账只记本会话建的标签，清理不碰用户的标签。`closeOwnTabs` 为 false 时只清台账。
- `trackedTabIds()` 供日志抓取筛选，别把调试器挂到用户的标签上。
- 会话结束时由宿主发 `automation.cleanup`；只在本会话建过 target 或扩展连着时才发。`reload` 交还 target 时不清理标签。
