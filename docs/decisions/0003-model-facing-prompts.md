# 0003 给模型看的提示词用直白英语

工具描述、参数描述、`promptSnippet`、`promptGuidelines`、配置 guidance 和工具结果里的指令都占上下文，也会改变模型行为。常见浪费是复述参数名和类型，漏掉单位、默认值、副作用。

规则：用英语，短句、祈使句，一句只说一件事。description 写工具能做什么，guidelines 写何时用、顺序和禁令，两边不重复。

先删能推断的，再写推断不出的。必写单位、默认值、范围、副作用、顺序、失败行为和参数关系。不写参数名或类型的同义复述、`Use this tool to...` 开场、形容词、通用概念解释。

例子：

| 不写 | 写 |
|---|---|
| `The timeout parameter is the timeout in milliseconds.` | `Wait timeout in milliseconds; default 15000.` |
| `Set this boolean to true if you want to allow the child to write.` | `Set true when child may write to this repo.` |
| `Use this powerful tool to manage your todo list effectively.` | `Keep a todo list for multi-step work.` |

不建提示词模板或集中注册表；文本跟工具走。改提示词按行为改动处理，跑对应包的测试。

运行时错误消息不在本条范围内，它们还要给人看。

代价：「能不能推断」是判断，不是机械规则。review 时要说明为什么保留这句话。
