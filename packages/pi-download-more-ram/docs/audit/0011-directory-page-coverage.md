# 0011 目录页覆盖 验收（AC22）

结论：通过

范围：当前未提交的工作树（`git diff --stat` 18 文件 + 新增 `docs/todos/0011-directory-page-coverage.md`）与本次空归档真实试跑证据。本报告只判 AC22；页范围倒序与内嵌旧目录由另一子代理单独核查，这里只记事实、不给判定。未改产品、未改 todo、未重跑模型、未提交。

## 判据

AC22（[docs/specs/0001-demand-paging-compaction.md:185](../../docs/specs/0001-demand-paging-compaction.md#L185)）：

> 第二次整理只返回旧页提示。连续压缩两次并重开后，最新目录仍给两页各一个指针，且两条指针都能读出各自的原文

实现读法：[src/directory/parse.ts:6](../../src/directory/parse.ts#L6) 的 `groupsForPages` 遍历写入计划而不是遍历模型回复，路径取自 `pagePathFor`；[src/prewarm/controller.ts:140](../../src/prewarm/controller.ts#L140) 只把本次新页发给模型；[src/prewarm/assemble.ts:32](../../src/prewarm/assemble.ts#L32) 把旧组与新组合并。因此「模型漏写页」不再能减少指针。

## 实跑（本次独立执行）

| 命令 | 结果 |
| --- | --- |
| `pnpm exec vitest run test/boundary.test.ts -t 'keeps every page reachable after reopening'` | exit 0，`Tests 1 passed \| 38 skipped`，2.71s |
| `pnpm exec vitest run test/boundary.test.ts -t 'preserves the native summary when moving a committed index again'` | exit 0，`Tests 1 passed \| 38 skipped`，2.28s |
| `pnpm test` | exit 0，8 文件 136 项通过，4.44s |
| `pnpm test:e2e` | exit 0，2 文件 7 项通过，6.04s |
| `pnpm typecheck` / `pnpm lint` / `pnpm check:imports` | exit 0；56 文件无告警，`ok: 43 files` |

AC22 专项用例见 [test/boundary/index.test.ts](../../test/boundary/index.test.ts)。它第二次预热只返回 `p001 Duplicate old topic` 与旧页指针，然后：

- `latest.details.pages` 页号为 `[1,2]`；
- 摘要里所有指针行解析出的路径数组与上述页路径数组逐项相等（不是子集，也不允许多余项）；
- 两个路径都能 `readFile`，内容分别含 `## t1  user` 与 `## t5  user`；
- 第二次预热的尾部指令含 `\np002  `、不含 `\np001  `，证明旧页不再发给模型重写。

既有对抗项选 AC20 的再次搬运用例（原生摘要保留 + 待提交/已提交两态），与本次改动共用 `assemble` 吞入新组的分支，改动若破坏继承会在此先炸。另加一项未入库的独立探针：`node --input-type=module` 直接动态 import 真实的 `src/directory/parse.ts`，对 `groupsForPages` 打 10 组输入——只返回旧页提示、提示里塞入 `/etc/passwd` 与 `/auth.json` 路径、无关页号洪泛（p001/p003/p004）、同一页重复提示、超长提示、范围写法 `p002-003`、提示含反引号、空回复、零页、两页只给一条提示。结果一致：入参每页恒得 1 个指针，指针路径恒来自写入计划，无关/重复/超长/缺失的提示既不增也不减指针，零页返回空数组。

## AC22 逐条

- 子项「最新目录给两页各一个指针」通过：单测断言指针数组与页数组逐项相等；真实试跑里最新摘要是 5 行 399 字符，2 条指针、2 个不同路径、无重复、无遗留 `->` 旧格式行。
- 子项「两条指针都能读出各自的原文」通过：单测各读一次并比对页标记；真实试跑两次 `read` 都成功，回读文本与磁盘页文件逐字节相等（9457 / 9634 字符），未串页（页 1 有 Orchid Lantern 的回执、不含 Cobalt Bridge 的回执，页 2 反之）。
- 子项「连续压缩两次并重开」通过：真实试跑同一会话在同一进程内连做两次压缩，`rpc.stop()` 后新进程用同一 sessionFile 重开，重开后 `compactions` 数组与关停前 JSON 全等，随后才发起回读。
- 子项「第二次整理只返回旧页提示」证据受限，见下节：最新目录两条主题都恰好等于各自页头的 `task:` 行（31 / 30 字符），与「没有可用提示、回落到任务行」一致；模型原始回复不在证据里，无法区分「只返回旧页提示」与「空回复」。

## 真实试跑补证（本次空归档）

证据来源（隔离试跑产物，未入库）：`clean.mjs`、`clean-metrics.jsonl`（启动版本、空目录、进程号与退出记录）、`scenario-clean.json` 和本次会话 JSONL。只打开该会话文件与 `pages/0443de6f/` 下的两个页文件；未读 auth、环境与其他会话，本报告不含正文与凭据值。

- 起点为空：`phase:host` 记 `version 1.8.0`、`model opencode-go/deepseek-v4.1-flash`、`startInventory: []`；`clean.mjs` 在启动前对非空归档直接抛错。所以下面两个页都是本次新写。
- 进程：`started pid 6908` → `exited`（`exitCode null`、`SIGTERM`）；`reopened pid 17136`，与前者不同号。
- 两次压缩：`53ea379e`（1 页：p001，1-5）、`663c6c3d`（2 页：p001 1-5 + p002 10-7），都 `kind: pi-download-more-ram`、都 `fromHook: true`、无原生压缩混入。第二次摘要以第一次摘要为前缀（`startsWith === true`，只多 195 字符），p001 指针在全文里出现 1 次。
- 页与指针一一对应：最新目录 2 条指针 == `details.pages` 2 条 == 磁盘 `pages/0443de6f/` 下 2 个 `.md` 文件 == 重开后的 2 条 `read` 路径，集合相等且无重复；`endInventory` 也只有这两页加 `.next-page`（内容 `3`）。
- 回读与最终答复：两条 `read` 结果 `isError:false`，与磁盘页逐字节相同，未串页。最终答复按页给出 37 / 19 两个退出码、两条回执与两个页绝对路径，回执值与 `scenario-clean.json` 逐字一致，并自述读了 `(section t4)` 与 `(section t6)`——两个标题确实分别是两页里的 `## t4  user` 与 `## t6  user`。模型没有把页 2 里内嵌的旧目录当成当前目录。

## 证据不足

- `clean-metrics.jsonl` 只有第一条退出记录（`pid 6908`）。重开进程 `17136` 只有 `run-complete` 一行，没有 `exited`。脚本里的 `waitForExit` 与 `finally rpc.stop()` 都在，但退出结果未落盘。AC22 不依赖这一点，不过「两个进程号与退出」只有一半实据。
- 第二次预热的原始回复没有留存：它只在预热请求里，不会进会话条目。可观察的只有结果（两条主题等于页头任务行），因此「第二次整理只返回旧页提示」是推断，不是直接证据。附带疑点：第二次预热的 `output` 记为 655 token，远多于一行提示所需；无从查证模型多写了什么，只能确认指针路径与页集合未受影响。
- 真实试跑走的是「没有可用提示、回落任务行」这一路；「模型给出真实提示并被采用」只在单测与探针里验证。

## 旁项（不属于本报告判定）

- p002 的 `from/to` 是 10/7，倒序；页内首段是上一次压缩的目录消息，抄进了页里。两条事实已记给专查子代理，本报告不判。它们未影响 AC22：两次回读都命中各自页，模型按 `t6` 段取到 Cobalt Bridge 的原文，没有跟着内嵌旧目录走错页。

## 质量建议

- [src/pages/index.ts:4](../../src/pages/index.ts#L4) | `readPageListEntry` 已无产品调用方（旧页回填被删，现在只剩再导出与 `test/pages/pages.test.ts`） | 按「发现死代码只提醒删除」：连同其测试一起删，或写清保留理由
- [src/directory/render.ts:86](../../src/directory/render.ts#L86) | 提示文本原样进 `- 主题` 与 `When checking {topic}`，提示自带反引号时整行内联代码嵌套（探针已复现） | 落盘前剥掉提示里的反引号，或换成另一种引用
- [test/boundary/index.test.ts](../../test/boundary/index.test.ts) | 两页原文只断言 `toContain` 各自标记，未断言页 2 不含页 1 的标记 | 补一条负向断言，把「各自的原文」钉死
- [src/prewarm/controller.ts:146](../../src/prewarm/controller.ts#L146) | 正常结束但一条提示都没解析到时，静默回落到任务行，无日志 | 加一条 `debug` 日志记录「命中 0 条提示」，否则模型退化只能靠人眼看目录
