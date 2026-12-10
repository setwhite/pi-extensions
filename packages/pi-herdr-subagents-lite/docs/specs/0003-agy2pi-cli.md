# 0003 · agy2pi CLI 与 AGY Skill 契约

本规格在仓库内新增独立 workspace 包 `packages/agy2pi`（面向 Antigravity CLI 的无宿主 CLI 与 AGY Plugin `packages/agy2pi/plugins/agy2pi-subagents/`），通过窄包出口复用 [pi-herdr-subagents-lite](../../package.json) 的 Core（`config`、`herdr`、`protocol`、`run`）与子侧协议（`child`）。`pi-herdr-subagents-lite` 保持纯 pi 扩展发布物，不包含 CLI 代码或 `bin`。

归属模块：
- `packages/pi-herdr-subagents-lite`：仅小幅扩展 `src/protocol/`、`src/run/`，并在 `package.json` 声明窄 `exports`。
- `packages/agy2pi`：独立 CLI 包（`"private": true`），承载 `agy2pi` 可执行入口、实现、单测与 AGY Plugin（`plugins/agy2pi-subagents/`）。

## 问题

AGY 无法像 pi 一样加载进程内常驻扩展，也不支持 MCP 异步唤醒或超长同步 Hook。AGY 唯一原生、免轮询的异步唤醒通道是 `run_command` 后台任务退出通知（Reactive Wakeup）。

需要将现有零 pi 依赖的 Core 包装为短命 CLI `agy2pi`，使 AGY 可以通过后台 `run_command` 派发、追问、查看和停止跑在 `herdr` pane 中的 pi 子代理，并由配套 Skill 约束调用方式与结果传递纪律。

## 契约

### 1. 模块边界与目录布局

遵循仓库的单向依赖、单文件 150 行上限、零第三方运行时依赖与每个模块只从自己的 `index.ts` 导出的约束：

- `packages/pi-herdr-subagents-lite`（纯 pi 扩展，**不带 `src/cli/`、不带 `bin`**）：
  - `package.json` 新增窄 `exports`，只暴露已有入口与四个 Core 模块，物理隔离 `extension` / `tool` / `child`：
    ```json
    "exports": {
      ".": "./src/index.ts",
      "./config": "./src/config/index.ts",
      "./herdr": "./src/herdr/index.ts",
      "./protocol": "./src/protocol/index.ts",
      "./run": "./src/run/index.ts"
    }
    ```
  - `scripts/import-graph.mjs` 只保留原有三层模块，不含 `cli`；`singleImport` 中 `node:fs/promises` 增加 `src/protocol/meta.ts` 与 `src/protocol/text.ts`（如需唯一文本读口）。
  - `docs/ARCHITECTURE.md` 保持 pi 扩展三层职责，不混入 `agy2pi` CLI 模块。
- `packages/agy2pi`（独立 workspace 包，纳入根仓 `pnpm-workspace.yaml` 的 `packages/*` 与 `pnpm check`）：
  - `package.json`：`"private": true`、`"type": "module"`、`"engines": { "node": ">=22.19.0" }`、`"bin": { "agy2pi": "./src/bin.ts" }`、`"dependencies": { "pi-herdr-subagents-lite": "workspace:*" }`；`devDependencies` 复用仓库已有版本（`@biomejs/biome`、`@types/node`、`typescript`、`vitest`），不新增外部运行时依赖；`scripts` 对齐 `lint`、`check:imports`、`typecheck`、`test`、`check`。
  - CLI 参数解析只使用 Node 内置 `node:util` 的 `parseArgs`。
  - 只允许导入 `node:*`、包内模块与 `pi-herdr-subagents-lite/{config,herdr,protocol,run}`；禁止依赖 `@earendil-works/pi-coding-agent`、`typebox` 或 `pi-herdr-subagents-lite` 的根入口及 pi 薄壳。
  - 配包内 `scripts/import-graph.mjs`、`tsconfig.json`、`vitest.config.ts`、`docs/ARCHITECTURE.md` 与 `test/boundary.test.ts`（断言依赖边界与单文件 150 行上限）。
- `packages/agy2pi/plugins/agy2pi-subagents/` 存放 AGY 原生插件（不在项目根创建 `.agents/`；由 `agy2pi install-plugin` 装到全局或用户工作区，也可在 `~/.gemini/config/plugins.json` 挂载）：
  ```text
  packages/agy2pi/plugins/agy2pi-subagents/
  ├── plugin.json
  ├── rules/
  │   └── AGENTS.md
  └── skills/
      └── agy2pi/
          └── SKILL.md
  ```

### 2. 跨进程状态落盘（`protocol/meta.ts`）

每个 run 独立落盘，不设全局单文件索引，避免并发写冲突。

- 路径：`src/protocol/paths.ts` 新增 `metaPath(runDir)` → `<runDir>/run.json`。
- 结构：
  ```ts
  export interface RunMeta {
    version: 1;
    id: string;
    runKey: string;
    status: RunStatus;
    paneId?: string;
    sessionFile: string;
    runDir: string;
    cwd: string;
    args: string[];
    env: Record<string, string>;
    kind: string;
    worktree?: { workspaceId: string; path: string };
    worktreeCleanup?: WorktreeCleanup;
    seq: number;
    /** 跨进程所有权代次：新进程接管 steer / wait / stop 时递增，旧等待进程据此让位。 */
    generation: number;
    updatedAt: number;
  }
  ```
- `src/protocol/meta.ts` 导出：
  - `readRunMeta(runDir: string): Promise<RunMeta | undefined>`（缺文件或坏 JSON 返回 `undefined`）。
  - `writeRunMeta(runDir: string, meta: RunMeta, io?: AtomicIo): Promise<void>`（复用 `writeAtomic`）。
  - `listRunMetas(runsDir: string): Promise<RunMeta[]>`（扫 `runsDir` 一级子目录，忽略非目录、缺 `run.json` 或坏 JSON，按 `updatedAt` 降序）。
- 过期清理复用现有 `pruneAgedDirs(runsDir, config.runRetentionMs, now)` 与 `pruneAgedDirs(sessionsDir, config.runRetentionMs, now)`，每次 `spawn` 启动前执行。

### 3. Core 最小扩展（`src/run/`，向后兼容）

现有 pi 扩展调用方保持零改动：

- `RunServiceDeps` 新增三个可选钩子：
  - `initialRuns?: RunRecord[]`：预置已有运行记录到 `state.runs`。
  - `onRecordChange?: (record: RunRecord) => Promise<void> | void`：在以下状态迁移节点同步回调落盘：
    - `spawn` 进入 `running` 后（进入 `watch` 前）
    - `steer` 进入 `interrupting` / `running` 后，以及 `interrupt.ts` 重开 pane 或投递后
    - `settleRun`、`failRun`、`blockedRun`、`stop` 更新状态后
  - `isSuperseded?: (record: RunRecord) => Promise<boolean>`：在 `watch.ts` 每次 `waitTurn` 返回并准备执行 `stallRun`、`reopenAndSubmit`、`submitPending`、`blockedRun`、`settleRun`、`failRun` 之前校验；若返回 `true`，立即终止 `loop` 返回，**不得关 pane、不得改写状态、不得发结算信封**。
- `RunService` 新增方法：
  - `watch(id: string): void`（或 `attach(id: string): void`）：对已通过 `initialRuns` 装入且处于活跃态的记录直接启动 `watch` 循环（供 `agy2pi wait` 复用）。
- `src/run/index.ts` 导出 `type RunRecord` 与 `RunWorktree`，供 `cli` 在 `RunMeta` 与 `RunRecord` 之间转换。
- `cli` 创建 `RunService` 时固定传 `aggregateWindowMs: 0`，结算信封零延迟直出。
- `packages/agy2pi` 自带 `src/cli/child.ts` 组装 pi 子进程参数（与 `extension/pi-child.ts` 同契约：`--session`、`--exclude-tools` 默认 `["ask"]`、可选 `--model` / `--thinking` / `--tools` / `--skills`、环境 `PI_SUBAGENT_DEPTH=1` / `PI_SUBAGENT_ID` / `PI_SUBAGENT_RUN_DIR`，以及有覆盖时才设的 `PI_SUBAGENT_GUIDANCE`（配置里的 `guidance.request_input` 序列化而来）；不传 `model` / `thinking` 时不追加对应参数）。

### 4. 目标定位规则（`<target>`）

适用于 `steer`、`wait`、`stop` 与带参数的 `inspect`：

1. 若 `readRunMeta(runDirOf(runsDir, target))` 命中（精确 `runKey`），直接返回该记录。
2. 否则在 `listRunMetas(runsDir)` 中按 `meta.id === target` 筛选：
   - 优先范围：同 `resolvedCwd` 且 `status !== "cancelled"`。
     - 恰好 1 条 → 命中。
     - 多条中仅 1 条处于活跃态（`starting` / `running` / `interrupting` / `needs_input`）→ 命中该活跃条。
     - 仍不唯一 → 失败，错误码 `ambiguous_id`，stderr 列出候选 `runKey` 与 `status`。
   - 若同 `cwd` 无命中，回退到全局非 `cancelled` 记录：恰好 1 条 → 命中；多条 → `ambiguous_id`。
   - 仍无命中，回退到全局含 `cancelled` 记录（使 `stop` 幂等与 `inspect` 可查已停任务）：恰好 1 条 → 命中；多条 → `ambiguous_id`；0 条 → `unknown_id`。

### 5. `agy2pi` 子命令契约

环境变量（与现有扩展一致）：
- `HERDR_SOCKET_PATH`：`spawn` / `steer` / `wait` / `stop` 必需，缺省报 `not_in_herdr` 退出 1；`inspect` 缺省时降级为纯读盘，`install-plugin` 完全不读它。
- `HERDR_WORKSPACE_ID`：可选，透传给 `RunServiceDeps.workspaceId`。
- `PI_CODING_AGENT_DIR`：可选，默认 `~/.pi/agent`，复用现有 `config.json`、`runs/`、`sessions/`。

子命令列表：

| 命令 | 参数 | 行为 |
|---|---|---|
| `agy2pi spawn` | `--id <id>`（必填）<br>`--objective <text>` \| `--objective-file <path>` \| `--objective-stdin`（三选一，必填）<br>`--context <text>` \| `--context-file <path>`（可选）<br>`--cwd <dir>`（默认当前目录）<br>`--worktree`（布尔，默认 false）<br>`--tools <a,b>`、`--skills <a,b>`（可选，逗号分隔）<br>`--model <m>`、`--thinking <t>`（可选，默认不传）<br>`--no-wait`（可选，默认阻塞等待） | 1. 校验 `id`（沿用 `^[a-z][a-z0-9_-]{0,31}$`）。<br>2. 对照 `listRunMetas` 与 `herdr.listPanes()`：剔除 `paneId` 已不在 herdr 中的僵尸记录后检查并发槽位 `maxConcurrent`；若同 `cwd` 存在活跃态（`starting`/`running`/`interrupting`/`needs_input`）同名 `id`，报 `duplicate_id` 退出 1。<br>3. 启动子代理并落盘 `run.json`。<br>4. 若 `--no-wait`，打印 `runKey` 与 `status: running` 退出 0；否则阻塞等待本回合结算，期间 `stalled` 打一行提醒不退出，结算后回写 `run.json`、打印精简信封并退出 0。 |
| `agy2pi steer <target>` | `--message <text>` \| `--message-file <path>` \| `--message-stdin`（三选一，必填）<br>`--no-wait`（可选，默认阻塞等待） | 1. 解析 `<target>`；若 `status` 为 `starting` 或 `cancelled`，分别报 `not_ready` / `cancelled` 退出 1。<br>2. 递增 `generation` 并原子写盘 `run.json`（若原态为 `running` / `interrupting`，同时将盘上 `status` 写为 `interrupting`），宣告接管权。<br>3. 复用 Core `steer` 执行打断投递或重开 pane 续跑。<br>4. 若 `--no-wait`：必须先确认新 prompt 已实际投出且状态落盘为 `running` 后，再打印 `runKey` 与 `status: running` 退出 0（禁止在 `interrupting` 尚未投出消息时提前退出导致消息丢失）；否则阻塞等待本回合结算、回写 `run.json`、打印信封退出 0。 |
| `agy2pi wait <target>` | 无额外必填参数 | 1. 解析 `<target>`。<br>2. 若盘上已处于终态（`done` / `needs_input` / `failed` / `cancelled`），直接结合 `result.json`（若存在）渲染已有信封并退出 0。<br>3. 若处于活跃态，先校验 `paneId` 仍在 `herdr.listPanes()`（若已消失，落盘 `failed` 并输出失败信封退出 0）；否则递增 `generation` 写盘接管，调用 `service.watch` 阻塞至结算并输出信封退出 0。 |
| `agy2pi inspect [target]` | `--all`、`--history`（均可选，仅无 `<target>` 时有效） | 无 `<target>`：默认只列当前 `cwd` 中活跃态（`starting` / `running` / `interrupting` / `needs_input`）与仍有未清理 worktree（`worktree !== undefined` 且 `worktreeCleanup !== "removed"`）的记录；`--all` 改为列全部目录。<br>加 `--history`：包含已结束的历史记录，按 `updatedAt` 降序最多 20 条，超出时末尾补一行 `(showing 20 of <total>)`；`--all --history` 跨目录同样上限 20 条。<br>范围内无记录输出 `(no runs)`。<br>有 `<target>`：行为不变，可查任意单条记录（含已结束历史），输出单条记录白名单视图（`runKey`、`id`、`status`、`cwd`、可选 `worktree`、若 `result.json` 有 `output` 则附 `full text`）；此时 `--all` / `--history` 不生效。<br>若 `HERDR_SOCKET_PATH` 可用，对照 `herdr.listPanes()`：盘上为活跃态但 pane 已消失时在展示行附注 `(pane gone)`，不改盘。 |
| `agy2pi stop <target>` | `--remove-worktree`（布尔，默认 false） | 1. 解析 `<target>`。<br>2. 递增 `generation` 并先将 `status: "cancelled"` 原子写盘（使后台等待进程让位）。<br>3. 调用 Core `stop(id, { removeWorktree })` 关 pane 并按需回收 worktree；回写 `run.json`（含 `worktreeCleanup`）。<br>4. 输出 `runKey`、`id`、`status: cancelled`、`worktreeCleanup` 并退出 0。重复调用幂等。 |
| `agy2pi install-plugin` | `--workspace`（布尔，默认 false）<br>不接受位置参数 | 1. 从本文件所在目录向上找含 `plugins/agy2pi-subagents/plugin.json` 的包根（源码在 `src/cli/` 上溯两级，打包后在 `dist/` 上溯一级），不看 `cwd`。<br>2. 默认：经 `CliDeps.runCommand` 调 `agy plugin install <pluginDir>`，重复执行由 `agy` 覆盖安装，幂等。`agy` 不在 PATH 报 `agy_missing`；非 0 退出报 `install_failed`（带 stderr）并退出 1。<br>3. `--workspace`：`agy plugin install` 无工作区参数，改为先删 `<cwd>/.agents/plugins/agy2pi-subagents` 再整目录复制过去（AGY 的工作区发现约定），失败报 `write_failed` 退出 1。<br>4. 成功输出 `plugin`、`scope` 与 `source`（全局）或 `path`（工作区）并退出 0。 |

### 6. 输出、白名单、信号与退出码契约

- 模型面白名单（绝不输出 `sessionFile`、`runDir`、`workspaceId`）：
  - 结算信封（stdout）：
    ```text
    [subagent <id>] <status>
    runKey: <runKey>
    error: <errorKind> (<hint>)
    <summary>
    ? <question> (<context>) [opt1 | opt2]
    worktree: <worktreePath>
    full text: <outputPath>
    (summary truncated; the full text is in the file above)
    ```
    注：`error`、`summary`、`? ...`、`worktree`、`full text`、截断提示均为按需行，缺省不打印。
  - 卡死软提醒（stdout，单行即时 flush，进程继续阻塞等待）：
    ```text
    [subagent <id>] running (stalled, runKey: <runKey>, silent <seconds>s; pane still open)
    ```
  - 接管让位退出（stdout，退出码 0）：
    ```text
    [subagent <id>] superseded (runKey: <runKey>)
    ```
  - `stop` 输出（stdout，退出码 0）：
    ```text
    [subagent <id>] cancelled
    runKey: <runKey>
    worktreeCleanup: <removed|kept|failed|not_applicable>
    ```
- 错误输出（stderr）：`<code|error>: <message>`。
- 退出码：
  - `0`：CLI 正常完成，包括子代理结算为 `done` / `needs_input` / `failed`、以及 `superseded`（`failed` 属于子代理业务结果，不是 CLI 故障）。
  - `1`：CLI 调用层错误（参数无效、文件读取失败、`not_in_herdr`、`invalid_id`、`duplicate_id`、`unknown_id`、`ambiguous_id`、`max_concurrent`、`not_ready`、`cancelled`、`write_failed`、`agy_missing`、`install_failed`、herdr 不可达）。
  - 信号处理（`SIGINT` / `SIGTERM`）：调用 `service.shutdown()` 与 `client.close()` 后退出（130 / 143），**不关闭子 pane、不将 `run.json` 标记为 `cancelled`**。

### 7. 跨进程接管与失败路径

- **运行中 `steer` 接管**：进程 A（`spawn`）阻塞在 `agent.wait`；进程 B（`steer`）递增 `run.json` 的 `generation` 写盘后发 `esc`（或重开 pane）。进程 A 醒来后 `isSuperseded` 读盘发现 `meta.generation > record.generation`，立即放弃结算并打印 `superseded` 退出 0，不关 pane、不覆盖 `run.json`。进程 B 独占后续打断、投递、等待与结算。
- **运行中 `stop` 接管**：进程 B（`stop`）先递增 `generation` 并写 `status: "cancelled"` 再关 pane。进程 A 收到 `agent_not_running` / `agent_not_found` 醒来后，`isSuperseded` 为真，打印 `superseded` 退出 0，不报 `failed`、不覆写 `cancelled`。
- **并发槽位防僵尸**：仅将 `run.json` 为占槽态且 `paneId` 存在于 `herdr.listPanes()` 中的 run 计入 `maxConcurrent`；CLI 强杀残留的死记录不阻塞新任务。
- **参数互斥校验**：`--objective` / `--objective-file` / `--objective-stdin`（以及 `steer` 的 `--message*`、`spawn` 的 `--context*`）同时传多个或缺失必填项时，直接报 `invalid_args` 退出 1。

### 8. AGY Plugin 内容契约（`packages/agy2pi/plugins/agy2pi-subagents/`）

- `plugin.json`（`version` 与 `packages/agy2pi/package.json` 一致，缺失会让 `agy plugin validate` 报 warning）：
  ```json
  {
    "name": "agy2pi-subagents",
    "version": "0.1.0"
  }
  ```
- `rules/AGENTS.md`（保持简短，常驻上下文 20 行以内）：
  - 分工口径：读改代码、跑测试、worktree 并行开发优先使用 `agy2pi` skill 委派给 pi 子代理；轻度只读探索可留给 AGY 内置 `research`。
  - 异步纪律：调用 `agy2pi spawn` / `steer` / `wait` 必须通过 `run_command` 挂后台运行（`WaitMsBeforeAsync: 500`），禁止手动轮询或重复执行已派发任务。
- `skills/agy2pi/SKILL.md`：
  - 完整命令速查与参数说明（含长文本用 `--objective-file` / `--message-file` 或 stdin 规避转义问题）。
  - 默认不传 `--model` 和 `--thinking`（沿用 pi 本机默认配置），仅在用户明确要求时指定。
  - 后台等待规范：`run_command` 设 `WaitMsBeforeAsync: 500`，不设 `NotificationTimeoutSeconds`；派发后结束本轮或继续无关工作，等系统退出通知自动唤醒。取结果用 `agy2pi wait <runKey>`，不教 `--no-wait`。
  - 「值看摘要，传靠指针」纪律：不把子代理大段输出粘进对话；需要下游子代理接力时，只把上游信封里的 `full text` 路径和 `worktree` 路径传进 `--context`。
  - 子代理任务单模板：目标、允许修改的文件范围、必须跑通的验收命令、期望交付内容。
  - 结果处理口径：
    - `needs_input`：主代理能拍板直接 `agy2pi steer <runKey>`，需人决断则问用户后再 `steer`。
    - `failed` 且输出行 `error: rate_limited`：结算块的 error 行已带 `do not retry blindly`，SKILL 只写「report to the user」，照旧不重复禁令。
    - `worktree` 清理：验收合并前不删；确认废弃或合并完毕后再显式执行 `agy2pi stop <runKey> --remove-worktree`。

## 验收

全部自动化检查以两个包全绿（`pnpm -C packages/pi-herdr-subagents-lite check` 与 `pnpm -C packages/agy2pi check`，含 `lint`、`check:imports`、`typecheck`、`test`）为最终准入闸。

- **AC1（分包发布边界与体量闸）**：
  - `packages/pi-herdr-subagents-lite` 不含 `src/cli/` 与 `bin.agy2pi`，`package.json` 仅通过 `exports` 暴露 `.` 与 `./config`、`./herdr`、`./protocol`、`./run`；`pnpm -C packages/pi-herdr-subagents-lite check` 通过。
  - `packages/agy2pi` 的 `check:imports` 与 `test/boundary.test.ts` 通过：仅允许导入 `node:*`、包内模块与 `pi-herdr-subagents-lite/{config,herdr,protocol,run}`，零 `@earendil-works/pi-coding-agent` 与 `typebox` 依赖；所有新增与修改源码/测试文件单文件不超过 150 行。
  失败判据：pi 扩展发布物仍含 CLI/bin、任一边界断言失败或单文件超 150 行。
- **AC2（元数据持久化）**：`packages/pi-herdr-subagents-lite/test/protocol/meta.test.ts` 使用真实临时目录验证 `writeRunMeta` / `readRunMeta` / `listRunMetas`：能往返保留全部 `RunMeta` 字段；坏 JSON 文件被安全跳过不抛异常；按 `updatedAt` 降序返回。失败判据：读写字段丢失、坏 JSON 导致异常或排序错误。
- **AC3（target 解析）**：`packages/agy2pi/test/resolve.test.ts` 验证：精确 `runKey` 命中；同 `cwd` 唯一短 `id` 命中；同 `cwd` 多条中仅 1 条活跃（含 `needs_input`）时命中该活跃条；同 `cwd` 多条同态重名返回 `ambiguous_id` 且携带候选 `runKey`；不存在返回 `unknown_id`。失败判据：任一分支命中错误或 `needs_input` 误报 `ambiguous_id`。
- **AC4（spawn 阻塞闭环与白名单）**：`packages/agy2pi/test/spawn.test.ts` 注入 fake `HerdrClient` 与真实临时目录，验证：
  - `spawn` 进入 `running` 时 `run.json` 已落盘（含 `paneId`）；结算 `done` 后 `run.json` 更新为 `done`，stdout 包含 `runKey`、`summary`、`full text`、`worktree`（若有），**不包含** `sessionFile`、`runDir`、`workspaceId`，退出码 `0`。
  - `--no-wait` 在进入 `running` 后立即返回退出码 `0` 且输出 `runKey`。
  - `--objective-file` 与 stdin 能正确读入多行任务文本；不传 `--model`/`--thinking` 时 `startAgent` 的 `args` 不含 `--model`/`--thinking` 且包含 `--exclude-tools ask`。
  失败判据：字段泄露、未落盘、参数拼接错误或退出码非 0。
- **AC5（运行中跨进程 steer 接管）**：`packages/agy2pi/test/steer.test.ts` 覆盖两条路径：
  - 阻塞接管：进程 A 阻塞等待某 `running` 任务时，进程 B 执行 `steer` 递增 `run.json` 的 `generation`、发 `esc` 并投递新 prompt；进程 A 醒来因 `isSuperseded` 成立输出 `superseded` 并以 `0` 退出，**未调用 `closePane`、未覆写 `run.json`**；进程 B 完成新回合结算并输出新 `seq` 结果。
  - `--no-wait` 接管：对 `running` 任务执行 `steer --no-wait`，验证新 prompt 已实际投递且 `run.json` 更新为 `running` 后才返回 `0`（不丢消息、不留在 `interrupting`）。
  失败判据：进程 A 误关 pane/覆写状态/报 `failed`，或 `--no-wait` 丢弃新消息。
- **AC6（运行中跨进程 stop 与 worktree 回收）**：`packages/agy2pi/test/stop.test.ts` 验证：进程 B `stop` 先写 `cancelled` 并递增 `generation` 后关 pane，进程 A 收到 pane 消失后输出 `superseded` 退出 `0`（不报 `failed`）；默认 `stop` 不调 `removeWorktree` 且输出 `worktreeCleanup: kept`；传 `--remove-worktree` 调用 `removeWorktree` 并输出 `removed`；重复 `stop` 幂等返回 `0`。失败判据：默认误删 worktree、进程 A 误报 `failed` 或重复调用报错。
- **AC7（wait、卡死软提醒与信号退出）**：`packages/agy2pi/test/wait.test.ts` 验证：
  - 活跃任务触发 `stall` 超时时，stdout 输出单行 `stalled` 提醒且进程继续等待，后续完成仍正常结算退出 `0`。
  - 对终态任务调用 `wait` 直接渲染已有结果退出 `0`，不调用 `waitAgent` 或重开 pane。
  - 模拟中止信号（shutdown）时仅关闭连接，不调用 `closePane`、不改 `run.json` 为 `cancelled`。
  失败判据：`stalled` 导致提前退出、终态任务重开 pane 或信号处理误杀子 pane。
- **AC8（错误路径与防僵尸槽位）**：`packages/agy2pi/test/errors.test.ts` 验证：
  - 子代理写入 `state: "error"` 与 `errorKind: "rate_limited"` 时，stdout 渲染 `failed` 与 `rate_limited` 提示且退出码 `0`。
  - 缺 `HERDR_SOCKET_PATH` 时 stderr 含 `not_in_herdr` 且退出码 `1`。
  - `runsDir` 中存在旧 `status: "running"` 但其 `paneId` 不在 `listPanes()` 中的记录时，不计入 `maxConcurrent` 槽位，新 `spawn` 正常放行。
  - 同 `cwd` 已有活跃态（含 `needs_input`）同名 `id` 时，`spawn` 报错 `duplicate_id` 退出 `1`。
  失败判据：退出码不符、僵尸记录阻塞 `spawn` 或活跃态/`needs_input` 重名未拦截。
- **AC9（AGY Plugin 与全量回归）**：`packages/agy2pi/plugins/agy2pi-subagents/plugin.json` 为合法 JSON，含与 `packages/agy2pi/package.json` 一致的 `version`，`agy plugin validate packages/agy2pi/plugins/agy2pi-subagents` 零 warning；`rules/AGENTS.md` 与 `skills/agy2pi/SKILL.md` 存在且内容覆盖 §8 全部契约；`pnpm -C packages/pi-herdr-subagents-lite check` 与 `pnpm -C packages/agy2pi check` 全绿，现有 `pi-herdr-subagents-lite` 测试无回归。失败判据：任一检查或现有测试失败。
- **AC10（inspect 默认视图与历史）**：`packages/agy2pi/test/inspect.test.ts` 验证：
  - 无 `<target>` 且不带 `--history`：只列活跃态（含 `needs_input`）与 `worktreeCleanup !== "removed"` 的记录；同 `cwd` 的终态记录与他目录记录都不出现。
  - `--history`：加入已结束记录并按 `updatedAt` 降序；超过 20 条时只输出 20 行并在末尾补 `(showing 20 of <total>)`；`--all` 跨目录语义保留，`--all --history` 同样上限 20 条。
  - 有 `<target>`：仍能查到终态历史记录并渲染白名单视图，`--history` 不改变其行为。
  失败判据：默认视图泄露终态历史、`--history` 顺序或条数错误、`<target>` 查询回归。
- **AC11（install-plugin 与插件目录定位）**：`packages/agy2pi/test/install-plugin.test.ts` 用 `CliDeps.runCommand` 替身验证：
  - 默认路径只调一次 `agy plugin install <包内 plugins/agy2pi-subagents 绝对路径>`，退出 0，且该路径由 `import.meta.url` 解析、与包内插件目录一致；重复执行仍退出 0。
  - `--workspace` 不调 `agy`，把插件复制到 `<cwd>/.agents/plugins/agy2pi-subagents`（含 `plugin.json`、`rules/`、`skills/`），重复执行覆盖而非合并。
  - `agy` 缺失报 `agy_missing`、非 0 退出报 `install_failed`，两者退出码均为 1 且 stdout 无输出。
  - 不设 `HERDR_SOCKET_PATH` 也能装；多传位置参数或未知选项报 `invalid_args` 退出 1。
  失败判据：装错目录、`--workspace` 误调 `agy`、错误码不符或依赖 herdr Socket。

## 不做的

- 不加任何 AGY Hook（不做 `PreToolUse` 硬拦截内置子代理、不做 `PreInvocation` 重启补投、不做 `outbox.json` 跨重启恢复）。
- 不做 MCP Server、Sidecar 或常驻后台守护进程。
- 不做 `steer` 换模型或换 `thinking`，不做 `fork`，不做多子代理聚合 `watch` 进程。
- 不做全局单文件索引表，不引入 AGY `conversationId` 依赖。
- 不在 CLI 或 Skill 中写死 DeepSeek 模型名或思考强度，不修改 `stallWarnMs` 默认值（保持 15 分钟）。
- 不改动现有 pi 扩展的行为与配置格式（`config.json` 零新增必填项）。
