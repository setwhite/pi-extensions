# CHANGELOG

本文件记录用户可见变更；未发版的小节标「未发布」。更细的过程见 git log。破坏性变更标 **BREAKING**。

## 0.2.1 — 2026-12-10

- 无运行时变更：源码按职责拆成目录，入口只转发到 `extension/`；模块页、决策和 README 一并改写。升级不改变工具行为。

## 0.2.0 — 2026-12-09

**BREAKING**：入参字段改名，旧名不再接受。

| 旧 | 新 |
| --- | --- |
| `questions[].title` | `questions[].tabLabel` |
| `questions[].multiple` | `questions[].multiSelect` |
| `questions[].options[].detail` | `questions[].options[].reason` |

回放旧 transcript 时，调用行的题目标签退化成题干首行或 `Q1`；`reason` 与 `multiSelect` 不参与结果，回放不受影响。`docs/decisions/` 下的历史记录保留旧字段名，不回改。

- 加：`constrainedSampling: { type: "json_schema", strict: "prefer" }`。支持严格采样的模型在生成阶段就按 schema 出参数，形状错误（把选项对象摊到题目层级这类）不再出现；不支持或 schema 不合子集的 provider 静默回落到原行为。
- 改：`questions[].options` 允许 1 项。每题本来就有 `+ Custom…`，「给一个推荐项，或者自己写」不必再编第二个选项凑数。
- 改：参数描述只留类型说不出的部分（`tabLabel` 留在哪个位置、`reason` 写什么、`preview` 是什么格式），删掉复述字段名的句子。默认 guidelines 从五条收到四条。
- 改：`reason` 的语义收紧成「为什么选它」。复述 `label` 的一律省略，理由只在它不与选项名重复时才写。

## 0.1.8 — 2026-12-04

- 修：并排布局在高度紧张时把题干高度扣了两次，选项被挤掉；多行题干的空行会切断右栏预览与竖线（DEC-0004、DEC-0007）。
- 改：`keys.annotate` 与 `keys.submitEarly` 改用与 `keys.collapse` 同一套校验，覆盖格式、保留键与两两冲突，错误带 `keys.<名称>: ` 前缀。
- 修：`execute` 收到中止信号时关闭对话框，不再卡住。
- 修：`args.questions` 缺失时结果渲染退回最小形态，不抛错。
- 修：输入法一次提交的多个汉字、非 BMP emoji 与组合 emoji 都能进入编辑；控制字符仍拒绝。
- 改：预览 Markdown 按 `(文本, 列宽)` 缓存，重绘时不再重复构造。缓存随对话框消失，不跨窗口复用。

## 0.1.7 — 2026-11-28

- 无运行时变更：补上 MIT `LICENSE` 文件，与其他四个包一致。

## 0.1.6 — 2026-11-28

- 并排布局两栏改成按内容分宽，竖线不再有固定列号：删掉左栏 `min(width × 0.42, 54)` 与右栏 72 列封顶，左栏按题干、选项与 `detail` 的实际宽度给足，长 label 与长说明不再被提前折行或截成 `…`。
- 两栏争空间时 `preview` 最多占一半，剩下的列全归左栏；左栏用不完时余列留给 `preview`。两侧都不低于 12 列，装不下仍退回堆叠。

## 0.1.5 — 2026-11-28

- 并排布局的右栏改成按 `preview` 自己的行宽收：短 preview 不再拉满到终端右边（1 列宽也按 12 列下限给），长 preview 封顶 72 列，终端再宽也不会把说明拉成一行百来字。左栏宽度与竖线列号不变。

## 0.1.4 — 2026-11-27

- 选项 `detail` 的折行上限从 2 行放宽到 4 行：面板纵向还有余量时不再提前截成 `…`，高度不够仍按原有裁剪顺序收口。
- 并排布局竖线左侧多留 1 格：左栏的省略号不再紧贴竖线。
- `+ Custom…` 与多选的 `→ Confirm` 正文挪到上方选项名的起始列（单选第 5 列、多选第 7 列），光标 `›` 仍停在第 0 列。
- 面板高度有余量时，折成 2 行以上的题干与首选项之间、`+ Custom…` 与底部提示行之间各留 1 行空行；高度紧张触发裁剪时自动省去。
- 顶部分割线补上宽度下界，始终按 `render(width)` 铺满，并加测试锁定。

## 0.1.3 — 2026-11-25

- 无运行时变更：README 封面图挪到标题下面，语言切换挪到封面之后。
- 语言切换不再用加粗表示当前页：当前语言写成纯文本排第一，另一个才是链接，如 `English | [简体中文](README.zh-CN.md)`。

## 0.1.2 — 2026-11-25

- **BREAKING** 配置目录改成 `<agent dir>/pi-ask-question-lite/`，跟包名一致。旧的 `<agent dir>/pi-ask/config.json` 不再读取；要保留配置就挪目录：`mv ~/.pi/agent/pi-ask ~/.pi/agent/pi-ask-question-lite`。
- README 安装节改成 `pi install npm:pi-ask-question-lite`：包已在 npm 上。
- README 文档表补上 Audit、Todos 与 CHANGELOG，补 License 节。

## 0.1.1 — 2026-11-25

- 无运行时变更：README 加封面图，截的是 `ask` 问第 1 题（共 2 题）时的面板：左边题目与选项，右边预览，底部一行按键提示。
- 封面链接用 `raw.githubusercontent.com` 绝对地址：`assets/` 不在 `files` 里，相对路径在 npm 页面上是死链。

## 0.1.0 — 2026-11-24

- 首个版本。一个工具 `ask(questions)`：1–4 题，每题 2–6 个选项，单选或多选。
- 单选按数字或 `Enter` 就给结论，答完自动跳到下一道未答题，全答自动提交；多选按数字或 `Enter` 勾选，走到 `→ Confirm` 按 `Enter` 收题。
- 补充说明就地写：`e` 在该选项（及其 `detail`）正下方展开输入框。单选取中项那一条，多选每个选项各一条（`notes`），取消勾选连同草稿一起清掉。
- 每题底部有 `+ Custom…` 自由输入，`Shift+Enter` 换行。
- `Esc` 一次中止：本轮结束，不向模型发送任何答案，模型也不会再回一句。
- `Ctrl+Enter` 提前提交已答的题，未答的标 `skipped`。
- `Ctrl+]` 把面板折叠成一行进度，再按一次展开，焦点、答案与草稿都保留。
- 选项的 `preview` markdown 宽屏并排显示在右侧、窄屏堆叠在选项下方；并排时右栏从 Tab / 题干那一行就顶对齐，左栏宽度按整题内容定死，滚动选项不抖。
- 聊天记录只有一行调用与每题一行结果，补充说明写在对应选项名后；`Ctrl+O` 展开成完整题干与逐条选项。
- 面板占编辑器槽位，不盖对话区；高度上限由 `ui.maxHeightRatio` 决定（默认 0.45）。
- 仅 TUI：`rpc` / `json` / `print` 模式下调 `ask` 直接报错。
- 配置在 `~/.pi/agent/pi-ask/config.json`：题数上限、高度占比、键位、工具名与模型提示文案。
