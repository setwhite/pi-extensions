- [x] 已完成
- Spec: [0001 按需调用的上下文压缩](../specs/0001-demand-paging-compaction.md#验收)
- 验收: AC13
- 验收报告: [通过](../audit/0010-host-escape.md)

## 问题

真实 Pi 1.8.0 和 1.9.1 在 `agent_before_settle` 不提供取消信号。等待预热时取消，或预热已就绪但前一个收尾处理器尚未返回时取消，都会写入 1 页、1 条压缩记录，并计入 15 token。后者证明只把等待提前不能修完。

Pi 文档明确写明：“If the run is aborted while `agent_before_settle` handlers are running, valid returned entries are still committed, but requested continuation is suppressed.” 保留原压缩时机，只在扩展里处理终端 Esc。

## 交付物

- `turn_end` 只启动预热。到线等待和草稿提交仍在 `agent_before_settle`。
- 用 [真实宿主测试](../../test/e2e/host.test.ts) 把 Esc 送进 Pi 的交互输入。用虚拟终端和模拟模型响应，不注入预热产物或取消信号。
- 等待中：挂起已开始的预热请求，等扩展显示正在等待，再按 Esc。跳过必须先于模型回包完成；晚到的响应不得触发写入。
- 提交前：完成预热，在前一个收尾处理器打开对话框时按 Esc。对话框照常关闭，但不提交已就绪的产物。下一轮仍可压缩。
- 两种场景都检查磁盘没有新增页、索引或页号计数器，会话没有新增 `context_edit`、`compaction` 或预热用量。保留跳过计数及不中断时正常压缩的回归。
- 跑 `pnpm check` 和 `pnpm --filter pi-download-more-ram test:e2e`。

## 前置

[0009](0009-history-readback.md) 已完成。用现有 Pi SDK，无需宿主补丁或依赖变更。

## 开发验证

- 红灯对照：提前到 `turn_end` 会在前置收尾处理器运行前开始等待；恢复原位置但不接 Esc 时，仍等模型回包、写页并记 15 token。
- 加入收尾监听后，等待中与预热就绪后的 Esc 都跳过本轮压缩。关闭对话框时 Pi 不必中断用户轮。按 Enter 的对照与下一轮正常压缩。单测确认取消计一次跳过。
- `pnpm check` 通过，本包 142 项常规测试通过。Pi 1.8.0 上 7 项端到端测试通过；用未打补丁的 Pi 1.9.1 再跑宿主测试，6 项通过。按键测试走常规终端界面，不经过全屏首次启动动画。

## 不做的

不改 Pi 本体、压缩时机、页格式、保留期或记账规则。不去掉到线等待，不回滚已开始的提交。不覆盖 RPC 或 SDK 在收尾时调用 `abort()`。不在本任务中试跑真实模型或发版。
