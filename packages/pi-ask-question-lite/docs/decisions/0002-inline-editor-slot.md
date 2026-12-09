# 0002 挂编辑器槽位，不用 overlay

`ctx.ui.custom(factory)` 走非 overlay 形态，组件占编辑器槽位。

问答期间要能看上方对话；overlay 盖在对话区上，翻页归属还要自己接。编辑器槽位本就在对话区下方，宿主关闭组件时自动还原编辑框文本。非 overlay 路径不注册 abort 监听，正好由组件自己收 Esc（[0001](0001-esc-aborts-turn.md)）。

代价：组件高度直接吃对话区，要自己按 `ui.maxHeightRatio` 裁剪；编辑器原有键在问答期间不生效；没有 `visible()` 回调，窄屏只能靠渲染宽度决定并排还是堆叠。
