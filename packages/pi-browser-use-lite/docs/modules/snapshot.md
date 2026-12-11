# snapshot

- 采集与裁剪分家：页面脚本一次采全部可见数据，4 个模式共用；模式裁剪、diff 与上限在包装层，脱离浏览器可测。
- 读取基线按标签存 `storage.session`，换模式也沿用。动作前后的临时基线不写入它，否则附带的 `changes` 快照会读到已经被动作消耗的差异。
- `maxElements` 与 `textChars` 由宿主传入，扩展侧不留第二份默认值。
- 元素字符预算不在这里：一行渲染成什么样由宿主 `format/elementLine` 决定，扩展只管条数。
- 遍历进 open shadow root，顺序是宿元素 → 影子树 → light 子树，ref 跟着这个顺序。关闭的 root 读出来是 `null`，静默跳过。
- shadow root 里的元素只有 ref 一条路；`querySelector` 停在 light tree。iframe 里的内容仍然进不去。
- 遍历没有节点数上限，`checkVisibility` 每个节点调一次，重页面耗时随节点数线性增长。
- ref 只在页面存活期间有效。元素已被换掉时报 stale，不拿 `(0,0)` 去点；每次采集顺手清掉失效 ref。
- 指针动作传 `scroll`，元素不在视口里时先滚到中心；`chrome_see` 不传，读页面不改滚动位置。
- `document.body` 可能是 `null`，这时按空页面返回，不抛。
- 标签关闭时删基线键。
- 注入先用 `chrome.scripting`，被权限拒绝就由调试器通道送同一份源码。
