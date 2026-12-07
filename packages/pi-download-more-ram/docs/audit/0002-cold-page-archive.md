# 验收报告 0002 冷页归档

结论：通过

## 验收

- AC3 通过：`pnpm --filter pi-download-more-ram test -- test/cold-page/store.test.ts` → `Test Files 8 passed (8)`、`Tests 61 passed (61)`，退出码 0。隔离跑 `pnpm --filter pi-download-more-ram exec vitest run test/cold-page/store.test.ts` → 1 文件 10 测试全绿，连跑 10 次无抖动。
  - 注：`package.json:33` 的 `test` 是裸 `vitest run`，`--` 之后的路径没有收窄范围（实跑命令回显 `vitest run "--" "test/cold-page/store.test.ts"`，跑的是全套 8 文件）。与 audit 0001 记录的现象同源，AC 命令本身通过，目标文件隔离跑也通过。
  - 路径：落盘结果与用 `node:crypto` 独立算出的 `sha256(content).slice(0,16)` 拼出的 `<agentDir>/pi-download-more-ram/pages/<sessionKey>/<entryId>-<fp>.md` 逐字相等（25MB 用例 `pathMatchesIndependentComputation: true`）。
  - 指纹：206 个样本（空串、UTF-8 中文、`\0`、1MB 重复、随机 base64）与 `createHash("sha256").digest("hex").slice(0,16)` 全部一致，`^[0-9a-f]{16}$` 全部成立，`mismatches: 0`。
  - 白名单替换：会话 ID `sess/1` 落到目录 `sess_1`（`test/cold-page/store.test.ts:30`）；含 `/` 与空格的 `sess/ion with space`、`会话 / id` 实跑落盘并读回一致。
  - 幂等：同内容连写 5 次，`mtime` 不变；20 个并发同 key 写入只产生一个文件，`mtime` 与首次相等，2,000,012 字节逐字相等，目录里没有 `.tmp` 残留。
  - 读回全等：CRLF、混合行尾、内嵌 `\0`、BOM、emoji、纯 tab 内容均逐字相等。
- AC4 通过：`pnpm --filter pi-download-more-ram test -- test/cold-page/prune.test.ts` → 全套 61 测试全绿；隔离跑 `exec vitest run test/cold-page/prune.test.ts` → 1 文件 5 测试全绿。
  - 30 天配置只删 40 天那两份（原件与损坏缓存），1 天那份保留，返回 2。
  - `pageRetentionMs: 0` 一条不删，返回 0；mtime 为 epoch 的文件也保留。
  - 损坏缓存读回未命中，不抛错。
- AC4 边界实跑（`.tmp/audit-0002/probe-prune.mjs`、`probe-prune2.mjs`）：
  - 精确边界：取 `now = mtimeMs + pageRetentionMs`，边界那份保留，早 1ms 的那份被删，`deleted: 1`。
  - `pages/` 不存在 → 返回 0，不创建 `pi-download-more-ram`。
  - agentDir 指向文件 → 返回 0，不抛错。
  - `pages/` 根、会话目录、被清空的会话目录都保留。
  - 负保留期一条不删（config 已把负数判错，这里只是防御）。
  - 目录名带 `.md`、未来 mtime、无扩展名旧文件：目录不动、未来不删、无扩展名旧文件照删。
  - `pages/` 下挂 junction 指向外部时，外部文件不删，`deleted: 0`。
- 全闸通过：`pnpm --filter pi-download-more-ram check` → `Checked 28 files`（biome 无 warning）、`ok: 17 files`、`tsc --noEmit` 无输出、`Test Files 8 passed`、`Tests 61 passed`，退出码 0。
- 范围蔓延：无。`git status --porcelain` 与本任务相关的新增只有 `src/cold-page/`、`test/cold-page/` 与 `docs/todos/0002` 的状态位；`docs/specs/0001`、`docs/todos/0003`、`docs/research/0007` 按任务说明属独立调研与规格微调。`src/cold-page/` 的文件与 todo 交付物逐项对得上，没有提前写 `render`、`types`，也没有跨模块代码。

## 实跑缺陷与安全前提

- 未发现违反 AC3、AC4 判据的缺陷。以下为对抗实跑记录。
- 安全前提一（路径边界）：所有落盘路径只由两段白名单替换后的字符拼成，空、`.`、`..` 退化成 fallback（`src/cold-page/paths.ts:12`），因此 `<agentDir>/pi-download-more-ram/pages/` 是硬边界。实跑 20 个恶意 ID：`""`、`.`、`..`、`../escape`、`a/b\\c`、`a\0b`、`"   "`、`abc...`、`abc. `、`..\\..\\escape`、`....//....`、`会话 / id`、`CON`、`NUL`、`COM1`、`AUX.txt`、`/etc/passwd`、`//server/share/x`、`C:\\Windows\\System32`、280 字符 ID。结果：`path.relative(pages, 落盘路径)` 全部不以 `..` 开头，全部落盘并可读回，`pi-download-more-ram/` 下始终只有 `pages` 一个条目（`.tmp/audit-0002/probe-paths.mjs`）。
  - 未复现的风险按规则丢弃：exFAT、FAT32 或部分网络盘不支持硬链接时 `link` 会抛错。本机只有 C:、D: 两卷，实跑 `link` 均成功，无从复现。
- 安全前提二（原子可见与并发）：目标文件第一次可见时内容已完整。25,000,004 字节用例轮询到目标出现时 `size` 已是 25,000,004，之后读回逐字相等（`.tmp/audit-0002/probe-fingerprint-atomic.mjs`）。4 个独立进程同 key 并写 3,000,007 字节：只剩一个文件，大小精确，无 `.tmp` 残留（`.tmp/audit-0002/child.mjs`）。
  - `store.ts:23` 用同目录临时文件加 `link`，目标已存在时内核回 `EEXIST` 直接跳过（`store.ts:25`），语义比「先查再 rename」少一次 TOCTOU。实测语义与 AC3 判据逐条一致；但 `docs/specs/0001-pi-download-more-ram.md:71` 仍写「临时文件加 `rename` 原子替换」，契约文案与实现不一致，见质量建议。
  - 目标被同名目录占用时 `link` 也回 `EEXIST`，写入静默跳过、读回未命中，不抛错。
- 损坏缓存：11 种形态——截断 `{ "topic": `、空文件、纯空白、`null`、`[]`、`42`、`"text"`、UTF-8 BOM 包裹的合法 JSON、UTF-16LE、内含 `null` 的合法对象、含 `0x00 0xff` 的二进制——再加把 `.summary.json` 换成同名目录，全部返回 `undefined`，`threw: null`（`.tmp/audit-0002/probe-cache.mjs`）。BOM 与 UTF-16LE 是非 UTF-8 文本，按未命中处理，符合「不抛错」。
- 安全前提三（核不碰环境与时钟）：`cold-page` 不读 `process.env`、不读 `Date.now`、不碰 `homedir`。实跑 `rg -n "process\\.env|Date\\.now|new Date\\(|homedir|node:crypto|node:os" src/cold-page/` 只命中 `fingerprint.ts:3` 的注释；`node:fs/promises` 只在 `store.ts:1`、`cache.ts:1`、`inventory.ts:1`；`node:path` 只在 `paths.ts:1`、`inventory.ts:2`。`pnpm check:imports` → `ok: 17 files`，`test/boundary.test.ts` → 7/7 通过。
  - 守卫强度另跑 fixture（`.tmp/audit-0002/fixtures/`，套用本包真实 `scripts/import-graph.mjs` 的表）：`cold-page` 引 `../summary/index.ts` → exit 1 `depends on summary/ (not allowed from cold-page/)`；`cold-page` 引 `node:fs` → exit 1 `node:fs is only allowed in src/config/`；`extension` 深引 `../summary/page.ts` → exit 1；合法树 → `ok: 3 files`。
  - 复现守卫缺口（非本任务代码）：`cold-page` 引 `node:os` → `ok: 3 files`，exit 0。`scripts/check-imports.mjs` 只遍历已列规则，`node:os` 没有条目，与 audit 0001 记的同一根因；这类由 `test/boundary.test.ts:18` 的白名单兜住。

## 质量建议

- `docs/specs/0001-pi-download-more-ram.md:71` | spec 写「临时文件加 `rename` 原子替换」，实现与 todo 0002 写 `link` | 两条事实并存，本机语义一致；建议改 spec 文案或补 ADR，避免后人按 spec 改回先查后 rename，重新引入 TOCTOU
- `src/cold-page/store.ts:20` | 同内容重复写仍把整份内容写进临时文件再丢弃：25MB 用例第二次调用期间 `readdir` 能观察到 `….md.tmp`，随后消失 | AC3 判据（mtime 不变、无残留）满足；若后续每回合预热都调 `writePage`，大页会持续放大 IO，短路要以重新引入 TOCTOU 为代价，需权衡
- `src/cold-page/paths.ts:12` | `segment` 不限长度：Windows 实跑 entryId 215 字符通过、216 起 `writeFile` 抛 `ENOENT`，sessionId 255 通过、256 起 `mkdir` 抛 `ENOENT`；阈值随临时文件名后缀（pid 位数、`tempSeq`）漂移 | AC3 无长度要求，pi 的会话 ID 与条目 ID 都是短 ID；要防御就在 `segment` 里截断并靠指纹区分，别在调用方加 try/catch
- `src/cold-page/inventory.ts:29` | 清理只走 `pages/<session>/` 两层：`pages/x.md` 与 `pages/sess/nested/old.md` 永远不删（实跑旧文件都留着，`deleted: 1`） | 布局由 `paths.ts` 独占，当前不会产生这两种位置；等分段链或目录改版进来要同步改这里
- `src/cold-page/inventory.ts:37` | 收集时不排除 `.tmp`：保留期 1ms 时实跑能把在写临时文件删掉（`prune-deletes-inflight-temp: 1`） | spec 定义清理是启动时一次，生产路径不可达；若清理挪到运行期，排除 `*.tmp` 或把临时文件放影子目录
- `test/boundary.test.ts:121` | 时钟与 home 守卫只覆盖 `config`，`ARCHITECTURE.md:33`「核里没有 `Date.now()`」对 `cold-page` 没有断言 | 当前 `cold-page` 干净（见上），但下次往 `paths.ts` 加 `Date.now` 不会被拦；把这条断言扩到所有模块的核文件
- `test/cold-page/prune.test.ts:15`、`test/cold-page/store.test.ts:21` | `mkdtemp` 没有配套 `rm`：一次 `vitest run test/cold-page` 在系统临时目录留下 18 个目录（实跑 401 → 419） | 测试仍全绿；要收口就在 `afterEach` 删根
