# config

入口是 `src/config/index.ts`：`loadConfig`、`resolveConfigPath`、`DEFAULTS` 与 `Config` 类型。字段与默认值以 [types.ts](../../src/config/types.ts) 和 [defaults.ts](../../src/config/defaults.ts) 为准。

## 用法

- 测试或嵌入方传 `{ configPath, env }`，不要改 `process.env`。路径解析只看 `PI_CODING_AGENT_DIR`。
- 未知键、类型错、越界一次报全，报错前缀带配置文件路径。
- 快捷方式接受单字符或带修饰键的键名；校验在读取配置时完成，运行期不再判。

## 取舍

- 默认值同时写在 `DEFAULTS` 与 README 配置示例。两份由 `test/docs.test.ts` 逐字对账，避免文档漂移（[DEC-0004](../decisions/0004-config-read-only.md)）。
- 数值字段按各自上下界 clamp（`readNumber` 的 min/max）。宽度只校验正整数或 0–100% 百分比，不做夹取。

## 测试

`test/config/config.test.ts` 只经 `loadConfig` 测。用临时目录写 JSON，不 mock fs。
