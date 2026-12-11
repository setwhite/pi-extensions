# config

- 扩展加载时从 Pi 取 agent 目录。`--agent-dir` 和 `~/…` 由 Pi 解析。
- `maxHeightRatio` 夹到 `0.2`–`0.8`，渲染层直接用结果。
- 快捷键在加载时一次校验完：修饰键顺序、保留键、两两冲突都报全。`collapse` 额外接受 `"off"`。
- 未知键直接报错。配置写错要在启动时炸，不在问答中途。
- 工具名与配置目录名来自包名，改名会同时动配置路径（[DEC-0010](../decisions/0010-package-name.md)、[DEC-0011](../decisions/0011-config-dir-package-name.md)）。
