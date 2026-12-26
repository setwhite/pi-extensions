# tools

默认入口只注册 `browser`。[步骤速查](../specs/0001-tool-surface.md) 面向调用方。

- `src/tools/browser/compact.ts` 定义 `browser` 的数组步骤和按能力开关显示的说明。`steps.ts` 按位置解码，整批检查参数与权限，直接调用也不能执行禁用步骤。
- `src/tools/browser/tabs.ts` 在会话范围内解析目标。`page.ts` 每次重新解析名称，避免沿用页面变化前的控件。
- `src/tools/browser/observe.ts` 只在同一标签页短暂重读，绝不重放输入动作。
- [执行顺序与失败处理](exec.md) 解释何时合并动作和读取。

`src/tools/index.ts` 是扩展的工具入口。`createBrowser` 保管短引用和待核实的动作。短引用随扩展实例递增，不因切换会话复用；待核实状态只属于当前会话。兼容工具由 `buildSurface` 和 `createExecutors` 提供。
