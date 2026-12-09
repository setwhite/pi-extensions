# 0078 三层物理边界留在一个包里，靠目录与独立入口强制

本包不拆 workspace。三层边界由目录、独立子入口与 import 图执行。

- Core：`config`、`herdr`、`protocol`、`run`。零宿主包、零 `typebox`、零第三方运行时依赖。
- pi 薄壳：`tool` 只放 schema 与注册；`extension` 只放装配、生命周期、投递与 `pi-child.ts`。
- 子侧入口：`child` 只注册 `request_input` 与 `turn_end` 落盘，只依赖 `protocol`。
- 根入口按 `PI_SUBAGENT_DEPTH` 动态加载 `child` 或 `extension`；子侧身份仍是 `PI_SUBAGENT_RUN_DIR`。
- `agentDir(configured, home)` 是纯函数；`PI_CODING_AGENT_DIR` 与 `homedir()` 只在主壳读。
- 边界由 `scripts/import-graph.mjs` 与 `test/boundary.test.ts` 强制。

三层变化频率不同：Core 跟 herdr 协议与状态机变，薄壳跟宿主 API 变，子侧只跟“怎么把结果写回去”变。混在一起时一次宿主升级要改到状态机。换主代理时重写量落在 `child` 与 `extension/pi-child.ts`。

代价：加跨层 import 要先改图；`protocol` 加字段要同时想两侧；路径注入后每个调用点都要显式传配置值与 home。
