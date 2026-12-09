# fs

入口是 `src/fs/index.ts`：`saveScreenshots`、`pruneScreenshots`、`expandHome`。只依赖 `node:`。

## 用法

- `saveScreenshots` 接收桥回传的图片数据，按配置目录与文件名落盘。
- `pruneScreenshots` 按数量修剪，保留最新的若干张。
- 目录支持 `~` 展开；其余路径按调用方给的为准。

## 取舍

- 只做落盘与修剪，不决定何时截图；截图动作在浏览器侧。
- 不把图片塞进模型上下文，结果里只给路径。

## 测试

`test/fs/` 用临时目录测落盘、文件名与修剪，不 mock fs。
