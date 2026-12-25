# CHANGELOG

本文件记录用户可见变更；未发版的小节标「未发布」。更细的过程见 git log。破坏性变更标 **BREAKING**。

## 0.17.0 — 2026-12-26

- 打开、导航、点击、回车和滚动后，先等接口返回、页面安静再读取，不再读到空外壳。
- `text` 分行给出正文，标题带级别和可点击的引用，去掉站点导航；过滤命中附所在标题，短标签附下一行的值。
- `read` 去掉无名图标链接、重复链接和结构容器，导航链接合成一行名称，`status` 和 `alert` 排最前。过滤结果按行分组，并给出去掉跟踪参数的链接。
- 引用改用短号，例如 `@12`。
- 末步点击、回车或滚动返回新增正文；跳到新页时直接附预览。表格重绘不再淹没保存结果。
- 点击名称可省略末尾计数，长名称可只写开头；标题与链接同名时点链接。
- `["wait",3000]` 改为最多等 3 秒，页面安静就提前返回。`wait` 没等到而后面只剩读取时，继续读取。文字条件能找到 shadow DOM 里的内容。
- 可选参数可写 `null`，数字可写成字符串。读取整页正文的 `eval` 按 `text` 执行。
- `network` 自动附失败请求的响应体。
- 页面加载超时但地址已打开时，继续读取现有内容，不再报错。
- 修：任一命令超时后，网络和控制台日志静默丢失。
- 修：内部滚动列表里看不见的行，点击时报 `target moved or covered`。
- 修：窗口被盖住时滚动会挂到超时。
- 开发测试：`pnpm test:e2e` 换成取自真实需求的 7 个任务，并行执行，支持 `--jobs` 和 `--repeat`。
- 浏览器端同步到 0.17.0。升级后重新加载已解压的扩展，用 `/chrome status` 检查连接。

## 0.16.0 — 2026-12-26

- 修：`type` 的按键名写错时，文字已输入才报错，重试会重复输入。现在先校验再输入。
- 修：填写字段后再点击，字段被误报为页面增删，读不到随后出现的结果。
- 输入动作结果未知时，必须先单独读取一次才能继续输入，防止重复提交。
- `read` 可按行文字找控件，例如 `["read","客户77号"]` 会列出该行的按钮。
- 长列表里重复的同名控件只列前 3 个和总数，后面的控件不再被挤掉。
- 模态框打开时不再列出被挡住的控件，也不再和背景里的同名控件冲突。
- 末步过滤读取没命中，或 `wait` 等不到条件时，附当前页面预览。
- 替换字段后报告值是否与输入一致，不回显内容，密码不核对。
- `network` 过滤词没命中时附最近 5 条请求，并接受 `["network",true]`。
- 参数错误附正确写法，正文分页给出下一步。目标可以直接贴整行控件。
- 关闭对话框，或点击后紧跟 `tabs` 但没有新标签时，也会返回随后出现的结果。
- 开发测试只连接已打开的 Vivaldi，不再启动 Edge。
- 浏览器端同步到 0.16.0。升级后重新加载已解压的扩展，用 `/chrome status` 检查连接。

## 0.15.0 — 2026-12-23

- **BREAKING**：用 `/chrome on` 和 `/chrome off` 取代 `/chrome authorize on` 和 `/chrome authorize off`。开关只更新 Pi 状态栏，详细信息仍用 `/chrome status` 查看。
- **BREAKING**：`use` 和兼容入口的 `chrome_tab switch` 只激活标签，不再把窗口带到前台。
- `network` 默认隐藏扩展资源。明确查看时用 `["network","chrome-extension://"]`。点击或回车后紧跟网络列表会短暂等待匹配请求，并标记 `pending` 或 `failed`。
- 点击或回车后紧跟 `tabs` 会短暂等待异步开页。只跟随能确认来源的唯一子页，不再根据活动状态猜测目标。列表用 `*` 标记目标，用 `[active]` 标记窗口活动页。
- 无提交键替换字段后只报告字段是否变化，不回显输入值；正文保留 `main` 外可见的 `status` 和 `alert`。
- `wait` 的示例和报错说明正文直接写，不加 `text:`。只认 `css:` 与 `js:` 前缀，保留原有字面匹配。
- 开发测试：`pnpm test:e2e` 改为真实模型驱动 Pi 和 Vivaldi，会使用模型额度。原 7 项固定步骤改用 `pnpm test:smoke`。
- 浏览器端同步到 0.15.0。升级后重新加载已解压的扩展，用 `/chrome status` 检查连接。

## 0.14.0 — 2026-12-23

- **BREAKING**：工具名仍是 `browser`，每步改用数组。把 `{open:"https://example.org"}` 改成 `["open","https://example.org"]`，把 `{read:""}` 改成 `["read"]`。不再接受对象步骤、导航 `init` 或日志 `clear` 参数。输入时先指定目标，例如 `["type","搜索","pi","Enter",true]`。
- 末步导航会预览控件和正文节选。按名称定位改为精确匹配，同名按钮显示可用的行上下文。点击或回车后可短暂重读新控件和状态，不重复提交。
- 整批预检失败会明确提示没有执行任何步骤。运行中失败仍保留已完成进度。
- 浏览器端同步到 0.14.0。升级后重新加载已解压的扩展，用 `/chrome status` 检查连接。

## 0.13.1 — 2026-12-23

- 修文档：统一默认 `browser` 工具、兼容入口与旧五工具的说明，修正决策索引和模块清单。
- 浏览器端版本同步到 0.13.1。内容与 0.13.0 相同，升级后若提示版本不符，请重新加载解包扩展。

## 0.13.0 — 2026-12-23

- **BREAKING**：默认入口只注册一个 `browser` 工具，取代五个 `chrome_*` 工具。用法 `browser({steps:[{open:"https://example.org"},{read:""}]})`。需要旧接口时改用兼容入口 `src/extension/legacy.ts`。
- 一次调用可批量管标签、输入、等待、读取、日志和截图。执行前校验全部参数，返回精简结果，撤销授权后停止后续步骤。
- 浏览器端版本同步到 0.13.0。用 `/chrome status` 检查连接。

## 0.12.0 — 2026-12-22

- **BREAKING**：重命名字段：`timeout_ms` → `timeout`，`init_script` → `init`，`perCharacter` → `per_char`，`request_id` → `request`，`full_page` → `full`；移除 `chrome_see` 的 `full` 模式与 `chrome_act fill` 的多字段 `fields` 写法，`fill` 只接受定位 + `value`。
- **BREAKING**：`output.textChars` 默认从 18,000 降为 4,000；`chrome_see` 的 `query` 结果附正文摘录，`text` 优先使用 `main` 正文并保留标题树。
- `chrome_tab new` 与点击、输入、填充、按键打开的新标签先等加载，再记为会话 target；`tab.new` 返回加载后的 id、标题和 URL。
- 去掉扩展里旧字段名兼容别名。
- 浏览器端版本同步到 0.12.0。升级后若提示版本不符，请重新加载解包扩展。

## 0.11.0 — 2026-12-22

- **BREAKING**：`chrome_see` 的日志列表改为纯文本行：控制台 `level text`，网络 `id status method shortUrl [耗时] [redirected]`；空列表输出 `no records`，说明另起 `note:` 行，超限保留较新记录并在首行标省略数。单条请求详情、`eval` 值和 `chrome_cdp` 结果改为紧凑 JSON；超限时先缩短长字符串，再丢弃数组旧项并标 `_truncated`。
- **BREAKING**：快照 ref 前缀改为 4 位 base36 随机数，短文档的 ref 更短。
- 压缩默认工具面：`chrome_act` 与 `chrome_see` 去掉 schema 里的动作分支约束，参数校验保留在执行器并仍于浏览器命令前拒绝非法字段；schema 只留扁平字段、类型、枚举和说明。
- 单步动作结果直接附变更元素行和新 ref；batch 步骤只留变更计数。`chrome_act` 提示优先用 batch，`chrome_see` 提示动作 diff 已显示变化时可跳过快照。
- 修：修饰键 keyDown 只带此前已按住的修饰位，修复 Control 等组合键缺少 keydown 的问题。
- 浏览器端版本同步到 0.11.0。升级后若提示版本不符，请重新加载解包扩展。

## 0.10.0 — 2026-12-21

- **BREAKING**：`/chrome attach` 改为接管整个窗口，窗口里的 HTTP(S) 标签都能操作，之后新开的也算；再次执行切换到另一个窗口并释放旧窗口，移除 `/chrome detach`。接管窗口里的用户标签永不关闭。
- 浏览器端版本同步到 0.10.0。升级后若提示版本不符，请重新加载解包扩展。

## 0.9.0 — 2026-12-21

- `chrome_see` 的 `text` 支持 `query` 按行过滤与 `offset`/`limit` 分页，截断时末尾给 `nextOffset`。
- 快照保存控件身份与草稿状态，动作前重新核对；元素替换或复用行内容变化报 stale，点击被遮挡或移动报错，`type replace` 不覆盖用户刚改的字段。
- `chrome_see` 的网络列表支持 `since: "action"`，只给上次动作之后观察到的请求；重定向继承首跳归属。
- 错误区分命令未执行与结果未知；结果未知的步骤不被 `batch` 的 `optional` 跳过，先查页面状态再重试。
- 新增 `/chrome attach` 与 `/chrome detach`：用户选择并确认后可驱动其他窗口的 HTTP(S) 标签页；接管标签永不关闭，会话结束只释放。
- 浏览器端版本同步到 0.9.0。升级后若提示版本不符，请重新加载解包扩展。

## 0.8.0 — 2026-12-21

- **BREAKING**：新会话和子代理不再继承其他会话的授权。同一会话 `/reload` 保留授权选择和目标页。
- 修：跨文档的旧 ref 失效；纯数字 `tab` 只匹配 id；动作成功后观察失败不再提示重做。
- 精简快照和动作回执。支持同源 iframe、关联标签和控件状态变化；不回显输入值。网络列表只返回摘要，`query` 按 URL 过滤，`clear` 只清命中项。
- 滚动支持定位、位移校验与补偿。多个文件输入框时用 `ref` 或 `selector` 选择。`eval` 支持 `timeout_ms`。
- 缩短长标题和 URL，按结构裁剪 JSON，批量输出只保留完整步骤。
- 浏览器端版本同步到 0.8.0。升级后若提示版本不符，请重新加载解包扩展。

## 0.7.1 — 2026-12-17

- 修：codemode 的 batch 步骤展示完整字段；`chrome_act` 的 `wait` 说明写明需要 `kind` 和 `value`，`timeout_ms` 是条件等待上限而不是休眠。调用格式与校验不变。
- 浏览器端版本同步到 0.7.1。升级后若提示版本不符，请重新加载解包扩展。

## 0.7.0 — 2026-12-17

- **BREAKING**：`chrome_act` 的 `type` 改用 `key` 发送输入后的按键，移除旧 `press` 字段。`type` 和 `press` 可选传 `ref`、`selector` 或 `x`+`y`，先点击目标再输入；省略则作用于当前焦点。
- `chrome_act` 的 `fill` 支持顶层定位 + `value` 的单字段写法，同时保留多字段 `fields`。参数 schema 按动作拒绝混用字段，工具说明和默认规则继续压缩。
- **BREAKING**：`chrome_tab switch` 成功后更新本会话默认 target；关闭当前 target 时清空。
- 浏览器端同步到 0.7.0。升级后若提示版本不符，请重新加载解包扩展。

## 0.6.0 — 2026-12-17

- **BREAKING**：日志列表从逐行文本改为 JSON 对象，含 `records` 和可选的 `note`。日志、eval 返回值和 CDP 结果按结构裁剪，字符串也用 JSON 表示。网络文本体分别标记是否截断。
- **BREAKING**：`type` 和 `fill` 默认整段插入。依赖逐字符按键事件的页面请用 `type` 并传 `perCharacter: true`。
- 桥停服时关闭旧连接，拒绝新请求。排队最多 120 秒，取走命令后才开始执行计时。
- 可选 `tab` 为空白时按省略处理。`switch`、`close` 仍需要非空白值。
- 隐藏页改为直接滚动文档并核对位置，最多尝试 3 次。
- `/reload` 保留会话授权与显式关闭。无记录的新会话可继承同进程内任一运行中会话的授权，包括子代理。
- 浏览器端同步到 0.6.0。升级后若提示版本不符，请重新加载解包扩展。

## 0.5.3 — 2026-12-11

- 修：`chrome_act` 的批量步骤和末尾快照共用 30 秒预算。
- 修：动作不会吃掉下次快照要显示的变化。重定向的每一跳保留各自的状态和耗时，正文只属于最后一跳。
- 修：配置和默认截图目录跟随 Pi，支持 `PI_CODING_AGENT_DIR` 中的 `~/`。
- 浏览器端版本同步到 0.5.3。升级后若提示版本不符，请重新加载解包扩展。

## 0.5.2 — 2026-12-11

- 修：`chrome_tab switch` 的说明注明默认操作标签不变。要操作切过去的标签，请显式传 `tab`。
- 浏览器端版本同步到 0.5.2。升级后若提示版本不符，请重新加载解包扩展。

## 0.5.1 — 2026-12-11

- 修：codemode 能看到 `chrome_see` 的参数。`chrome_act` 标明点击、等待和输入的参数填法。调用格式与校验不变。
- 浏览器端版本同步到 0.5.1。升级后若提示版本不符，请重新加载解包扩展。

## 0.5.0 — 2026-12-10

**BREAKING**：更新 `chrome_act` 与 `chrome_see` 调用。旧格式不再兼容。

- 批量步骤直接传单步字段，例如 `{ action: "click", ref: "e1" }`，不再套 `args`。
- 拖拽改用 `from` 和 `to`。每端传 `{ ref }`、`{ selector }` 或 `{ x, y }`；不再接受 `from_*` 和 `to_*`。
- 快照字段不能和日志字段混用。`clear` 只用于日志列表。`type` 向当前焦点输入，不接受定位字段。
- 浏览器端版本同步到 0.5.0。升级后若提示版本不符，请重新加载解包扩展。

## 0.4.8 — 2026-12-10

- 无运行时变更：入口拆到 `extension/`，模块页、决策和 README 一并改写。升级不改变工具行为。

## 0.4.7 — 2026-12-05

- 修：`chrome_act` 的必填参数与 `batch` 子步骤改在宿主侧先查：缺参或参数冲突直接报 `bad_args`，不再发一趟注定失败的桥请求；`batch` 的错误点明第几步。
- 修：`type` 既不写 `text` 也不写 `press` 时报 `bad_args`，不再回 `ok: type ""`；`drag` 的 `from_*`、`to_*` 空串按「没写」处理，与 `click` 的定位规则对齐。

## 0.4.6 — 2026-12-04

- 修：没用浏览器时退出不再卡 5 秒。只有建过 target 或扩展连着才发 `automation.cleanup`。
- 修：`chrome_act` 的 batch 语义：子步骤不接受嵌套 batch；缺 `tab` 时继承顶层；顶层 `see` 在 batch 完成后同样生效；`navigate` 与 `wait` 的超时按剩余预算收紧。
- 修：扩展侧的内存与错误处理：网络计时表随淘汰同步清理，`debugger` 缓存随 detach 清理，清理失败不再盖掉原始错误，`document.body` 为 null 按空页面处理，后置快照失败不再把动作判为失败。
- 修：桥的 `/command` 在连接断开时取消在途命令；请求体有大小上限；非法 JSON 回 400；响应已发头时不再二次写。
- 修：`screenshot.keepNewest` 小于本批张数时不再报错。整批照常落盘，先清旧图。
- 修：`parseChord` 不再把单字母强转大写；补 `Space` 与 `F1`-`F12`。
- 加：扩展的桥端口可在 `chrome.storage.local` 的 `bridge.port` 里改（默认 17318）。端口冲突与 `extension_missing` 的文案点明两侧必须一致。

## 0.4.5 — 2026-11-28

- 无运行时变更：去掉没人 import 的 `@earendil-works/pi-ai` peer 依赖，装包时不再要求宿主提供它。

## 0.4.4 — 2026-11-25

- 无运行时变更：README 封面图挪到标题下面，语言切换挪到封面之后。
- 语言切换不再用加粗表示当前页：当前语言写成纯文本排第一，另一个才是链接，如 `English | [简体中文](README.zh-CN.md)`。

## 0.4.3 — 2026-11-25

- 无运行时变更：README 加封面图，左边是已登录的 Reddit 标签页，右边是 pi 会话用 `chrome_seek` 取出信息流里的帖子链接。
- 封面链接用 `raw.githubusercontent.com` 绝对地址：`assets/` 不在 `files` 里，相对路径在 npm 页面上是死链。

## 0.4.2 — 2026-11-21

- 快照的元素清单与 `eval` 的返回值有了字符预算：`output.refsChars` 默认 8,000、`output.evalChars` 默认 4,000，配置从 11 个标量字段变成 13 个。清单被裁时正文补一行 hint，写明是哪个配置裁的、还有多少没显示，免得模型把「只看到 40 个」读成「页面只有 40 个」。
- `eval` 与 `chrome_cdp` 的返回值超预算时按结构剪：能 parse 成 JSON 就留前几项、前几个键，末尾补一条 `… N more dropped`，预览仍是合法 JSON，模型还能 parse 后继续取；剪不动结构的普通长字符串才退回按字符切。`chrome_cdp` 复用 `output.evalChars`，没有新配置项。**行为变更**：超长返回值的截断说明不再是一整段字符切面。
- 快照采集穿透明开的 shadow root：宿元素 → 影子树 → light 子树，先序遍历，ref 编号跟着这个顺序。closed root 与 iframe 仍然进不去；shadow 里的元素只认 ref，selector 停在 light tree，报错会点名用快照给的 ref。
- `opened` 行直接给出下一步的 tab id：尾巴从 `(pass tab=8 or chrome_tab switch; no need to list)` 缩到 `(next: tab=8)`；`chrome_tab` 规则改成从清单或 `opened` 行取 id，不再为拿一个 id 单独列一次。
- 规则并成文本加了 1,000 字符的护栏，当前 10 条 811 字符。规则不进序列化的工具面，那边量不到。

## 0.4.1 — 2026-11-09

- 给模型的提示词按兄弟包的体量重写：默认工具面从 7,710 字符降到 2,486。工具说明一句话；参数说明只写 schema 读不出的默认值、单位、副作用与名称碰撞；规则从 11 条降到 9 条。
- 错误文案同步收短。`page_error`、`bad_args`、`tab_not_found`、`tab_ambiguous`、`aborted`、`extension_version` 的 hint 只留下一步动作；`aborted` 与 `extension_version` 各自的多种说法合成一句。类别判断不变，只是文案更短。
- 规则的 `chrome_act: ` 前缀改由工具自己拼。`tools.<id>.name` 改名后规则跟着改名；`guidance.<id>.promptGuidelines` 只写句子即可。**行为变更**：写过旧前缀的配置会看到重复的工具名，删掉配置里的名字即可。

## 0.4.0 — 2026-11-09

- **BREAKING**：跨桥的错误回包从字符串变成 `{ class, message }`。宿主读 `details.error` 拿到的是对象，类别不再靠解析消息前缀。装扩展的那一侧要同步升到 0.4.0 并重新加载扩展，否则错误消息降级成一句兜底文案。
- 错误类别收敛成一处：12 个类别与各自的 hint 只有 `protocol` 一份权威表。扩展在回包时把内部前缀折成信封，桥在边界校验类别，认不出的一律归 `page_error`。

## 0.3.4 — 2026-11-09

- 点击、输入、按键、悬停、拖动、滚轮不再把浏览器窗口带到前台：页面不可见时先发 `Emulation.setFocusEmulationEnabled`，让页面自报 visible 并接受可信 CDP 输入；等 6×50ms 仍不可见才报 `page_error` 并说明原因。
- `/chrome authorize on` 第一次就干净成功：桥改在 `session_start` 起，授权命令只改策略，不再打印扩展连接状态；连接状态与装扩展三步只由 `/chrome status` 报。
- 新会话的第一个浏览器工具调用给扩展 2 秒首次轮询宽限，不再和扩展的 1 秒轮询抢跑；见过但过期的扩展仍立即报 `extension_missing`。

## 0.3.3 — 2026-11-09

- `chrome_see` 的 `text` 与 `full` 重新带上正文：此前只遍历元素节点，文本节点全部漏掉，读出来只有标题与结构。`refs` 的 500 字摘要同理。
- `chrome_act fill` 的字段可以直接用快照里的 `ref`，不必再写 `selector`；每次点击前才解析 ref 并滚进视口，前一个字段的滚动不会让后一个坐标失效。
- 陈旧 ref 不再静默点到页面左上角：元素已脱离文档时报 `ref e12 is stale; take a new snapshot`，同时清掉该引用。
- 键盘每个键成对发 `keydown` 与 `keyup`；`Ctrl+A` 这类组合键会真实按下并松开修饰键。页面用 `keyup` 做校验或挂快捷键时不再收不到事件。
- `type` 追加前先把光标移到末尾。点击落在字段中间，文字也不会插进已有内容中间。
- `drag` 按下前先把指针移到起点，靠 `:hover` 才出现的拖拽把手也能抓住。
- 视口截图不再传 `clip`：页面滚动后截的是当前视口，不是文档左上角。
- 调试器挂载会自愈：先摘掉同标签的残留会话，Chrome 短暂拒绝时重试一次。
- 标签关闭时清掉快照基线与日志缓冲；日志写存储失败不再中断抓取，读日志时附注原因。
- 轮询循环抛错后也能重新起轮，不再永久停摆。

## 0.3.2 — 2026-11-09

- 一次卡住的 CDP 调用不再让整个浏览器控制停摆：命令带 `remainingMs`，扩展到期就摘下调试器（在等的调用随之失败）、回 `timeout:`，轮询接着转。此前一条命令永不返回，后面所有命令都取不走，只能重载扩展。
- `chrome_tab list` 没有标签时回 `no tabs in this session yet`，不再回空字符串。
- 点、输入、填、按键顺带开出新标签时会报一行 `opened: +1 8 * 标题 url`。此前目标标签的 URL 不变，模型把「回车开了新页」当成「回车没生效」，又按一遍，开出三个一样的标签页。

## 0.3.1 — 2026-11-09

- `/chrome authorize on` 第一次就成功：不再要求扩展此刻已连上再授权。扩展按轮询连上来，此前命令在起桥后立刻查连接台账，那一刻还没连上，所以第一次必然报 `extension_missing` 且不授权。现在先授权，没连上时把装扩展的三步加在结果后面。

## 0.3.0 — 2026-11-09

- `/chrome authorize off` 之后五个工具真的消失：注册时按 `policy.authorizeOnStart` 决定活动状态，`authorize on` 挂上、`off` 摘掉，模型工具表与 codemode 描述一起变。此前授权只拦调用，工具定义一直在。

## 0.2.0 — 2026-11-09

- **BREAKING**：删掉 `prompt.guidelines`。默认三条规则搬进 `chrome_act` 自己的 `promptGuidelines`；跨工具的规则写 AGENTS.md。写了这个键的配置会以 `prompt: unknown key` 启动失败。
- `/chrome` 有参数补全：输入 `/chrome ` 列子命令，`/chrome authorize ` 列 on 与 off，每项带一句说明。
- 关掉某个工具后，系统提示里不再留下点名它的规则：此前全局规则里的三条 `chrome_act` 规则在关掉 `chrome_act` 后仍然保留。
- **BREAKING**：删掉 `policy.background` 与 `/chrome background`。点不动页面时由输入路径自己把标签与窗口带到前台；读操作照样不打扰。写了这个键的配置会以 `policy.background: unknown key` 启动失败。
- 输入前的可见性检查改成自救：不可见就激活标签、把窗口带到前台，仍不可见才报错并说清原因（标签非活动、窗口最小化、被盖住）。
- `chrome_tab new` 建的新标签在自己的窗口里是活动标签，不再出现「新标签点不动」。
- README 说清自动化窗口不聚焦地打开、第一次点击或打字会把它带到前台。

## 0.1.1 — 2026-11-09

- 补中文 README：`README.zh-CN.md`，英文版顶部有切换链接，npm 包同时收录两份。

## 0.1.0 — 2026-11-08

首版。

- 五个工具：`chrome_act`（navigate、click、type、fill、press、hover、drag、scroll、upload、eval、wait、batch）、`chrome_see`（refs、text、changes、full，另可取 console 与 network 日志）、`chrome_tab`（list、new、switch、close）、`chrome_vision`（截图落盘）、`chrome_cdp`（裸 CDP 调用）。
- `/chrome` 命令：`authorize on|off`、`background on|off`、`status`。扩展装好之前，命令与工具都报 `extension_missing` 并给出装扩展三步。
- 本地桥：只绑 `127.0.0.1`，多 Pi 会话共用一个服务端，其余退成客户端。扩展每 100 毫秒轮询一次。
- 每个会话一个独立的浏览器窗口：动作在本次会话的 target 里执行，别的窗口不动，退出时按配置关掉标签。
- 截图默认落在 `<agent dir>/pi-browser-use-lite/screenshots`，跟着 `PI_CODING_AGENT_DIR` 走，不写进家目录的 `~/.pi/screenshots`。
- 发布：`CHANGELOG.md` 与 `browser-extension/` 一起进 `files`。用户从 npm 装到扩展源码后 load unpacked。
- 扩展版本落后于包时自己重载一次，不必再去扩展页手动刷新。
- 轮询断了由扩展的 1 秒定时器重起；`chrome.alarms` 只作服务工作进程被回收后的兜底。
- `chrome_act eval` 省掉超长 `data` 时，说明接在正文末尾；此前这条说明到不了模型。
- 包内带 `README.md`：安装、配置、开发各一节，扩展目录由 `/chrome status` 打印。
