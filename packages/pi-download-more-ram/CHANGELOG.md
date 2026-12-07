# CHANGELOG

本文件记录用户可见变更；未发版的小节标「未发布」。更细的过程见 git log。破坏性变更标 **BREAKING**。

## 未发布

- 加：读 `<agent-dir>/pi-download-more-ram/config.json`。只读，不写回；文件缺失时全部取默认值。
- 加：严格 JSON 校验。注释、尾逗号、重复键、未知字段、类型错、越界、缺占位符都算错误，一次报全，每条带字段路径。
