# pi subagents

- Use the `agy2pi` skill to delegate context-heavy exploration, long-running tasks, and independent work that can run in parallel. Keep small, focused checks local.
- One task per child. Open another only for parallel work, independent review, or a context that has grown too long.
- Run `agy2pi spawn`, `steer` and `wait` through `run_command` with `WaitMsBeforeAsync: 500`. Do not set `NotificationTimeoutSeconds`.
- After dispatch, end the turn or do unrelated work. The exit notification wakes you. Do not sleep, poll with `inspect`, or dispatch twice.
- After a `stalled` notification, run `agy2pi wait <runKey>` only if you still need the result.
- A failed child still exits 0. Read the status line and the `error:` line.
