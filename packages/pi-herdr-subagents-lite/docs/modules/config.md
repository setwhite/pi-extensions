# config

读 `<agent-dir>/pi-herdr-subagents-lite/config.json`，给全包提供唯一一份已校验配置。

## 结构

| 文件 | 职责 |
|---|---|
| `index.ts` | 模块出口：`loadConfig`、`agentDir`、`dataDir`、`runsDir`、`sessionsDir`、`outboxFile`、`configFile` |
| `types.ts` | `CONFIG_KEYS`、`Config`、`ShutdownReason` |
| `paths.ts` | 纯函数路径拼装，含 `agentDir(configured, home)` |
| `reader.ts` | JSON 读取与严格校验 |

## 用法

~~~ts
import { homedir } from "node:os";
import { agentDir, loadConfig, outboxFile } from "../config/index.ts";

// 环境变量与 home 只在 pi 主壳读，Core 收的是值
const dir = agentDir(process.env.PI_CODING_AGENT_DIR, homedir());
const config = loadConfig(dir);
const outbox = outboxFile(dir);
~~~

- `agentDir(configured, home)` 是纯函数：`configured` 未设或为空串时回落到 `<home>/.pi/agent`。
- `outboxFile()` 是 `<dataDir>/outbox.json`，所有 pi 会话共用这一份；条目各自带 `sessionId`，投递只取本会话的，见 [DEC-0077](../decisions/0077-outbox-before-delivery.md)。
- 文件不存在即全默认值；JSON 坏了、字段类型不对、出现未知键都直接抛错，错误信息带字段名。
- `stallWarnMs` 默认 `900000`，范围 `0..86400000`，`0` 关闭卡死提醒，见 [DEC-0079](../decisions/0079-stall-warning.md)。
- 字段与默认值见[契约 §7](../specs/0002_v2_architecture_spec.md)。

## 不变量

- 不读环境变量，不调 `homedir()`：`PI_CODING_AGENT_DIR` 与 home 由 pi 主壳注入（[DEC-0078](../decisions/0078-three-layer-boundaries.md)）。
- 只认 Node `fs` / `path`，不 import pi。
- 未知键报错而不是忽略：配置拼错时立刻暴露，比运行时行为悄悄变形好。
- 不做多层合并。v1 的全局 + 项目两层查找已删，配置只有一处。
