# 0006 配置只覆盖会改的旋钮

配置只放两类：装完就想改的，出问题时会找的。没有已知症状的项不做。

- 不做 `bridge.host`：改了扩展连不上，是陷阱不是配置项。
- 不做 `input.waitIntervalMs`、`output.fullChars`、单次调用超时、console 条数、请求体上限、截图超时：没有场景要改。
- 模型每次要选的东西不进配置：`mode`、`query`、`ref`、action 枚举是契约，不是偏好。
- 配置在扩展加载时读一次，改完要 `/reload` 或重启 pi。

字段与默认值以 `src/config/schema.ts` 为准，示例见 [README](../../README.zh-CN.md#配置)。
