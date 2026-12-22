# config

[配置示例](../../README.zh-CN.md#配置) · [默认值与范围](../../src/config/schema.ts)

- 未知键或错误类型在启动时报告。数值按字段范围限制。
- 默认入口按 `tools.*.enabled` 开关能力：`chrome_tab` 管标签，`chrome_act` 管导航、输入、等待和求值，`chrome_see` 管读取和日志，`chrome_vision` 管截图，`chrome_cdp` 管原始命令。
- 旧工具名与 `guidance` 仍会校验，但只有兼容入口使用。禁用某组步骤不等于浏览器沙箱，例如求值也可以读取页面。
