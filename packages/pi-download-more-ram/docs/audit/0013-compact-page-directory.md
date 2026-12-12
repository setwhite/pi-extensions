# 0013 压缩目录一页一行 验收（AC7、AC8、AC9、AC22、AC23）

结论：通过。范围内 AC 无实际阻塞缺陷，未发现越界。以下未验项均为环境或范围缺口，不据此判失败。未改源码、todo 或 Git；探针已删除。

对象：packages/pi-download-more-ram，基线 2692a7e，对比当前未提交工作树。只判 0013 的一页一行、Base 路径、旧会话回读、索引搬运与分段；忽略 0012 等待逻辑及其他会话文档精简。环境为仓库内 Pi 宿主替身、合成会话与临时目录，未读真实会话或个人归档，未联网，未调用真实模型，未改依赖。

## 实跑

| 命令 | 结果 |
| --- | --- |
| `pnpm --filter pi-download-more-ram exec vitest run test/directory/directory.test.ts test/boundary/index.test.ts test/prewarm/index-file.test.ts` | exit 0，37 项通过 |
| `pnpm --filter pi-download-more-ram exec vitest run test/pages/pages.test.ts test/boundary/prewarm.test.ts` | exit 0，47 项通过 |
| `pnpm --filter pi-download-more-ram exec vitest run --config vitest.e2e.config.ts test/e2e/fetch.test.ts` | exit 0，1 项通过 |
| `pnpm --filter pi-download-more-ram typecheck` | exit 0 |
| 自建临时探针（test/audit-0013-probe.test.ts，已删除） | 6 项通过 |

探针用纯合成路径和文件，覆盖：两批不同目录用 Base 还原并重开；混合新版页组与旧版范围组搬运后主题和绝对路径全在索引；平铺索引向前携带；31 组按字节分段后从单入口覆盖新旧页号；两级导航清理及子段缺失时拒绝删除；两个 950 行旧组触发行数上限分段。

## AC 逐条

- AC7 目录渲染：通过。单页为绝对路径，同目录连续多页共用 Base，换目录重新声明；批次追加和重开后可由 Base 加文件名还原每条原文路径。单元与集成用例均通过。提示在每个页行只出现一次。
- AC8 旧行逐字节继承：通过。未搬运时第二次压缩的 `summary` 以第一次原文为前缀，含结尾无换行的输入。搬运后摘要不再保留旧前缀，这是规格对搬移的例外，由 AC9 覆盖。
- AC9 目录搬运：通过。超预算写出 `index-001.md`，上下文换成索引指针；搬走的组主题、提示和绝对页路径全部进文件。新版页组、旧版多指针组、平铺索引前向携带均实跑。
- AC22 新页回读：通过。第二次整理只向模型列新页；旧页提示被忽略后旧指针仍在。两次压缩并重开 session 文件后，目录仍有两页指针，分别读回各自原文。
- AC23 索引分段：通过。字节和行数上限均触发分段，导航可从入口按页号范围找回新旧组；替换入口时保留待写子段；清理递归读取子段，缺失或空索引时不删除页面。

## 未验与证据缺口

- 未跑仓库根完整 `pnpm check`，lint 与 `check:imports` 未独立复核；仅实跑包内 typecheck。
- 未跑完整 e2e 宿主回归，只跑 fetch 目录用例；终端 Esc、手动补齐等属于 0012，不在本次范围。
- 未复现真实 Pi 会话、真实模型和用户 8 页样例，故 408 降至 169 tokens 的数字未验证。
- 旧会话仅覆盖旧版范围组的渲染、搬运和清理；未用完整 v1 `details` 在宿主里做一次真实重开。
- 未发现可复现的 AC 失败或越界；上述缺口如需关闭，需额外跑完整宿主与会话样例。
