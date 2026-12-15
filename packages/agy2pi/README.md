# agy2pi

A standalone CLI that hands Antigravity CLI tasks to pi subagents in herdr panes.

English | [简体中文](README.zh-CN.md)

It is not a pi extension: it registers nothing in a pi session, and the host never loads it.

```text
$ agy2pi
invalid_args: usage: agy2pi <spawn|steer|wait|inspect|stop|install-plugin> [options]
  spawn --id <id> (--objective <text> | --objective-file <path> | --objective-stdin) [--no-wait]
  steer <target> (--message <text> | --message-file <path> | --message-stdin) [--no-wait]
  wait <target>
  inspect [target] [--all] [--history]
  stop <target> [--remove-worktree]
  install-plugin [--workspace]
```

## Contents

- [Install](#install)
- [Quick start](#quick-start)
- [Why](#why)
- [Features](#features)
- [Usage](#usage)
- [Configuration](#configuration)
- [Docs](#docs)
- [Development](#development)
- [License](#license)

## Install

```bash
npm i -g agy2pi
agy2pi install-plugin
```

`install-plugin` runs `agy plugin install <package>/plugins/agy2pi-subagents` and prints the scope and the source path.

For one project only, add `--workspace`: the plugin is copied to `<cwd>/.agents/plugins/agy2pi-subagents`, where AGY discovers it. Repeating the command is idempotent.

```bash
agy2pi install-plugin --workspace
```

To let AGY read the plugin from the repository instead of a local copy:

```bash
agy plugin install https://github.com/setwhite/pi-extensions/tree/main/packages/agy2pi
```

`pnpm add -g agy2pi` works too.

Requirements:

- Node `>= 22.19`.
- herdr installed and running.
- Local pi has `pi-herdr-subagents-lite` installed together with herdr's pi integration. The child `pi` process loads that package to write its settlement.
- `agy` on `PATH`, for `install-plugin` only.
- The dispatching terminal inside a herdr pane, so `HERDR_SOCKET_PATH` is set. `inspect` and `install-plugin` never need herdr, and `wait` on a run that already reached a final state reads the disk only.

Check the install with `agy2pi inspect`. On a fresh state it prints:

```text
(no runs)
```

Upgrade with `npm i -g agy2pi@latest`. Remove the CLI with `npm rm -g agy2pi`, and drop the plugin with `agy plugin uninstall agy2pi-subagents`. A workspace install is removed by deleting `<cwd>/.agents/plugins/agy2pi-subagents`.

## Quick start

Inside a herdr pane, with `pi-herdr-subagents-lite` in the local pi:

```bash
agy2pi spawn --id alpha --objective "Read README.md and answer with its first heading."
```

A new herdr pane opens, a child `pi` process starts there, and the command blocks until the first turn settles:

```text
[subagent alpha] done
runKey: 1796463455247-r1msspcy-alpha
full text: <agent-dir>/pi-herdr-subagents-lite/runs/1796463455247-r1msspcy-alpha/output-2.md
```

Read the status line, not the exit code: a child that settled as `done`, `needs_input` or `failed` all exit 0.

Add `--no-wait` to return at once, then collect the run later with `agy2pi wait alpha`.

## Why

- AGY has no way to hand a long task to a pi agent that keeps its own context.
- A child hidden behind a blocked request cannot be watched, steered or taken over by a human.
- A result that only lives in the parent process dies with it; the settlement has to sit on disk and be readable by the next process.

## Features

One `spawn` runs from the AGY dispatch to the printed settlement:

```mermaid
sequenceDiagram
  participant A as AGY or shell
  participant L as agy2pi CLI
  participant C as Child pi in a herdr pane
  participant D as Runs dir
  A->>L: spawn --id alpha --objective ...
  L->>L: validate args, id, slots
  L->>C: open pane, start pi, deliver objective
  L-->>A: --no-wait: running + runKey
  C->>D: result.json, questions.json, output-seq.md
  L->>D: watch result.json (spawn / wait)
  Note over L: silent long enough → print stalled, keep waiting
  D-->>L: next seq settles
  L-->>A: settlement block, exit 0
  Note over L,D: another agy2pi bumps generation → older waiter prints superseded
```

1. **`spawn` opens a pane and starts a child `pi`.** The CLI is an ordinary Node program, bundled with esbuild; it reuses the herdr core of [pi-herdr-subagents-lite](../pi-herdr-subagents-lite) as a library, needs no `pi install` and registers no tool. It validates the arguments, id and slots, opens a herdr pane, starts a separate `pi` process and delivers the objective.
2. **The child runs on its own.** The child pi process writes `result.json`, `questions.json` and `output-<seq>.md`; both sides read those files, and neither side needs the other's process alive. `--worktree` gives each child its own checkout.
3. **The CLI waits or returns at once.** Without `--no-wait`, `spawn` blocks until the first turn settles and prints the settlement block: status line, `runKey`, summary and `full text:` path. With `--no-wait` it prints `running` and the runKey. `wait` collects a run later; a run already in a final state reads the disk only.
4. **Long text avoids argv.** The task uses `--objective`, `--objective-file` or `--objective-stdin`; background uses `--context-file`; follow-ups use `--message-file` or `--message-stdin`.
5. **A second CLI takes over through `run.json`.** `run.json` is CLI-only cross-process state: a restarted or fresh CLI bumps `generation` to take an existing CLI run over, and the older waiter prints `superseded` and exits 0. The pi extension never writes `run.json`, so it cannot take a CLI run over.
6. **`steer`, `inspect` and `stop` manage the run.** `steer` interrupts the current turn, then delivers the new message; `inspect` shows one run or the current directory's runs; `stop` cancels and closes the pane, and `--remove-worktree` deletes the checkout. Read the status line, not the exit code: `done`, `needs_input`, `failed` and takeover all exit 0.

The plugin has three parts:

| Part | Job |
|---|---|
| Rule `rules/AGENTS.md` | Discipline: when to dispatch, and to stay out of the way afterwards |
| Skill `skills/agy2pi/SKILL.md` | Reference: how to call the CLI |
| CLI `agy2pi` | Bridge: opens the pane, starts the child, waits for settlement |

## Usage

```bash
agy2pi spawn --id <id> (--objective <text> | --objective-file <path> | --objective-stdin) \
  [--context <text> | --context-file <path>] [--cwd <dir>] [--worktree] \
  [--tools a,b] [--skills a,b] [--model <m>] [--thinking <t>] [--no-wait]
agy2pi steer <runKey|id> (--message <text> | --message-file <path> | --message-stdin) [--no-wait]
agy2pi wait <runKey|id>
agy2pi inspect [runKey|id] [--history] [--all]
agy2pi stop <runKey|id> [--remove-worktree]
agy2pi install-plugin [--workspace]
```

| Command | What it does |
|---|---|
| `spawn` | Opens a pane, starts the child, delivers the objective. Blocks until the child settles unless `--no-wait`. |
| `steer` | Interrupts the current turn, then delivers the new message. |
| `wait` | Waits for an existing run to settle. A run in a final state needs the disk only. |
| `inspect` | Shows one run, or the runs of the current directory when no target is given. |
| `stop` | Cancels, closes the pane, and with `--remove-worktree` deletes the checkout. |
| `install-plugin` | Copies the plugin into AGY: global by default, `--workspace` for the current project. |

Notes:

- There is no `--help` or `--version`. No arguments, `--help` and `--version` all print the usage block to stderr and exit 1.
- `<runKey|id>` takes either form. A runKey hits one directory exactly; a short id is resolved in the current directory first, then across all runs. Several matches end in `ambiguous_id`, so pass the runKey.
- `inspect` without a target lists the current directory's live runs plus any run whose worktree is still on disk. `--history` adds final runs, newest first, capped at 20, with `(showing <n> of <total>)` when cut off. `--all` covers every directory and stacks with `--history`.
- `inspect` appends `(pane gone)` when a run is still live on disk but its pane is gone: a kill the CLI never saw. `wait` records such a run as `failed`; `stop` closes it.
- `--remove-worktree` is the only thing that deletes a checkout. Keep it until you merge or discard the work.
- `spawn --no-wait` and `steer --no-wait` print `[subagent <id>] running` and the runKey, then exit 0. When a steered run settles before the delivery lands, the settlement block is printed instead.

### Output

`spawn`, `steer` and `wait` print one settlement block on stdout:

```text
[subagent alpha] done
runKey: 1796463455247-r1msspcy-alpha
full text: <agent-dir>/pi-herdr-subagents-lite/runs/1796463455247-r1msspcy-alpha/output-2.md
```

The status line is one of `starting`, `running`, `interrupting`, `needs_input`, `done`, `failed`, `cancelled`. Below it come `runKey:`, then whichever fields exist: `error: <kind>`, with a parenthetical hint for `rate_limited` and `aborted`; the inline summary; one `? <question>` line per pending question, `worktree: <path>`, `full text: <path>`, and `(summary truncated; read the full text only if needed)`.

Two single lines can replace the settlement while the CLI blocks:

```text
[subagent alpha] running (stalled, runKey: 1796463455247-r1msspcy-alpha, silent 900s; pane still open)
[subagent alpha] superseded (runKey: 1796463455247-r1msspcy-alpha)
```

- `stalled` is a warning, not a failure. The pane keeps running, the run state does not change, the wait re-arms, and the CLI keeps blocking. Do not respawn.
- `superseded` means another `agy2pi` process took the run over. Nothing is left to wait for; ignore the run or `inspect` it again.

`stop` prints `[subagent <id>] cancelled`, the runKey, and `worktreeCleanup:` set to `removed`, `kept`, `failed` or `not_applicable`.

Exit codes:

- `0`: the command ended normally. A child that settled as `done`, `needs_input` or `failed`, and a takeover, all exit 0. Read the status line, not the exit code.
- `1`: call-level error, one line on stderr.
- `130` and `143`: Ctrl-C and SIGTERM. The CLI drops only its own connection, so the child pane keeps running and `run.json` stays as it was.

### Errors

One stderr line, `<code>: <message>`, with exit code 1.

| Code | When |
|---|---|
| `invalid_args` | Unknown flag, missing required flag, two text sources at once, wrong positional count |
| `invalid_id` | `--id` breaks `^[a-z][a-z0-9_-]{0,31}$` |
| `duplicate_id` | The same id is still live in the same directory |
| `unknown_id` | No run matches the target |
| `ambiguous_id` | Several runs match the short id; pass the runKey |
| `max_concurrent` | `maxConcurrent` runs are already active; wait or stop one |
| `not_ready` | `steer` hit a run that is still `starting` |
| `cancelled` | `steer` hit a stopped run; spawn a new one |
| `not_in_herdr` | `HERDR_SOCKET_PATH` is unset; run the command inside a herdr pane |
| `read_failed` `write_failed` | A file could not be read or written; the path follows the code |
| `agy_missing` | `agy` is not on `PATH` |
| `install_failed` | `agy plugin install` exited non-zero; agy's own message follows |

### Files

`<agent-dir>` is `PI_CODING_AGENT_DIR`, or `~/.pi/agent` when it is unset. Everything the CLI and the extension share sits in `<agent-dir>/pi-herdr-subagents-lite/`.

| Path | Written by | Content |
|---|---|---|
| `runs/<runKey>/run.json` | `agy2pi` | Cross-process state: status, pane, generation. `inspect` and `wait` read it to hand a run over |
| `runs/<runKey>/result.json` | child pi | The settlement of each turn, with `seq` |
| `runs/<runKey>/output-<seq>.md` | child pi | The full text of that turn |
| `runs/<runKey>/questions.json` | child pi | The child's pending questions |
| `sessions/<runKey>/session.jsonl` | child pi | The child transcript, never handed to the parent model |
| `config.json` | you | Shared with the extension |

`runKey` is generated per spawn as `<ms timestamp>-<8 base36 chars>-<id>`, so the same id in another directory or in a parallel spawn gets its own directories.

## Configuration

`agy2pi` has no config file of its own. It reads `<agent-dir>/pi-herdr-subagents-lite/config.json`, the same file as the extension, and honours `maxConcurrent`, `excludeTools`, `summaryMaxChars`, `interruptGraceMs`, `stallWarnMs` and `runRetentionMs`. The other keys belong to the extension. A missing file means all defaults. See [Configuration](../pi-herdr-subagents-lite/README.md#configuration).

Every invocation reads the file once at startup, so no reload is involved: the next command picks up the edit.

## Docs

| Document | Content |
|---|---|
| [ARCHITECTURE.md](docs/ARCHITECTURE.md) | Modules, dependency direction, invariants and module exports |
| [GLOSSARY.md](docs/GLOSSARY.md) | One name per concept |
| [modules/cli.md](docs/modules/cli.md) | What code cannot tell |
| [Spec 0003](../pi-herdr-subagents-lite/docs/specs/0003-agy2pi-cli.md) | The CLI contract |
| [Rule](plugins/agy2pi-subagents/rules/AGENTS.md) | What AGY is told about dispatching |
| [Skill](plugins/agy2pi-subagents/skills/agy2pi/SKILL.md) | The command reference AGY reads |

The herdr core is not documented here. It lives in [pi-herdr-subagents-lite](../pi-herdr-subagents-lite/README.md): architecture, glossary, modules, decisions, specs and research.

## Development

```bash
pnpm -C packages/agy2pi check
```

Four checks in order: lint, import graph, typecheck, tests.

Install the working copy globally:

```bash
pnpm install
pnpm add -g ./packages/agy2pi
```

`pnpm link --global` is gone in pnpm 12, so a local global install goes through `pnpm add -g <path>`. Sources run as TypeScript and never need a build; only `prepack` writes `dist/`. To keep the global environment clean, call the entry directly:

```bash
node packages/agy2pi/src/bin.ts inspect
```

When you change the plugin itself, point `~/.gemini/config/plugins.json` at the repository instead of copying it on every run.

## License

MIT, see [LICENSE](LICENSE).
