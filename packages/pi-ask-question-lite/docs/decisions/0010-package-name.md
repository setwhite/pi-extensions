# 0010 包名与目录改为 pi-ask-question-lite

`pi-ask-lite` 已被别人发布，改用 `pi-ask-question-lite`。工具名仍是 `ask`，报错前缀仍是 `pi-ask`；配置路径后来由 [0011](0011-config-dir-package-name.md) 改回包名。

其余四个包都用 `pi-*-lite` 扁平名，保持同一套命名比开 scope 更贴近现状。

代价：名字变长；npm 上有近名包；包名、工具名、配置目录三者不同名，只能靠 README 讲清。
