# pi-browser-use-lite

[English](README.md) | 简体中文

![pi-browser-use-lite：左边是已登录的 Reddit 标签页，右边 pi 会话用 chrome_see 取出信息流里的帖子链接](https://raw.githubusercontent.com/setwhite/pi-extensions/main/packages/pi-browser-use-lite/assets/cover.png)

五个 `chrome_*` 工具操作你自己的浏览器：已登录的标签页、cookie 和会话。pi 扩展注册工具，并在 `127.0.0.1` 上跑一个本地桥；配套的 Chrome 扩展轮询这个桥，用 `chrome.debugger` 执行每条命令。

## 功能

- 五个工具各管一件事：`chrome_act` 操作页面，`chrome_see` 读取页面，`chrome_tab` 管标签页，`chrome_vision` 截图，`chrome_cdp` 用于直接调用 CDP。
- 每个会话一个独立浏览器窗口，工具不动你自己的标签页。会话结束时，本会话开的标签在 `policy.closeOwnTabsOnExit` 为 true（默认）时关掉。
- 这个窗口以未聚焦状态打开。点击或按键遇到隐藏页面时，扩展会打开焦点模拟，让 Chrome 接受输入，但不把窗口切到前台。读操作不会碰它。
- 输入走可信 CDP 事件，拒绝合成事件的页面也会响应。
- 控制台与网络抓取从导航开始，不从第一次读取开始。
- 授权前工具不出现在模型的工具列表里。默认注册为未激活，因此也不在 codemode 的描述里；`/chrome authorize on` 后出现。
- 每次失败都带类别和一句 `hint`，说明下一步做什么。

## 安装

```bash
pi install npm:pi-browser-use-lite
```

需要 Node `>= 22.19` 与一个 Chromium 系浏览器。

配套 Chrome 扩展就在包里。每个浏览器安装一次：

1. 在 pi 里运行 `/chrome status`。扩展没连上时，回复会打印要加载的目录。
2. 打开 `chrome://extensions`，开开发者模式，点「加载已解压的扩展程序」，选那个目录。
3. 再跑一次 `/chrome status`。`connected: yes` 表示桥看到了扩展。

然后给这次会话授权：

```
/chrome authorize on
```

五个 `chrome_*` 工具只有授权后才出现。`/chrome authorize off` 会再次移除它们。授权随会话结束；想每个会话一开始就已授权，把 `policy.authorizeOnStart` 设为 true。输入 `/chrome ` 再按 Tab 列出子命令。

升级用 `pi update --extensions`，卸载用 `pi remove <source>`。已加载的浏览器扩展不用重装。

## 使用

### 工具

`chrome_act({ action, ... })`

| 参数 | 类型 | 必填 | 适用动作 | 说明 |
|---|---|---|---|---|
| `action` | string | 是 | 全部 | `navigate`、`click`、`type`、`fill`、`press`、`hover`、`drag`、`scroll`、`upload`、`eval`、`wait`、`batch`。 |
| `tab` | string | 否 | 全部 | 标签 id、URL 子串或标题子串。不写就用本会话的 target。 |
| `see` | string | 否 | 全部 | 动作之后再附一次快照：`refs`、`text`、`changes`、`full`。`changes` 最省。 |
| `url` | string | `navigate` 必填 | `navigate` | http(s) 绝对地址。 |
| `init_script` | string | 否 | `navigate` | 新文档开始前执行的脚本。 |
| `ref` `selector` `x`+`y` | string / string / number | 三选一 | `click`、`hover` | 定位方式：快照里的 ref、CSS 选择器，或视口坐标（CSS 像素）。 |
| `text` | string | 否 | `type` | 打进焦点元素的文本；先点一下目标输入框。 |
| `replace` | boolean | 否 | `type` | 打字前先清空字段。 |
| `press` | string | 否 | `type` | 打完字再发的键，例如 `Enter`。 |
| `fields` | array | `fill` 必填 | `fill` | 每个字段 `{ ref?, selector?, value }`；`value` 覆盖原内容。 |
| `key` | string | `press` 必填 | `press` | 单独按下的键，组合键也行。 |
| `from`、`to` | object | `drag` 必填 | `drag` | 各填 `{ ref }`、`{ selector }` 或 `{ x, y }`。坐标用视口 CSS 像素。 |
| `dx` `dy` | number | 否 | `scroll` | 滚动量（CSS 像素），默认 0。`dy` 为正向下，`dx` 为正向右。 |
| `paths` | string[] | `upload` 必填 | `upload` | 绝对路径；下一次文件选择框会收到它们。 |
| `js` | string | `eval` 必填 | `eval` | 在页面里执行的 JavaScript，会 await，所以可以返回 promise。 |
| `kind` `value` `timeout_ms` | string / string / number | `wait` 必填 | `wait` | `kind` 取 `selector`、`expression` 或 `text`；`value` 是等什么；`timeout_ms` 默认 15000。 |
| `steps` | array | `batch` 必填 | `batch` | 1 至 50 个单步对象，如 `{ action: "click", ref: "e1" }`。步骤未传 `tab` 时继承顶层值。不能嵌套 batch。某步失败即停，除非该步标了 `optional`。 |

`chrome_see({ mode?, ... })`

| 参数 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `mode` | string | 否 | `refs`（默认）、`text`、`changes` 或 `full`。 |
| `query` | string | 否 | 用自然语言说找什么；返回 refs。 |
| `ref` | string | 否 | 要深查的 ref。 |
| `selector` | string | 否 | 用 CSS 选择器代替 ref 深查。 |
| `logs` | string | 否 | `console` 或 `network`。不要与快照字段混用。 |
| `request_id` | string | 否 | 读取一条网络请求及捕获的请求体、响应体。不要与快照字段混用。 |
| `clear` | boolean | 否 | 读完清空日志列表。需要 `logs`，不能带 `request_id`。 |
| `tab` | string | 否 | 标签 id、URL 子串或标题子串。 |

`chrome_tab({ action, tab?, url? })`

| 参数 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `action` | string | 是 | `list`、`new`、`switch` 或 `close`。 |
| `tab` | string | `switch`、`close` 必填 | 标签 id、URL 子串或标题子串。 |
| `url` | string | 否 | `new` 用的 http(s) 绝对地址；不写就开空白页。 |

`chrome_vision({ full_page?, tab? })`

| 参数 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `full_page` | boolean | 否 | 截整页，而不是视口。 |
| `tab` | string | 否 | 标签 id、URL 子串或标题子串。 |

图片存到 `screenshot.dir`，结果里给路径；要看图就读那个路径。

`chrome_cdp({ method, params?, tab? })`

| 参数 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `method` | string | 是 | CDP 方法名，例如 `Page.getLayoutMetrics`。 |
| `params` | 任意 | 否 | 原样传给该方法的参数。 |
| `tab` | string | 否 | 标签 id、URL 子串或标题子串。 |

CDP 的结果原样返回，按 `output.evalChars` 截断。

### 命令

| 命令 | 作用 |
|---|---|
| `/chrome status` | 打印桥与会话状态。 |
| `/chrome authorize on` | 把五个工具挂进模型的工具表。 |
| `/chrome authorize off` | 再把它们摘出去。 |

`/chrome status` 打印这些字段：

| 字段 | 含义 |
|---|---|
| `host` | 本扩展所在的 pi 宿主版本。 |
| `extension` | 配套扩展版本；没连上时是 `not connected`。 |
| `authorized` | 本会话的授权状态，`on` 或 `off`。 |
| `bridge` | 桥的工作模式。 |
| `port` | 桥监听的端口。 |
| `connected` | 扩展正在轮询桥时为 `yes`。 |
| `queued` | 还在等应答的命令数。 |
| `target` | 本会话自动化 target 的标签 id，没有时是 `none`。 |

`connected` 为 `no` 时，回复还会打印要加载的目录与三步安装说明。

## 配置

一个 JSON 文件：`<agent-dir>/pi-browser-use-lite/config.json`。`<agent-dir>` 默认 `~/.pi/agent`，跟随 `PI_CODING_AGENT_DIR`。修改配置后执行 `/reload` 或重启 pi 生效。没有这个文件时全部取默认值。

类型错或未知键会让启动失败，并一次列出所有错误字段。枚举值不认识时取默认值，数字越界限制在最近的边界。下面的注释只作解释，真正的文件必须是严格 JSON。

**最小配置**：不用写。五个工具在默认值下都能用。

```json
{}
```

**完整示例**：每个键都跟着默认值，以及什么时候该改。

```jsonc
{
  // 本地桥。扩展轮询同一个端口，值存在它自己的
  // chrome.storage.local 的 "bridge.port" 里：两侧一起改
  "bridge": { "port": 17318 },

  // 会话规则
  "policy": {
    "authorizeOnStart": false,  // true = 不用 /chrome authorize on 就能用工具
    "closeOwnTabsOnExit": true  // 会话结束时关掉本会话开的标签；false 则保留
  },

  // 输入与时限
  "input": {
    "dragSteps": 10,            // 按下与松开之间的鼠标移动次数
    "scrollSteps": 5            // 每次 scroll 的滚轮事件数
  },
  "timing": { "navigateTimeoutMs": 15000 },  // 等 load 事件的时长；navigate 调用再多给 2 秒

  // 模型可见的输出
  "output": {
    "maxElements": 80,          // 快照元素上限
    "refsChars": 8000,          // see 的 refs / full 模式元素清单字符预算，其余带提示丢掉
    "textChars": 18000,         // see 的 text 模式正文上限，其余带提示丢掉
    "evalChars": 4000           // chrome_act eval 与 chrome_cdp 返回值上限，长 JSON 按结构剪，不切半
  },

  // 截图
  "screenshot": {
    "dir": "/home/me/.pi/agent/pi-browser-use-lite/screenshots",  // 第一次用时创建
    "format": "png",            // png | jpeg
    "keepNewest": 20            // 这个目录里更旧的截图会被删掉
  },

  // 工具开关与名字。至少留一个启用；名字须匹配 ^[a-z][a-z0-9_]{0,31}$，五个互不相同，也不能沿用宿主的工具名
  "tools": {
    "chrome_act": { "enabled": true, "name": "chrome_act" },
    "chrome_see": { "enabled": true, "name": "chrome_see" },
    "chrome_tab": { "enabled": true, "name": "chrome_tab" },
    "chrome_vision": { "enabled": true, "name": "chrome_vision" },
    "chrome_cdp": { "enabled": true, "name": "chrome_cdp" }
  },

  // 按工具改内置提示。"" 清空 description 或 promptSnippet；[] 表示不加规则。
  // 规则写句子就行：工具名前缀由扩展补，改名后规则跟着改
  "guidance": {
    "chrome_act": {
      "description": "操作用户真实的浏览器。",
      "promptSnippet": "操作浏览器",
      "promptGuidelines": ["navigate 时带上 see: refs。"]
    }
  }
}
```

每个键都可选。范围与默认值在 `src/config/schema.ts`。

**改桥的端口**。两侧必须用同一个端口。

1. 改本文件的 `bridge.port`，然后执行 `/reload` 或重启 pi。
2. 打开 `chrome://extensions`，点 pi-browser-use-lite 的 service worker 链接，在那控制台里跑 `chrome.storage.local.set({ "bridge.port": 18000 })`。
3. 重载扩展。

扩展在首次安装时把默认端口写进 `bridge.port`，这个键原本就存在。存的值缺失或不是端口号时改用 `17318`。只改一侧，扩展就轮询一个没人监听的地址，所有工具报 `extension_missing`。

## 文档

| 文档 | 内容 |
|---|---|
| [ARCHITECTURE](docs/ARCHITECTURE.md) | 模块边界、依赖方向、不变量与测试点；改结构之前先读它 |
| [GLOSSARY](docs/GLOSSARY.md) | 一个概念只用一个词 |
| [Modules](docs/modules/) | 代码读不出的内容 |
| [Spec](docs/specs/0001-tool-surface.md) | 工具、参数、错误类别、结果信封 |
| [Research](docs/research/) | 工具面成本实测 |
| [Decisions](docs/decisions/) | 为什么是这个形状 |
| [CHANGELOG.md](CHANGELOG.md) | 发布记录 |

## 开发

在仓库根执行：

```bash
pnpm -C packages/pi-browser-use-lite lint
pnpm -C packages/pi-browser-use-lite check:imports
pnpm -C packages/pi-browser-use-lite typecheck
pnpm -C packages/pi-browser-use-lite test
```

端到端测试会驱动真实浏览器。把 `packages/pi-browser-use-lite/browser-extension` 加载进扩展，留一个开着的 Chromium 系浏览器，然后运行：

```bash
pnpm -C packages/pi-browser-use-lite test:e2e
```

关闭其他加载了本扩展的浏览器。两个扩展实例会抢同一个桥，命令会发给先发起请求的那个。

桥报告的版本与扩展不同时，扩展会自行重载。改了扩展代码但没升版本号时，去扩展页手动重载一次。

## 致谢

| 项目 | 借鉴内容 |
|---|---|
| [tianrendong/pi-chrome](https://github.com/tianrendong/pi-chrome) | 本包的基础：基于 pi-chrome v0.15.57 删减而来。本地桥、Chrome 扩展、`/chrome` 授权流程与 CDP 输入层都出自它 |
| [dondai44423/bladebro](https://github.com/dondai44423/bladebro) | 五个固定工具的选择、工具数量上限。实现不同：它自己启动 Chromium，本包用你自己的浏览器 |

两个项目都是开源的。本扩展基于它们，谢谢作者。

## 许可证

MIT，见 [LICENSE](LICENSE)。
