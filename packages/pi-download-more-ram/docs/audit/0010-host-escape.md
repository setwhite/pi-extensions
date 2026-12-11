结论：通过

审查基准：当前工作树（含未提交改动）。工作树同时含 0009 的 `prewarm.ts`（`previousIsOurs`、`retainedForeignSummary`，对应 AC20）与本轮 0010 的 Esc 改动；判定只用 0010 部分，0009 改动不计入通过或失败。

## 验收

- AC13 通过：`pnpm check`（仓库根，exit 0，30.7s）与 `pnpm --filter pi-download-more-ram test:e2e`（2 文件 7 项通过）；包内单测 8 文件 142 项通过。
  - 子项「等待中按键，先于模型回包结束」通过：`test/e2e/host.test.ts:259` 在状态为 `waiting for prewarm…`、预热请求未返回时送 `\x1b`，断言 `settledBeforeReply:true`、`aborted:true`、`pagesPresent:false`、`entries:[]`、`tokens:0`。
  - 子项「产物就绪时只关对话框也不提交」通过：`test/e2e/host.test.ts:317`，前一收尾处理器打开 `ctx.ui.select` 时送 Esc，断言 `answer:undefined`（对话框照常关闭）、`aborted:false`（Pi 未中断用户轮）、无页无记录，随后 `fillHistory("d")` 得到 1 条 `compaction` + 15 token。
  - 子项「两种场景零新增页/索引/页号计数器/context_edit/compaction/预热用量」通过：页、索引与页号计数器都落在 pages 目录内（`src/pages/number.ts:35` 读写 `NEXT_PAGE_FILE`），两场景断言 pages 目录不存在即可覆盖三者；`tokens:0` 覆盖预热用量。
  - 子项「跳过计数 +1、取消只计一次」通过：独立复测（见下）用 `compaction.maxSkips:2` 把计数变成可观测量——单次 Esc 后第 1 次 `session.compact()` 返回 `Compaction cancelled`（计数 1→2），第 2 次放行原生压缩（`resolved`）；连按两次 Esc 结果相同，证明一次用户轮只计一次。包内单测 `test/boundary.test.ts:1308` 的 `cancels:[true,true,undefined]` 与之一致。
  - 子项「下一轮可按原规则压缩」通过：独立复测在跳过轮之后跑一轮，得到 `pagesPresent:true`、恰好 1 条 `compaction`、15 token，且页号为 `p001-`（跳过的轮没有占页号）。
- 交付物 1（`turn_end` 只启动预热，等待与提交仍在 `agent_before_settle`）通过：`src/extension/prewarm.ts:124` 的 `triggerPrewarm` 只做 `start`；`src/extension/settle.ts:40` 才 `waitForPrewarm` 与 `commitArtifact`。e2e 在等待态断言 `settlementsWhenWaiting:3`，即等待发生在第 3 次 `agent_before_settle` 内，而不是提前到 `turn_end`。
- 交付物 2（真实宿主 + 虚拟终端 + 模拟模型，不注入产物或取消信号）通过：通读 `test/e2e/host.test.ts` 的 `startSession`，扩展以 `extensionFactories` 装入真实 `InteractiveMode`，Esc 由 `terminal.type()` 打进 Pi 输入路径，模型响应由 stub fetch 给出，未传 `prepared` 或任何取消信号。
- 交付物 3（等待中挂起、显示等待态后按 Esc；晚到响应不写）通过：e2e 与独立复测都先 `vi.waitFor` 状态与 `fetchModel` 调用数，再送 Esc；复测在 `release()` 之后等 `prompt` 结束，页、记录、token 仍为零，`pageFiles` 为空。
- 交付物 4（提交前对话框 Esc；下一轮仍可压缩）通过：见上 317 行用例的 Esc/Enter 双参数。
- 交付物 5（磁盘与会话效果、计数回归）通过：`compactionEffects` 断言三类效果；页号计数器在 pages 目录内。
- 交付物 6（跑 `pnpm check` 与 `test:e2e`）通过：见首条。
- 范围蔓延：无。`src/extension/index.ts:23-96`、`settle.ts:19-70`、`prewarm.ts:89-161` 的 Esc/信号改动都在 AC13 内；未改 Pi 本体、页格式、压缩时机、保留期与记账。

## 实跑缺陷与安全前提

- 缺陷：未复现。独立复测最初两条失败都来自复测脚本自身（漏设 `compaction.maxSkips` 用了默认 3；页名过滤未取 basename），修正脚本后 4/4 通过，产品代码未改动。
- 安全前提 1（核心）：真实宿主在 `agent_before_settle` 不给取消信号，Esc 只能从终端输入进来。实跑：注册旁观处理器记录 `ctx.signal`，Pi 1.8.0 与 1.9.1 均为 `{"turnSignals":["false"],"settleSignals":["undefined"]}`——`turn_end` 有未中断信号，`agent_before_settle` 完全没有信号。
- 安全前提 2：监听不消费按键，Pi 自己的 Esc 处理照常。实跑：对话框场景 `answer:undefined` 且 `aborted:false`；等待场景 `aborted:true`（Pi 的中断路径照常触发），两处都发生在 `ctx.ui.onTerminalInput` 返回 `undefined` 的同时。
- 安全前提 3：一次用户轮最多计一次跳过。实跑：单次与连按两次 Esc 都得到 `["Compaction cancelled","resolved"]`（`maxSkips:2`），说明计数只加了 1。
- 独立复测载体：`.tmp/ac13/probe.test.ts` 加两份 vitest 配置，分别解析包的默认 Pi 1.8.0 与未打补丁的 1.9.1（`C:/Users/Charles Liu/.pi/agent/install/releases/1.9.1/.../dist/index.js`）。两个宿主各自 4/4 通过，输出一致（1.9.1 仅页目录哈希不同）。按技能要求跑完已删除，仅本条记录其断言。
- 未验证边界：真实终端与全屏备用屏（用例走常规 TUI 模式，不覆盖首屏动画）；真实模型回包；RPC/SDK 在收尾时调用 `abort()`（「不做的」已排除，`settle.ts:27` 的 `AbortSignal.any` 与 `boundary.test.ts:1308` 只用宿主信号模拟，无真实 RPC 运行）；1.9.1 经 vitest 别名加载，非 `pi` CLI 端到端；`session_shutdown` 时终端监听的释放（`index.ts:48-62` 只在 `session_start`/`agent_start`/`agent_settled` 退订），无实跑证据，记 unproven。

## 质量建议

- `src/extension/index.ts:94` | `isEscape` 手写 CSI/Kitty 序列解析，正则只放行无修饰形式（`1|65|129|193`），e2e 只覆盖 `\x1b` 与 `\x1b[27;1:3u` 松开 | 建议补表驱动单测覆盖修饰键与不合规序列
- `src/extension/index.ts:48` | 监听退订靠 `session_start`/`agent_start`/`agent_settled`/`abort`，没有 `session_shutdown` | 建议确认宿主 dispose 时是否已统一清理，避免监听跨会话残留
- `src/extension/prewarm.ts:161` | `triggerPrewarm` 在 `start` 前二次检查 `signal?.aborted`，与 127 行的检查重复 | 两次检查之间确有 await，保留可读性即可，无需改
