# config

入口是 `src/config/index.ts`。负责定位、加载、校验与 clamp 配置文件，只依赖 `node:`。

## 用法

- 配置在 `$PI_CODING_AGENT_DIR/pi-browser-use-lite/config.json`；没有 `PI_CODING_AGENT_DIR` 时用宿主默认 agent 目录。
- 工具名必须是 `[a-z][a-z0-9_]{0,31}`，且不能撞宿主保留名。
- 工具开关、截图格式、上限值都在这里校验并 clamp；下游直接用结果。
- `guidance.*` 覆盖工具的默认提示文案，校验在加载时完成。

## 取舍

- 未知键直接报错，不忽略；配置写错在启动时炸。
- 只碰 `node:`，不碰网络与浏览器，便于单测。

## 测试

`test/config/` 用临时 agent 目录测 `loadConfig`，不 mock fs。
