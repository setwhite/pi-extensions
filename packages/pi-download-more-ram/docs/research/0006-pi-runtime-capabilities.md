# pi 1.8.0 扩展底座能力调研

调研对象：本机安装的 `@earendil-works/pi-coding-agent@1.8.0`（`2026-12-03` 发布）及其依赖 `pi-ai`、`pi-agent-core`，加本仓 `packages/*` 现有文档与 QA 配置。
这是开发前的能力调研。当前压缩时机见[规格](../specs/0001-demand-paging-compaction.md#水位线与热区)。

路径别名，下文所有 `别名/路径:行号` 都按这张表展开。

| 别名 | 绝对路径 |
|---|---|
| `PI` | `C:/Users/Charles Liu/.bun/install/global/node_modules/@earendil-works/pi-coding-agent` |
| `AI` | `C:/Users/Charles Liu/.bun/install/global/node_modules/@earendil-works/pi-ai` |
| `AG` | `C:/Users/Charles Liu/.bun/install/global/node_modules/@earendil-works/pi-agent-core` |
| `REPO` | `C:/Users/Charles Liu/Desktop/pi-extensions` |

## 结论

1. `context_edit` 只有两种操作：整条省略、替换单条内容。没有区间折叠，没有摘要字段，也不带系统提示词检查点。

2. 扩展写不了 `context_edit`。`ctx.sessionManager` 是只读子集，不含 `appendContextEdit`。唯一入口是 `turn_end` 或 `agent_before_settle` 返回的 draft。

3. 折叠 N 条早期消息要写 N 条 `context_edit`，会话文件长 N 行。`compaction` 一条就够，还自带摘要和系统提示词检查点。128K 瞬时切换该选 `compaction`。

4. `compaction` 条目由 `appendCompaction` 自动抓当时的系统提示词检查点。压缩前后 provider 收到的系统提示词字节一致，符合"系统提示词零改动"。

5. `appendCompaction` 也重算 `tokensBefore`。扩展只需要给 `summary`、`firstKeptEntryId`、`details`、`usage`。

6. `session_before_compact` 只在 pi 已经决定压缩时触发，切点由 pi 的 `prepareCompaction` 先算好。返回的 `compaction.firstKeptEntryId` 可以覆盖它，但 token 估算与文件追踪得自己算。想按自己的水位线决定时机，需从可写边界提交 compaction draft。

7. `context` 与 `context_with_system` 是每请求临时改，不落盘、不进分支。`context` 返回改过的列表会把所有 system 消息折叠成一个 head。两者都不适合做持久压缩。

8. 与主会话字节一致的 messages 有两个抓取点：`context_with_system` 的 `event.messages`（含 system，未被 `context` 钩子污染），或 `turn_end` / `agent_before_settle` 的 `event.context.llmMessages`（已 `convertToLlm`）。

9. 真正字节一致只在 `before_provider_request` 的 payload。它是替换钩子，适合校验，不适合拼装。

10. 缓存安全 fork 有内部先例：pi 自己的 cache warmer 存 `(model, context, options)` 再 `streamSimple` 重放。扩展照抄即可，`{ messages }` 直接传，不传 `systemPrompt` / `tools`。

11. 模型与鉴权一律走 `ctx.modelRegistry`。用 `@earendil-works/pi-ai/compat` 的全局 `streamSimple` 看不到扩展注册的 provider。

12. 取消靠 `StreamOptions.signal`，不是单独参数。`ctx.signal` 在空闲事件里是 `undefined`，后台摘要必须自建 `AbortController`。

13. `/tree` 语义是分支相对。`compaction` 与 `context_edit` 只在落在当前路径上时生效。导航到更早的条目，压缩自动失效。预热结果要按条目 id 加内容指纹挂，不能只挂一个会话级 flag。

14. 1.8.0 没有 `session_switch` 事件。实际是 `session_before_switch` / `session_before_fork` / `session_shutdown` / `session_start`。`/tree` 只有 `session_before_tree` / `session_tree`，不重启扩展运行时。

15. `turn_end` 适合抓料和启动后台预热。`agent_before_settle` 可以提交 compaction draft，但 Pi 1.8.0 在这里不提供取消信号。`agent_end` 不是最终空闲，`ctx.compact()` 会先 abort 当前 run。

16. 本仓决策目录叫 `docs/decisions/`（DEC-NNNN），没有 `docs/adr/`。`docs/research/` 多数包用 `NNNN-*.md`，本包现有 5 篇不编号。

17. 本包现在只有 `package.json` 和 `docs/`，没有 `src/`、`scripts/`、测试。根目录 `pnpm -r test` 对本包是空跑。

## 依据

### 1. context_edit 与另外三个改上下文的手段

`ContextEditEntry` 的形状只有 `targetId` 加 `replacement`（`PI/dist/core/session-manager.d.ts:119-126`）。

`replacement` 为 `null` 表示从模型上下文里省略该条；非 null 只能带 `content`，类型是 user / assistant / toolResult / custom 四种消息的 content 并集（`PI/dist/core/session-manager.d.ts:117-127`）。

写入口的校验要求目标在活跃分支上，否则抛错（`PI/dist/core/session-manager.js:1003-1015`）。

生效范围受压缩裁剪限制：`buildSessionProjection` 只从当前选中区间收集 edit（`PI/dist/core/session-manager.js:259-266`）。目标已被 `firstKeptEntryId` 裁掉时，这条 edit 静默无效。

渲染规则在 `projectContextEntry`：assistant 与 toolResult 的字符串替换会被包成一个 text block（`PI/dist/core/session-manager.js:238-257`）。

`ctx.sessionManager` 的只读子集明确排除了所有 `append*`（`PI/dist/core/session-manager.d.ts:178`）。扩展侧唯一的写入路径是 boundary draft：`_applyBoundaryDrafts` 把 `context_edit` draft 交给 `appendContextEdit`（`PI/dist/core/agent-session.js:650-670`）。

四种手段对比。

| 手段 | 落盘 | 进分支 | 粒度 | 能否带摘要 | 缓存影响 |
|---|---|---|---|---|---|
| `context_edit` | 是，每条一个 entry | 是，分支相对 | 单条消息 | 否 | 从被改条目处起前缀全失效 |
| `compaction` | 是，一条 entry | 是，分支相对 | 一整段区间换成摘要加保留段 | 是，且自带系统提示词检查点 | 从 `firstKeptEntryId` 起前缀全失效 |
| `session_before_compact` | 由 pi 落成 compaction | 是 | pi 先算好切点 | 是 | 同上 |
| `context` / `context_with_system` | 否 | 否 | 任意 | 否 | 每请求重算，改了就每请求 miss |

`context` 的坑在 `restoreSystemMessages`：只要返回值与输入不同，pi 就把全部 system 消息折叠成一个 head（`PI/dist/core/extensions/runner.js:102-107`）。对支持会话中途 system 消息的模型，这会丢掉已写入的缓存前缀。

`context_with_system` 的结果原样发出（`PI/dist/core/extensions/runner.js:1050-1080`），但发之前还会被两层 `transformContext` 覆盖：hidden declaration 投影和 forced prompt 投影（安装顺序见 `PI/dist/core/agent-session.js:249-252`，实现见 `:1429-1470`）。所以它不是最终字节。

`session_before_compact` 的返回值可以带自己的 `compaction`，其中 `firstKeptEntryId`、`tokensBefore`、`details`、`usage` 全由扩展给；pi 只负责落盘（结果类型见 `PI/dist/core/extensions/types.d.ts:1165-1168`，采纳分支见 `PI/dist/core/agent-session.js:2703-2710`，手动压缩同款在 `:2412-2419`）。

`turn_end` 与 `agent_before_settle` 允许的 draft 是 `custom` / `custom_message` / `context_edit` / `compaction` 四种（`PI/dist/core/extensions/types.d.ts:781-806`）。compaction draft 的 `firstKeptEntryId` 可以是 `null`，表示自己就是保留边界（同文件 `:798-805`）。

### 2. pi-ai 在扩展里的调用方式

入口是 `ctx.modelRegistry`（`PI/dist/core/extensions/types.d.ts:248-250`）。可用方法（`PI/dist/core/model-registry.d.ts:28-51`）：

| 方法 | 用途 |
|---|---|
| `find(provider, modelId)` | 按 id 找独立后台模型 |
| `getAvailable()` | 有凭据的模型列表 |
| `streamSimple(model, context, options)` | provider 中立选项，含 `reasoning` |
| `complete(model, context, options)` | 直接拿最终 assistant message |
| `getProviderAuth(provider)` / `getApiKeyAndHeaders(model)` | 单独解析鉴权 |

实现在这一句：`streamSimple` 内部先 `normalizeContext(context)` 再交给 provider（`AI/dist/models.js:466-485`）。

主会话请求的完整装配链，五步。

1. `sessionManager.buildSessionProjection()` 得到 `AgentMessage[]`，压缩与 context edit 已应用（`PI/dist/core/agent-session.js:505-520`）。
2. `transformContext` 调 `emitContext`，跑 `context` 再跑 `context_with_system`（`PI/dist/core/extensions/runner.js:1021-1085`）。
3. `convertToLlm` 转成 pi-ai `Message[]`（`AG/dist/agent-loop.js:266-273`）。
4. `normalizeContext({ messages })` 只补顶层 system 消息，已有 system 消息时原样返回（`AI/dist/utils/transcript.js:23-26`）。
5. `modelRuntime.streamSimple(model, context, options)`，`sessionId` 就是会话 id（`PI/dist/core/sdk.js:262-283`）。

结论：传 `{ messages }` 且不含顶层 `systemPrompt` / `tools`，provider 侧拼出来的 transcript 与主请求一致。系统提示词与工具声明都靠 transcript 里的 system 消息，由适配器自己渲染 sections 并 `resolveTranscriptTools`（`AI/dist/api/anthropic-messages.js:465`）。

拿齐三件材料的六种办法。

| 要什么 | 从哪拿 | 精度 |
|---|---|---|
| 最终 prompt 文本 | `ctx.getSystemPrompt()` | 字符串，无工具；不含 `context` 改动与 payload 改写（`PI/docs/extensions.md:1304-1320`） |
| 渲染后的 prompt | `getCurrentSystemPrompt(messages)` | 与 provider 同源（`AI/dist/utils/transcript.js:88-91`） |
| 工具声明 | `getCurrentTools(messages)` | 从 system 消息回放得出（`AI/dist/utils/transcript.js:41-52`） |
| 整份 transcript | `context_with_system` 的 `event.messages` | 已过 `context` 钩子 |
| 已转 llm 的 transcript | boundary 的 `event.context.llmMessages` | 不含 `context` 钩子输出，不含 forced prompt |
| 最终线上 payload | `before_provider_request` 的 `event.payload` | 唯一字节级真值，协议相关 |

pi 自带的缓存安全重放先例：`CacheWarmer` 在 streamFn 里存 `{ model, context, options }`（`PI/dist/core/sdk.js:269`），到点用 `streamSimple(run.model, run.context, getCacheWarmingRequestOptions(...))` 原样重发（`PI/dist/core/cache-warmer.js:56-70`、`:147-190`）。刷新参数是 `maxTokens: 1`、`disableContinuation: true`、`maxRetries: 0`（`AI/dist/cache-warming.js:48-52`）。

这就是"主模型缓存安全 fork"的现成模板：context 不变，只换输出上界与取消信号。

thinking 选项是 `SimpleStreamOptions.reasoning`（`AI/dist/types.d.ts:251-262`）。取消是 `ProviderRequestOptions.signal`（`AI/dist/types.d.ts:48-49`），继承进 `StreamOptions`（同文件 `:109`）。缓存相关开关是 `cacheRetention`（同文件 `:141`）、`sessionId`（`:147`）、`disableContinuation`（`:154`）。

pi 自己的摘要请求把缓存写关掉：`cacheRetention: "none"`（`PI/dist/core/compaction/compaction.js:485`）。

可直接复用的导出：`serializeConversation`、`convertToLlm`、`generateSummaryWithUsage`、`findCutPoint`、`estimateTokens`、`shouldCompact`（`PI/dist/index.d.ts:6-12`）。`prepareCompaction` 与 `estimateProjectedContextTokens` 未从包根导出。

成本记账用 `pi.appendUsage`，写入 `usage` entry，不进模型上下文（`PI/dist/core/extensions/types.d.ts:1329-1330`，格式见 `PI/docs/session-format.md:113-119`）。

### 3. /tree 与持久化契约

真实签名（`PI/dist/core/session-manager.d.ts:287-375`）：

| 方法 | 签名 |
|---|---|
| `getBranch` | `(fromId?: string) => SessionEntry[]`，从条目走到根 |
| `appendContextEdit` | `(targetId: string, replacement) => string`，仅内部可用 |
| `appendCompaction` | `(summary, firstKeptEntryId: string \| null, tokensBefore, details?, fromHook?, usage?) => string` |
| `appendCustomEntry` | `(customType: string, data?: unknown) => string` |
| `branchWithSummary` | `(branchFromId \| null, summary, details?, fromHook?, usage?) => string` |
| `buildSessionProjection` | `() => SessionProjection`，含 `entries[].sourceEntry` 与 `messages` |

`appendCompaction` 自己抓检查点：`getCurrentSystemMessage(this.buildSessionProjection().messages)` 存进 `systemMessage`（`PI/dist/core/session-manager.js:921-937`）。回放时它是压缩后的第一条 system 消息（`PI/dist/core/session-manager.js:187-190`）。

同一条路径上有多个 compaction 时只认最新的，且旧 compaction 在保留区间里不再贡献消息（`PI/dist/core/session-manager.js:201-236`、`:265-275`）。

`compaction.details` 是任意 JSON，`fromHook: true` 表示扩展提供（`PI/dist/core/session-manager.d.ts:46-59`）。默认实现用它存 `readFiles` / `modifiedFiles`，扩展提供时 pi 不接管格式（`PI/docs/compaction.md:140-160`）。

`/tree` 导航顺序：先 `session_before_tree`（可 cancel，可换摘要），再切叶子或写 branch summary，再 `session_tree`（`PI/dist/core/agent-session.js:3405-3540`）。导航期间不允许有流式响应或压缩在进行（`:3406-3411`）。

`/fork` 与 `/clone` 走 `createBranchedSession`，把路径上的条目逐条复制进新文件，`compaction` 与 `custom` 都保留，条目 id 不变，只重写 `parentId` 链；只有 label entry 会重新生成 id（`PI/dist/core/session-manager.js:1246-1290`、`:1296-1310`）。

对本设计的直接约束：预热产物和本地文件都不能假设挂在"会话"上。可写的锚点只有 entry id 与 `details` 里的指纹。分支走到写入点之前，压缩与 edit 一起消失，扩展要能接受这个结果。

### 4. 异步任务的生命周期与挂载点

一次运行的边界顺序（`PI/dist/core/agent-session.js:1537-1557`）：

```
agent_end
→ _handlePostAgentRun：自动重试、阈值压缩重试
→ agent_before_settle（有序、可写 entry、可要一次续跑）
→ 需要续跑就 agent.continue()，回到 agent_end
→ agent_settled（只通知）
```

`agent_end` 之后 pi 还可能自动重试、自动压缩重试、投递队列消息，所以它不是空闲信号（`PI/docs/extensions.md:663-696`）。

`agent_settled` 里 `ctx.isIdle()` 才是 `true`。`isIdle` 的定义是 `!isAgentRunActive && !isCompacting`（`PI/dist/core/agent-session.js:1148-1150`），其中 `isCompacting` 覆盖自动压缩、手动压缩、分支摘要三者（同文件 `:1308-1313`）。

`ctx.compact()` 不可用于"空闲切换"：手动压缩入口第一句就是 `await this.abort()`（`PI/dist/core/agent-session.js:2365-2368`），会打断当前 run。

boundary handler 是 `await` 调用的（`PI/dist/core/extensions/runner.js:785-790`）。在里面直接等模型返回就阻塞主回合。后台预热必须 fire-and-forget，自己管 `AbortController`。

ctx 失效的四种情况：`ctx.newSession` / `ctx.fork` / `ctx.switchSession` / `ctx.reload` 之后旧 ctx 会抛错（`invalidate` 文案在 `PI/dist/core/agent-session.js:1098`）。旧事件顺序是 `session_before_switch` 或 `session_before_fork` → `session_shutdown` → 重建运行时 → `session_start`（`PI/dist/core/agent-session-runtime.js:99-140`，`PI/docs/extensions.md:469-500`）。

工厂函数里不许起后台资源，定时器与进程要等 `session_start`，并在 `session_shutdown` 关掉（`PI/docs/extensions.md:252-257`）。

水位线的可读来源是 `ctx.getContextUsage()`，返回 `{ tokens, contextWindow, percent }`；刚压缩完没有压缩后的助手用量时 `tokens` 是 `null`（`PI/dist/core/agent-session.js:3635-3672`）。

阈值设置可从 `pi.getSettings().compaction` 读到 `reserveTokens` / `keepRecentTokens` / `modelOverrides`（`PI/dist/core/settings-schema.d.ts:94-102`）。

### 5. 本仓 packages 的文档与 QA 惯例

目录与命名（实测 `REPO/packages/*/docs`）：

| 位置 | 惯例 |
|---|---|
| `docs/ARCHITECTURE.md` | 模块表、依赖方向表、不变量、放置规则；不复述代码 |
| `docs/GLOSSARY.md` | 术语表 |
| `docs/decisions/` | 一条一文件，`NNNN-kebab.md`，正文引用写 `DEC-NNNN`，另有 `README.md` 索引 |
| `docs/specs/` | `NNNN-<name>.md`，开头给 AC 表与"不做"清单 |
| `docs/todos/` | `NNNN-<name>.md`，首行是完成勾选与 `Spec:` 路径 |
| `docs/research/` | 多数包 `NNNN-<name>.md`；本包现有 5 篇不编号 |
| `docs/modules/` | 只有部分包有 |

没有 `docs/adr/`。仓库级决策在 `REPO/docs/decisions/0001-monorepo.md`，包级在各自 `docs/decisions/`。

spec 写法示例见 `REPO/packages/pi-todo-lite/docs/specs/0001-pi-todo-lite.md:1-8`，抬头三行说明"契约只看本文件，字段与默认值看源码"。

todo 写法示例见 `REPO/packages/pi-ask-question-lite/docs/todos/0001-pi-ask-question-lite.md:1-4`，首段给勾选状态、`Spec:` 路径、验收 AC 列表。

QA 命令（`REPO/package.json:11-17`）：

| 命令 | 作用 |
|---|---|
| `pnpm lint` | biome，`--error-on-warnings` |
| `pnpm check:imports` | `REPO/scripts/check-imports.mjs` 加包内 `scripts/import-graph.mjs` 校验依赖方向 |
| `pnpm typecheck` | `tsc --noEmit`，`strict` 加 `noUncheckedIndexedAccess` |
| `pnpm test` | `vitest run`，`test/**/*.test.ts`，e2e 另配 |
| `pnpm check` | 四者串联 |

包骨架固定为 `package.json`（`pi.extensions` 指 `./src/index.ts`）、`tsconfig.json`、`vitest.config.ts`、`biome.json`、`scripts/import-graph.mjs`、`CHANGELOG.md`、`README.md` 与 `README.zh-CN.md`（见 `REPO/packages/pi-todo-lite/package.json:20-40`）。

本包 `REPO/packages/pi-download-more-ram/package.json` 只有 `private: true`、描述与占位说明，无 `scripts`、无依赖、无 `src/`。所以本轮的验收只能是文档层。

## 未决

1. 切点由谁算。原生 `prepareCompaction` 没导出，扩展要自己用 `findCutPoint` 加 `estimateTokens` 拼一个等效结果，或者干脆沿用原生切点只换摘要。两者成本不同，需要拍板。

2. 要不要 cancel 原生阈值压缩。默认 `reserveTokens` 是 16384，比 128K 水位线更早触发。不 cancel 就轮不到本扩展接管。

3. 摘要请求是否复用主会话 `sessionId` 与 `cacheRetention`。复用才可能吃到缓存，但也有替换 provider 侧续跑状态的风险，是否一律带 `disableContinuation: true` 需要确认。

4. 主模型 fork 与独立便宜模型两条路，是否共用同一套拼装代码。前者要求字节一致，后者要求便宜，约束不同。

5. 热区"轮次预算"没有官方锚点。pi 只给 token 估算，轮次要靠扩展自己从 entry 序列数。

6. 预热产物的主键。entry id 在 `/fork` 与 `/clone` 里保留，可以当主键；内容哈希在重放与手改会话后更稳。用哪个需要定。

7. `docs/research/` 是否补编号。本包现有 5 篇不编号，其他包编号，两种并存。

8. `docs/decisions/README.md` 索引与"不维护子目录 README"的规则冲突。现有包都留了索引，本包要不要跟。

9. 是否真的不注册自定义工具。当前方向是复用 pi 自带读写与 `git status`，需要确认模型侧的检索质量够不够。
