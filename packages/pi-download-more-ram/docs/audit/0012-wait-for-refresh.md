# 0012 等待刷新与手动补齐 验收（AC12、AC13、AC18、AC24）

结论：通过。已实跑的绑定行为无失败、无越界。两项组合场景和用户原始 1M/17.8% 现场未独立复跑，列为证据缺口，不据此判失败。未改源码、依赖或 todo。

对象：packages/pi-download-more-ram，基线 2692a7e 对比本次未提交工作树。只判 0012 的“收尾等待刷新 + 手动补齐”改动；GLOSSARY、research、ARCHITECTURE 第 9 条和 audit 表项的既有改动按用户要求忽略。实跑发生在 0013 切片开始前。环境：仓库内安装的 Pi 宿主 + 模拟 fetch 模型 + 临时目录；未读用户 Pi 会话，未访问外部服务，未调用真实模型。

## 实跑

| 命令 | 结果 |
| --- | --- |
| `pnpm --filter pi-download-more-ram test` | exit 0，13 文件 170 项通过，4.83s |
| `pnpm --filter pi-download-more-ram test:e2e` | exit 0，2 文件 9 项通过，6.15s |

未跑仓库根 `pnpm check`，lint、check:imports、typecheck 未独立复核。新切片开始后按要求停止运行，未新增探针用例。

## AC 逐条

### AC12 预热失败与等待：通过（组合场景未验）

- 429 重试 3 次退避后放弃：`test/prewarm/prewarm.test.ts` 的 “retries 429 with exponential backoff then gives up” 实跑，stream.calls=4，delays=[10,20,40]。
- 到线等待：`test/boundary/prewarm.test.ts` 的 “waits at the boundary and commits the prewarmed directory” 与 “waits for the refresh covering newly cold messages at settlement” 实跑；等待态出现，释放前不写页。
- 超时跳过并提示一行：`test/boundary/lifecycle.test.ts` 的 it.each warn/silent 实跑；结果为 undefined，分支无新增 entry，warn 级别恰好一条 “prewarm timed out; skipped compaction”。
- 未验：旧的不完整目录仍在、同时有在途刷新、等待超时的叠加场景。现有用例分别覆盖“有旧产物但不完整”和“无旧产物超时”。

### AC13 Esc 跳过本轮压缩：通过

- 等待中 Esc：`test/e2e/host.test.ts` 的 “skips watermark compaction on terminal Esc...” 实跑；`settledBeforeReply=true`、`aborted=true`、`pagesPresent=false`、`entries=[]`、`tokens=0`。
- 产物已就绪时 Esc：同一文件 “handles $key in an earlier settle dialog...” 的 Esc 参数实跑；对话框关闭（`answer=undefined`），不写页、不写 entry、token=0；随后一轮压缩成功，得到 1 条 compaction + 15 token。
- 跳过计数 +1：`test/boundary/lifecycle.test.ts` 的 “skips once when Esc aborts the wait and still counts the skip” 实跑；一次 Esc 后连续阈值压缩返回 cancel `[true,true,undefined]`，只计一次，第 3 次放行原生。
- 前提：e2e 用真实 InteractiveMode + 模拟终端 + stub fetch，未给 Pi 打补丁；不是物理终端或真实模型（受本次约束）。

### AC18 手动压缩接管：通过

- `test/e2e/host.test.ts` 的 “commits a ready manual compaction below the watermark without a model request” 实跑；`session.compact()` 成功，恰好 1 条 `details.kind=pi-download-more-ram` 的 compaction，压缩前后 fetch 调用数不变，状态为 “RAM · Compacted · 1 page total”。

### AC24 预热刷新和手动补齐：通过（一项未验）

- 收尾等待在途刷新并提交全部页：`test/boundary/prewarm.test.ts` 的 “waits for the refresh covering newly cold messages at settlement” 实跑；等待态为 “RAM · Waiting for archive… · Esc to skip”，释放前 pages 目录不存在；提交 pages 为 1-4、5-6，firstKeptEntryId 为新冷区首条，摘要含第二个主题，全程 2 次请求。
- 旧目录不完整且无在途刷新：`test/boundary/prewarm.test.ts` 的 “does not compact past a ready prewarm when new text moves into the cold zone” 实跑；返回 undefined，不写页，恰好一条 “archive does not cover all cold messages; skipped compaction”。
- 手动复用在途请求、压缩期间零新增请求：`test/e2e/host.test.ts` 的 “waits for a pending prewarm on manual compaction without a second request” 实跑；提交 1 条本扩展 compaction，fetch 调用数不变。
- 在途请求落后时只补缺页：`test/boundary/prewarm.test.ts` 的 “fills only missing pages when an in-flight prewarm falls behind manual compaction” 实跑；总请求 2 次，第二次尾部指令只含 p002、不含 p001；提交 1-4、5-6。
- 无目录时只补一次：`test/e2e/host.test.ts` 的 “builds a missing directory once for manual compaction before the prewarm threshold” 实跑；压缩后 fetch +1，目录提交，tokens 15。
- 等待超时：`test/boundary/lifecycle.test.ts` 的 “times out without a second request if manual compaction is waiting for a prewarm” 实跑；1 次请求，返回 cancel，一条 timeout 警告，无页。
- 取消/切换会话：同文件 it.each cancel/switch 实跑；返回 cancel，状态清空，无通知、无页。
- 原生放行：同文件 “keeps the native fallback skip budget after interruption” 与 “counts plan skips...” 实跑；到 maxSkips 后返回 undefined。
- 未验：手动补齐后仍覆盖不足的具体反例。手动路径与收尾共用 `src/extension/preflight.ts` 和 `src/extension/artifact.ts`，coverage skip 在提交前返回 cancel；收尾侧同一分支已实跑。但“手动补一次后仍差页”没有独立用例，按推断记录。
- 未验细节：两段等待共用 `prewarm.waitMs` 的实现见 `src/extension/prewarm.ts` 的 deadline/remaining，未实测总时长上限。

## 越界与缺陷

- 越界：未发现。源码改动集中在 compact.ts、prewarm.ts、settle.ts、preflight.ts、project.ts、prewarm/controller.ts；新增 messages 投影用于 `convertToLlm`，未改页格式、水位线、接管默认值、保留期，未加依赖或新 hook。
- 可复现实跑缺陷：未发现。
- 质量观察（非 AC 失败）：
  - `src/extension/prewarm.ts` 的 manualPrewarm 在第一次等待成功后无条件 startPrewarm；若共享截止时间已耗尽，补齐请求仍会启动，随后立即超时。结果不落盘，但会多一次在途请求。
  - 手动补齐的缺页范围按预热切点计算；若摘要膨胀使 planCompaction 把切点后移，补齐后仍可能报 “archive does not cover all cold messages” 并取消。符合“不得提交不完整目录”，但用户仍会看到一次 Compaction cancelled。
  - 在途刷新失败时，manualPrewarm 返回 failed，compact 直接 cancel；原因只由后台 “prewarm failed” 提示，没有针对手动压缩的合并提示。

## 证据缺口

1. 未跑仓库根 `pnpm check`，lint、check:imports、typecheck 只有开发侧声明。
2. 未独立复现用户原始 1M 窗口、17.8% 用量的现场；本次用例窗口为 2k（boundary）和 8k（e2e）。代码按 effectiveWatermark 取 min，窗口大小不改变本次等待/补齐分支，但现场数字未证实。
3. 手动补齐后覆盖不足的反例未实跑（见 AC24）。
4. 收尾超时叠加旧不完整目录未实跑（见 AC12）。
5. 无在途请求时“旧目录已有但缺页”的手动补齐未单独实跑；已跑的是在途落后补齐与完全无目录补齐。
6. 两段等待共享 waitMs 未实测。
7. e2e 的终端与模型都是模拟件；宿主具体版本号本次未复核。
