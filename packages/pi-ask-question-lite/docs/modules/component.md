# component

交互组件。持有一次问答的会话状态与两个输入控件。

## 结构

- `index.ts`：`AskComponent`，实现 `render` / `handleInput` / `invalidate` / `abort`，管 note 输入与 custom 编辑器。
- `input.ts`：按键匹配与整段可打印判定。

## 用法

`execute` 在 `ctx.ui.custom` 的工厂里构造 `AskComponent(questions, config, tui, theme, done)`。组件自己处理按键，状态机进入 `done` 后调一次 `done(outcome)`。

## 不变量

- `done` 只调一次。提交、Esc 与宿主中止都走 `finish`，重复调用无效。
- note 阶段只装 `Input`，custom 阶段只装 `Editor`；离开对应阶段就清掉另一个。
- 可打印判定看整段文本：任何 C0 / DEL / C1 都整段拒绝。
- 面板的宽度、高度与键位全部来自构造参数；组件不读环境变量。
- preview 缓存按 `(text, width)` 存，重绘不重复构造 Markdown。

## 取舍

- 输入分发留在组件里，不抽独立的 keymap 模块。固定键与配置键在同一段顺序判断，拆开反而难看出优先级。
- `Editor` 的上下横线在 `editorLines` 去掉，view 只拿内容行。
