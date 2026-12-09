# 0005 多选显式 Confirm 行

> 后续：[0006](0006-drop-space-toggle.md) 去掉 `Space`，多选只留 `Enter` 与数字键。

多选里 `Enter`、数字键 `1–9` 只切换勾选，不推进。收题要移到末尾 `→ Confirm` 行按 `Enter`。`Tab` / `→` 仍切题，`keys.submitEarly` 仍提前提交。

原来 `Enter` 同时承担勾选与收题，勾第一项时经常被直接送到下一题。

代价：多选多一行；高度紧时 Confirm 可能被裁掉，这时还有 `Tab` 与 `Ctrl+Enter`；Confirm 空着按会把该题记进 `skipped`。
