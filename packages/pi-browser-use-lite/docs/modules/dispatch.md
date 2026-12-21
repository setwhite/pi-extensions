# dispatch

- target 解析只在 `dispatch` 做一步，不进处理函数。只有“命令作用在哪个标签”需要会话信息。
- 拿到标签先开日志抓取，本扩展发起的导航从发命令那一刻就在抓。
- 哪些动作改页面由 `CHANGED_ACTIONS` 定，这一层只在动作前后各拍一次快照；变更量用 light 采集，随动作附带快照时复用同一份完整采集结果。
- `OPENING_ACTIONS` 的四个动作在前后各查一次窗口标签 id；点链接与回车提交可能走 `target=_blank`。没多出标签就不带 `opened`。
- `ref` 换成坐标也在这一层。指针层只认 `selector` 或坐标；折叠线外的元素先滚到视口中心再读 rect。`page.fill` 的字段挂 `locate`，每次点击前才解坐标。
- 动作已生效后观察失败不把动作判失败：变更量或快照失败写 `snapshotError`（没附快照且页面已不在时只丢变更行），查新标签失败写 `note`。
- 报错原样上抛，不包 `{ ok: false }`；信封归 `transport.js`。这一层只保留 `<class>: ` 前缀。
- `tab.candidates` / `tab.attach` / `tab.detach` 只供 `/chrome` 命令；attach 与 detach 清理对应标签日志，attach 换目标时先放掉旧标签。cleanup 释放接管标签时也摘日志与调试器，结果只回 `closed`。
- 改页面、导航、求值与悬停动作前标记动作时刻，供 `since: action` 网络过滤。
