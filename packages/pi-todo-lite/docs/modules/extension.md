# extension

组合根：把配置、状态、工具、命令、浮窗和宿主事件接起来。

## 结构

`index.ts` 只有 `createExtension(pi)`。内部持有任务快照、最近会话的 `ctx` 与 `cwd`，构造 overlay，注册 tool、command、shortcut 和生命周期事件。

## 用法

入口只调一次 `createExtension`。测试也经 `src/index.ts` 的默认导出进入，不直接构造内部对象。

## 不变量

- `commit` 先 `appendEntry` 再改内存快照；失败时内存不动。
- `restore` 只信 `replayTasks(ctx.sessionManager.getBranch())` 的最后一条有效快照。
- `session_start` 更新补全用的 `cwd`，然后恢复；`session_compact` 与 `session_tree` 只恢复。
- `session_shutdown` 先卸浮窗与 popup，再清 `activeCtx`。
- 自动清空只在所有任务完成且 `lifecycle.onFinish === "clear"` 时触发。

## 取舍

- 共享可变状态集中在这一个闭包里，不抽 store 类。调用方只有四个模块，抽出去只会多一层转发。
- 事件处理顺序保持注册顺序；宿主按注册顺序分发。
