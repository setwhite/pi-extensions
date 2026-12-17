# format

- 纯函数，无 IO。预算值由调用方传，模块不读配置。
- 元素裁剪走 `limitElements`，这里不决定抓多少。
- `fitJson` 先缩进，再紧凑；仍超限则逐轮缩短长字符串，更新已有的同名 `Truncated` 标记。最后从数组头部丢旧项，根对象加 `_truncated`。只处理输出副本，见 [DEC-0016](../decisions/0016-output-char-budgets.md)。
- 模型文案用英文，注释与文档用中文。
