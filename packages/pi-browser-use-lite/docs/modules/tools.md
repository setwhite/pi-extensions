# tools

默认入口只注册 `browser`。[步骤速查](../specs/0001-tool-surface.md) 面向调用方。

- `src/tools/browser/compact.ts` 定义 `browser` 的数组步骤和按能力开关显示的说明。`steps.ts` 按位置解码，整批检查参数与权限，直接调用也不能执行禁用步骤。
- `src/tools/browser/tabs.ts` 在会话范围内解析目标。`page.ts` 每次重新解析名称，避免沿用页面变化前的控件。
- `src/tools/browser/observe.ts` 只在同一标签页短暂重读，绝不重放输入动作。
- [执行顺序与失败处理](exec.md) 解释何时合并动作和读取。

`src/tools/index.ts` 和 `src/tools/exec/` 服务于兼容入口，也是浏览器对照测试的基线。
