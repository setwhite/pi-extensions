# 0007 删掉过度设计

移植 pi-chrome 时按“有没有场景需要”逐项砍，不整体照搬。

- 删 DOM 假事件回退：发的事件可被风控识别，最需要它时帮不上。
- 删整页截图拼图与 manifest：改 `captureBeyondViewport` 一次拿整页。
- 删 `/chrome doctor` 与 `/chrome onboard`：错误已分类，诊断命令重复。
- 删只为单测存在的 `page.probe`、`input.status`、`input.debug`。
- 删 `chrome_vision` 的路径、格式、质量参数：路径由模型指定等于让它写任意路径。
- 删 `chrome_cdp` 的“不给 method 就列 target”分支：一个工具两种返回形状，模型容易踩。
- 删 `chrome_see` 的 `max_elements`、`chrome_act` 的 `tap`、`chrome_tab` 的 `ungroup`。
- 删 `policy.background` 与 `FOCUS_ACTION` 黑名单：输入前探测可见性，不可见就开焦点模拟；黑名单必然漏。

结果：页面注入文件 3 → 2，命令 5 → 3，内部动作 6 → 2，工具仍 5 个。`chrome_cdp` 保留，拦网络请求与改设备模拟只有它做。
