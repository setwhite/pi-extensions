# pi subagents

- Delegate code reading, edits, test runs and worktree work to a pi child through the `agy2pi` skill; leave light read-only exploration to the built-in research.
- One task per child. Open another only for parallel work, independent review, or a context that has grown too long.
- Run `agy2pi spawn`, `steer` and `wait` through `run_command` with `WaitMsBeforeAsync: 500`. Do not set `NotificationTimeoutSeconds`.
- After dispatch, end the turn or do unrelated work. The exit notification wakes you. Do not sleep, poll with `inspect`, or dispatch twice.
- Need the result before the child settles: run `agy2pi wait <runKey>`.
- A failed child still exits 0. Read the status line and the `error:` line.
