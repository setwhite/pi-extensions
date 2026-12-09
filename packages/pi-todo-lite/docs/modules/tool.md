# tool

- 非法入参不产生副作用：`commit` 只在校验通过后调用。
- `lifecycle.onFinish` 不是 `model` 时，含清空提示的 guideline 从工具描述里过滤掉。
- schema 与 `plan/` 的未知键拒绝保持一致。
- 工具只选择和提交，显示文本由 `view/` 生成。
