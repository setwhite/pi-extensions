# pi-browser-use-lite

五个 `chrome_*` 工具，经本地桥驱动你已登录的真实浏览器。

[English](README.md) | 简体中文

![pi-browser-use-lite：左边的 Chrome 标签页已登录 Reddit，chrome_see 从中取帖子链接，右边的 pi 会话在驱动它](https://raw.githubusercontent.com/setwhite/pi-extensions/main/packages/pi-browser-use-lite/assets/cover.png)

## 目录

- [安装](#安装)
- [快速开始](#快速开始)
- [为什么](#为什么)
- [功能](#功能)
- [使用](#使用)
- [配置](#配置)
- [文档](#文档)
- [开发](#开发)
- [致谢](#致谢)
- [许可证](#许可证)

## 安装

```bash
pi install npm:pi-browser-use-lite
```

需要 Node `>= 22.19` 与 Chromium 系浏览器。

配套扩展随包发布。每个浏览器只加载一次：

1. 在 pi 里跑 `/chrome status`。扩展还没装时，回复会打印要加载的目录。
2. 打开 `chrome://extensions`，开开发者模式，点「加载已解压的扩展程序」，选那个目录。
3. 再跑一次 `/chrome status`。出现 `connected: yes` 说明桥已看到扩展。

再给当前会话授权：

```text
/chrome authorize on
```

`/chrome authorize off` 收回五个工具。同一会话执行 `/reload` 会保留授权选择和目标页。其他会话（包括子代理）不继承授权。要默认授权新会话，把 `policy.authorizeOnStart` 设成 true。输入 `/chrome ` 后按 Tab 列出子命令。

用 `pi list` 确认装上：

```text
User packages:
  npm:pi-browser-use-lite
    <agent-dir>/npm/node_modules/pi-browser-use-lite
```

升级用 `pi update --extensions`，卸载用 `pi remove <source>`。已加载的浏览器扩展不用重装。

## 快速开始

先授权，再让它做一件只有你的会话才能做的事：

```text
Open the dashboard tab and read the three account balances.
```

模型会用 `chrome_tab` 列出标签页，选中你点名的那一个，再用 `chrome_see` 读内容。每个会话开自己的浏览器窗口，除非你用 `/chrome attach` 明确接管一个窗口，工具不碰你自己的标签页。

不花任何代价的检查是 `/chrome status`：它逐行打印 `字段: 值`，出现 `connected: yes` 说明桥看到了扩展。`connected` 是 `no` 时，回复还会附上要加载的目录和那三步。

## 为什么

- 全新的无头浏览器什么都没登录，读不到你真正想读的那个页面。
- 把 cookie 复制进脚本浏览器，等于把你的会话交给第二个进程。
- 只会截图的自动化点不动只认真实输入的按钮，也看不到控制台与网络。

## 功能

一个会话按这个顺序走：

```mermaid
flowchart TD
  A["/chrome authorize on<br/>或 policy.authorizeOnStart: true"] --> B["五个 chrome_* 工具<br/>进入模型的工具列表"]
  B --> C["工具调用：act / see / tab / vision / cdp"]
  C --> D["本会话自己的窗口与 target<br/>（或你明确接管的窗口）"]
  D --> E["本地桥；Chrome 扩展轮询 /next<br/>取走命令"]
  E --> F["动作在页面里执行"]
  F --> G["结果，或带错误类与可选提示的失败"]
  G --> C
  F --> H["导航开始控制台与网络抓包"]
  E --> I["会话结束：按 policy.closeOwnTabsOnExit<br/>关掉本会话开的标签页"]
```

1. **先授权。** 五个工具默认不活动。`/chrome authorize on` 把它们放进模型的工具列表，`/chrome authorize off` 再移出。
2. **每个会话开自己的窗口。** 会话有自己的浏览器窗口与 target，与你自己的标签页分开；除非你运行 `/chrome attach` 并确认一个窗口，工具从不碰你自己开的标签页。会话会操作该窗口里的 HTTP(S) 标签页，包括之后新开的，需要时用 `chrome_tab` 切换。再运行一次 `/chrome attach` 可换到另一个窗口。会话结束时，本会话开的标签页按 `policy.closeOwnTabsOnExit` 关闭，默认开；你的标签页只释放、永不关闭。
3. **调用经本地桥过去。** pi 扩展把命令交给本地桥，配套 Chrome 扩展轮询 `/next` 取走命令并分发到页面。排队最多 120 秒，取走时才开始计算执行超时。
4. **五个工具各管一件事。** `chrome_act` 负责交互（navigate、click、type、fill、press、hover、drag、scroll、upload、eval、wait、batch），`chrome_see` 读取页面快照（支持正文搜索与分页）和控制台或网络日志（可只看上次动作之后的请求），`chrome_tab` 列出、打开、切换与关闭标签页，`chrome_vision` 截图存到 `screenshot.dir` 并返回路径，`chrome_cdp` 发原始 CDP 调用。
5. **输入走可信 CDP 事件，读取不做模拟。** 点击与按键走可信 CDP 事件，拒收合成事件的页面照样有反应。窗口不抢焦点；点击或按键落到隐藏页面时，扩展临时开启焦点模拟，让 Chrome 收下输入而不抬升窗口。读取路径不开。滚动回报实际位移。可见页滚轮移动不足时补齐，隐藏页直接滚动并核对位置，最多尝试 3 次。动作前核对控件身份与草稿状态，行被复用或字段已被用户编辑时报错，不点错元素、不覆盖草稿。
6. **抓包从导航开始。** 控制台与网络抓包在页面导航时开始，不是从第一次读取开始。
7. **先看动作是否成功。** 附加快照失败不改变动作的成功结果。只有能指出具体下一步时，错误才附 `hint`；超时说明命令是否未执行或结果未知。`/chrome status` 打印桥与会话状态，扩展在轮询时 `connected: yes`。

## 使用

### 工具

纯数字 `tab` 只匹配标签页 id。其他字符串匹配完整 URL 或标题，即使列表显示时已缩短。

`chrome_act({ action, ... })`

| 参数 | 类型 | 必填 | 适用动作 | 说明 |
|---|---|---|---|---|
| `action` | string | 是 | 全部 | `navigate`、`click`、`type`、`fill`、`press`、`hover`、`drag`、`scroll`、`upload`、`eval`、`wait`、`batch`。 |
| `tab` | string | 否 | 全部 | 标签页 id、URL 片段或标题片段。可选 `tab` 为空白时按省略处理，默认用本会话的目标页。 |
| `see` | string | 否 | 全部 | 动作后追加快照：`refs`、`text`、`changes` 或 `full`。`changes` 最省。 |
| `url` | string | `navigate` 必填 | `navigate` | 绝对 http(s) 地址。 |
| `init_script` | string | 否 | `navigate` | 新文档加载前执行的脚本。 |
| `ref` `selector` `x`+`y` | string / string / number | `click`、`hover` 和单字段 `fill` 必填；`type`、`press` 可选 | `click`、`hover`、`fill`、`type`、`press` | 用最新快照的 ref、CSS 选择器或视口 CSS 像素坐标定位。`type`/`press` 给了定位就先点击。 |
| `ref` 或 `selector` | string | 否 | `scroll`、`upload` | 指定滚动容器或文件输入框。省略时滚动文档或使用唯一的文件输入框。 |
| `text` | string | 否 | `type` | 要输入的文本；`type` 需要 `text` 或 `key`。 |
| `perCharacter` | boolean | 否 | `type` | 逐字符发键。默认 `type` 和 `fill` 对每个非空值只调一次 `Input.insertText`。 |
| `replace` | boolean | 否 | `type` | 输入前清空。 |
| `fields` | array | 多字段 `fill` 必填 | `fill` | 每个字段 `{ ref?, selector?, x?, y?, value }`；单字段可用顶层定位加 `value`。 |
| `value` | string | 单字段 `fill` 和 `wait` 必填 | `fill`、`wait` | 填充文本，或等待目标：选择器、JS 表达式或文本片段。 |
| `key` | string | `press` 必填 | `type`、`press` | 键或组合键。`type` 在输入后发送，`press` 单独发送。 |
| `from`, `to` | object | `drag` 必填 | `drag` | 各为 `{ ref }`、`{ selector }` 或视口 CSS 像素 `{ x, y }`。 |
| `dx` `dy` | number | 否 | `scroll` | 滚动量，CSS 像素，默认 0。`dy` 为正向下，`dx` 为正向右。 |
| `paths` | string[] | `upload` 必填 | `upload` | 绝对路径。多个文件输入框时须指定目标。 |
| `js` | string | `eval` 必填 | `eval` | 在页面里 await 的 JavaScript，可以返回 promise。 |
| `kind` | string | 是 | `wait` | `selector`、`expression` 或 `text`。 |
| `timeout_ms` | integer | 否 | `wait`、`eval` | 条件等待（默认 15000）或页面求值含 Promise（默认 30000）的期限，不是休眠时间。 |
| `steps` | array | `batch` 必填 | `batch` | 1–50 个单动作对象，例如 `{ action: "click", ref: "e1" }`。省略 `tab` 时继承外层。不能嵌套 batch。某步失败即停，除非该步标了 `optional`。 |

整批动作共用 30 秒。codemode 的 `timeout_ms` 默认不设，设置后单独限制整段脚本。超时不会撤销已发生的页面操作，并标结果未知；`optional` 不跳过这类步骤，重试前先查页面状态。需要观察动作结果时用 `see`，不用再调一次工具。

`chrome_see({ mode?, ... })`

用 `refs` 找控件，`text` 读正文，`changes` 与上一次快照比较，`full` 看完整上下文。ref 覆盖开放的 shadow root 和最多三层同源 iframe。导航后重新获取 ref。表单只显示状态，不显示输入值；`type` 不回显输入。`text` 模式下 `query` 按行过滤，`offset`/`limit` 分页读长正文，截断时末尾给下一个偏移。网络日志的 `since: "action"` 只保留上次动作之后观察到的请求。

| 参数 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `mode` | string | 否 | `refs`（默认）、`text`、`changes` 或 `full`。 |
| `query` | string | 否 | 按标签、文本、标签名、角色或类型找控件。配合 `mode: "text"` 按行过滤正文；配合 `logs: "network"` 按 URL 子串过滤，不区分大小写。 |
| `offset` `limit` | integer | 否 | 仅 `mode: "text"`：读一段正文。`limit` 默认等于 `output.textChars`。 |
| `since` | string | 否 | 仅 `logs: "network"` 列表：`"action"` 只给上次动作之后观察到的请求。 |
| `ref` | string | 否 | 深入查看某个 ref。 |
| `selector` | string | 否 | 用 CSS 选择器代替 ref。 |
| `logs` | string | 否 | `console` 或 `network`。只有网络列表可用 `query`，不能与其他快照字段同用。 |
| `request_id` | string | 否 | 读一条网络请求及其抓到的请求体。不能与快照字段同用。 |
| `clear` | boolean | 否 | 读完只清除匹配的日志。要求有 `logs` 且没有 `request_id`。 |
| `tab` | string | 否 | 标签页 id、URL 片段或标题片段。 |

日志列表是含 `records` 和可选 `note` 的 JSON 对象。网络列表不含请求头、请求体和响应体。用 `request_id` 读取已捕获的正文和截断标记。日志、eval 返回值和 CDP 结果都保持合法 JSON：先去掉缩进，再缩短长字符串，最后丢弃最旧数组项并在根对象加 `_truncated`。

`chrome_tab({ action, tab?, url? })`

| 参数 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `action` | string | 是 | `list`、`new`、`switch` 或 `close`。`switch` 更新本会话默认 target。 |
| `tab` | string | `switch`、`close` 必填，不能空白 | 标签页 id、URL 片段或标题片段。 |
| `url` | string | 否 | `new` 用绝对 http(s) 地址；省掉就开空白页。 |

`chrome_vision({ full_page?, tab? })`

| 参数 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `full_page` | boolean | 否 | 截整页而不是视口。 |
| `tab` | string | 否 | 标签页 id、URL 片段或标题片段。 |

图片存在 `screenshot.dir` 下，结果里带路径；读那个路径才能看到图。

`chrome_cdp({ method, params?, tab? })`

| 参数 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `method` | string | 是 | CDP 方法名，例如 `Page.getLayoutMetrics`。 |
| `params` | any | 否 | 原样传给该方法的参数。 |
| `tab` | string | 否 | 标签页 id、URL 片段或标题片段。 |

CDP 结果原样返回，按 `output.evalChars` 截断。

### 命令

| 命令 | 作用 |
|---|---|
| `/chrome status` | 打印桥与会话状态。 |
| `/chrome authorize on` | 把五个工具放进模型的工具列表。 |
| `/chrome authorize off` | 再收回。 |
| `/chrome attach` | 选择并确认一个有 HTTP(S) 标签页的用户窗口作为本会话的接管范围。再次执行可换到另一个窗口；永不关闭你的标签页。 |

`/chrome status` 打印这些字段：

| 字段 | 含义 |
|---|---|
| `host` | 本扩展所在的 pi 宿主版本。 |
| `extension` | 配套扩展版本，或 `not connected`。 |
| `authorized` | 本会话是 `on` 还是 `off`。 |
| `bridge` | 桥的模式。 |
| `port` | 桥监听的端口。 |
| `connected` | 扩展正在轮询桥时为 `yes`。 |
| `queued` | 等回值的命令数。 |
| `target` | 本会话自动化目标页的 id，或 `none`。 |

`connected` 为 `no` 时，回复还会附上要加载的目录与三步安装说明。

## 配置

一个 JSON 文件：`<agent-dir>/pi-browser-use-lite/config.json`。`<agent-dir>` 默认 `~/.pi/agent`，跟随 `PI_CODING_AGENT_DIR`。改完跑 `/reload` 或重启 pi。文件不存在时全部用默认值。

类型不符或未知键会让启动失败，并一次列出所有坏字段。未知枚举值退回默认值，数字越界夹到最近的边界。下面的注释只做解释，真实文件必须是严格 JSON。

**最小配置**：不需要。五个工具按默认值即可工作。

```json
{}
```

**完整示例**：每个键都跟着默认值与何时该改。

```jsonc
{
  // The local bridge. The extension polls the same port, kept in its own
  // chrome.storage.local under "bridge.port": change both sides together
  "bridge": { "port": 17318 },

  // Session rules
  "policy": {
    "authorizeOnStart": false,  // true = the tools work without /chrome authorize on
    "closeOwnTabsOnExit": true  // close the tabs this session opened when the session ends; false keeps them open
  },

  // Input and timing
  "input": {
    "dragSteps": 10,            // mouse moves between press and release
    "scrollSteps": 5            // wheel events per visible-page scroll
  },
  "timing": { "navigateTimeoutMs": 15000 },  // wait for the load event; the navigate call gets this plus 2s

  // Model-visible output
  "output": {
    "maxElements": 80,          // snapshot element cap
    "refsChars": 8000,          // character budget for the element list in see mode=refs/full; the rest is dropped with a hint
    "textChars": 18000,         // body text cap in see mode=text; longer output is paged with nextOffset
    "evalChars": 4000           // cap for values chrome_act eval and chrome_cdp return; long JSON is pruned, not chopped
  },

  // Screenshots
  "screenshot": {
    "dir": "/home/me/.pi/agent/pi-browser-use-lite/screenshots",  // defaults to <agent-dir>/pi-browser-use-lite/screenshots; created on first use
    "format": "png",            // png | jpeg
    "keepNewest": 20            // older screenshots in that directory are deleted
  },

  // Tool switches and names. Keep at least one enabled; a name must match ^[a-z][a-z0-9_]{0,31}$, differ from the other four, and not repeat a host tool name
  "tools": {
    "chrome_act": { "enabled": true, "name": "chrome_act" },
    "chrome_see": { "enabled": true, "name": "chrome_see" },
    "chrome_tab": { "enabled": true, "name": "chrome_tab" },
    "chrome_vision": { "enabled": true, "name": "chrome_vision" },
    "chrome_cdp": { "enabled": true, "name": "chrome_cdp" }
  },

  // Override the built-in prompts per tool. "" clears description or promptSnippet; [] adds no rules.
  // Rules are sentences: the tool name prefix is added for you, so a rename keeps them correct
  // Model-visible copy, per tool. Omit a field to keep the built-in text; "" clears a text and [] clears the rules. The values below are the built-ins, so keeping them changes nothing.
  "guidance": {
    "chrome_act": {
      "description": "Interact with the user's browser.",
      "promptSnippet": "",
      "promptGuidelines": [
        "Confirm before destructive actions.",
        "Use refs from the latest snapshot.",
        "Filter eval results. Output over output.evalChars is truncated."
      ]
    },
    "chrome_see": {
      "description": "Read a page snapshot or browser logs.",
      "promptSnippet": "",
      "promptGuidelines": [
        "To click by label, find the control with query. Use the matching ref.",
        "Use changes to compare with the last snapshot."
      ]
    },
    "chrome_tab": {
      "description": "Manage this session's tabs.",
      "promptSnippet": "",
      "promptGuidelines": [
        "Switch or close only tabs the user named.",
        "Reuse the ID from list or an opened line."
      ]
    },
    "chrome_vision": {
      "description": "Save a screenshot and return its path.",
      "promptSnippet": "",
      "promptGuidelines": ["Read the returned image path."]
    },
    "chrome_cdp": {
      "description": "Send a CDP command. Long output is truncated.",
      "promptSnippet": "",
      "promptGuidelines": ["Prefer high-level tools."]
    }
  }
}
```

每个键都可选。取值范围与默认值在 `src/config/schema.ts`。

**改桥的端口**。两侧必须一致。

1. 在配置文件里改 `bridge.port`，然后 `/reload` 或重启 pi。
2. 打开 `chrome://extensions`，点 pi-browser-use-lite 的 service worker 链接，在控制台里跑 `chrome.storage.local.set({ "bridge.port": 18000 })`。
3. 重新加载扩展。

扩展首次安装时就把默认端口写进 `bridge.port`，所以这个键本来就在。存的值缺失或不是端口号时，扩展退回 `17318`。只改一侧，扩展就会去轮询一个没人监听的地址，所有工具报 `extension_missing`。

## 文档

| 文档 | 内容 |
|---|---|
| [ARCHITECTURE](docs/ARCHITECTURE.md) | 模块边界、依赖方向、不变量与测试点 |
| [GLOSSARY](docs/GLOSSARY.md) | 一个概念一个名字 |
| [Modules](docs/modules/) | 代码读不出的内容 |
| [Spec](docs/specs/0001-tool-surface.md) | 工具、参数、错误类与结果信封 |
| [Research](docs/research/) | 工具面开销实测 |
| [Decisions](docs/decisions/) | 形状为何如此 |
| [CHANGELOG.md](CHANGELOG.md) | 发布记录 |

## 开发

在仓库根跑：

```bash
pnpm -C packages/pi-browser-use-lite lint
pnpm -C packages/pi-browser-use-lite check:imports
pnpm -C packages/pi-browser-use-lite typecheck
pnpm -C packages/pi-browser-use-lite test
```

E2E 驱动真实浏览器。从 `packages/pi-browser-use-lite/browser-extension` 加载扩展，留一个开着该扩展的 Chromium 浏览器，再跑：

```bash
pnpm -C packages/pi-browser-use-lite test:e2e
```

关掉其他装了该扩展的浏览器。两份扩展会轮询同一个桥，命令落到谁先问谁执行。

桥报出的版本不同时扩展会自己重载。改完扩展代码又没升版本号，就到扩展页手动重载。

## 致谢

| 项目 | 借用内容 |
|---|---|
| [tianrendong/pi-chrome](https://github.com/tianrendong/pi-chrome) | 本包的底子：pi-chrome v0.15.57 裁剪而来。本地桥、Chrome 扩展、`/chrome` 授权流程与 CDP 输入层来自它 |
| [dondai44423/bladebro](https://github.com/dondai44423/bladebro) | 五个工具的取舍与工具面体量约束。链路不同：它自起 Chromium，本包用你的浏览器 |

两个项目都是开源的。本包建在它们之上，感谢作者。

## 许可证

MIT，见 [LICENSE](LICENSE)。
