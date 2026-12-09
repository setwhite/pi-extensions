# config

入口是 `src/config/index.ts`：`loadConfig`、`resolveConfigPath` 与 `Config` 类型。默认值与上下界在 `defaults.ts`，按键规则在 `keys.ts`。

## 用法

- 测试传 `{ configPath, env }`，路径解析只看 `PI_CODING_AGENT_DIR`。
- `maxHeightRatio` 在这里夹到 `0.2`–`0.8`；渲染层直接用结果。
- 快捷键校验在加载时一次做完：修饰键顺序、保留键、两两冲突都报全。`collapse` 额外接受 `"off"`。

## 取舍

- 工具名 `ask` 与配置目录名来自包名，改名会同时动配置路径与文档（[DEC-0010](../decisions/0010-package-name.md)、[DEC-0011](../decisions/0011-config-dir-package-name.md)）。
- 未知键直接报错，不忽略；配置写错要在启动时炸，不在问答中途。

## 测试

`test/config/config.test.ts` 只经 `loadConfig` 测，用临时目录写 JSON。
