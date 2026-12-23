# snapshot

- 采集与裁剪分家：页面脚本按需采集，`changes` 与带 `query` 的 `refs` 省略坐标、标题树和正文；模式裁剪、diff 与上限在包装层，脱离浏览器可测。
- 读取基线按标签存 `storage.session`，换模式也沿用。动作前后的临时基线不写入它，否则附带的 `changes` 快照会读到已经被动作消耗的差异。临时基线与变更量走 light 采集。点击或回车后紧跟无过滤首屏 `text` 时，临时基线也收集正文以判断是否需要短暂重读。正文保留 main 外可见的状态和警告。替换字段后按原 ref 在页内比较草稿，只报告是否变化，不确认内容完全一致；动作附带的变更与快照复用同一份动作后采集结果。
- `maxElements` 与 `textChars` 由宿主传入，扩展侧不留第二份默认值。
- 元素字符预算不在这里：一行渲染成什么样由宿主 `format/elementLine` 决定，扩展只管条数。
- 遍历进 open shadow root，顺序是宿元素 → 影子树 → light 子树，ref 跟着这个顺序。关闭的 root 读出来是 `null`，静默跳过。同源 iframe 最多进 3 层，顶层优先按文档顺序；跨域 iframe 不进入并计入 `blockedFrames`，在 hints 里提示。
- 文档 token 是 4 位 base36 随机前缀（32 位随机数对 36^4 取模），子文档追加文档序号；ref 形如 `<token><序号>e<n>`，iframe 带 `frame: f<序号>`。元素跨文档时坐标换算到顶层视口，滚入视口也会带祖先 frame。
- shadow root 里的元素只有 ref 一条路；selector 走顶层及同源 iframe 的 light tree。
- 遍历没有节点数上限，`checkVisibility` 每个节点调一次，重页面耗时随节点数线性增长。
- ref 只在页面存活期间有效。保存控件身份（角色、名称、文本、行键、表单、关键属性）；元素被换掉、虚拟行复用导致身份变化时报 stale。点击前核对命中元素，被遮挡或移动就报错；`type replace` 清空前核对焦点与字段内容未变。每次采集顺手清掉失效 ref；观察型采集发现字段草稿变化时换新 ref，不输出值。
- 指针动作传 `scroll`，元素不在视口里时先滚到中心；读取步骤不传，读页面不改滚动位置。
- `document.body` 可能是 `null`，这时按空页面返回，不抛。
- 标签关闭时删基线键。
- 元素状态并入元素：`type` 与 checked/disabled/selected/expanded/filled 布尔；字段不回传 value，contenteditable 不回传正文，页面正文跳过表单控件与可编辑内容。password 的名称不取 placeholder、正文或输入值，字段名取显式 label、aria 或 placeholder。
- 模式裁剪：`refs` 不带标题树、变化或正文；只有无 query 且没有元素时才给 500 字摘要，带 query 给命中元素、正文摘录与 hints，其余给元素与 hints；带 `query` 时只给链接元素附 `href`，解析为绝对地址并随元素预算裁剪；`query` 支持字符串或非空字符串数组，不分大小写子串匹配，数组命中任一关键词，不解析正则。`text` 给标题树、正文与跨域 frame 提示，带 `query` 时按行过滤并可按 `offset`/`limit` 分页，截断补 `nextOffset`；`changes` 只给差异。空字段不输出。宿主渲染 `refs` 的 query 结果时隐藏 url/title。所有快照返回 `tabId`，宿主在首行显示 `tab: <id>`。
- `changes` 按 ref 配对，比较角色/标签、可见标签与 checked/disabled/selected/expanded/filled 状态，忽略位置与值；行格式如 `~ <ref> checkbox "Accept" checked`，两个控件互换标签或状态也能检出；整块输出含表头与缩进不超过 600 字符、20 条，末行注明丢弃数。`changesSince` 返回变更计数与有内容的 `lines`；动作附带的变更块共用同一份差异行。
- 注入先用 `chrome.scripting`，被权限拒绝就由调试器通道送同一份源码。
