# tool

- 主侧只有 `subagent` 一个工具，四个动作：`spawn` / `steer` / `inspect` / `stop`。子侧 `request_input` 在 `child`。
- 从动作分支生成顶层 `properties`，供只转发顶层字段的 provider 使用。Pi 本地仍用 `oneOf` 检查各动作的参数。
- `execute` 只调 `run` 服务，再把返回包成 `content` + `details`。
- `content` 只放白名单投影后的 JSON：`paneId`、`runDir`、`sessionFile`、`workspaceId` 不外泄（[DEC-0074](../decisions/0074-model-face-without-paths.md)）。
- `ToolError` 渲染成 `"<code>: <message>"` 并标 `isError`；其它异常直接抛。错误里的 pane id 与本机路径替换成 `<pane>` / `<path>`。
- `spawn` 的 `content` 是 JSON 一行加一句 `spawnNote`，提醒不要重复干活；其它动作只回 JSON。默认值可用 `guidance.subagent.spawnNote` 覆盖（[DEC-0085](../decisions/0085-guidance-config.md)）。
- `inHerdr` 为假时返回 `not_in_herdr`，没有降级路径。
- `stop` 接受可选 `removeWorktree`，默认 `false`；结果带 `worktreeCleanup`（[DEC-0081](../decisions/0081-stop-worktree-cleanup.md)）。
- 子代理默认不注册 `ask`：`spawn` 按 `excludeTools`（默认 `["ask"]`）拼 `--exclude-tools`，空数组时不传。
- 提示词默认值与 `tool-name` 前缀替换在 `text.ts`；`guidance.subagent` 逐字段覆盖，改名只影响前缀（[DEC-0085](../decisions/0085-guidance-config.md)）。
- 模型面仍是一个工具加四个动作；清理 worktree 挂在 `stop` 上，不新增动作（[DEC-0034](../decisions/0034-single-tool.md)）。
