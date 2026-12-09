# 架构 · pi-download-more-ram

源码全在 `src/`，平铺不建子目录。测试在 `test/`，按文件镜像。包根只放配置与文档。

## 模块

| 文件 | 职责 |
|---|---|
| `src/config.ts` | 读 `config.json`、默认值、严格校验（未知字段与越界一次报全）。只碰 `node:fs` / `node:path` / `node:os` |
| `src/pages.ts` | 页划分（纯函数）、页文件渲染、落盘、读元数据与页清单、index 文件、过期清理。唯一碰 `node:fs/promises` 的文件 |
| `src/directory.ts` | 目录的纯逻辑：解析模型输出、渲染两行式、继承旧行、预算与搬运判定。不碰 fs、不碰宿主 |
| `src/plan.ts` | 纯决策：水位线判定、切点、热区卸载项、跳过与放行判定。入参出参都是普通值 |
| `src/prewarm.ts` | 后台整理请求：组装尾部指令、调用 `streamSimple`、退避重试与失败分类、`AbortController`、等待与超时；成功后只产出待提交的页与 index，由接线层在确认压缩时提交 |
| `src/index.ts` | 入口（`package.json` 的 `pi.extensions`）与接线：事件注册、草稿提交、预热产物提交、`appendUsage`、状态提示 |

## 依赖方向

依赖只能从上往下。反向引用不允许。

| 从 | 可以引用的本地文件 |
|---|---|
| `src/config.ts` | 无 |
| `src/pages.ts` | `src/config.ts` |
| `src/directory.ts` | `src/config.ts` |
| `src/plan.ts` | `src/config.ts`、`src/pages.ts`、`src/directory.ts` |
| `src/prewarm.ts` | `src/config.ts`、`src/pages.ts`、`src/directory.ts` |
| `src/index.ts` | 以上全部 |

宿主包只在 `src/index.ts` 与 `src/prewarm.ts` 里 import。`node:fs/promises` 只在 `src/pages.ts`。其余文件入参出参都是普通值，测试不需要 mock 宿主。

## 不变量

1. **系统提示词零改动**：不注册工具、不加 `promptSnippet` / `promptGuidelines`。整理请求不带工具，也不传 `systemPrompt`。
2. **前缀逐字节一致**：整理请求的 `messages` 是主会话 `llmMessages` 的原样拷贝，只在末尾追加一条 `user`。任何插入、改写、重排都违反这条。
3. **同一 `sessionId`**：整理请求必须带主会话的 `sessionId`，且不传 `cacheRetention: "none"`，否则落进另一个缓存桶。
4. **切点不劈 pi turn**：切点只能在 `toolResult` 之后或纯文本 `assistant` 之后。
5. **压缩零模型调用**：到线时的动作只有字符串拼装与磁盘写。模型只在预热阶段跑。
6. **旧行继承**：新摘要是上一条本扩展 compaction 的 `summary` 加新组。旧行由程序从条目里抄，不经过模型。
7. **原件不可变**：页文件一旦写出不再改写，同路径二次写入直接跳过。
8. **先判后写**：准入判定（是否跳过、是否放行）在落盘之前。跳过与打断路径零写入。
9. **搬运无损**：超预算时把行搬进 `index-NNN.md`，不删、不重写、不截断。
10. **分支现读**：页与目录按当前分支现读，状态只存会话条目与磁盘，不存进程内存。预热进程态只保留一份在途与一份就绪产物，换分支即作废。
11. **成功后才落盘**：预热先算出页路径给模型，模型成功返回目录后只产出待提交产物。只有边界确认本轮会压缩且未被 Esc 打断时，才写页、写 index、记 usage。等待被 Esc 或切换打断时零新写入。
12. **计数器只进不退**：`<session8>/.next-page` 不随页清理删除，也不回退；页号永不复用。
13. **不越过覆盖上限**：压缩切点越过已落盘页覆盖的最后一条时跳过本轮，绝不丢掉没写成页的原文。

## 刻意的取舍

- `pages.ts` 同时装纯划分与 fs 读写。核与壳在文件内分区，不拆目录。
- 目录组行不带页号。页号只在页清单与程序之间流转，模型看不到闭环。
- 指针条数不设上限。只留预算这一个触发器，超了搬走最旧的组，不删行。

## 文档职责

| 文件 | 只写 | 不写 |
|---|---|---|
| `README.md` / `README.zh-CN.md` | 是什么、安装、配置、限制 | 模块边界、决策理由 |
| `docs/specs/` | 契约、格式、验收表、不做的 | 字段默认值细节 |
| `docs/ARCHITECTURE.md` | 模块、依赖方向、不变量、本表 | 字段表、决策理由 |
| `docs/decisions/` | 问题、选项、选了、理由、代价 | 字段表、契约细节 |
| `docs/GLOSSARY.md` | 术语的唯一命名来源 | 实现细节 |
| `docs/research/` | 外部事实与调研结论 | 当前契约 |
| `docs/todos/` | 当前拆解与进度 | 契约细节 |

## 测试边界

只在这几处黑盒测行为：

| 边界 | 测什么 |
|---|---|
| `createWiring` 注册的宿主事件 | `turn_end` 触发、`agent_before_settle` 提交、`session_before_compact` 接管与放行、切换作废 |
| `PrewarmController` 的 `start` / `wait` / `abortAll` | 请求形状、重试与失败分类、等待超时、打断、产物 |
| `pages.ts` 的导出函数 | 页路径与格式、页清单读回、index 文件、计数器、过期清理 |
| `docs/specs` 的 AC | 端到端 fetch 级请求断言 |

## 约束

- 扩展本体零 UI 渲染。状态只走一行文本。
- 交付前跑 `pnpm --filter pi-download-more-ram check` 与 `pnpm --filter pi-download-more-ram test:e2e`。
