# 0022 新 tab 或新 workspace

同 workspace 开新 tab。cwd 不同则新 workspace。不 split 父 pane。

依据：split 会让父 TUI reflow。

## 修订：同 workspace 由调用方 env 决定

`tab create` 不带 `workspace_id` 时，herdr 把新 tab 放进它自己认为聚焦的 workspace，而不是调用方所在的 workspace（实测发出调用的是 `wZ`，tab 落到了 `wX`）。所以显式传调用方进程里的 `HERDR_WORKSPACE_ID`。没有这个变量（不在 herdr 里）才交给 herdr 挑。

## 修订：新 workspace 复用初始 tab

`workspace create` 返回时已经带一个 tab。再 `tab create` 会留下一个空 tab。而且关掉 workspace 的最后一个 tab 会连带删除该 workspace。改为复用初始 tab，只把它的 label 从序号改成 `name`（[实测](../research/0004-herdr-workspace-create.md)）。
