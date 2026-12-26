# 架构 · pi-browser-use-lite

本文件写模块边界、依赖方向、不变量与测试 seam。模块内部签名与字段以代码和测试为准；模块页只写代码读不出的内容，见 `docs/modules/`。

## 1. 命名与拆分规则

- 模块名小写、职责名词；领域缩写可用（`fs`、`http`）。
- 模块文档放 `docs/modules/<module>.md`，与模块同名；子模块页用 kebab-case（如 `wait-for.md`）。
- 测试放 `test/<域>/`：Pi 扩展侧按 `src/` 模块，Chrome 扩展侧统一在 `test/extension/`。seam 表是准绳。
- 仓库级规则见 [仓库约定](../../../docs/ARCHITECTURE.md)。

## 2. 模块

### 2.1 Pi 扩展侧

源码在 `src/` 下，模块以目录为单位，顶层只放 `index.ts`。

| 模块 | 职责 |
|---|---|
| `src/index.ts` | 只默认导出 `piBrowserUseLite`，转调 `createExtension`。不读配置、不注册工具 |
| [`extension`](modules/extension.md) | 注册 `browser` 与 `/chrome`，管理授权、会话和桥。兼容入口单独加载 |
| `config` | 定位、加载、校验、clamp 配置文件。只依赖 `node:`，不碰网络与浏览器 |
| [`protocol`](modules/protocol.md) | 桥的命令与结果信封类型、动作名表、错误类别与 hint、超时常量。动作名与错误 hint 的唯一来源，无依赖 |
| [`bridge`](modules/bridge.md) | 本地 HTTP 桥：`/next` 长轮询、`/result`、`/command` 转发、`/status`、在途命令表、扩展版本闸。端口上先到者当 server，其余当 client 转发，owner 消失时抢端口升为 server。只依赖 `protocol/`，不认识工具语义 |
| [`policy`](modules/policy.md) | 策略插点：授权。自动化 target 归属在扩展侧 `background/target.js`。依赖 `config/`，不做 IO |
| [`tools`](modules/tools.md) / [exec](modules/exec.md) | 定义可见参数，预检整批步骤，执行并压缩返回内容 |
| [`format`](modules/format.md) | 结构化结果转模型文本的纯函数，无依赖 |
| [`fs`](modules/fs.md) | 截图落盘与按数量修剪，只依赖 `node:` |
| [`commands`](modules/commands.md) | `/chrome` 子命令：`on`、`off`、`status`、`attach`。依赖 `bridge/`、`policy/` |

### 2.2 Chrome 扩展侧

`browser-extension/` 分两个代码域，逐个文件的取舍见 `docs/modules/`。

- `background/`：ES 模块，由 `manifest.json` 的 `background.type: "module"` 加载。`index.js` 只注册 listener 与 alarm；`transport.js` 轮询与回传；`dispatch.js` 路由动作；`tabs.js` / `ledger.js` / `target.js` 管标签页与归属；`capture.js` 从导航起抓日志；`input/` 送指针、键盘与上传；`page/` 读写页面。
- `page/`：只放被 `executeScript({files})` 送进页面的经典脚本。文件必须自包含：不 `import`，不引用模块作用域，也不 `export`。现有 `snapshot.js`。

辅助函数不进注入目录，放 `background/page/helpers.js`：具名导出、函数体自包含，由 `background/page/evaluate.js` 逐个 `executeScript({func})` 注入。`func` 形式的源码在 `chrome.scripting` 被拒时还能经 `Runtime.evaluate` 送进页面。

没有 `page/actions.js`：CDP 输入失败时不做 DOM 假事件回退（[DEC-0007](decisions/0007-drop-redundant-pieces.md)）。

子模块页：[capture](modules/capture.md)、[debugger](modules/debugger.md)、[dispatch](modules/dispatch.md)、[evaluate](modules/evaluate.md)、[keyboard](modules/keyboard.md)、[ledger](modules/ledger.md)、[pointer](modules/pointer.md)、[screenshot](modules/screenshot.md)、[snapshot](modules/snapshot.md)、[tabs](modules/tabs.md)、[target](modules/target.md)、[transport](modules/transport.md)、[upload](modules/upload.md)、[wait-for](modules/wait-for.md)。

## 3. 依赖方向

路径相对 `src/`。

- 只能沿依赖表依赖。`src/index.ts` 只依赖 `extension/`。
- `config/`、`protocol/`、`format/`、`fs/` 不 import 任何业务模块。
- `bridge/` 不认识工具语义，只搬运 action 名与参数。
- `tools/` 是唯一组装模型可见文本的地方。下层只产出结构化错误与原因片段。
- 模型文案与界面文案用英文。注释与文档用中文。

依赖表与模块出口表只写一份：本包 `scripts/import-graph.mjs`。仓库根 `scripts/check-imports.mjs` 按它执行，入口是 `pnpm check:imports`。改依赖方向时改表，本节不复述。

## 4. 不变量

- 未授权时工具仍注册，但标记为不活动；授权变化由 `extension/` 同步活动工具集。
- `bridge/` 只搬动作名与参数，不认识工具语义，也不 import `tools/`。
- 模型可见文本只由 `tools/` 组装；下层只给结构化错误与原因片段，错误类别必须在 `protocol/` 的表里。
- `browser-extension/page/*.js` 必须自包含：不 `import`、不 `export`、不 `require`、不动态 `import()`。
- `background/page/helpers.js` 只具名导出、函数体自包含，由 `evaluate.js` 逐个注入。
- 扩展身份看桥状态里的 `extensionVersion`，不看 `connected` 布尔值；别的扩展也会报 `connected`。

## 5. 测试 seam

测试只写在这些 seam 上。

| seam | 位置 | 观察方式 |
|---|---|---|
| 工具定义 | `src/tools/browser/compact.ts`、`src/tools/browser/steps.ts` | 用 `test/browser/registration.test.ts` 核对默认入口、授权和能力开关 |
| 工具执行 | `src/tools/browser/run.ts` | 以桥桩验证进度和错误，用 `test/browser/compare.mjs` 在已打开的 Vivaldi 里比较两种入口的调用与结果 |
| 配置解析 | `src/config/index.ts` 的 `loadConfig` | 给临时 agent 目录，看返回值或抛错 |
| 桥端点 | `src/bridge/` 起的真 HTTP 服务 | 发真请求，看状态码与 JSON |
| 桥 lifecycle | `src/bridge/` 的桥实例 | 停服后或 client 模式下看状态与发命令的结果 |
| 策略判定 | `src/policy/` 的判定函数 | 给会话状态与动作名，看是否拒绝 |
| 扩展启动 | `browser-extension/background/index.js` 的模块加载 | 挂 `globalThis.chrome` 桩后动态 `import()`，看注册的 listener 与是否抛错 |
| 扩展轮询 | `browser-extension/background/transport.js` 的 `startTransport` | 起本地 HTTP 桩服务或真桥，看它发出的请求、dispatch 调用与回传的结果 |
| 扩展动作路由 | `browser-extension/background/dispatch.js` 的 `dispatch(action, params)` | 挂 `globalThis.chrome` 桩，看返回值与调用记录 |
| 调试器通道 | `browser-extension/background/input/debugger.js` 的调试器接口 | 挂 `chrome.debugger` 桩，看 attach 次数、发出的 CDP 消息与抛错 |
| 标签页管理 | `browser-extension/background/tabs.js` 的导出函数 | 挂 `chrome.tabs`、`chrome.windows`、`chrome.storage` 桩，看返回值与调用记录 |
| 指针事件 | `browser-extension/background/input/pointer.js` | 挂调试器桩，看 CDP 事件序列与坐标 |
| 键盘输入 | `browser-extension/background/input/keyboard.js` | 挂调试器桩，看按键事件与 `Input.insertText` |
| 文件上传 | `browser-extension/background/input/upload.js` | 挂 `chrome.debugger` 桩，看 `DOM.setFileInputFiles` 的参数 |
| 页面求值 | `browser-extension/background/page/evaluate.js` | 挂 `chrome.scripting` 与调试器桩，看求值结果与回退路径 |
| 页面快照 | `browser-extension/background/page/snapshot.js` | 固定页面脚本的返回值，看 4 个模式的输出 |
| 等待轮询 | `browser-extension/background/page/waitFor.js` | 挂调试器桩，看探测表达式、每 250 毫秒一次的节奏与超时文案 |
| 截屏 | `browser-extension/background/page/screenshot.js` 与 `src/fs/` | 给视口尺寸与假图，看落盘文件、文件名与修剪结果 |
| 日志捕获 | `browser-extension/background/capture.js` | 挂 `chrome.debugger` 与 `chrome.storage` 桩，往桩里发 CDP 事件，看日志条目 |
| 目标隔离 | `browser-extension/background/target.js` | 挂 `chrome.storage.session` 与 `chrome.storage.local` 桩，看每个 sessionKey 的 target |
| `/chrome` 命令 | `src/commands/` 的子命令处理函数 | 给桥桩，看打印文本与会话状态 |
| 页面脚本自包含 | `browser-extension/page/*.js` | 静态扫描源码，断无 `import`、`export`、`require`、动态 `import()` |
| 扩展错误前缀 | `browser-extension/` 的 `.js` | 静态扫描 `new Error(\`<class>: …\`)`，断类别都在 `protocol/` 的表里 |

`extension/` 不单独立测试目录，启动与关闭顺序由入口测试和各域 seam 一起覆盖。

## 6. 文档职责

| 文件 | 只写 | 不写 |
|---|---|---|
| `docs/specs/` | 契约：工具、参数、命令、配置字段、错误类别、结果信封、非功能上限 | 模块划分、任务拆分、决策理由 |
| `docs/ARCHITECTURE.md` | 模块职责、依赖方向、不变量、seam 清单、本表 | 模块内部签名与字段 |
| `docs/modules/<module>.md` | 代码读不出的原因、顺序、副作用、不变量与取舍 | 其它模块的内容；代码或测试已表达的 API、契约、默认值 |
| `docs/GLOSSARY.md` | 术语的唯一命名来源 | 实现细节 |
| `docs/decisions/` | 背景、决定了什么、为什么、砍了什么 | 字段表、契约细节 |
| `docs/research/` | 外部世界的实测数据 | 本包的契约与决策 |
| `CHANGELOG.md` | 各版本的用户可见变更 | 契约与理由 |

`docs/decisions/` 一条一文件，编号即顺序。新决策取最大号加一。改其中一条时新开一条，并在旧条注明取代关系。删减项不新开文件，追加进 [0007](decisions/0007-drop-redundant-pieces.md)。

## 7. 约束

- 源码 `src/`，测试 `test/`，扩展在 `browser-extension/`，文档 `docs/`。
- 参考仓库在 `_repos/`。根 `.gitignore` 已排除，`tsconfig.json` 必须 `exclude` 它。
- 发布产物 `files` 列 `src`、`browser-extension`、`CHANGELOG.md`。`README.md` 与 `LICENSE` 由 npm 自动收录。
- `package.json` 的 `pi.extensions` / `peerDependencies` / `devDependencies` / `scripts` 四项与兄弟包对齐，取值以本包 `package.json` 为准。
- `test/e2e/` 放两组手动测试，均不启动浏览器，不进默认测试和 CI。运行条件和模型额度见[手动测试](../README.zh-CN.md#手动测试)。版本自愈只在版本号不一致时触发；同版本改动需要手动刷新已解压扩展。
- `test:smoke` 通过兼容执行器验证受信任输入、页面采集、滚动和截图。`test:e2e` 使用真实 Pi SDK 会话和默认工具注册流程，模型自己决定调用步骤。独立临时目录不加载本机其他扩展、工具或上下文。沿用本机模型凭据和桥端口。`test/helpers/vivaldi.ts` 把测试命令封装为独立动作，旧扩展不能忽略限制后继续执行。`test/helpers/browser-process.ts` 以临时回环连接的两端端口查 Windows 客户端 PID，确认进程为 Vivaldi 后才返回一次性标识。所有测试命令绑定拿到标识的 worker。普通命令不做品牌限制。
- 模型测试只在会话自己的窗口运行。测试钩子预检整批步骤，限制导航和键盘操作，禁用脚本、CDP、文件和截图。本地任务取自真实会话，页面仿照 B 站、知乎、Outlook 等站点的结构和噪声，答案动态生成，只经接口返回。公开网站任务限制导航目标，参考数据不进模型输入。逐轮记录工具参数与结果、模型用量、最终回答和实际事件。回答正确但重复提交仍失败。中途工具出错后恢复允许通过，错误保留在记录中。
- 交付前跑包内 `pnpm check`。发版前另跑 `pnpm test:smoke` 和 `pnpm test:e2e`。
