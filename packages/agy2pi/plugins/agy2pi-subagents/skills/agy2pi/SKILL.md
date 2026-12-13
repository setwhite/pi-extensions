---
name: agy2pi
description: Dispatch, steer, inspect and stop pi subagents.
---

# agy2pi

## Commands

```bash
agy2pi spawn --id <id> (--objective <text> | --objective-file <path> | --objective-stdin) \
  [--context <text> | --context-file <path>] [--cwd <dir>] [--worktree] \
  [--tools a,b] [--skills a,b] [--model <m>] [--thinking <t>]
agy2pi steer <runKey|id> (--message <text> | --message-file <path> | --message-stdin)
agy2pi wait <runKey|id>
agy2pi inspect [runKey|id] [--history] [--all]
agy2pi stop <runKey|id> [--remove-worktree]
```

`spawn`, `steer` and `wait` wait for the child to settle or report `stalled`. `--id` matches `^[a-z][a-z0-9_-]{0,31}$`.

## Rules

- Pass multi-line text with `--*-file` or stdin, never in argv.
- Pass `--model` or `--thinking` only when the user named one.
- Pass only relevant background in `--context`. Prefer file paths over pasted content. For handoffs, pass the upstream `full text` and `worktree` paths, never the output.
- Keep the worktree until the branch is merged or dropped. `stop` keeps it unless you pass `--remove-worktree`.

Task sheet for `--objective`. Ask for concise findings and supporting evidence, not intermediate output.

```text
Goal:
Files you may change:
Commands that must pass:
Expected deliverable:
```

## Output

```text
[subagent alpha] done
runKey: 1796463455247-r1msspcy-alpha
? Drop the legacy flag? (src/cli/flags.ts) [yes | no]
full text: <agent-dir>/pi-herdr-subagents-lite/runs/1796463455247-r1msspcy-alpha/output-2.md
```

The status line comes first, then `runKey:`, then whichever exist: `error: <kind> (<hint>)`, the summary, `? <question> (<context>) [<option> | ...]`, `worktree:`, `full text:`, a truncation note. Status is one of `starting`, `running`, `interrupting`, `needs_input`, `done`, `failed`, `cancelled`.

`stop` prints `worktreeCleanup:` as `removed`, `kept`, `failed` or `not_applicable`.

## Notifications and next actions

- `running (stalled, ...)`: the pane stays open. Do not spawn the child again.
- `superseded`: another process took over waiting. Do not wait here again.
- `needs_input`: answer with `steer` when you can decide; ask the user first when you cannot.
- `failed` with `error: rate_limited`: report to the user.
- `failed` with `error: aborted`: the pane is kept for takeover. Run `agy2pi wait <runKey>` only if you still need the result.

## Errors

Exit 1 prints `<code>: <message>`; a failure without a code prints `error: <message>`.

- `invalid_args`: a required flag is missing. Read the usage line.
- `invalid_id`: the id breaks the pattern above. Rename it.
- `duplicate_id`: the id is taken in this directory. Pick another.
- `unknown_id`: no run matches. Run `agy2pi inspect` first.
- `ambiguous_id`: the short id matches several runs. Pass the runKey.
- `max_concurrent`: wait for one run to settle or stop one.
- `not_ready`: the child is still starting. Retry the same command.
- `cancelled`: the run is already stopped. Do not steer it.
- `read_failed`: a `--*-file` path could not be read. Check the path.
- `agy_missing`: antigravity is not installed. Stop and tell the user.
- `not_in_herdr`: this shell is not inside a herdr pane. Stop and tell the user.
