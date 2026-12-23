# 架构 · pi-demand-compact

维护者说明。历史决策与审计由 Git 保留；这里只记当前结构、约束和取舍。

## 模块

| 模块 | 职责 |
|---|---|
| `src/index.ts` | 入口，只转发 `extension/index.ts` 的 `createWiring` 与默认导出 |
| `src/config/` | 读配置、默认值、严格校验与路径展开。只碰 `node:fs` / `node:path` / `node:os` |
| `src/pages/` | 分页计划、冷页与独立工具文件渲染、不可变写入、导航解析与过期清理。唯一碰 `node:fs/promises` 的模块 |
| `src/directory/` | 目录纯逻辑：由页与大工具生成指针、合并 Base、继承旧行、预算与搬运判定。不碰 fs 和宿主 |
| `src/plan/` | 纯决策：水位线、安全切点、热区预算与跳过判定 |
| `src/prewarm/` | 后台整理：复用前缀请求、重试、等待、`archive.ts` 本地组装、目录搬运与连续预热合并 |
| `src/extension/` | 接线：事件注册、准入检查、手动/自动统一提交、Esc 取消、通知与调试统计。运行时唯一 import 宿主包的模块 |

依赖方向由 `scripts/import-graph.mjs` 检查（`pnpm check:imports`）。需保持的边界：宿主包只在 `src/extension/` 与 `src/prewarm/types.ts`（仅类型）出现；`node:fs/promises` 只在 `src/pages/`；`node:fs`、`node:os`、`node:path` 只在 `src/config/` 与 `src/pages/`。

## 主流程

1. **检查**：每个 `turn_end` 取一次分支投影。有效水位线为 `min(watermark.tokens, contextWindow - reserveTokens)`。低于预热阈值只检查；阈值取 `leadTokens || hotZone.tokens`（上限为水位线一半）。分支源缺失时跳过，不缓存部分投影。
2. **预热**：距水位线足够近且没有在途请求时，后台复用当轮 `llmMessages` 调 `streamSimple`，仅在末尾追加一条摘要指令。后台有旧产物时，小幅冷区增量会合并到 `min(pages.minTokens, hotZone.tokens / 2)` 再请求；提交边界不延迟。
3. **等待与补齐**：到线或手动 `/compact` 共用 `prewarm.waitMs` 截止时间。先等在途请求，再按同一快照为缺口补一次整理；自动预热复用当轮消息，手动补齐用 `convertToLlm` 转换当前投影。
4. **本地回退**：等待超时或预热失败时，不再卡住或跳过，而是用 `buildArchive` 从本地页、工具文件和旧目录生成目录并提交；保留已有成功预热的 usage，不伪造模型用量。
5. **提交**：切点前原文必须被待提交冷页覆盖，且摘要加热区估算仍低于水位线。写页、工具文件、索引后返回 `compaction` 草稿。派生文件不可变，同路径内容相同复用、不同则冲突中止。

## 不变量

- **宿主表面零改动**：不注册工具，不改系统提示词或工具权限。整理请求不传 `tools` 或 `systemPrompt`，原样复用消息前缀；系统消息可能携带既有工具定义，只靠尾部指令要求摘要。
- **缓存桶一致**：整理请求使用主会话 `sessionId`，不传 `cacheRetention: "none"`。
- **切点不劈 turn**：切点只能在完整工具结果或纯文本 assistant 之后；热区按原切点保留，最新一段过大也不截断。
- **不缩小热区**：压缩后仍达水位线就跳过，不追加 `context_edit`，不生成工具换出项。
- **原生压缩永远可恢复**：`overflow`、`willRetry`、非空 `customInstructions` 直接放行 Pi 原生压缩；跳过或产物就绪失败也放行原生压缩，不再有连续跳过上限。旧配置 `compaction.maxSkips` 只做正整数校验，不参与决策。
- **先判后写**：准入在落盘前；跳过、Esc、切换会话或分支均零写入。等待被打断不提交半成品。
- **状态按事件现读**：分支现读，不存进程内分支历史。投影按当前叶子缓存；分支根加最近 `compaction` / `context_edit` id 组成预热键，修订变化即作废旧请求。控制器只保留一份在途和一份就绪产物。
- **连续预热可合批**：未提交的尾页可与新冷区合排，提示和页边界一起重算；已提交文件不重写。连续成功的整理用量合并计入同一次 `compaction.usage`，不另写 `usage` 条目。
- **原件不可变，计数器只进不退**：页、工具文件、索引不覆盖。`.next-page` 不随清理删除，`.next-page-floor` 记录删除后的下限，避免页号复用。
- **清理保守**：开启 `pages.retentionDays` 后，只清理当前会话叶子目录内过期且无引用的页与工具文件。引用来源含各分支本扩展记录、待提交草稿、`details.toolFiles` 与历史宿主 `context_edit`；历史 `context_edit` 只作保护数据，不再生产新条目。任一引用索引读不全时暂停删除。
- **搬运无损**：超 `index.budgetTokens` 时把最旧完整组写入 `index-<序号>.md`（至少 3 位），补全路径，不截断主题。索引超 48 KiB / 1900 行时封存旧段并生成导航，旧段不改写。

## 关键取舍

- **接管压缩**：pi 原生阈值与切点不合适，且没有目录和回读入口。接管自动与手动路径才能控制时机和切点；切换、溢出、重试或自定义指令时放行原生，避免阻塞宿主恢复。
- **主模型复用前缀**：不引入小模型或分块，一次请求利用前缀缓存并看到完整历史；代价是依赖 provider 缓存和配额，提示词差几个字节会失去缓存命中。
- **本地文本页而非自定义工具**：避免系统提示词改动，直接用宿主 `read` / `grep` / `ls` 回读。代价是模型可能不回读，且明文归档需要用户自行保护。
- **程序抄旧目录，模型只写新页提示**：旧行逐字节继承，避免模型改坏路径；目录超预算就搬运。页大小同时受 token、48 KiB、1900 行约束，贴合宿主读取上限。
- **等待优先但必须回退**：等待换质量，但 provider 挂起不能无限阻塞；超时后本地目录至少保留可搜索原文。
- **清晰契约**：页名 `p<页号>-t<from>-<to>-<fingerprint>.md`、工具文件 `<session8>/<owner16>/tools/<toolName>/<hash8>.md` 与 `index-<序号>.md` 是程序与目录解析之间的格式契约，改动需同步解析、清理与预热。

## 测试与文档

- 测试按源模块放在 `test/`，跨模块事件边界在 `test/boundary/`，宿主集成在 `test/integration/`，真实模型场景在 `test/e2e/`。测试只经 `createWiring`、`PrewarmController`、`pages/` 导出与真实临时目录；不 mock 模块内部，不伪造宿主事件。
- 测试命令与前置条件统一见[仓库根 README](../../../README.md#development)。用户文档见包内 [README](../README.md) 与 [README.zh-CN.md](../README.zh-CN.md)。
