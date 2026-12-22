> **0.13.0 破坏性变更**：默认入口只注册 `browser`。先更新并重载同版本的 Chrome 伴侣扩展，再执行 `/chrome authorize on`。用 `/chrome status` 检查连接。
>
> 一次最多顺序执行 50 步。例如 `browser({steps:[{open:"https://example.org"},{read:""}]})`。用 `{read:"价格"}` 查控件和匹配行，用 `{text:""}` 读正文。输入并提交可写成 `{type:"pi",at:"搜索",key:"Enter"}`。失败时先看已完成步数，避免重复操作。
>
> 下文的五个 `chrome_*` 工具、工具改名和 guidance 仅适用于兼容入口 `src/extension/legacy.ts`。需要时用它替代默认入口，不要同时加载。默认入口仍按 `tools.*.enabled` 开关各组能力。

# pi-browser-use-lite

五个 `chrome_*` 工具，通过本地桥驱动你已登录的浏览器。

[English](README.md) | 简体中文

## 安装

```bash
pi install npm:pi-browser-use-lite
```

需要 Node `>= 22.19` 和 Chromium 浏览器。

配套扩展随包发布，每个浏览器只需加载一次：

1. 在 pi 里运行 `/chrome status`。未连接时会打印要加载的目录。
2. 打开 `chrome://extensions`，启用开发者模式，点加载已解压的扩展程序并选该目录。
3. 再运行 `/chrome status`。`connected: yes` 表示桥看到了扩展。

给当前会话授权：

```text
/chrome authorize on
```

`/chrome authorize off` 会把五个工具从模型工具表移除。其它会话和子代理不继承授权。可用 `policy.authorizeOnStart` 让新会话默认授权。

## 快速开始

授权后直接提出需要登录态的任务：

```text
打开控制台标签，读一下三个账户的余额。
```

模型用 `chrome_tab` 列出标签，用 `chrome_see` 读取页面。每个会话有自己的浏览器窗口，不会碰你自己的标签，除非你用 `/chrome attach` 明确接管一个窗口。

## 特性

- **五个工具各管一件事。** `chrome_act` 交互，`chrome_see` 读快照和日志，`chrome_tab` 管标签，`chrome_vision` 截图，`chrome_cdp` 发原始 CDP。
- **会话隔离。** 每个会话使用独立窗口和 target。`/chrome attach` 只接管你确认过的用户窗口，接管的标签永不关闭。
- **可信输入。** 点击和按键走 CDP 受信任事件，拒绝合成事件的页面也能响应。
- **结果先行。** 动作结果直接带变更行和新 ref，通常不需要再补一次快照。
- **导航即抓取。** 控制台和网络日志从页面导航开始记录，不从第一次读取开始。
- **结构化错误。** 错误带类别、可选下一步提示，以及命令是否已经执行。

## 工具

纯数字 `tab` 只按标签 id 匹配，其它字符串按 URL 或标题子串匹配。所有 `chrome_*` 工具都接受可选 `tab`。

### chrome_act

参数校验在执行器里完成，字段混用或缺少必填参数会在发浏览器命令前被拒绝。schema 保持扁平对象，只声明类型、枚举和字段说明。

| 动作 | 主要字段 | 行为 |
|---|---|---|
| `navigate` | `url`，可选 `init` | 导航并等待加载。 |
| `click` | `ref` / `selector` / `label` / `x`+`y` | 受信任鼠标点击。 |
| `hover` | `ref` / `selector` / `label` / `x`+`y` | 移动指针。 |
| `type` | `text` 或 `key`，可选定位、`replace`、`per_char` | 插入文本或发键；给了定位先点击。 |
| `fill` | 定位 + `value` | 对该字段一次 `Input.insertText` 整体替换。 |
| `press` | `key`，可选定位 | 发单键或组合键，例如 `Ctrl+A`。 |
| `drag` | `from`、`to` | 在两个定位或坐标之间拖动。 |
| `scroll` | `dx`、`dy`，可选 `ref` / `selector` | 滚动并报告实际位移，不接受坐标。 |
| `upload` | `paths`，可选 `ref` / `selector` | 给 `input[type=file]` 设置文件，不接受坐标。 |
| `eval` | `js`，可选 `timeout` | 页面求值并等 Promise，默认 30 秒。 |
| `wait` | `kind`、`value`，可选 `timeout` | 等待 `selector`、`expression` 或 `text`，默认 15 秒。 |
| `batch` | `steps` | 顺序执行 1–50 个单步；步骤继承 `tab`，可带 `optional`，不能嵌套 `batch`。 |

定位支持 `ref`、`selector`、`label` 或 `x`+`y`（`scroll` 与 `upload` 不接受坐标）。`label` 按可访问名称或可见文本匹配，优先精确命中；多候选时返回候选与 ref，不执行动作。共享参数 `see` 在动作后附一次快照，接受模式字符串或 `{ mode, query, selector, offset, limit }`；带 `selector` 时动作后另取一次快照。不传 `see` 时，单步动作会把变更行（含新 ref）直接附在结果后；batch 步骤只留变更计数行。整批共用 30 秒期限；可选的失败步骤会跳过，结果未知的步骤不会跳过。batch 失败会报告已完成步骤与失败位置，并保留已完成结果。点击、输入、填充和按键打开的新标签会先等加载，再成为会话 target。

### chrome_see

| 参数 | 说明 |
|---|---|
| `mode` | `refs`（默认）、`text` 或 `changes`。 |
| `query` | 不分大小写子串，数组匹配任一关键词。匹配控件并附正文摘录；`mode: text` 按行过滤正文；network 过滤 URL。 |
| `offset`、`limit` | 在 `mode: text` 分页读正文；截断时末尾给下一个偏移。 |
| `ref`、`selector` | 深查单个元素。 |
| `logs` | `console` 或 `network`，不能和快照字段一起传。 |
| `since` | 配合 `logs: network`，`action` 只保留上次动作之后的请求。 |
| `request` | 读单条网络请求详情，含正文和截断标记。 |
| `clear` | 读完后清除匹配日志，要求有 `logs` 且没有 `request`。 |

日志列表是纯文本，一条记录一行：控制台为 `level text`，网络为 `id status method shortUrl [耗时] [redirected]`。空列表输出 `no records`；扩展说明另起 `note:` 行。超过正文预算时保留较新的记录，首行注明省略了多少条旧记录。

`refs` 覆盖开放的 shadow root 和最多三层同源 iframe。导航后重新获取 ref。带 `query` 时命中的链接在现有元素预算内附 `href`，其他元素不附。快照只显示状态，不回显输入值；`type` 不回显文本。每次快照首行给出 `tab` id。

请求详情、`eval` 返回值和 `chrome_cdp` 结果是紧凑 JSON。超预算时先缩短长字符串，再丢弃数组旧项并在根对象加 `_truncated`。

### chrome_tab

`action` 取 `list`、`new`、`switch`、`close`。`switch` 和 `close` 需要非空白 `tab`；`new` 可选绝对 HTTP(S) `url`，等加载并返回加载后的标签。`new` 和 `switch` 接受 `see`。`list` 首行给出会话 target，每行标出 target 与活动标签。

### chrome_vision

`full` 截整页，否则截当前视口。文件保存到 `screenshot.dir`，结果只返回路径。

### chrome_cdp

`method` 必填，`params` 可选，原样传给目标标签。

## 命令

| 命令 | 作用 |
|---|---|
| `/chrome authorize on` | 把五个工具加入模型工具表。 |
| `/chrome authorize off` | 把工具从工具表移除。 |
| `/chrome attach` | 选择并确认一个要接管的用户窗口。 |
| `/chrome status` | 打印桥、连接、队列和会话 target 状态。 |

## 配置

配置文件在 `<agent-dir>/pi-browser-use-lite/config.json`；`PI_CODING_AGENT_DIR` 覆盖 agent 目录。文件缺失时全用默认值。类型错误或未知键会让启动失败并指出所有坏字段；未知枚举回落默认值，数值越界 clamp。改完运行 `/reload`。

```jsonc
{
  "bridge": { "port": 17318 },
  "policy": {
    "authorizeOnStart": false,
    "closeOwnTabsOnExit": true
  },
  "input": { "dragSteps": 10, "scrollSteps": 5 },
  "timing": { "navigateTimeoutMs": 15000 },
  "output": {
    "maxElements": 80,
    "refsChars": 8000,
    "textChars": 4000,
    "evalChars": 4000
  },
  "screenshot": {
    "dir": "/home/me/.pi/agent/pi-browser-use-lite/screenshots",
    "format": "png",
    "keepNewest": 20
  },
  "tools": {
    "chrome_act": { "enabled": true, "name": "chrome_act" },
    "chrome_see": { "enabled": true, "name": "chrome_see" },
    "chrome_tab": { "enabled": true, "name": "chrome_tab" },
    "chrome_vision": { "enabled": true, "name": "chrome_vision" },
    "chrome_cdp": { "enabled": true, "name": "chrome_cdp" }
  },
  "guidance": {
    "chrome_act": {
      "description": "",
      "promptSnippet": "",
      "promptGuidelines": []
    }
  }
}
```

`guidance` 按工具覆盖内置文案：省略字段保留内置值，`""` 清空文本，`[]` 清空规则。工具名匹配 `^[a-z][a-z0-9_]{0,31}$`，不能与其它工具或宿主工具重名，至少保留一个启用的工具。`bridge.port` 必须与扩展存储的 `bridge.port` 一致，`host` 固定为 `127.0.0.1`。确切范围和默认值见 `src/config/schema.ts`。

## 文档

| 文档 | 内容 |
|---|---|
| [ARCHITECTURE](docs/ARCHITECTURE.md) | 模块边界、依赖方向、不变量与测试 seam |
| [Modules](docs/modules/) | 代码不易读出的行为和取舍 |
| [Spec](docs/specs/0001-tool-surface.md) | 工具、参数、错误、结果信封与非功能上限 |
| [Decisions](docs/decisions/) | 设计决定与理由 |
| [Research](docs/research/) | 工具面开销实测 |
| [CHANGELOG.md](CHANGELOG.md) | 发布记录 |

## 开发

在仓库根运行：

```bash
pnpm -C packages/pi-browser-use-lite lint
pnpm -C packages/pi-browser-use-lite check:imports
pnpm -C packages/pi-browser-use-lite typecheck
pnpm -C packages/pi-browser-use-lite test
```

E2E 驱动真实浏览器。从 `packages/pi-browser-use-lite/browser-extension` 加载扩展，留一个开着该扩展的 Chromium 浏览器，再运行：

```bash
pnpm -C packages/pi-browser-use-lite test:e2e
```

关闭其它装有该扩展的浏览器。改了扩展代码但没有升版本号时，需要手动刷新扩展。

## 致谢

- [tianrendong/pi-chrome](https://github.com/tianrendong/pi-chrome)：本地桥、扩展、授权流程与 CDP 输入层底本。
- [dondai44423/bladebro](https://github.com/dondai44423/bladebro)：五工具形态与工具面体量约束。

## 许可证

MIT，见 [LICENSE](LICENSE)。
