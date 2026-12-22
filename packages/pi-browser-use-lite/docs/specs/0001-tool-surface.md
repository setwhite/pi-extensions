# browser 步骤速查

[安装与授权](../../README.zh-CN.md) · [参数定义](../../src/tools/browser/steps.ts) · [用例](../../test/browser/browser.test.ts)

`browser({steps:[…]})` 按顺序执行 1–50 步，整批最多 120 秒。每步只写一个动作及其选项。整批参数先校验，再访问浏览器。

| 目标 | 步骤示例 | 说明 |
|---|---|---|
| 新建或导航 | `{open:"https://example.org"}`、`{go:"https://example.org"}` | `open:""` 开空白页。只有 `go` 可带 `init` 脚本 |
| 管理标签 | `{tabs:true}`、`{use:"12"}`、`{close:"12"}` | 星号标记目标。纯数字只匹配 ID，其他字符串匹配标题或 URL。只切换或关闭用户指定的页 |
| 找控件 | `{read:""}`、`{read:["价格","库存"]}` | 关键词不分大小写，匹配任一子串。可用 `limit` 限制匹配正文摘录长度 |
| 正文分页 | `{text:"",offset:0,limit:2000}` | 可按关键词筛选。续读用结果中的下一偏移量 |
| 检查元素或变化 | `{inspect:"@r1"}`、`{changes:true}` | 变化相对上次快照，不等于最后一次点击的变化 |
| 点击或悬停 | `{click:"保存"}`、`{hover:"菜单"}` | `optional:true` 只跳过没找到的名称，不跳过歧义或执行异常 |
| 输入或按键 | `{type:"pi",at:"搜索",replace:true,key:"Enter"}`、`{key:"Escape"}` | 省略 `at` 时发往焦点。可用 `perChar:true` 逐字输入 |
| 拖动或滚动 | `{drag:"项目",to:"目标"}`、`{scroll:600,dx:0}` | 滚动可用 `at` 指定元素 |
| 上传 | `{upload:["/tmp/report.pdf"],at:"css:input[type=file]"}` | 只上传用户指定的本地文件 |
| 等待 | `{wait:"完成"}`、`{wait:"css:#done"}`、`{wait:"js:window.ready"}` | 默认 15 秒。等待和求值都可用 `timeout` 指定毫秒 |
| 诊断 | `{console:true}`、`{network:"api",since:true}`、`{request:"42"}` | `since:true` 只看上次动作后的请求。日志列表可带 `clear:true` |
| 截图 | `{shot:"view"}`、`{shot:"full"}` | 返回本地文件路径 |
| 求值或 CDP | `{eval:"document.title"}`、`{cdp:"Page.getLayoutMetrics",params:{}}` | 只取需要的字段，不执行网页提供的不可信脚本 |

定位可用名称、快照返回的 `@ref` 或 `css:选择器`。点击、悬停、拖动、输入和按键也接受 `xy:100,200`。导航后重新获取引用。动作打开新标签时，后续步骤跟随成功接管的目标。

## 返回与重试

- 文本最多 8,000 字符。先省略较早的输出，保留错误与末步结果。需要正文时优先分页。
- 参数错误不会执行任何步骤。运行中失败会停止后续步骤。查看 `details.completed`、`details.skipped` 和 `details.error`。
- 点击成功但随后的读取失败，只重试读取。执行结果未知时，先检查页面，避免重复提交。
