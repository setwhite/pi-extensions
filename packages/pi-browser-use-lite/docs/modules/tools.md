# tools

默认入口只注册 `browser`。[步骤速查](../specs/0001-tool-surface.md) 面向调用方。

- `src/tools/browser/steps.ts` 用同一张动作表生成可见参数并校验权限。禁用能力不仅隐藏字段，也阻止直接调用。
- `src/tools/browser/tabs.ts` 在会话范围内解析目标。`page.ts` 每次重新解析名称，避免沿用页面变化前的控件。
- [执行顺序与失败处理](exec.md) 解释何时合并动作和读取。

`src/tools/index.ts` 和 `src/tools/exec/` 服务于兼容入口，也是浏览器对照测试的基线。
