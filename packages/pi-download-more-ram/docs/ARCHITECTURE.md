# 架构 · pi-download-more-ram

本包遵循最小 package：package 根就是仓库工作目录，`src/` 放模块，`test/` 放测试，`docs/` 放文档。包把长上下文换出到本地冷页，在水位线处换成一条摘要。对外契约见 [spec 0001](specs/0001-pi-download-more-ram.md)，决策见 [ADR 0001](adr/0001-compaction-ownership-and-boundary-draft.md) 至 [ADR 0005](adr/0005-background-call-routing-and-cache.md)，术语以 [GLOSSARY](GLOSSARY.md) 为准。

## 1. 命名与拆分规则

- 模块名是职责的普通名词，小写：`config`、`cold-page`、`summary`、`compaction`、`extension`。
- 禁用看不出职责的词：`utils`、`common`、`helpers`、`misc`、`types`、`constants`、`core`。
- 「核」与「壳」是模块内部的划分，不建子目录，不拆成两个模块。
- 一个模块一个目录，对外只经 `index.ts`。产品代码只从模块入口 import。测试可以直接 import 模块内文件，那正是 seam。
- 模块内一个文件一件事。类型放在用它的模块里。
- 单文件超过 150 行就按「谁变」拆，不按「谁像」拆。

## 2. 模块

五个垂直业务切片，加一个入口。每个切片自带纯函数核与薄壳。

| 模块 | 核（纯函数，无 IO、无时钟） | 壳（IO、时钟、并发） | 独占可变状态 |
|---|---|---|---|
| `config` | 严格校验、默认值、错误聚合 | 同步读单文件 `config.json` | 无，只读 |
| `cold-page` | 指纹、路径、Markdown 渲染、过期判定 | `node:fs/promises` 原子写、读回、按天清理 | 磁盘上的冷页文件 |
| `summary` | 分块、提示词与凭据格式、失败分类、显式纯程序抽取、按任务合并、冷却与熔断状态机 | 调注入的 `complete`，管超时与准入判定 | 一份模型冷却与熔断状态（每个实例一份） |
| `compaction` | 水位判定、双预算切点、热区 `context_edit` 挑选、可预热大输出与阶段划分、草稿拼装 | `turn_end` 异步预热去重、并发上限、`AbortController`、提交时读冷页 | 在途预热表 |
| `extension` | 无 | pi 事件接线、命令转发、`git status` 快照 | 无，全部交给上面四个模块 |

入口 `src/index.ts` 约 20 行，只装配 `extension`，不放业务逻辑。

### 为什么这么切

- Vertical Slice：按变化原因分。改摘要质量只动 `summary`，改落盘格式只动 `cold-page`，改切点策略只动 `compaction`。
- Deep Module：每个模块的壳只有两三个入口，纯核在模块内被壳调用。跨模块只认 `index.ts`。
- 删除测试：删掉 `cold-page`，摘要里的本地路径与回读无处安放；删掉 `summary`，模型调用、回退与熔断会散到 `compaction` 和 `extension`；删掉 `compaction`，水位与切点判定会落进事件处理。三个都不是薄包装。
- Functional Core, Imperative Shell：核收参数、返数据。IO、时钟、模型、并发只在壳。核里没有 `Date.now()`，没有 `process.env`，没有 `fs`。

## 3. 依赖方向

~~~text
index -> extension
extension -> config
extension -> cold-page
extension -> summary
extension -> compaction
compaction -> config
compaction -> cold-page
compaction -> summary
summary -> config
cold-page -> config
~~~

| 从 | 只可依赖 | 说明 |
|---|---|---|
| `src/index.ts` | `extension` | 只做装配 |
| `extension` | `config`、`cold-page`、`summary`、`compaction` | 唯一宿主面 |
| `compaction` | `config`、`cold-page`、`summary` | 零 pi 宿主、零 `node:fs` |
| `summary` | `config` | 零 pi 宿主、零 `node:fs` |
| `cold-page` | `config` | 唯一 `node:fs/promises` |
| `config` | 无 | 叶子 |

- 只能沿箭头依赖，禁止反向 import 与循环。
- 跨模块只从对方 `index.ts` 进，禁止 `../<module>/<file>.ts` 深引。
- 依赖白名单按模块收口：

| 依赖 | 只允许 | 说明 |
|---|---|---|
| `@earendil-works/pi-coding-agent` | `src/extension/` | 唯一 runtime 导入点，`src/index.ts` 只动态加载 |
| `node:fs` | `src/config/` | 同步读单文件 |
| `node:fs/promises` | `src/cold-page/` | 原子写、读回、清理 |
| `node:path` | `src/config/`、`src/cold-page/` | 路径拼装 |
| `node:child_process` | `src/extension/` | 只跑 `git status` |
| `process.env` | `src/extension/` | 读 `PI_CODING_AGENT_DIR` 与 `HOME` |
| `Date.now` | `src/extension/` | 其余四个模块收 `now` 参数，由 `test/boundary.test.ts` 断言 |
| pi-ai 调用 | `summary` 的壳，经注入的 `complete` | 核不 import 宿主类型 |

- 守卫写在 `scripts/import-graph.mjs` 的 `edges` 与 `singleImport`，再由 `test/boundary.test.ts` 断言分层。改图先改本文档，再改表。
- `pnpm check:imports` 是 CI 闸。新增文件必须同时登记 `edges`。

## 4. 不变量

1. 128K 前零改动：低于生效水位线时不写 entry、不改上下文、不动系统提示词。`turn_end` 只 fire-and-forget 触发预热。
2. 系统提示词零改动：不注册工具、不加 `promptSnippet` 与 `promptGuidelines`。摘要请求不传工具，提示词里再禁一次。
3. 先隔离再串行：预热产物按条目 ID 加内容指纹独立落盘，读时合并。在途预热按同一 key 去重并限并发，不共享可变草稿。
4. `/tree` 与 `/fork` 现读分支：每次从 `getBranch()` 取，不信任内存状态。`session_shutdown` 与 `session_before_switch` 立即 `abortAll()`，不回写失效 `ctx`。
5. 失败路径显式：未配模型、超时、整链失败、熔断、部分预热失败，各有自己的状态与可见提示，没有静默分支。失败先分类：确定性错误不重试，瞬时错误按 `retries` 重试。
6. 熔断归属分离：预热与正式压缩各持一份健康状态。投机性预热失败只暂停预热，绝不推进正式压缩的冷却或熔断。
7. 先判后写：准入判定在落盘之前，冷却期与熔断期零落盘。
8. 提示不刷屏：只在刚发生失败时提示一次并带上原因，纯跳过静默。
9. 未配模型不擅自切纯程序：`toolMode` 或 `phaseMode` 设为 `"llm"` 且 `models` 为空时，该侧只提醒。纯程序抽取是用户显式选择。
10. 改写只发生一次：同一条工具输出不重复替换，轮次缩减只做一次，替换与缩减都做完仍超硬顶才缩。
11. 冷页自带身份：落盘结果就是 `ArchivedPage`，路径带 kind 前缀。摘要里的指针是它的投影，不是另一份状态。

## 5. 测试 seam

`test/` 按被测模块分目录。一个文件一个行为面。不 mock 模块内部，不 mock `node:fs`。

| seam | 用法 | 覆盖 |
|---|---|---|
| `extension` 端到端 | fake pi API、临时 `agentDir`、fake `git`，手动发事件 | 事件接线、低水位零 entry、系统提示词字节一致、`/tree`、`session_before_compact` 分流、命令、draft 提交与 `appendUsage` |
| `extension` 真协议层 | 宿主 `ModelRuntime` + 内置 opencode-go provider，只在最底层 `fetch` 截请求 | `x-opencode-session`、`Authorization`、无 prompt cache、`reasoning_effort` |
| `compaction` 纯规划 | 纯函数，表驱动，零 mock | 生效水位、切点、双预算取高、硬顶替换与缩减、预热阶段划分 |
| `compaction` 预热协调器 | 注入 fake `complete` 与可控时钟，观察 `AbortSignal` | 同 key 去重、并发上限、`pending` / `ready` / `failed`、`abortAll()` |
| `summary` 策略与状态机 | 注入 fake `complete` 记录请求，表驱动迁移 | 无工具双保险、分块、按任务合并、回退链、冷却、熔断、未配模型、纯程序抽取 |
| `cold-page` 真临时目录 | 真实读写，不 mock fs | 路径与指纹、原子替换、同主键幂等、读回、过期清理、损坏缓存容错 |
| `config` 校验与 README 对账 | 临时目录写 `config.json`，读两份 README 的配置块比对 `DEFAULTS` | 缺失全默认、严格 JSON、一次报全错误、未知字段、文档与代码一致 |
| `test/boundary.test.ts` | 读源码 import 与 `scripts/import-graph.mjs` 比对 | 依赖方向、单一出口、fs 与宿主白名单、禁深引、四个非壳模块不读时钟与环境变量 |

mock 只有三处：fake pi API、注入的 `complete`、fake `git`。时钟与随机从参数进。真协议层那条测试不 mock 任何 provider 代码，只替换最底层的 `fetch`。

## 6. 文档职责

| 文件 | 只写 | 不写 |
|---|---|---|
| `README.md` 与 `README.zh-CN.md` | 功能、安装、用法、配置、限制 | 模块边界、决策理由 |
| `docs/ARCHITECTURE.md` | 模块边界、依赖方向、不变量、测试 seam、命名规则 | 字段表、决策理由、进度 |
| `docs/specs/*.md` | 契约、AC、不做的 | 决策理由、内部签名 |
| `docs/adr/*.md` | 决定、为什么、代价 | 字段表、进度 |
| `docs/GLOSSARY.md` | 本扩展术语的唯一命名来源 | 实现细节 |
| `docs/todos/*.md` | 当前拆解与进度 | 契约细节 |
| `docs/research/*.md` | 外部事实与调研结论 | 当前契约 |
| `docs/modules/*.md` | 单模块用法与非显而易见的取舍 | 依赖方向、契约字段表 |

归属冲突时以本表裁决。跨文档只允许指针，不允许复述。

## 7. 约束

- 扩展本体零 UI 渲染。状态走 `/ram-status` 文本。
- 不在每个回合往主会话注入上下文快照。不注册工具，不改系统提示词。
- 交付前跑 `pnpm --filter pi-download-more-ram check`，组成见 `package.json`。
