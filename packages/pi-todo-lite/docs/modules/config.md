# config

- 扩展加载时从 Pi 取 agent 目录。`--agent-dir` 和 `~/…` 由 Pi 解析。
- 未知键、类型错、越界一次报全，报错带配置文件路径。
- 快捷方式在读取配置时校验；运行期不再判。
- 数值字段按各自上下界 clamp。宽度只校验正整数或 0–100%，不夹取。
- 默认值同时写在 `DEFAULTS` 与 README 示例，由 `test/docs.test.ts` 对账（[DEC-0004](../decisions/0004-config-read-only.md)）。
