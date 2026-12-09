# 决策

仓库级决策。包级决策在各包的 `docs/decisions/`。

一条一文件。编号即顺序。改其中一条时新开一条，并在旧条注明取代关系。正文引用写 `DEC-0001`。

- [0001](0001-monorepo.md) 三个 pi 扩展并成一个 monorepo，包仍各自独立发版
- [0002](0002-package-conventions.md) 七个包的模块布局、命名、测试与架构文档统一成一套约定
- [0003](0003-model-facing-prompts.md) 给模型看的提示词用直白英语，只写命名与类型表达不了的信息

0001 写的是最初三个包。第四个包 `pi-browser-use-lite`、第五个包 `pi-ask-question-lite` 都直接建在本仓库，没有独立旧仓。
