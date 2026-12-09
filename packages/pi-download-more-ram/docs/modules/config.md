# config

入口是 `src/config/index.ts`：`loadConfig`、`resolveConfigPath`、`DEFAULTS` 与 `Config` 类型。

## 用法

- 测试传 `{ configPath, env }`。`agentDir` / `dataDir` 只认 `PI_CODING_AGENT_DIR`。
- 未知键、类型错、越界一次报全。错误前缀是 `pi-download-more-ram config <path>:`。
- `Reader` 负责单字段读取；模板字段额外检查占位符。
- `log.level` 只接受 `silent` / `warn` / `debug`。

## 取舍

- 配置错误在加载时炸，不等到压缩中途。
- 路径解析与文件读取分文件：`paths.ts` 只拼路径，`load.ts` 只读文件，测试可以只测路径。

## 测试

`test/config/config.test.ts` 只经 `loadConfig` 与路径函数测，用临时目录写 JSON。
