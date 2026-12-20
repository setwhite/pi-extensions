# 架构 · pi-demand-compact

## 1. 命名与拆分规则

- 模块名小写、职责名词：`config`、`pages`、`directory`、`plan`、`prewarm`、`extension`。
- 模块测试在 `test/<模块>/` 镜像。跨模块的事件边界测试放在 [test/boundary/](../test/boundary/)，用 `pnpm exec vitest run test/boundary` 单独运行。
- 仓库级规则见 [DEC-0002](../../../docs/decisions/0002-package-conventions.md)。

## 2. 模块

| 模块 | 职责 |
|---|---|
| `src/index.ts` | 入口，只转发 `extension/index.ts` 的 `createWiring` 与默认导出 |
| [`config`](modules/config.md) | 读 `config.json`、默认值、严格校验。只碰 `node:fs` / `node:path` / `node:os` |
| [`pages`](modules/pages.md) | 页划分、页与独立工具文件渲染、落盘、读元数据与页清单、页号与 index 编号、过期清理。唯一碰 `node:fs/promises` 的模块 |
| [`directory`](modules/directory.md) | 目录的纯逻辑：按页与大工具生成提示指针、合并路径前缀、继承旧行、预算与搬运判定。不碰 fs、不碰宿主 |
| [`plan`](modules/plan.md) | 纯决策：水位线、安全切点、热区预算、跳过与放行判定 |
| [`prewarm`](modules/prewarm.md) | 后台整理请求：组装指令（新增冷页与冷页大工具）、调 `streamSimple`、退避重试、等待与超时、拼装目录与搬运；成功后只产出待提交的页、工具文件与 index |
| [`extension`](modules/extension.md) | 接线：事件注册、手动/自动统一分页压缩、草稿与预热产物提交、状态提示。唯一 import 宿主包的模块 |

## 3. 依赖方向

边表由本包 `scripts/import-graph.mjs` 执行（`pnpm check:imports`），本节不复述。非推断项：宿主包只在 `src/extension/` 与 `src/prewarm/types.ts`（仅类型）；`node:fs` 只在 `config/load.ts`，`node:fs/promises` 只在 `pages/`，`node:os`/`node:path` 只在 `config/paths.ts` 与 `pages/`。

## 4. 不变量

1. **主会话提示词与工具权限零改动**：不注册工具、不加 `promptSnippet` / `promptGuidelines`、不改工具权限。整理请求不传 `tools` / `systemPrompt`，原样复用主会话消息前缀，系统消息可能携带工具定义；只靠追加的尾部指令强调只做摘要、不继续执行任务。
2. **保留消息前缀**：自动预热原样复用当轮 `llmMessages`。手动补齐用 Pi 的 `convertToLlm` 转换当前会话投影。两者都只在末尾追加一条 `user`，热区仍作为主会话前缀保留，不改其中消息。
3. **同一 `sessionId`**：整理请求必须带主会话的 `sessionId`，且不传 `cacheRetention: "none"`，否则落进另一个缓存桶。
4. **切点不劈 pi turn**：切点只能在 `toolResult` 之后或纯文本 `assistant` 之后。
5. **每轮检查水位**：`turn_end` 到线与手动 `/compact` 一样只分页，等待在途预热并按需补一次缺页，共用一个截止时间。按原有安全切点保留默认 16K 热区，最新一段过大也不截断消息；压缩后仍不能降到水位线以下就跳过，不缩小热区，不追加 `context_edit`。`agent_before_settle` 只兜底，不发新请求，不重复等待。
6. **工作记忆和目录分离**：只保留一份有预算的工作记忆。工作记忆聚焦当前任务，目录提示何时需要回读。程序继承已提交的目录，为每个物理页保留入口；模型只为新增、改变或上次漏写提示的待写页写提示。
7. **原件不可变**：页、工具文件与索引不覆盖。同路径重试须逐字节一致，否则终止本轮提交。过期清理不得删除本会话各分支、`details.toolFiles` 或历史 `context_edit` 引用的文件；历史 `context_edit` 仅作宿主数据保护，不再生产新的替换条目。
8. **先判后写**：准入判定（是否跳过、是否放行）在落盘之前。跳过与打断路径零写入。
9. **搬运无损**：超预算时把完整组写入 `index-<序号>.md`（至少 3 位），将页路径补全，不截断主题和提示。超过读取上限时按完整组分段，已封存的段不改写，导航覆盖全部旧段。
10. **分支现读**：页与目录按当前分支现读，状态只存会话条目与磁盘，不存进程内存。预热进程态只保留一份在途与一份就绪产物，换分支即作废。
11. **成功后才落盘**：预热先算出页路径。模型请求正常结束后，程序生成目录和待提交产物。只有边界确认本轮会压缩且未被 Esc 打断时，才写页、写 index、记 usage。等待被 Esc 或切换打断时零新写入。
12. **计数器只进不退**：`<session8>/.next-page` 不随页清理删除，也不回退。清理前用 `.next-page-floor` 独立记录下一页的编号下限，避免主计数器损坏导致旧号复用。
13. **不越过覆盖上限**：切点前仍有未被待提交冷页覆盖的原文时跳过本轮。合成摘要和分支序号空隙不算原文。

### 4.1 刻意的取舍

- `pages/` 内按职责分文件：`plan.ts` 是纯核，`file.ts` / `tool.ts` / `number.ts` / `clean.ts` 是壳，`io.ts` 只被壳共用。
- 预热只为新增冷页及其大工具输入输出准备提示，不向清单加热区工具，也不单独为热区发请求；热区消息不改写。
- 大工具输入输出按内容哈希独立落盘在 `<session8>/<owner16>/tools/<toolName>/<hash8>.md`，不占 `pNNN` 页号；冷页正文中只留指向工具文件的指针并剥离 `thinking`。
- 同一批待写页共享首个写入目标，连续多页共用 Base。不按用户原话分组。索引文件里的指针保持绝对路径。
- 页与索引尚未提交时可以合排尾页。指纹变化时从已提交目录重建，避免把旧路径带入新索引。已提交文件不重写。

## 5. 测试 seam

测试只经 `createWiring`、`PrewarmController`、`pages/` 导出与真实临时目录；seam 与覆盖见 `test/`。不 mock 模块内部，不伪造宿主事件。

## 6. 文档职责

| 文件 | 只写 | 不写 |
|---|---|---|
| `README.md` / `README.zh-CN.md` | 是什么、安装、配置、限制 | 模块边界、决策理由 |
| `docs/specs/` | 契约、格式、验收表、不做的 | 字段默认值细节 |
| `docs/ARCHITECTURE.md` | 模块、依赖方向、不变量、seam、本表 | 字段表、决策理由、模块用法 |
| `docs/modules/<module>.md` | 代码读不出的原因、顺序、副作用、不变量与取舍 | 依赖方向、字段表 |
| `docs/decisions/` | 问题、选项、选了、理由、代价 | 字段表、契约细节 |
| `docs/GLOSSARY.md` | 术语的唯一命名来源 | 实现细节 |
| `docs/research/` | 外部事实与调研结论 | 当前契约 |
| `docs/audit/` | 独立验收结论与质量建议 | 契约细节 |
| `docs/todos/` | 当前拆解与进度 | 契约细节 |

## 7. 约束

- 扩展本体零 UI 渲染。进度走 TUI 对话区通知，不写页脚。
- 交付前跑 `pnpm --filter pi-demand-compact check` 与 `pnpm --filter pi-demand-compact test:e2e`。
