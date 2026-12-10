# child

- `PI_SUBAGENT_RUN_DIR` 是子侧身份，缺失就不注册。`PI_SUBAGENT_DEPTH` 只作深度 1 护栏，子侧不据它决策。
- 只依赖 `protocol`、`config` 的类型与宿主类型、`typebox` schema，运行期不读配置文件。
- `PI_SUBAGENT_GUIDANCE` 是父侧序列化好的 `guidance.request_input`：坏值当没有，回退内置文案（[DEC-0085](../decisions/0085-guidance-config.md)）。
- `turn_end` 按 `event.outcome` 写：`completed` 写 `turn_end`；`aborted` / `error` 写 `state: "error"` 加 `errorKind`（[DEC-0080](../decisions/0080-structured-child-error.md)）。
- 非空回复落 `output-<seq>.md`，空回复不写文件（[DEC-0082](../decisions/0082-per-turn-output-file.md)）。
- `questions.json` 还在时仍写 `needs_input`，续写回合不覆盖问题（[DEC-0072](../decisions/0072-pending-questions-file.md)）。
- 落盘失败只报一条 `notify`，不重试、不写别的文件；父侧超时兜底处理。
- 子侧不做调度、不读 herdr、不碰 run 状态表、不弹 UI。它的全部工作是把这一回合写成文件。
