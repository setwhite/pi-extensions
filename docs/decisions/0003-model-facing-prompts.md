# 0003 给模型看的提示词用直白英语

工具描述、参数描述、`promptSnippet`、`promptGuidelines` 和配置里的 guidance 都占上下文，也都会改变模型行为。这些文本没有统一标准，容易写成两种浪费：复述参数名和类型已经说明的形状，或者漏掉单位、默认值、副作用这类推断不出的信息。

现在定一条仓库级规则。提示词跟使用它的工具或配置放在一起，不集中管理。

## 范围

- 工具 `description`
- 参数的 `description`
- `promptSnippet` 与 `promptGuidelines`
- 配置里的 `guidance` 文本
- 注入到工具结果里、给模型下一步指令的短句

运行时错误消息不在本条范围内。错误要同时给人看，按各包现有格式写。

## 写法

- 用英语。短句，祈使句，一句只说一件事。
- description 写工具能做什么；guidelines 写何时用、顺序和禁令。两边不互相复述。
- 先删能推断的，再写推断不出的。类型只说明形状，不说明语义；语义必须写。
- 必写：单位、默认值、取值范围、副作用、执行顺序、失败后的行为、与其它参数的关系。
- 不写：参数名或类型的同义复述，`Use this tool to...` 这类开场，形容词，通用概念解释，同一约束在 description 和 guidelines 里各写一遍。
- 例子只在格式不明显时给。普通字符串、布尔和枚举不给例子。
- `promptSnippet` 只写一行索引，没有就留空。
- 改提示词按行为改动处理：跑对应包的测试，更新受影响的文档。

## 例子

| 不写 | 写 |
|---|---|
| `The timeout parameter is the timeout in milliseconds.` | `Wait timeout in milliseconds; default 15000.` |
| `Set this boolean to true if you want to allow the child to write.` | `Set true when child may write to this repo.` |
| `Use this powerful tool to manage your todo list effectively.` | `Keep a todo list for multi-step work.` |

## 不做的

- 不建提示词模板或集中注册表。文本跟工具走，配置覆盖仍然有效。
- 不为统一而统一句式和长度。短是结果，不是目标。
- 不用提示词弥补类型或校验的缺失。该收窄的 schema 在 schema 里收窄。

## 代价

- 「能不能从命名和类型推断」是判断，不是机械规则。review 时要说明为什么保留这句话。
- 删掉废话后描述会更短，跨工具的一致性只能靠 review，不能靠模板。
