# 架构 · pi-browser-use-lite

本文件写模块边界、依赖方向、不变量与测试 seam。模块内部签名与字段以代码和测试为准；模块页只写代码读不出的内容，见 `docs/modules/`。

## 1. 命名与拆分规则

- 一个模块一个目录，对外只经 `index.ts`。`src/index.ts` 是入口，不算模块。
- 模块名小写、职责名词；领域缩写可用（`fs`、`http`）。
- 模块内一个文件一件事；`types.ts` 只放该模块对外的契约。
- 模块文档放 `docs/modules/<module>.md`，与模块同名；子模块页用 kebab-case（如 `wait-for.md`）。
- 测试放 `test/<域>/`：Pi 扩展侧按 `src/` 模块，Chrome 扩展侧统一在 `test/extension/`。seam 表是准绳。
- 仓库级规则见 [DEC-0002](../../../docs/decisions/0002-package-conventions.md)。

## 2. 模块

### 2.1 Pi 扩展侧

源码在 `src/` 下，模块以目录为单位，顶层只放 `index.ts`。

| 模块 | 职责 |
|---|---|
| `src/index.ts` | 只默认导出 `piBrowserUseLite`，转调 `createExtension`。不读配置、不注册工具 |
| [`extension`](modules/extension.md) | 入口装配：读配置，建 policy / bridge / target / executors，按 `tools.*` 注册工具（默认 5 个，未授权时注册为不活动），挂 `/chrome` 命令与参数补全，授权变化时同步活动工具集，管会话开始与结束 |
| [`config`](modules/config.md) | 定位、加载、校验、clamp 配置文件。只依赖 `node:`，不碰网络与浏览器 |
| [`protocol`](modules/protocol.md) | 桥的命令与结果信封类型、动作名表、错误类别与 hint、超时常量。动作名与错误 hint 的唯一来源，无依赖 |
| [`bridge`](modules/bridge.md) | 本地 HTTP 桥：`/next` 长轮询、`/result`、`/command` 转发、`/status`、在途命令表、扩展版本闸。端口上先到者当 server，其余当 client 转发，owner 消失时抢端口升为 server。只依赖 `protocol/`，不认识工具语义 |
| [`policy`](modules/policy.md) | 策略插点：授权。自动化 target 归属在扩展侧 `background/target.js`。依赖 `config/`，不做 IO |
| [`tools`](modules/tools.md) | 5 个工具的定义与执行器、各自的默认 `promptGuidelines` 常量。`guidance.*` 在此覆盖文案与规则。组装模型可见文本的唯一处，错误文案取自 `protocol/` 的 hint |
| [`format`](modules/format.md) | 结构化结果转模型文本的纯函数，无依赖 |
| [`fs`](modules/fs.md) | 截图落盘与按数量修剪，只依赖 `node:` |
| [`commands`](modules/commands.md) | `/chrome` 子命令：`authorize`、`status`。依赖 `bridge/`、`policy/` |

### 2.2 Chrome 扩展侧

`browser-extension/` 分两个代码域，逐个文件的取舍见 `docs/modules/`。

- `background/`：ES 模块，由 `manifest.json` 的 `background.type: "module"` 加载。`index.js` 只注册 listener 与 alarm；`transport.js` 轮询与回传；`dispatch.js` 路由动作；`tabs.js` / `ledger.js` / `target.js` 管标签页与归属；`capture.js` 从导航起抓日志；`input/` 送指针、键盘与上传；`page/` 读写页面。
- `page/`：只放被 `executeScript({files})` 送进页面的经典脚本。文件必须自包含：不 `import`，不引用模块作用域，也不 `export`。现有 `snapshot.js`。

辅助函数不进注入目录，放 `background/page/helpers.js`：具名导出、函数体自包含，由 `background/page/evaluate.js` 逐个 `executeScript({func})` 注入。`func` 形式的源码在 `chrome.scripting` 被拒时还能经 `Runtime.evaluate` 送进页面。

没有 `page/actions.js`：CDP 输入失败时不做 DOM 假事件回退（[DEC-0007](decisions/0007-drop-redundant-pieces.md)）。

子模块页：[capture](modules/capture.md)、[debugger](modules/debugger.md)、[dispatch](modules/dispatch.md)、[evaluate](modules/evaluate.md)、[exec](modules/exec.md)、[keyboard](modules/keyboard.md)、[ledger](modules/ledger.md)、[pointer](modules/pointer.md)、[screenshot](modules/screenshot.md)、[snapshot](modules/snapshot.md)、[tabs](modules/tabs.md)、[target](modules/target.md)、[transport](modules/transport.md)、[upload](modules/upload.md)、[wait-for](modules/wait-for.md)。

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
| 工具定义 | `src/tools/index.ts` 导出的 5 个定义 | 序列化后量字符数、查 schema 字段 |
| 工具执行 | `src/tools/` 的执行器，桥用桩 | 给参数与桩返回值，看 `content` 与 `details` |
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

内容归属冲突时以本表裁决。跨文档只允许指针，不允许复述内容。

`docs/decisions/` 一条一文件，编号即顺序。新决策取最大号加一。改其中一条时新开一条，并在旧条注明取代关系。删减项不新开文件，追加进 [0007](decisions/0007-drop-redundant-pieces.md)。

## 7. 约束

- 源码 `src/`，测试 `test/`，扩展在 `browser-extension/`，文档 `docs/`。
- 参考仓库在 `_repos/`。根 `.gitignore` 已排除，`tsconfig.json` 必须 `exclude` 它。
- 发布产物 `files` 列 `src`、`browser-extension`、`CHANGELOG.md`。`README.md` 与 `LICENSE` 由 npm 自动收录。
- `package.json` 的 `pi.extensions` / `peerDependencies` / `devDependencies` / `scripts` 四项与兄弟包对齐，取值以本包 `package.json` 为准。
- 真浏览器冒烟放 `test/e2e/`，不进 `pnpm test`，永不进 CI。e2e 不启动浏览器：它连一个已开着、已手动 load unpacked 装好扩展的 Chromium 系浏览器。浏览器没连上时失败并打印装扩展的三步，不 skip。
- 同一时间只能有一份本扩展在轮询。跑 e2e 前关掉另一个浏览器。
- 版本自愈只在版本号不一致时触发。改了扩展代码但没改版本号时桥不会叫扩展重载，跑 `pnpm test:e2e` 前仍要在扩展页手动刷新一次。
- 交付前跑 `pnpm lint`、`pnpm check:imports`、`pnpm test`、`pnpm typecheck`，与根 `pnpm check` 同款。发版前另跑 `pnpm test:e2e`。
