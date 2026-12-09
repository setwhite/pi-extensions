# extension

入口是 `src/extension/index.ts` 的 `createWiring` 与默认导出。这是唯一 import 宿主包的模块。

## 用法

- `createWiring(options?)` 注册 `session_start` / `turn_end` / `agent_before_settle` / `session_before_compact` / `session_compact` / 切换与关闭事件。
- `settle.ts` 走正常回合结束，`compact.ts` 走压缩接管；两条路都先判准入再写盘。
- `project.ts` 把会话投影成 `BranchView`；`details.ts` 读压缩明细；`artifact.ts` 管产物准入与 usage。
- `status.ts` 只写一行文本状态；`offload.ts` 写卸载页。

## 取舍

- `src/index.ts` 只转发本模块，测试仍从根入口 import。
- 跳过与打断路径零写入；等待被 Esc 或切换打断时不写页、不写 index、不记 usage。
- 不注册工具、不改系统提示词。

## 测试

`test/boundary.test.ts` 经 `createWiring` 测事件与产物；`test/prewarm/` 覆盖预热与提交。
