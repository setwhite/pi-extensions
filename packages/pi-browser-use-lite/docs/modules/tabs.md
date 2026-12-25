# tabs

- 配置值与 `sessionKey` 随命令传入，扩展侧不留副本；缺了就抛错。
- 一个 `sessionKey` 一个窗口，窗口 id 记在台账里。窗口被用户关掉后，下一次 `tab.new` 重开并改记新窗口。
- `tab.list` 列本会话窗口与接管窗口里的标签，按窗口查询并按标签 id 去重。
- 参数用 camelCase；宿主执行器已把 SPEC-0001 的字段转好。
- 窗口用 `focused: false` 建，不抢前台。新标签在自己的窗口里永远是活动标签，激活标签不改窗口焦点。
- 窗口刚建时用它自带的标签，不再多建空标签。建窗口不带 url：Vivaldi 的 `chrome.windows.create({ url })` 可能不 resolve。窗口建成空页后再用 `chrome.tabs.update` 导航。
- `tab.activate` 只激活标签，不改变窗口焦点。接管窗口也一样。窗口被遮挡时页面可能仍是 `hidden`，输入前由[输入模块](pointer.md)处理。
- `tab.new` 与 navigate 共用一个加载等待：先挂 `onUpdated` 再查或改标签，complete 可能在两步之间到达，已经 complete 就直接返回。更新失败或超时要取消等待。`tab.new` 带 `timeoutMs` 时等加载后返回 id、标题和 URL。加载超时但地址已提交，不算失败，返回 `loading: true`：慢页面的正文多半已经可读。
- `finally` 里的 init script 清理只在调试器还挂着时发，并吞掉失败，避免盖掉导航真正的错误。
