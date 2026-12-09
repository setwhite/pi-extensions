# 0004 Chrome 扩展用 ES module service worker

`service_worker.js` 单文件 3481 行，改成 `background.type: "module"`，按职责拆成 `background/` 下的 ES 模块。

- 单文件上限降到约 300 行。
- 页面注入代码仍是自包含单文件，不能拆：它们被字符串化或经 `Runtime.evaluate` 送进页面。
- 测试从 `node:vm` eval 文本改成挂 `globalThis.chrome` 桩后动态 `import()`。
- 不加构建步骤，仍零依赖。
