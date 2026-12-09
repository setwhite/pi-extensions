# extension

Pi 扩展侧的组合根。读配置、装配 policy / bridge / target / executors，再把工具、命令和会话事件接到宿主。

## 结构

- `index.ts`：`createExtension(pi)`，持有装配顺序与注册顺序。
- `register.ts`：把工具定义补上执行器，并在授权变化时同步活动工具集。
- `session.ts`：会话 key 与「扩展是否连着」的判定。
- `target.ts`：本会话自动化 target 的持有者。
- `cleanup.ts`：会话结束时按配置清掉本会话开的标签。

## 用法

入口只调 `createExtension`。测试经 `src/index.ts` 的默认导出进入，不直接构造内部对象。

## 不变量

- 工具先注册为不活动，授权状态由 `syncToolVisibility` 同步；未授权时模型工具表与 `ALL_TOOLS` 都看不到。
- 策略拒绝走 `errorResult`，不抛出；SDK 会把抛出的错误换成空的 details。
- `session_start` 先起桥；`session_shutdown` 先清标签，再 `endSession`，最后停桥。
- 清标签只在有 target 或扩展确实连着时发；两样都没有就不发，避免等满 5 秒超时。
- target 的读写只经 `createTargetHolder`；执行器写，`/chrome status` 读。

## 取舍

- 组合根没有独立测试目录，启动与关闭由入口测试和各域 seam 一起覆盖。
- `cleanup.ts` 单独一层只为让 `index.ts` 保持可读；它不引出新的抽象。
