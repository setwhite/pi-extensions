# target

- 台账写 `storage.session` 与 `storage.local`，读时先 session 再 local。热重载后能接着用，local 里的记录可能很旧。
- 认“本会话的 target”默认要两条同时成立：id 在台账里，且在本会话的窗口或接管窗口里。接管的用户窗口记在 `target.attachedWindow.<sessionKey>`，值是 `{ windowId }`：窗口里的标签都能当 target，包括之后新开的；它们不加入 `target.owned`，`tab.close` 与清理都不关用户标签。本会话创建后拖进接管窗口的标签仍在 owned 里，照常可关。
- 浏览器启动时整份台账作废：标签 id 与窗口 id 会重新分配，旧 id 可能落在用户的标签上。作废挂在 `onStartup`，扩展重载不触发。
- 建 target 只建空标签，不带 url；`page.navigate` 自己加载页面，init script 因此在唯一那次加载前注册好。
- 顺手建 target 的动作只有 `page.navigate`；`tab.new` 走 `createTarget` 并返回加载后的标签，`tab.activate` 走 `switchTarget` 更新 target，`tab.close` 走 `closeSessionTab` 清理被关标签的台账。`click` / `type` / `fill` / `press` 打开的新标签走 `adoptTarget` 更新 target，不激活窗口。
- `attachCandidates` 按窗口列出含 HTTP(S) 标签的候选，排除所有会话的自动化窗口、接管窗口，以及含任何会话 target 标签的窗口。
- `attachUserWindow` 重新核对窗口仍打开、选中标签地址未变、不是本会话窗口、未被其他会话控制、不含其他会话控制的标签、窗口里至少有一个 HTTP(S) 标签。默认 target 取活动 HTTP(S) 标签，活动标签不是网页时取第一个 HTTP(S) 标签。换窗口时返回旧窗口 id 供清日志；不关标签。
- `forgetClosedWindow` 在用户关掉窗口后清掉对应接管记录；target 若已失效一并清掉，已切回本会话窗口的 target 保留。
- `trackedTabIds()` 只包含所有会话的 target 标签；候选按“窗口含受控标签”排除，防止两个会话控制同一个窗口。
- `isTabControlled` 判断标签是否仍受任何会话控制：是 target，或在任何会话的自动化窗口或接管窗口里。日志释放用它决定能不能摘调试器。
- `currentTarget` 只读现有且仍有效的会话 target，不创建标签；`targetFor` 复用它。`tab.list` 通过 `currentTarget` 返回 `targetId`，宿主只在这一处决定 target 标记。
- 台账只记本会话建的标签，清理不碰用户的标签；接管窗口单独存，清理时释放并报告 `releasedWindow` 供摘调试器与日志，但永远不关。`closeOwnTabs` 为 false 时只清台账。
- 会话结束时由宿主发 `automation.cleanup`；只在本会话建过 target 或扩展连着时才发。`reload` 交还 target 时不清理标签。
