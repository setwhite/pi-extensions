# extension

- 这是唯一 import 宿主包的模块。`src/index.ts` 只转发到这里。
- `settle.ts` 走正常回合结束，`compact.ts` 走压缩接管；两条路都先判准入再写盘。
- 准入判定只有一份 `preflight.ts`；两条路只在等待方式、跳过计数与返回形状上不同。
- 跳过与打断路径零写入：等待被 Esc 或切换打断时不写页、不写 index、不记 usage。
- 不注册工具、不改系统提示词。
- 配置错误不跨会话缓存：`session_start` 重新读，用户改完配置不必重启 pi。
- 预热在后台跑完即清状态行，状态只表示正在等待或正在预热。
- `status.ts` 只写一行文本状态，`offload.ts` 写卸载页。
