# dispatch

- target 解析只在 `dispatch` 做一步，不进处理函数。只有“命令作用在哪个标签”需要会话信息。
- 拿到标签先开日志抓取，本扩展发起的导航从发命令那一刻就在抓。
- 哪些动作改页面由 `CHANGED_ACTIONS` 定，这一层只在动作前后各拍一次快照；变更量用 light 采集，随动作附带快照时复用同一份完整采集结果。
- `OPENING_ACTIONS` 在动作前记录窗口和标签 ID，动作后只查原窗口。新增标签的 `openerTabId` 必须是动作来源。无来源或来源不符的标签不列入 `opened`，不能靠 `active` 推断归属。
- 仅当点击或回车后紧跟 `tabs` 时，宿主传 `waitForOpened: true`。首次未发现子页，依次间隔 100、200、300、400 毫秒重查，发现即停。不重复动作。
- 有唯一子页且传了 `openedTimeoutMs` 时，先等加载，再复查子页是否仍唯一且 ID 未变。加载超时写 `note`。只有 `adoptTarget` 成功后，附带快照才读新页。多候选或无法确认来源时保留原目标。
- `ref` 换成坐标也在这一层。指针层只认 `selector` 或坐标；折叠线外的元素先滚到视口中心再读 rect。`page.fill` 的字段挂 `locate`，每次点击前才解坐标。
- 动作已生效后观察失败不把动作判失败：变更量或快照失败写 `snapshotError`（没附快照且页面已不在时只丢变更行），查新标签失败写 `note`。
- 报错原样上抛，不包 `{ ok: false }`；信封归 `transport.js`。这一层只保留 `<class>: ` 前缀。
- `tab.list` 同一次返回 `tabs` 与当前 `targetId`，由宿主统一渲染 target 标记。
- `window.candidates` / `window.attach` 只供 `/chrome` 命令；attach 清理新接管窗口的旧日志，换窗口时先释放旧窗口日志与调试器。cleanup 释放接管窗口时也摘日志与调试器，结果只回 `closed`。
- 改页面、导航、求值与悬停动作前标记动作时刻，供 `since: action` 网络过滤。
- 传了 `settleMs` 时，动作后先等页面安静，再查新标签、算变更、附快照。`page.snapshot` 也接受它，供导航后的首次读取。
- 传了 `diffText` 时，变更另附新增的正文行。「加载更多」只列新按钮没有用。
