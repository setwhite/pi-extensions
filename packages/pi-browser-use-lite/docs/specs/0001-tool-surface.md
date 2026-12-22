# 0001 工具面与模块化

## 问题与方案

pi-chrome 有 23 个工具，公共参数在每个工具里重复声明。实现以 pi-chrome v0.15.57 为底本删减（[DEC-0010](../decisions/0010-pi-chrome-as-base.md)），工具面收束到 5 个分派器式工具，名单固定，可逐个关闭或改名（[DEC-0011](../decisions/0011-fixed-tool-surface.md)、[DEC-0009](../decisions/0009-tool-switches-and-prompts.md)）。

链路不变：Pi 扩展 → 本地桥 → Chrome 扩展 → 页面。输入走 `chrome.debugger` 的受信任事件，失败直接报错，不回退页面内合成事件（[DEC-0012](../decisions/0012-trusted-input-via-debugger.md)）。

## 工具面

5 个工具。公共参数只有 `tab`（可选字符串：标签页 id、URL 子串或标题子串）。纯数字的 `tab` 只按标签 id 精确匹配，不回退到 URL 或标题子串。可选 `tab` 为空或只有空白时按省略处理，默认使用本会话的自动化 target。

参数 schema 保持根对象扁平，只声明类型、枚举、字段名与说明。动作必填参数、互斥字段与多余字段由执行器在发命令前按动作拒绝，避免宿主不展开 `dependentSchemas` 时出现校验缺口，也避免序列化体积随动作分支膨胀。默认工具面序列化体积 ≤ 6,500 字符。

默认全开，名字不变。按配置注册：可逐个关闭，可改名，可整段替换文案。

**`chrome_act`** — 交互分派器。`action` 必填。共享参数只有 `see`：值为 `chrome_see` 的 `mode` 字符串，或 `{ mode, query, selector, offset, limit }` 对象。动作完成后附一次快照；执行器把快照选项随动作一起发给扩展，复用同一次采集。带 `selector` 时动作后改走独立 `page.snapshot`。动作已生效后快照失败不把动作判失败，正文写 `snapshot unavailable: <原因>`，`details.snapshotError` 记原因。`batch` 也在整批跑完后附一次。

| action | 关键参数 | 行为 |
|---|---|---|
| `navigate` | `url`、`init` | 导航并等加载 |
| `click` | `ref` / `selector` / `label` / `x`+`y` | 真实鼠标点击 |
| `type` | `text` 或 `key`，可带 `replace`、`per_char` 和可选定位 | 默认整段插入。带定位先点击目标；`key` 在输入后发送；`replace` 先清空，`per_char: true` 逐字符发键 |
| `fill` | 单个定位 + `value` | 对该字段一次 `Input.insertText` 整体替换 |
| `press` | `key`，可带可选定位 | 单键或组合键。组合键写成 `Ctrl+A`。带定位先点击目标 |
| `hover` | `ref` / `selector` / `label` / 坐标 | 指针移动 |
| `drag` | `from`、`to` | 指针拖拽。每端选 `{ ref }`、`{ selector }`、`{ label }` 或 `{ x, y }` |
| `scroll` | `dy`、`dx`，可选 `ref` / `selector` | 滚动并返回实际位移；不接受 x/y 坐标 |
| `upload` | `paths`，可选 `ref` / `selector` | 截获 file chooser；不接受 x/y 坐标；目标必须是 `input[type=file]` |
| `eval` | `js`、`timeout` | 页面求值并等 Promise。默认 30 秒；`timeout` 覆盖求值期限，桥侧多留 2 秒 |
| `wait` | `kind`、`value`、`timeout` | `kind` 取 `selector` / `expression` / `text` |
| `batch` | `steps`、`see` | 顺序执行，最多 50 步。步骤与单步用同一组字段，不套 `args`。步骤可带 `optional`，不能再是 `batch`，未写 `tab` 时用顶层的 |

`type`、`fill`、`press` 的可选定位也接受 `label`；`scroll`、`upload` 只接受 `ref` / `selector`。`label` 先查快照，按可访问名称精确、可见文本精确、名称子串、文本子串的顺序找唯一命中；多候选返回候选与 ref，不执行动作；无命中时返回候选列表。

单步动作结果在未传 `see` 时直接附带缩进的变更行（新增元素的 ref 就在行里），省掉一次补读快照；`batch` 的步骤只留判定行和变更计数，不展开每步变更行。`batch` 失败时正文保留已完成步骤结果、已完成数量与失败步骤位置；`optional` 只跳过结果已知的失败，`execution: unknown` 不跳过。`click`、`type`、`fill`、`press` 打开新标签时先等它加载，再把它更新为本会话 target。

**`chrome_see`** — 选快照、日志列表或单条网络请求。快照不带 `logs`、`request` 或 `clear`。`mode` 取 `refs`（默认）、`text`、`changes`。

| mode | 给什么 | 默认上限 |
|---|---|---|
| `refs` | 页面身份、元素（含状态与 frame）、hints；无元素时附 500 字摘要。带 `query` 时给命中元素、正文摘录和提示 | 元素 80 个。不给标题树、变化或正文；带 `query` 时另给正文摘录 |
| `text` | 标题树在前，正文在后；跨域 iframe 计数写入 hints。带 `query` 按行过滤，带 `offset` / `limit` 分页，截断时末尾给 `[next offset=N]` | 4,000 字符 |
| `changes` | 只给上次快照之后的差异，不重复页面身份 | 600 字符 |

`refs` 带 `query` 时，命中的链接元素在元素预算内附 `href`，其他元素不附。每次快照首行给 `tab: <id>`。`changes` 按 ref 配对，比较角色或标签名、可见标签与布尔状态（checked、disabled、selected、expanded、filled）。只报增、删、改。不报位置移动与值变化。整块输出含表头与缩进不超过 600 字符、最多 20 条，超出时截断并在末行注明丢了几条。动作前后的临时基线不推进读取基线；变更计数与变更行共用同一份差异实现，扩展在应答里返回 `{ added, removed, updated, lines? }`。

| 参数 | 作用 |
|---|---|
| `query` | 不分大小写子串；字符串或非空字符串数组，数组匹配任一关键词，不解析正则。快照查找并排序返回 ref；`mode: text` 按行过滤；`logs: network` 按 URL 过滤 |
| `offset`、`limit` | 仅 `mode: text`：从正文偏移读一段，默认 `limit` 等于 `output.textChars` |
| `since` | 仅 `logs: network` 列表：`action` 只给上次动作之后观察到的请求 |
| `ref` | 深查单个元素 |
| `selector` | 按 CSS 选择器深查单个元素 |
| `logs` | `console` 或 `network`；`query` 只允许与 `network` 一起传 |
| `request` | 取单条请求详情 |
| `clear` | 读完清空日志列表；带 `query` 的 network 只清命中请求；不能和 `request` 一起传 |

日志列表不返回 JSON 记录数组。宿主把记录压成行：控制台每条 `level text`（换行转义），网络每条 `id status method shortUrl [耗时] [redirected]`，URL 截到 180 字符；空列表输出 `no records`，扩展给的 `note` 另起一行。超过 32,000 字符时保留较新的记录，首行给 `[truncated: N earlier records omitted]`。单条网络请求详情仍是紧凑 JSON，由 `fitJson` 在正文预算内裁剪，发生截断时标 `details.truncated`。

日志按标签页各存一份，从该标签页本次导航的 `webNavigation.onCommitted` 起抓，跨后续同标签页的导航保留，直到 `clear`。`console` 上限 500 条，`network` 上限 1,000 条，满了丢最旧的。`network` 列表只回 id、方法、URL、状态、耗时和为真时的 `redirected`；`request` 详情保留完整记录，请求体与响应体各截到 200,000 字符，文本体附 `requestBodyTruncated` 或 `responseBodyTruncated`。`query` 按 URL 子串不分大小写过滤；`clear` 无 `query` 时清空全部并清起点表，带 `query` 只删命中项；`since: action` 只标记上次动作开始的请求，重定向继承首跳归属；抓不到就在 `note` 里说明，不阻塞导航。

快照隐私：只输出元素类型与布尔状态，不回传输入值、可编辑正文或字段正文；password 的名称不取 placeholder、正文或输入值；页面正文跳过表单控件与可编辑内容；`changes` 不含值；network 摘要滤掉请求/响应体与头。快照保存控件身份，动作前重新核对，元素被替换或用户改动时拒绝执行旧 ref。

**`chrome_tab`** — `action` 取 `list`、`new`、`switch`、`close`。`switch` / `close` 需要非空白 `tab`。`new` 可选 HTTP(S) `url`，等标签加载完成并返回加载后的 id、标题和 URL；`new` 与 `switch` 成功后更新本会话默认 target，并接受共享的 `see`。`list` 首行给 `target: <id|none>`，每行标出 target 与 active；`list` / `close` 不接受 `see`。`tab` 命中多个标签时报错，列最多 5 个候选。

**`chrome_vision`** — 截屏。参数 `full`，加公共的 `tab`。格式取 `screenshot.format`，路径自动生成在 `screenshot.dir` 下。结果只给文件路径，不回传 base64。整页高度超过 4 倍视口时改按屏截，文件名带序号。

**`chrome_cdp`** — 原始 CDP 逃生口。`method` 必填，`params` 可选，在目标标签页上调用。结果按 `output.evalChars` 裁剪。

## 结果信封

每个工具返回 `{ content, details }`。`content` 是给模型读的英文文本，上限 32,000 字符；普通文本截断时在末尾注明截了多少，JSON 按结构裁剪。`details` 放结构化数据，供 TUI 渲染与测试断言。

| 工具 | `content` | `details` |
|---|---|---|
| `chrome_act` 的交互类 | 判定行（`ok: click e12`、`ok: scroll dy=34`；`type` 不回显输入文本）、非零变更行（`changed: +1 -0 ~2`）、单步未传 `see` 时缩进的变更行、新标签行、可选快照（失败时 `snapshot unavailable: <原因>`） | `{ ok, action, changed?, opened?, snapshot?, snapshotError?, ref? }` |
| `chrome_act` 的 `batch` | `ok: batch N steps` 与各步结果（步骤不含变更明细行）；有跳过步骤时加 `completed` / `skipped` 行；失败时保留已完成结果、已完成数量与失败位置；超过正文预算时只留完整步骤，随后注明省略步数 | `{ ok, action, steps, completed, skipped, truncated? }` |
| `chrome_act` 的 `eval`、`wait` | 判定行，接返回值（`eval` 用紧凑 `fitJson` 收进 `output.evalChars`；`wait` 给耗时） | `{ ok, action, value?, truncated? }` |
| `chrome_see` 快照 | 该 `mode` 的正文，首行 `tab: <id>` | `{ tabId?, mode, url, title, elements?, text?, changes?, nextOffset?, truncated? }` |
| `chrome_see` 日志列表 | 压行文本，空列表 `no records`，说明 `note: ...` | `{ logs, count }` |
| `chrome_see` 请求详情 | 紧凑 JSON，按正文预算走 `fitJson` | `{ logs, truncated? }` |
| `chrome_tab` | `list` 首行标 target，之后每行一个标签并标出 target / active；其余一行结果 | `{ tabs, targetId? }` 或 `{ result }` |
| `chrome_vision` | `Saved <path>`，分块时每个文件一行 | `{ path, tiles? }` |
| `chrome_cdp` | 返回值的紧凑 JSON，超 `output.evalChars` 时与 `eval` 同一套剪法 | `{ result, truncated? }` |

`fitJson` 只输出紧凑 JSON。超限时先缩短长字符串并更新已有的同名 `Truncated` 标记；字符串本身是 JSON 容器时按结构递归剪，保证二次解析仍合法；再丢数组开头旧项、保留最新记录并给根对象标 `_truncated`；结构放不下时只回截断标记。

## 错误

错误消息是诊断入口。每条错误必须分类；能指出具体下一步时给 hint，否则只给一行。格式：第一行 `<class>: <一句话原因>`；有下一步时第二行 `hint: <下一步动作>`。`details.error` 放 `{ class, message, hint, execution? }`。`execution: not_executed` 表示命令未执行，`execution: unknown` 表示可能已生效。

| `class` | 触发条件 | `hint` |
|---|---|---|
| `locked` | 未授权 | `Run /chrome authorize on` |
| `bridge_unreachable` | 桥没起，或端口被别的进程占 | `Run /chrome status`，或改 `bridge.port` |
| `extension_missing` | 桥在，但没有扩展轮询 | 打印装扩展的三步 |
| `extension_version` | 扩展版本与宿主不匹配 | 等扩展自动重载后重试 |
| `no_target` | 本会话还没有自动化 target | 先 `chrome_act navigate` 或 `chrome_tab new` |
| `tab_not_found` | `tab` 参数匹配 0 个标签 | 列出最多 5 个候选 |
| `tab_ambiguous` | `tab` 参数匹配多个标签 | 列出最多 5 个候选 |
| `bad_args` | 参数不合法，例如缺定位方式、字段混用、`batch` 超过 50 步 | 输入动作的参数纠错给具体补参提示；其余省略 |
| `timeout` | 未轮询、未取走、取走后无结果或扩展到期放弃 | （省略） |
| `cdp_unavailable` | debugger 挂不上，被别的调试器或扩展占用 | 关掉该页开发者工具或密码管理器扩展 |
| `page_error` | 页面内求值或注入抛错 | （省略），原因给原始消息首行 |
| `aborted` | 调用方取消 | （省略） |

## 桥协议

四个端点：`GET /next`（扩展长轮询取命令，挂起 25 秒）、`POST /result`（扩展回传结果）、`POST /command`（其它 Pi 进程转发）、`GET /status`（连接状态）。`POST /result` 请求体是 `{ id, ok, result?, error? }`，失败的 `error` 是 `{ class, message }`。

`POST /command` 限 1,000,000 字节，`POST /result` 限 64,000,000 字节。同一进程内的命令串行入队，一次只投递一条；排队上限 120 秒。`/next` 带 `remainingMs`，扩展超时先摘调试器再回 `timeout:`。多会话保留（[DEC-0003](../decisions/0003-bridge-multi-session.md)）：先绑端口者为 server，其它进程作为 client 转发，owner 不可达时 client 抢占升为 server。

## 策略

| 策略 | 行为 |
|---|---|
| 授权 | `/chrome authorize on` 与 `off` 切换工具是否进模型可见面。只在当前会话策略对象里，不落盘；新会话按 `policy.authorizeOnStart` 初始化，不继承其它会话。`reload` 按会话 id 交接授权与 target，显式 `off` 也保留 |
| 目标隔离 | 每个 Pi 会话一个浏览器窗口与自动化 target。默认认标签属于本会话要同时满足台账记录与窗口归属；`/chrome attach` 明确接管的用户 HTTP(S) 标签例外，需用户选择确认，不能被其它会话接管。会话结束只关本会话创建的标签，用户标签永不关闭只释放记录；`policy.closeOwnTabsOnExit` 为 `false` 时保留自有标签 |

## 配置

文件 `<agent dir>/pi-browser-use-lite/config.json`；`PI_CODING_AGENT_DIR` 覆盖 agent 目录，否则 `~/.pi/agent`。文件缺失取全默认值；JSON 损坏或字段非法抛错，消息带路径与字段路径；枚举越界取默认值，数值越界 clamp。

| 字段 | 默认值 | 何时会改 |
|---|---|---|
| `bridge.port` | `17318` | 端口被占。改时扩展侧同名键一起改 |
| `policy.authorizeOnStart` | `false` | 不想每会话敲授权 |
| `policy.closeOwnTabsOnExit` | `true` | 想在会话结束后继续用那些标签 |
| `input.dragSteps` | `10` | 滑块、排序拖不动 |
| `input.scrollSteps` | `5` | 无限滚动页滚不动一屏 |
| `timing.navigateTimeoutMs` | `15000` | 网站慢，导航老超时 |
| `output.maxElements` | `80` | 元素太多，context 吃不消 |
| `output.refsChars` | `8000` | 元素清单太长，一轮快照吃掉太多 context |
| `output.textChars` | `4000` | 正文太长 |
| `output.evalChars` | `4000` | `eval` 或 `cdp` 返回整页 DOM、大数组 |
| `screenshot.dir` | `<agent dir>/pi-browser-use-lite/screenshots` | 想换盘 |
| `screenshot.format` | `"png"` | 想省磁盘，换 jpeg |
| `screenshot.keepNewest` | `20` | 截图占满磁盘 |
| `tools.<id>.enabled` | `true` | 用不上某个工具，省掉它的说明 |
| `tools.<id>.name` | 工具原名 | 与别的扩展撞名 |
| `guidance.<id>.description`、`.promptSnippet`、`.promptGuidelines` | 内置文案 | 想改工具自己的说法与规则 |

13 个标量字段，加 `tools`（5 个工具 × 2 项）与 `guidance`（5 个工具 × 3 项）两个记录。`bridge.host` 写死 `127.0.0.1`。

## 工具开关与提示词

- 5 个全关抛错，至少留一个。`name` 匹配 `^[a-z][a-z0-9_]{0,31}$`，不能撞宿主内置名，不能两个工具同名。
- 关掉的工具不进工具面，规则一起消失。
- `guidance` 只认 `description`、`promptSnippet`、`promptGuidelines`；`""` 与 `[]` 清空，省略保留内置文案。
- 每条规则只写句子，`buildSurface` 拼成 `<name>: <句子>`，改名后规则跟着改名。参数说明只写 schema 读不出的：默认值、单位、副作用、优先级与名称碰撞；动作必填、互斥与多余字段由执行器拒绝。
- 不给 `promptSnippet` 设默认值，没有单独 primer。

## 命令

| 命令 | 作用 |
|---|---|
| `/chrome authorize on`、`off` | 开关授权。`on` 只改策略，不看扩展是否连接 |
| `/chrome attach` | 已授权且有交互 UI 时，列出可接管的用户窗口，确认后接管窗口内的 HTTP(S) 标签 |
| `/chrome status` | 报版本、授权、桥角色、端口、连接状态、在途命令数与 target |

没有 `doctor`、`onboard`。装扩展步骤由 `status` 在未连接时打印。

## 扩展结构

见 [ARCHITECTURE.md](../ARCHITECTURE.md)。`background/` 是 ES 模块，`page/` 两个文件自包含。以下动作不进工具面，只由内部调用：`tab.version`、`window.candidates`、`window.attach`、`automation.cleanup`。

## 非功能

- 默认工具面序列化体积 ≤ 6,500 字符；工具描述与参数描述并入其中，配置覆盖文案不受限。
- 单条命令默认执行超时 30 秒，排队另计；`navigate` 按 `timing.navigateTimeoutMs` 加 2 秒；`eval` 默认 30 秒并支持 `timeout`，桥侧多留 2 秒；`batch` 整批共用 30 秒，步骤期限受剩余预算夹住；整页截图 120 秒。
- 快照：`refs` 摘要 500 字符（仅无 `query` 且无元素时）、元素 80 个；`text` 4,000 字符、带 `nextOffset` 可分页；元素清单 8,000 字符；`content` 截断线 32,000 字符；console 500 条；请求体与响应体各 200,000 字符。
- 采集范围是文档、open shadow root 与同源 iframe（最多 3 层）：closed root 与跨域 iframe 内容进不去，跨域 iframe 计数写进 hints。顶层优先，ref 前缀按标签页与文档隔离并带 `frame`；文档前缀是 4 位 base36 随机 token。shadow root 里的元素只认 ref；selector 走顶层及同源 iframe 的 light tree。
- 写死但配置可覆盖：拖动 10 步、滚动 5 步、导航 15 秒、正文与元素清单 4,000 / 8,000 字符、`eval` 与 `cdp` 返回值 4,000 字符。整页截图高度超过 4 倍视口时按屏分段。
- 写死且不可配置：`wait` 轮询间隔 250 毫秒、`eval` 等 Promise、网络默认保留跨导航请求、`wait` 默认 15 秒、`batch` 最多 50 步。
- `bridge.port` 被非本进程占用时启动抛错，错误类别 `bridge_unreachable`，不静默换端口。
- Node ≥ 22.19.0，Chrome ≥ 91。扩展版本与宿主不一致时自动重载一次，仍不一致报 `extension_version`。
- 可信输入要求页面可见；不可见时先发 `Emulation.setFocusEmulationEnabled`，仍不可见才报错。桥只绑 `127.0.0.1`，`/command` 只接受本机进程，`/next` 与 `/result` 校验浏览器来源。

## 不做

- 不做自有浏览器，不用远程调试端口，只用用户已登录的真实 profile。
- 不做 cookie、storage、session 读写。
- 不做分支脚本、响应落盘分页、轮次收紧预算。
- 不改动 `_repos/` 下的参考仓库，不引入新依赖，不加构建步骤。
