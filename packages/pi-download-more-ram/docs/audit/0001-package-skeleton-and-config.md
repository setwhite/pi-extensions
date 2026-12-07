# 验收报告 0001 包骨架与配置

结论：通过

## 验收

- AC1 通过：`pnpm --filter pi-download-more-ram test -- test/config/config.test.ts` → `Test Files 3 passed (3)`，`Tests 29 passed (29)`。文件缺失时 22 个有默认值的字段与 spec 表逐项一致（`test/config/config.test.ts:47` 整对象断言）；未知字段 `summarizer.model`、`watermark.tokens: "128k"`、`pageRetentionMs: -1`、`toolMode/phaseMode: "auto"`、`referenceTemplate` 缺占位符各有带路径的断言。
  - 注：`test` 脚本是 `vitest run`，`--` 之后的路径没有收窄范围，该命令实跑的是全套 3 个测试文件。隔离跑 `pnpm --filter pi-download-more-ram exec vitest run test/config/config.test.ts` → 1 文件 20 测试全绿，确认目标文件本身通过。
- AC1 对抗实跑（`.tmp/audit-0001/probe-config*.mjs` 直接 import `src/config/index.ts`，43 个畸形输入）：嵌套重复键 `{"watermark":{"tokens":1,"tokens":2}}` → `watermark.tokens: duplicate field`；数组内对象重复键 → `summarizer.models[0].a: duplicate field`；转义键名 `"tok\u0065ns"` 解码后仍判重复；`["a","\u0061"]` 判 `summarizer.models[1]: duplicate model "a"`；行注释、块注释、对象与数组尾逗号、空文件、纯空白、`[]`、`null`、`123`、`"x"`、`true` 全部报错；`Infinity`、`NaN`、`+1`、`.5`、`1e400` 在词法层被拒。11 个字段、12 条错误一次报全，连跑 5 次字段行完全一致（`invalid config <绝对路径>:` 之下每行 `path: reason`）。`reasoning: 123/null` → `summarizer.reasoning: expected a string`；`models: ["   "]` → 非空串报错，`["a","a","a"]` → 索引 1、2 各一条；`referenceTemplate` 只缺一处时只报缺的那一处。config.json 是目录时抛 `EISDIR`，不静默回默认值。
- AC2 通过：`pnpm --filter pi-download-more-ram test -- test/docs.test.ts` 全绿（两份 README 的 `jsonc` 块解析后互为全等，且逐字等于 `DEFAULTS`）；`pnpm --filter pi-download-more-ram check:imports` → `ok: 8 files`。
- AC2 全闸通过：`pnpm --filter pi-download-more-ram check` → `Checked 14 files`（biome，无 warning）、`ok: 8 files`、`tsc --noEmit` 无输出、`Tests 29 passed`。
- 范围蔓延：无。`git status --porcelain -uall` 里与本任务相关的改动只有 `M pnpm-lock.yaml` 与新增 `packages/pi-download-more-ram/`；锁文件 diff 只有 18 行新增 importer，无版本漂移，无其他包改动。`src/` 只有 `config`，没有提前写冷页、摘要、压缩、扩展模块。`_repos/pi-blackhole` 被根 `.gitignore:17` 的 `_repos/` 忽略（`git check-ignore -v` 已确认），不进提交。

## 实跑缺陷与安全前提

- 安全前提（AC1）：只有 `ENOENT` 才回默认值，其余失败一律抛错，坏配置不会静默降级。实跑：`node .tmp/audit-0001/probe-config2.mjs` → `dir-as-file: EISDIR`；43 个畸形输入无一返回默认值，每个回退都同时产出一条带字段路径的错误。未采信「一次读完报全」的文字描述，改用 12 条错误的 5 次重复运行验证顺序稳定。
- 安全前提（AC2）：两个守卫互补且都真的会拦。`check:imports` 用真驱动 `scripts/check-imports.mjs` 加本包 `scripts/import-graph.mjs` 在 8 份 fixture 上实跑：合法树 `ok: 8 files`（exit 0）；config→summary 反向依赖 `depends on summary/ (not allowed from config/)`；`../config/strict-json.ts` 深引被拦；宿主 `@earendil-works/pi-coding-agent` 进 summary 被拦；未登记 `src/utils/` 被拦；入口直连 config 被拦；`node:fs/promises` 进 config 被拦（以上均 exit 1）。`test/boundary.test.ts` 用同一套 fixture 实跑：基线 7/7 通过，深引、宿主错位、`process.env` 进 config、`Date.now` 进 config、顶层散文件 `src/util.ts`、未登记目录 `src/utils/`、151 行文件各自失败。
- 缺陷（不阻断 AC1/AC2，均实跑复现）：`scripts/import-graph.mjs:20` 的注释写「没有条目就不许出现（如 node:os）」，但驱动只遍历已列规则，`src/extension/index.ts` 引 `node:os` 时 `check:imports` 输出 `ok: 8 files`（exit 0）。这一类由 `test/boundary.test.ts` 白名单兜住（同一 fixture 下 `non-relative import` 用例失败）。注释与实现不符，规则本身没漏。
- 缺陷（不阻断 AC1/AC2，根脚本问题）：`scripts/check-imports.mjs:41` 在 src 文件引用 src 之外路径时崩 `TypeError: Cannot read properties of undefined (reading 'replace')`。实跑：`src/config/reader.ts` 引 `../../outside.ts` → exit 1 但只有堆栈，没有违规描述。属根共用脚本，不在本包交付物内；方向是 fail-closed，不放过违规。
- 观察（不阻断）：`package.json:25` 的 `pi.extensions` 与两份 README:14 指向 `./src/index.ts`，该文件当前不存在（Todo 0005 才接入口），本版本 `pi install` 后加载会失败。`pnpm test:e2e` 今天输出 `No test files found, exiting with code 1`，同样等 Todo 0005。两者都不在 AC1/AC2 判据内。

## 质量建议

- `src/config/json-cursor.ts:7` | 数字正则接受指数与小数写法，`{"watermark":{"tokens":1e3}}` 与 `1.0` 实跑通过并按 1000 / 1 取值。按「值是非负整数」判不算违约，若要「字面量必须是整数」需收紧正则 | spec「数值字段必须是非负整数」
- `src/config/fields.ts:80` | `optionalText` 接受 `reasoning: ""`，实跑返回空串；spec 未规定非空，但空串传下去等于「配了又没配」 | spec 校验规则未覆盖该字段
- `src/config/fields.ts:114` | `models` 只拒纯空白项，`["a"," a"]` 实跑通过，带空格与不带空格是两个不同模型 ID，请求期才会暴露 | spec 只要求非空字符串
- `test/docs.test.ts:37` | 配置块用 `JSON.parse` 比对，重复键被静默折叠：把 `"maxTokens": 64000` 复制成两遍，两个用例实跑仍绿；`test/docs.test.ts:35` 只取第一个 `jsonc` 块，追加第二个与 `DEFAULTS` 冲突的块实跑也绿 | 复用 `src/config/schema.ts` 的严格解析即可补上
- `test/boundary.test.ts:11` | `MODULES` 只用来拒绝未知目录，用例名「每个模块一个目录，目录里都有 index.ts」在 4 个模块尚未存在的今天照样通过；依赖方向也不在这里判（反向依赖 fixture 实跑 7/7 通过），全靠 `check:imports` | ARCHITECTURE 第 4 节「守卫写在 import-graph 的 edges 与 singleImport，再由 boundary 断言分层」
- `scripts/import-graph.mjs:20` | 注释宣称「没有条目就不许出现」，实际由 boundary 兜；建议把注释改成指向 `test/boundary.test.ts` 的 `ALLOWED_IMPORTS` | 上面已实跑复现
- `test/docs.test.ts:36` | 缺 `jsonc` 块时报错是 suite 级失败（`Failed Suites`，无测试计数），属期望行为但排查信息弱于断言的失败 | `skill://rules-qa`
- 交付物偏差 | Todo 列了 `src/config/types.ts`，实际拆成 `settings.ts`、`fields.ts`、`groups.ts`、`strict-json.ts`、`json-cursor.ts`，无 `types.ts`；与 ARCHITECTURE 第 1 节禁用 `types` 命名的规则一致，AC1/AC2 不依赖文件名 | `docs/todos/0001-package-skeleton-and-config.md`
