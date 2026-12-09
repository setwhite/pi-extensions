# 0011 配置目录改用包名

配置路径改成 `<agent dir>/pi-ask-question-lite/config.json`，取代 [0010](0010-package-name.md) 留下的 `pi-ask`。工具名仍是 `ask`，报错前缀仍是 `pi-ask`；只读这一个位置，不回退旧目录。

其余包的配置目录都等于包名；目录一致后，看 `~/.pi/agent/` 就知道装了什么，README 不用再解释。

代价：0.1.1 及更早的配置要手动挪；不回退旧目录，否则配置从哪来说不清。
