# 0078 三层物理边界留在一个包里，靠目录与独立入口强制

本包不拆 workspace。三层边界由目录、独立子入口与 import 图执行。

## 决定

- Core（宿主无关）：`config`、`herdr`、`protocol`、`run`。零 `@earendil-works/pi-coding-agent`、零 `typebox`、零第三方运行时依赖。
- `protocol` 收走原来散在 `run` 里的宿主无关协议：run 路径、原子写、子侧 `result.json` / `questions.json` / `output-<seq>.md` 读写、`Envelope` / `ChildResult` 类型、outbox 队列。
- `run` 只留状态机与编排，另加三个明确边界：`face.ts`（模型面白名单投影，从 `tool/face.ts` 移入）、`child.ts`（注入式子进程命令边界：kind / args / env）、`task.ts`（`resolveCwd` / `promptText`）。原 `args.ts` 的 pi argv 与 `PI_*` 环境变量移出 Core。
- pi 薄壳：`tool` 只放主工具 schema 与注册；`extension` 只放装配、生命周期、`deliver`，以及 `pi-child.ts` 作为 pi CLI 的 argv / env 适配器。
- `child` 是独立子侧入口：只注册 `request_input` 与 `turn_end` 落盘，只依赖 `protocol`，不 import `herdr`、`run`、`tool`、`extension`。
- 根入口 `src/index.ts` 按 `PI_SUBAGENT_DEPTH` 动态加载 `child` 或 `extension`。`PI_SUBAGENT_DEPTH` 只作深度 1 护栏；子侧身份仍是 `PI_SUBAGENT_RUN_DIR`。
- `config/paths.ts` 的 `agentDir(configured, home)` 是纯函数。`PI_CODING_AGENT_DIR` 与 `homedir()` 只在 pi 主壳读。
- `herdr.startAgent` 的 `kind` 由调用方注入，pi 主壳传 `"pi"`。
- 边界由 `scripts/import-graph.mjs` 与 `test/boundary.test.ts` 机器强制。

## 为什么

- 三层变化频率不同：Core 跟 herdr 协议与状态机变，pi 薄壳跟宿主扩展 API 变，子侧只跟「怎么把结果写回去」变。混在一起时一次宿主升级要改到状态机。
- 换主代理（AGY）时重写量落在 `child` 与 `extension/pi-child.ts`。原来 `run/args.ts` 混着 pi argv 与 `PI_*`，`herdr` 里写死 `kind: "pi"`，边界只剩文档里的一句话。
- 子侧原来经 `extension` 全量加载主侧模块：子进程带着 herdr Socket 客户端与整台调度器，只为了写一个 JSON 文件。
- 拆 npm workspace 会先付发布、版本与依赖解析的成本，而这里要的只是边界；目录加 import 图就能关掉。

## 代价

- 结构改动受 import 图约束：加一条跨层 import 要先改 `import-graph.mjs`。改不动就说明位置错了。
- `protocol` 成了父子两侧共享层，加字段要同时想两侧。
- `face.ts` 移入 `run` 后，`tool` 只剩注册与渲染，`run` 的文件数比原来多。
- 路径注入后 `agentDir()` 不再自带默认值，每个调用点都要显式传配置值与 home。

## 否决的替代

- **拆成独立 workspace 包**（Core 与子侧各自发布）：先付发布与版本成本，本轮只需要边界，不需要发布单元。
- **保留 `run/args.ts` 与 `herdr` 里的 pi 硬编码**：换宿主时改 Core，边界等于没有。
- **子侧复用 `extension` 按深度分流**：子进程加载主侧全部模块，「子侧零主侧依赖」无法机器校验。
- **只在文档写分层**：约束不落在机制上，下一次赶工就会跨层 import。
