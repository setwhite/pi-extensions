# state

入口是 `src/state/index.ts`：`createSession` 与 `reduce(session, action)`。这是纯 reducer，不碰宿主、终端与时钟。

## 用法

- 输入只走 `reduce`。按键到动作的映射在入口组件里，状态机不认识键名。
- 单选 `Enter` 直接确认；多选 `Enter` 只勾选，提交走 `→ Confirm` 行。
- 折叠时只有 `toggleCollapse` 与 `escape` 生效。
- 备注提交后自动选中该选项；单选继续推进，多选留在原地。
- `advance` 跳到下一道未答题；没有未答题就提交，并把跳过的题号带进结果。

## 取舍

- `Answer` 只由出口函数造，`view/` 只读。
- 组件只允许 `done(outcome)` 一个出口；Esc 与宿主 `signal` 都走它，重复调用幂等。
- 回放旧记录可能没有 `questions`：结果渲染只信 `details`，缺参数时退化成最小渲染。

## 测试

`test/state/state.test.ts` 只经 `createSession` 与 `reduce` 测，表驱动，零 mock。
