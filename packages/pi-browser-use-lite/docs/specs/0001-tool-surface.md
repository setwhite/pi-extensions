# 0001 浏览器控制工具面与模块化

## 问题

pi-chrome 有 23 个工具，实测占 19,151 字符（[RESEARCH-0001](../research/0001-tool-surface-cost.md)）。模型要在 23 个近似工具里选，公共参数在每个工具里重复声明。

代码是三个源文件共 6,323 行。`service_worker.js` 单文件 3,481 行，约 151 个函数。改动时难定位，测试难隔离。

## 方案

以 pi-chrome v0.15.57 为底本删减，不从零重写（[DEC-0010](../decisions/0010-pi-chrome-as-base.md)）。

工具面收束到 5 个分派器式工具。名单固定不变，但可逐个关闭或改名（[DEC-0011](../decisions/0011-fixed-tool-surface.md)、[DEC-0009](../decisions/0009-tool-switches-and-prompts.md)）。代码按职责拆成模块：Pi 扩展侧按目录，Chrome 扩展侧按两个代码域。

链路不变：Pi 扩展 → 本地桥 → Chrome 扩展 → 页面。输入走 `chrome.debugger` 的受信任事件，失败直接报错，不回退页面内合成事件（[DEC-0012](../decisions/0012-trusted-input-via-debugger.md)）。

## 实现决定

### 工具面

5 个工具。公共参数只有 `tab`（可选字符串：标签页 id、URL 子串或标题子串）。纯数字的 `tab` 只按标签 id 精确匹配，不回退到 URL 或标题子串。可选 `tab` 为空或只有空白时按省略处理，默认使用本会话的自动化 target。

按配置注册：可逐个关闭，可改名，可整段替换文案（见「工具开关与提示词」）。默认全开，名字不变。

`host` 写死 `127.0.0.1`。`port` 移进配置文件。`background` 不要：页面不可见时由输入路径先开焦点模拟，仍不可见才报错。`promptSnippet` 默认不发。

**`chrome_act`** — 交互分派器。`action` 必填。共享参数只有 `see`：值为 `chrome_see` 的 `mode`，动作完成后附一次快照；执行器把快照选项随动作一起发给扩展，复用同一次采集。动作已生效后快照失败不把动作判失败，正文写 `snapshot unavailable: <原因>`，`details.snapshotError` 记原因。`batch` 也在整批跑完后附一次。

| action | 关键参数 | 行为 |
|---|---|---|
| `navigate` | `url`、`init_script` | 导航并等加载 |
| `click` | `ref` / `selector` / `x`+`y` | 真实鼠标点击 |
| `type` | `text` 或 `key`，可带 `replace`、`perCharacter` 和可选定位 | 默认整段插入。带定位先点击目标；`key` 在输入后发送；`replace` 先清空，`perCharacter: true` 逐字符发键 |
| `fill` | `fields`，或单个定位 + `value` | 逐字段整体替换，每个非空值一次 `Input.insertText` |
| `press` | `key`，可带可选定位 | 单键或组合键。组合键写成 `Ctrl+A`。带定位先点击目标。单字符键按 `KeyboardEvent.key` 区分大小写：`a` 与 `A` 是两个键。除表里的键名外支持 `Space`、`" "` 与 `F1`-`F12` |
| `hover` | `ref` / `selector` / 坐标 | 指针移动 |
| `drag` | `from`、`to` | 指针拖拽。每端选 `{ ref }`、`{ selector }` 或 `{ x, y }` |
| `scroll` | `dy`、`dx`，可选 `ref` / `selector` | 可见页发滚轮事件，停稳后核对并用 DOM 补齐余量；隐藏页直接滚动文档或目标容器，按固定终点最多 3 轮；返回实际位移 |
| `upload` | `paths`，可选 `ref` / `selector` | 截获 file chooser。给了定位就点目标文件输入；省略定位时页面只能有一个文件输入，否则报错要求传定位；目标必须是 `input[type=file]` |
| `eval` | `js`、`timeout_ms` | 页面求值并等 Promise。默认 30 秒；`timeout_ms` 覆盖求值期限，桥侧多留 2 秒 |
| `wait` | `kind`、`value`、`timeout_ms` | `kind` 取 `selector` / `expression` / `text` |
| `batch` | `steps`、`see` | 顺序执行。步骤与单步用同一组字段，不套 `args`。步骤可带 `optional`，不能再是 `batch`，未写 `tab` 时用顶层的 |

**`chrome_see`** — 选快照、日志列表或单条网络请求。快照不带 `logs`、`request_id` 或 `clear`。`mode` 取 `refs`（默认）、`text`、`changes`、`full`。

| mode | 给什么 | 默认上限 |
|---|---|---|
| `refs` | 页面身份、元素（含状态与 frame）、hints；无元素时附 500 字摘要。带 `query` 时只给命中元素和提示 | 元素 80 个。不给标题树、变化或正文 |
| `text` | 标题树在前，正文在后；跨域 iframe 计数写入 hints。带 `query` 按行过滤，带 `offset` / `limit` 分页，截断时末尾给 `[next offset=N]` | 18,000 字符 |
| `changes` | 只给上次快照之后的差异，不重复页面身份 | 600 字符 |
| `full` | 页面身份、标题树、元素、非空变化与正文，不重复摘要 | 30,000 字符 |

`refs` 不带正文、标题树与变化。这是默认值。省 token 主要靠这一条。`full` 省略空字段与空行。

`changes` 按 ref 配对，比较角色或标签名、可见标签与布尔状态（checked、disabled、selected、expanded、filled）。只报增、删、改。不报位置移动与值变化。上限 20 条。

`changes` 的整块输出不超过 600 字符，表头与缩进也计入。超出时从上到下逐条丢弃，末行注明丢弃条数。

快照只输出元素类型与布尔状态，不回传输入值、可编辑正文或字段正文；password 的名称不取 placeholder、正文或输入值；页面正文跳过表单控件与可编辑内容。`changes` 同样不含值。

快照保存控件身份（角色、名称、文本、行键、表单与关键属性）。动作前重新核对：元素被替换或复用行内容变了报 ref stale；点击前核对实际命中元素，被遮挡或移动就报错；`type replace` 在清空前核对字段仍有焦点且内容未被用户改动。`refs` 采集发现字段草稿变化时换新 ref，不把旧值暴露给模型。

| 参数 | 作用 |
|---|---|
| `query` | 快照按自然语言查找并排序，返回 ref；`mode: text` 按行子串过滤；`logs: network` 时按 URL 子串过滤 |
| `offset`、`limit` | 仅 `mode: text`：从正文偏移读一段，默认 `limit` 等于 `output.textChars` |
| `since` | 仅 `logs: network` 列表：`action` 只给上次动作之后观察到的请求 |
| `ref` | 深查单个元素 |
| `selector` | 按 CSS 选择器深查单个元素 |
| `logs` | `console` 或 `network`；`query` 只允许与 `network` 一起传 |
| `request_id` | 取单条请求详情 |
| `clear` | 读完清空日志列表；带 `query` 的 network 只清命中请求；不能和 `request_id` 一起传 |

日志按标签页各存一份，从该标签页本次导航的 `webNavigation.onCommitted` 起抓，跨后续同标签页的导航保留，直到 `clear`。`console` 记级别、文本、时间，上限 500 条，满了丢最旧的。`network` 记方法、URL、状态、耗时，上限 1,000 条，满了丢最旧的。`network` 列表只回 id、方法、URL（显示最多 180 字符）、状态、耗时和为真时的 `redirected`，不含请求体、响应体与请求头；`request_id` 详情保留完整记录，请求体与响应体各截到 200,000 字符。文本体附 `requestBodyTruncated` 或 `responseBodyTruncated`，原文超限或输出时再裁短均为 true。`query` 按 URL 子串不分大小写过滤；`clear` 无 `query` 时清空全部并清起点表，带 `query` 只删命中项，未命中请求与起点保留。`since: action` 只标记上次动作开始的请求，重定向继承首跳归属；`clear` 与 `since` 同时用时只清列出的命中项。抓不到就在 `logs` 的 `note` 里说明，不阻塞导航。

抓取从本扩展接管标签起生效：`tab.new` 带 `url` 时页面已在加载，页头最早执行的脚本可能赶不上。

**`chrome_tab`** — `action` 取 `list`、`new`、`switch`、`close`。`switch` / `close` 需要非空白 `tab`。`switch` 成功后更新本会话默认 target。`tab` 命中多个标签时报错，列最多 5 个候选。

**`chrome_vision`** — 截屏。参数 `full_page`，加公共的 `tab`。格式取 `screenshot.format`，路径自动生成在 `screenshot.dir` 下。

- 不传 `full_page`：当前视口一张图。
- `full_page: true`：一张整页图，用 CDP 的 `captureBeyondViewport`。不拼图，不写别的文件。
- 整页高度超过 4 倍视口：改按屏截，出 N 张正常尺寸的图，文件名带 `-1of3` 序号。

`screenshot.keepNewest` 是修剪目标，不是上限：一次出的图多于此数时先删光该目录里的旧截图，本批整批落盘。

结果落盘，`content` 只给文件路径，`details.path` 同值。不回传 base64 图片。pi 的工具结果支持 image 块，但整页截图体积大，按 token 计费不划算。要看图时由模型用 `read` 打开路径，`read` 会把图片转成 image 块。长图会被视觉模型缩到固定尺寸，字会糊。要读细节时读分块里的某一张。

**`chrome_cdp`** — 原始 CDP 逃生口。`method` 必填，`params` 可选。在目标标签页上调用。不列举 target；要看标签用 `chrome_tab` 的 `list`。

### 结果信封

每个工具返回 `{ content, details }`。`content` 是给模型读的英文文本，上限 32,000 字符。普通文本截断时在末尾注明截了多少；JSON 按结构裁剪。`details` 放结构化数据，供 TUI 渲染与测试断言。

`content` 的形状按工具定死：

| 工具 | `content` | `details` |
|---|---|---|
| `chrome_act` 的交互类 | 判定行（`ok: click e12`、`ok: scroll dy=34`；`type` 不回显输入文本）、非零变更行（`changed: +1 -0 ~2`）、新标签行（`opened: +1 8 * 短标题 短URL (next: tab=8)`，只在开了新页时出现）、可选快照（失败时 `snapshot unavailable: <原因>`） | `{ ok, action, changed?, opened?, snapshot?, snapshotError?, ref? }` |
| `chrome_act` 的 `batch` | `ok: batch N steps` 与各步结果；超过正文预算时只留完整步骤，随后注明省略步数 | `{ ok, action, steps, failed, truncated? }` |
| `chrome_act` 的 `eval`、`wait` | 判定行，接返回值（`eval` 的值用 `fitJson` 收进 `output.evalChars`：先缩进再紧凑，仍超限先缩短长字符串（是 JSON 容器时按结构剪并保持二次解析合法），再丢最旧数组项，根对象标 `_truncated`；`wait` 给耗时） | `{ ok, action, value?, truncated? }` |
| `chrome_see` | 该 `mode` 的正文 | `{ mode, url, title, elements?, text?, changes?, nextOffset?, truncated }` |
| `chrome_see` 的 `logs` | 列表为 `{ records, note? }`，请求详情为单个对象。按正文预算走 `fitJson` | `{ logs, count?, truncated? }` |
| `chrome_tab` 的 `list` | 每行一个标签：id、`*` 表示活动页、标题、URL | `{ tabs }` |
| `chrome_tab` 其余动作 | 一行结果 | `{ result }` |
| `chrome_vision` | `Saved <path>`。分块时每个文件一行 | `{ path, tiles? }` |
| `chrome_cdp` | 返回值的 JSON，超 `output.evalChars` 时与 `eval` 同一套剪法 | `{ result, truncated? }` |

变更量是元素行的计数：标签、角色、可见文本与状态布尔。比较器与 `chrome_see` 的 `changes` 共用一份实现，动作前后用 light 采集，不推进读取基线。变更量只给数字，零值不渲染变更行；要明细就在 `chrome_act` 里传 `see: changes`。

`navigate` 与 `hover` 不给变更行：前者换了文档，后者不改 DOM。导航后要变更量就传 `see`。

动作已生效后观察失败不让动作失败：变更量或快照失败归 `snapshotError`（没有附带快照时才因页面消失丢变更行），查新标签失败归 `note`。

点、输入、填、按键这四个动作会顺带开出新标签（`target=_blank`）。此时目标标签的 URL 不变，所以扩展在动作前后各查一次目标窗口的标签 id，把新增的连同 `{ id, active, title, url }` 一起回给宿主。`opened` 只在真的多出标签时才有。行尾带 `(next: tab=8)`：id 就在这一行里，模型不必再调一次 `chrome_tab list` 才拿到它。

### 错误

错误消息是 `/chrome doctor` 的替代品。删掉 `doctor` 的依据就是这张表。所以每条错误必须分类；能指出具体下一步时给 hint，否则只给一行。

格式：第一行 `<class>: <一句话原因>`；有下一步时第二行 `hint: <下一步动作>`。`details.error` 放 `{ class, message, hint, execution? }`，没有下一步时 `hint` 为空字符串，正文省略第二行。`execution: not_executed` 表示命令未执行，正文在原因后标 `(command not executed)`；`execution: unknown` 表示可能已生效，hint 固定提示先查页面状态再重试。

| `class` | 触发条件 | `hint` |
|---|---|---|
| `locked` | 未授权 | `Run /chrome authorize on` |
| `bridge_unreachable` | 桥没起，或端口被别的进程占 | `Run /chrome status`，或改 `bridge.port` |
| `extension_missing` | 桥在，但没有扩展轮询 | 打印装扩展的三步 |
| `extension_version` | 扩展版本与宿主不匹配 | 等一秒：扩展会自己重载；仍失败说明磁盘上是旧代码 |
| `no_target` | 本会话还没有自动化 target | 先 `chrome_act navigate` 或 `chrome_tab new` |
| `tab_not_found` | `tab` 参数匹配 0 个标签 | 列出最多 5 个候选 |
| `tab_ambiguous` | `tab` 参数匹配多个标签 | 列出最多 5 个候选 |
| `bad_args` | 参数不合法，例如缺定位方式、`batch` 超过 50 步 | 输入动作的参数纠错给具体补参提示；其余省略 |
| `timeout` | 四种：扩展没在轮询、轮询了没取走、取走后没回结果、扩展到期放弃（带 `the debugger was detached`） | （省略） |
| `cdp_unavailable` | debugger 挂不上，被别的调试器或其它扩展 target 占用 | 关掉该页的开发者工具或密码管理器扩展 |
| `page_error` | 页面内求值或注入抛错 | （省略），原因给原始消息的首行 |
| `aborted` | 调用方取消 | （省略） |

每条消息要能单独读懂，不依赖上文。有 hint 时模型照做即可恢复；没有下一步的类别不编造 hint。

`hint` 只写下一步动作，不写原因、不复述消息：原因在消息里，已经在模型眼前。

### 桥协议

沿用 pi-chrome 的四个端点。

| 端点 | 用途 |
|---|---|
| `GET /next` | Chrome 扩展长轮询取命令。挂起 25 秒 |
| `POST /result` | Chrome 扩展回传结果 |
| `POST /command` | 其它 Pi 进程转发命令给 owner |
| `GET /status` | 报告 owner 的连接状态 |

`POST /result` 的请求体是 `{ id, ok, result?, error? }`。失败时 `error` 是 `{ class, message }`，`class` 取错误表的 12 个之一。桥认不出类别就归 `page_error`，原因原样保留。类别是信封里的数据，不靠解析消息前缀。

请求体按端点限字节：`POST /command` 1,000,000 字节，`POST /result` 64,000,000 字节（整页截图按屏分块的 base64）。超限回 413，请求体不是 JSON 回 400，两者的信封都是 `{ ok: false, error: { class, message } }`，类别 `bad_args`。

转发方断开连接时，`/command` 取消在途命令：结果已经没有收件人。

串行。同一进程内的命令按发起顺序入队。一次只投递一条：扩展一次 `GET /next` 只取一条。不做并发。`/status` 分别报排队数和在途总数。排队上限 120 秒，扩展从未轮询时最多等 2 秒或更短的执行时限。客户端转发时限覆盖排队与执行。停服关闭所有连接，停止后到达的请求返回 503 `bridge_unreachable`。

时限跟着命令走：`/next` 里带 `remainingMs`，等于完整执行时限，从扩展取走命令时计时。扩展超过这个数就放弃：先摘掉调试器，再回 `timeout:`，轮询接着转。没有它，一次卡住的 CDP 调用能把整个扩展钉死。

多会话保留（[DEC-0003](../decisions/0003-bridge-multi-session.md)）：先绑端口的进程当 server，其它进程当 client 转发。owner 不可达时 client 抢占端口升为 server。

### 策略

| 策略 | 行为 |
|---|---|
| 授权 | `/chrome authorize on` 与 `off`。工具注册为不活动，授权后才进模型工具表与 codemode 描述，`off` 再摘掉。开关只在当前会话策略对象里：新会话按 `policy.authorizeOnStart` 初始化，不继承同进程其它会话。`reload` 通过入口按会话 id 交接授权与 target，显式 `off` 也保留；其它结束原因丢弃。不落盘。锁覆盖全部 5 个工具，只读的 `chrome_see`、`chrome_vision` 也要解锁——读页面等于读用户的隐私 |
| 目标隔离 | 每个 Pi 会话一个浏览器窗口，窗口里放本会话的自动化 target。默认认「这是本会话的标签」要两条同时成立：它是台账里的 target，且它在本会话的窗口里。唯一例外是用户通过 `/chrome attach` 明确接管的 HTTP(S) 标签：它在别的窗口也可以当 target，其他会话不能再接管它，模型不能自行选择或扩大接管范围。台账存扩展的 `storage.session` 与 `storage.local`，浏览器启动时整份作废——标签 id 与窗口 id 都会被重新分配。会话结束只关本会话创建的标签，接管的用户标签永远不关、只释放记录；`policy.closeOwnTabsOnExit` 为 `false` 时保留自有标签；`reload` 不清理标签并把 target 交给下一次模块实例。会话结束时，只有本会话建过 target 或扩展此刻连着才发 `automation.cleanup`；两样都没有就跳过，不发也不提示——那条命令唯一的结局是等满 5 秒超时 |

### 配置

文件 `<agent dir>/pi-browser-use-lite/config.json`。`PI_CODING_AGENT_DIR` 覆盖 agent 目录，否则 `~/.pi/agent`。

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
| `output.textChars` | `18000` | 正文太长 |
| `output.evalChars` | `4000` | `eval` 或 `cdp` 返回整页 DOM、大数组 |
| `screenshot.dir` | `<agent dir>/pi-browser-use-lite/screenshots` | 想换盘 |
| `screenshot.format` | `"png"` | 想省磁盘，换 jpeg |
| `screenshot.keepNewest` | `20` | 截图占满磁盘 |
| `tools.<id>.enabled` | `true` | 用不上某个工具，省掉它的说明 |
| `tools.<id>.name` | 工具原名 | 与别的扩展撞名 |
| `guidance.<id>.description`、`.promptSnippet`、`.promptGuidelines` | 内置文案 | 想改工具自己的说法与规则 |

13 个标量字段，加 `tools`（5 个工具 × 2 项）与 `guidance`（5 个工具 × 3 项）两个记录。

文件缺失取全默认值。JSON 损坏或字段非法抛 `Error`，消息带文件路径与字段路径。数值越界只 clamp，枚举越界取默认值。

加载一次：扩展加载时读。改完要重启 pi。

`bridge.host` 不开放。写死 `127.0.0.1`。

### 工具开关与提示词

```json
{
  "tools": {
    "chrome_act":    { "enabled": true, "name": "chrome_act" },
    "chrome_see":    { "enabled": true, "name": "chrome_see" },
    "chrome_tab":    { "enabled": true, "name": "chrome_tab" },
    "chrome_vision": { "enabled": true, "name": "chrome_vision" },
    "chrome_cdp":    { "enabled": true, "name": "chrome_cdp" }
  },
  "guidance": {
    "chrome_act": {
      "description": "Drive the browser: click, type, navigate.",
      "promptSnippet": "Drive Chrome",
      "promptGuidelines": ["take a see snapshot before clicking by ref."]
    }
  },
}
```

规则：

- 5 个全关会抛错。至少留一个。
- `name` 匹配 `^[a-z][a-z0-9_]{0,31}$`。撞宿主内置名（`bash`、`edit`、`find`、`grep`、`ls`、`read`、`write`、`powershell`、`tool_search`）抛错，消息含 `reserved`。两个工具同名抛错，消息含 `same name`。
- 关掉的工具不进工具面，它的规则也一起消失。这是 `promptGuidelines` 的行为，不用额外写过滤。
- `guidance` 只认三个字段：`description`（工具说明）、`promptSnippet`（工具清单里的一行）、`promptGuidelines`（追加到系统提示的规则数组）。`""` 与 `[]` 表示清空。
- 没有单独的 primer。参数填法写在 schema 里，操作顺序和禁令写在工具的 `promptGuidelines` 里。跨工具的规则不进配置，写 AGENTS.md。
- 规则平铺进系统提示的 `<rules>` 段，pi 按原文去重，不加工具前缀。`buildSurface` 给每条规则加 `${tools.<id>.name}: ` 前缀，所以改名后规则跟着改名，配置里也只需写句子。

### 命令

| 命令 | 作用 |
|---|---|
| `/chrome authorize on`、`off` | 开关授权。`on` 只改策略，不看扩展连没连上，也不打印连接状态；连接与装扩展的三步由 `status` 报 |
| `/chrome attach` | 已授权且有交互 UI 时，列出其他窗口的 HTTP(S) 标签（排除所有会话控制的标签），用户选择并确认后接管为当前 target |
| `/chrome detach` | 释放当前会话接管的用户标签；不关标签，target 指向它时一并清掉 |
| `/chrome status` | 报版本、授权、桥角色、端口、连接状态、在途命令数、本会话 target。不探测页面 |

没有 `doctor`，没有 `onboard`。诊断信息由错误消息给出。装扩展的步骤由 `status` 在未连接时打印。

### 扩展结构

见 [ARCHITECTURE.md](../ARCHITECTURE.md) §1.2。`background/` 是 ES 模块，`page/` 两个文件自包含。

以下动作不进工具面，只由内部调用：`tab.version`（连接握手时对版本号）、`tab.candidates` / `tab.attach` / `tab.detach`（`/chrome attach` 与 `detach`）、`automation.cleanup`（会话结束）。

### 非功能

- 默认工具面序列化体积 ≤ 9,500 字符。其中工具描述合计 ≤ 4,000 字符，参数描述合计 ≤ 5,500 字符。配置覆盖的文案不受此限。
- 单条命令默认执行超时 30 秒，排队另计。`navigate` 按 `timing.navigateTimeoutMs` 加 2 秒；`eval` 默认 30 秒并支持 `timeout_ms`，桥侧多留 2 秒；`batch` 整批共用 30 秒，步骤期限受剩余预算夹住。整页截图 120 秒。
- 快照：`refs` 摘要 500 字符（仅无 `query` 且无元素时）、元素 80 个；`text` 18,000 字符、带 `nextOffset` 可分页续读；`full` 30,000 字符；元素清单 8,000 字符。`content` 截断线 32,000 字符，比 `full` 留 2,000 字符信封余量。console 500 条。请求体 200,000 字符。
- 采集范围是文档、open shadow root 与同源 iframe（最多 3 层）：closed root 与跨域 iframe 里的内容进不去，跨域 iframe 计数写进 hints。顶层优先，ref 前缀按标签页与文档隔离并带 `frame`。shadow root 里的元素只认 ref；selector 走顶层及同源 iframe 的 light tree。
- 快照隐私：只输出元素的 type 与 checked/disabled/selected/expanded/filled 状态布尔，不回传输入值、可编辑正文或字段正文；password 的名称不取 placeholder、正文或输入值；页面正文跳过表单控件与可编辑内容；`changes` 不含值；network 摘要滤掉请求/响应体与头。
- 元素清单的字符预算在宿主算：只有拼正文的地方知道一行最后多长。裁过就补一行 hint 说明是 `output.refsChars` 裁的，不留「页面只有这些元素」的误读空间。
- 写死但配置可覆盖：拖动 10 步（`input.dragSteps`）、滚动 5 步（`input.scrollSteps`）、导航 15 秒（`timing.navigateTimeoutMs`）、元素清单 8,000 字符（`output.refsChars`）、`eval` 与 `cdp` 返回值 4,000 字符（`output.evalChars`）。
- 整页截图高度超过 4 倍视口时按屏分段。
- 写死且不可配置：`wait` 轮询间隔 250 毫秒、`eval` 等 Promise、网络默认保留跨导航请求。
- `wait` 默认超时 15 秒。`batch` 最多 50 步。
- `bridge.port` 被非本进程占用时启动抛错，错误类别 `bridge_unreachable`，hint 指向改端口。不静默换端口。
- Node ≥ 22.19.0。Chrome ≥ 91（模块 service worker）。轮询断了由扩展的 1 秒定时器重起；`chrome.alarms` 的 0.5 分钟周期是服务工作进程被回收后的兜底，Chrome 91–119 会把它夹到 1 分钟。
- 扩展版本与宿主不一致时，扩展从 `/next` 应答头 `x-pi-browser-use-host-version` 读到期望版本，自己重载一次。重载后仍不一致就报 `extension_version`，不反复重载。
- 浏览器要实现 `chrome.windows.create`：每个会话的自动化标签放在自己的窗口里。不依赖标签组，所以对 `chrome.tabs.group` 的实现不作要求（Vivaldi 8.2 的那一个是空操作）。
- 可信输入要求页面可见：标签页被别的标签盖住、或窗口被别的窗口盖住时，Chrome 丢弃 CDP 输入。所以每次输入前先探测可见性；不可见就发 `Emulation.setFocusEmulationEnabled`，让页面自报 visible 并接受 CDP 输入，不抢用户前台；等一个短窗口仍不可见才报错。
- 安全：桥只绑 `127.0.0.1`。`/command` 只接受本机进程。`/next` 与 `/result` 校验浏览器来源。扩展的 `host_permissions` 用不带端口的 `http://127.0.0.1/*`，所以改 `bridge.port` 不必改 manifest、不必重装扩展。扩展侧的端口存在它自己的 `chrome.storage.local` 的同名键 `bridge.port`，默认为 `17318`，首次安装写入，读不到时回落默认值。两侧端口必须一致：只改一侧时扩展轮询一个没人监听的地址，工具全部报 `extension_missing`。

## 不做的

- 不做自有浏览器，不用远程调试端口。只用用户已登录的真实 profile。
- 不做 cookie、storage、session 的读写（pi-chrome 没有这类能力）。
- 不做 bladebro 的 `run`（if/while 分支脚本）。`batch` 只做顺序执行。
- 不做 bladebro 式的按轮次收紧的输出预算。
- 不做响应落盘分页（`artifact` 机制）。
- 不改动 `_repos/` 下的参考仓库。
- 不引入任何新依赖，不加构建步骤。

### 不做的参数

pi-chrome 有、本版不做的参数。逐个判过，不是遗漏。

| 参数 | 原属工具 | 不做的理由 |
|---|---|---|
| `containingText`、`roleFilter` | `chrome_snapshot` | 不做参数。`query` 是 token 打分匹配，命中整串时额外加分，已覆盖 |
| `maxTextChars` | `chrome_snapshot` | 不做参数。配置 `output.textChars` 覆盖 `text` 的上限 |
| `scrollIntoView` | `chrome_inspect` | 用 `chrome_act` 的 `scroll` 加 `selector` 表达 |
| `modifiers` | `chrome_key` | `press` 直接收 `Ctrl+A` 写法，比多一个数组参数便宜 |
| `perCharacter` | `chrome_fill` | 仅 `type` 支持逐字符输入，`fill` 整段替换 |
| `submit` | `chrome_fill` | 用 `press` 发 `Enter` |
| `maxElements`（附快照用）、`maxElements`（快照用） | 全部交互工具、`chrome_snapshot` | 不做参数。配置 `output.maxElements` 覆盖 |
| `steps` | `chrome_drag`、`chrome_scroll` | 不做参数。配置 `input.dragSteps` 与 `input.scrollSteps` 覆盖 |
| `domFallback` | `chrome_click`、`chrome_fill`、`chrome_upload` | 删。假事件会被风控识别，失败直接报错 |
| `nearUid` | `chrome_snapshot` | 删。`query` 已覆盖距离排序的用途 |
| `intervalMs` | `chrome_wait_for` | 写死 250 毫秒 |
| `awaitPromise` | `chrome_evaluate` | 默认等 Promise |
| `timeoutMs`（导航用） | `chrome_navigate` | 不做参数。配置 `timing.navigateTimeoutMs` 覆盖 |
| `includePreservedRequests` | `chrome_list_network_requests` | 默认保留跨导航请求 |
| `path`、`format`、`quality` | `chrome_screenshot` | 不做参数。路径自动生成，格式进 `screenshot.format` |
| `retentionDays` | `chrome_screenshot` | 不做参数。只留 `screenshot.keepNewest` 一条修剪策略 |
| `port`、`userDataDir`、`useDefaultProfile`、`headless` | `chrome_launch` | 原文即 `"Ignored."`。工具已删 |
| `promptSnippet` | 全部 23 个工具 | 默认不发。需要时用 `guidance.<id>.promptSnippet` 覆盖 |
| `background` | 19 个工具 | 不要参数。不可见时输入路径先开焦点模拟，仍不可见才报错 |
| `host`、`port` | 31 处 | 进配置文件 |
| `targetId`、`urlIncludes`、`titleIncludes` | 各 22 处 | 并成单个 `tab` |
