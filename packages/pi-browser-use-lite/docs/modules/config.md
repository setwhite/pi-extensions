# config

[配置示例](../../README.zh-CN.md#配置) · [默认值与范围](../../src/config/schema.ts)

- 未知键或错误类型在启动时报告。数值按字段范围限制。
- 默认入口按 `tools.*.enabled` 开关能力组：`chrome_tab` 管 `open`、`tabs`、`use`、`close`，`chrome_act` 管 `go`、`click`、`hover`、`drag`、`type`、`key`、`scroll`、`upload`、`wait`、`eval`，`chrome_see` 管 `read`、`text`、`changes`、`inspect`、`console`、`network`、`request`，`chrome_vision` 管 `shot`，`chrome_cdp` 管 `cdp`。至少保留一组启用。
- `tools.<id>.name` 与 `guidance` 仍会校验，但只有兼容入口使用。禁用某组步骤不等于浏览器沙箱，例如求值也可以读取页面。
