# command

`/todos` 命令与参数补全。只处理用户输入，不碰工具注册与浮窗。

## 结构

- `index.ts`：命令常量、子命令过滤与 handler。注册入口是 `registerTodoCommand(pi, deps)`。
- `complete.ts`：子命令与 import 路径的补全。
- `file.ts`：导出文件命名与 `wx` 写入。
- `text.ts`：引号剥离与按名排序。

## 用法

`registerTodoCommand` 接收当前配置、工具名、渲染用的 `WidgetConfig`、`getTasks`、`commit`、最近会话目录与 `notify`。命令自身不保存任务，读写都经回调。

## 不变量

- 导出先校验文件名再建目录，用 `wx` 打开，重名时追加 `-2`、`-3`，不覆盖已有文件。
- import 只在表为空时执行，否则要求先 `/todos clear`。
- import 路径先剥最外层引号；补全保留用户已经敲的引号与分隔符。
- 补全只列当前一层，不递归，不把隐藏文件塞进普通前缀的候选。

## 取舍

- 命令 handler 直接读文件、调 `validateTasks`，没有单独的 service 层。命令是唯一调用方，多一层只会多一次转手。
- 行为由 `test/index.test.ts` 从注册边界覆盖，不另建 mock。
