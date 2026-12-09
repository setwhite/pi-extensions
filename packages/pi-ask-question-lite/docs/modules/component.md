# component

- `done` 只调一次。提交、Esc 与宿主中止都走 `finish`，重复调用无效。
- note 阶段只装 `Input`，custom 阶段只装 `Editor`；离开对应阶段就清掉另一个。
- 可打印判定看整段文本：任何 C0、DEL、C1 都整段拒绝。
- preview 缓存按 `(text, width)` 存，重绘不重复构造 Markdown。
- 固定键与配置键在同一段顺序判断，拆开就看不出优先级。
