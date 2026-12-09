# plan

入口是 `src/plan/index.ts`：`Task` / `Status`、`validateTasks`、`replayTasks`、`formatTasks`。这是纯数据层，不碰宿主、fs 与 UI。

## 用法

- 数据入口先过 `validateTasks`。一次失败列全所有问题，错误只回显形状，不回显正文。
- 会话恢复用 `replayTasks`：它按条目顺序回放本扩展的 `appendEntry` 快照，最后一条有效快照获胜。
- 给模型的文本用 `formatTasks`。进度行与 widget 表头各一份模板，别把两份合成一个"通用格式化"。

## 取舍

- `content` 在这里验成单行纯文本，下游渲染不再清终端控制字符。
- 回放时清掉 `ESCAPE_SEQUENCE`。旧快照可能来自未校验版本，不能直接信。
- 字符串超 32 个 code point 截断；容器报错只说类型与键名。

## 测试

`test/plan/plan.test.ts` 只经上述三个函数测，表驱动，零 mock。
