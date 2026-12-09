# extension

Pi 扩展侧的组合根。读配置、按开关注册工具，并在 deferred 模式下处理会话开始后的激活。

## 结构

- `index.ts`：`createExtension(pi)`，读配置、清理旧 spill、注册两个工具。
- `activate.ts`：`deferred` 模式下的激活与 `tool_search` 探测。
- `spill.ts`：启动时清理 7 天前的 spill 目录。

## 用法

入口只调 `createExtension`。测试经 `src/index.ts` 的默认导出进入。

## 不变量

- 只有 `tools.*.enabled` 为真时才注册对应工具，并把名字记入激活候选。
- `deferred` 模式下工具以 `exposure: "deferred"` 注册且默认不活动；激活只能发生在 `session_start` 之后。
- 宿主没有 `tool_search` 时，直接激活本扩展工具并打印一行 `console.warn`，行为等价 `eager`。
- spill 清理失败只警告，不阻塞启动，也不影响工具注册。
- 工具名与配置读取只发生在这里；工具实现不读环境变量。

## 取舍

- 激活逻辑单独放 `activate.ts`，因为它在扩展加载期不能调用宿主的动作方法。
- `spill.ts` 只包一层 `void ... .catch`，不引入清理队列或后台任务。
