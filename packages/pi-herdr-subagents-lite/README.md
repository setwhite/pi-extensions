# pi-herdr-subagents-lite

Each subagent runs as a separate pi process in its own herdr tab; results arrive later as messages.

English | [简体中文](README.zh-CN.md)

![pi-herdr-subagents-lite: a subagent spawns into its own herdr tab and reports its result asynchronously](https://raw.githubusercontent.com/setwhite/pi-extensions/main/packages/pi-herdr-subagents-lite/assets/cover.png)

## Contents

- [Install](#install)
- [Quick start](#quick-start)
- [Why](#why)
- [Features](#features)
- [Usage](#usage)
- [Configuration](#configuration)
- [Docs](#docs)
- [Development](#development)
- [Credits](#credits)
- [License](#license)

## Install

```bash
pi install npm:pi-herdr-subagents-lite              # npm
pi install /path/to/pi-herdr-subagents-lite         # local checkout
pi -e /path/to/pi-herdr-subagents-lite/src/index.ts # this process only
```

Do not pass `-l`: it writes project settings only, so a child started elsewhere never loads the package.

Requires Node `>= 22.19`, pi and herdr. The package does not pin a pi or herdr version. The parent pi must run inside a herdr pane; otherwise the tool returns `not_in_herdr`.

Upgrade with `pi update --extensions`, remove with `pi remove <source>`.

Check the install with `pi list`:

```text
User packages:
  npm:pi-herdr-subagents-lite
    <agent-dir>/npm/node_modules/pi-herdr-subagents-lite
```

## Quick start

Start pi inside a herdr pane and let the model call the tool:

```json
{"action":"spawn","id":"alpha","objective":"Read README.md and answer with its first heading."}
```

Once the child accepts the prompt, the call returns:

```json
{"id":"alpha","status":"running"}
```

A new herdr tab opens and the child starts working. Do not wait for it in the same turn: a `[subagent alpha] done` message arrives later, with the summary, the absolute path of the full answer.

## Why

- A subagent that runs in the same process blocks the chat and shares the main session's context.
- A background process with no pane cannot be watched, steered or taken over by a human.
- A result that arrives later has to survive a restart, or it is lost while the parent waits for it.

## Features

One `spawn` runs from the main session to the report:

```mermaid
sequenceDiagram
  participant M as Main session
  participant T as subagent tool
  participant C as Child pi in a herdr tab
  participant O as Run files and outbox
  M->>T: spawn(id, objective)
  T->>T: check id and maxConcurrent
  T->>C: create tab, start pi, wait ready, submit prompt
  T-->>M: return id and status running
  C->>O: each non-empty turn writes output-seq.md and result.json
  C->>O: on done, stage the outbox first, then close the pane
  O->>O: settlements inside aggregateWindowMs merge
  O-->>M: busy: inject at next turn_end; idle: sendMessage
```

1. **`spawn` starts a separate pi process.** It checks the id and `maxConcurrent`, creates a herdr tab (and a checkout with `worktree: true`), starts the child pi, waits until it is interactive, submits the objective and returns `{ id, status: "running" }` once the prompt is accepted. It waits for startup and prompt submission, not task completion.
2. **The child reports on disk.** Every turn with a non-empty answer writes one `output-<seq>.md`; `result.json` carries the settlement. The child registers only `request_input`, and depth is capped at one, so it cannot spawn grandchildren. A human can take over the pane at any time.
3. **A silent child is not a hang.** `stallWarnMs` is the native timeout of the `agent.wait` long request: when it fires you get one `stalled` notice with the current status and how long the child has been silent. Each silent window warns once; `steer` resets the clock.
4. **Failures settle with a kind.** A child that hits HTTP 429, a rate limit or a quota, or that aborts its turn settles as `failed` with `errorKind` (`rate_limited`, `aborted` or `error`). The pane stays for takeover and nothing retries on its own; a completed pane closes only after its result is staged in the outbox.
5. **Settlements merge and are delivered once.** Settlements inside `aggregateWindowMs` become one message. After the window closes, the next `turn_end` injects it if the main session is busy; otherwise it goes directly to pi. Each settlement carries the output path plus an inline summary cut at `summaryMaxChars`.
6. **`steer`, `inspect` and `stop` manage a run.** `steer` interrupts the current turn with `esc`, waits for idle, then sends the message. `inspect` lists runs without injecting into context. `stop` is idempotent and closes the pane; `removeWorktree: true` deletes the checkout after the pane closes. `done`, `failed` and a plain `stop` never delete a worktree.

## Usage

Start `pi` in a herdr pane, then let the model call the tool:

```json
{"action":"spawn","id":"alpha","objective":"Read README.md and answer with its first heading."}
```

After prompt submission the call returns `{"id":"alpha","status":"running"}`. Later a `[subagent alpha] done` message arrives. Do not wait for it in the same turn.

```json
{"action":"steer","id":"alpha","message":"Also check the Windows branch."}
{"action":"inspect","id":"alpha"}
{"action":"stop","id":"alpha"}
```

- `steer` on a running child interrupts its current turn with `esc`, waits for idle, then sends the message.
- `inspect` without `id` returns every run in the current session; with `id` it returns that run only. It is the only progress query and injects nothing into context until you ask.
- `stop` is idempotent and closes the pane. `{"action":"stop","id":"alpha","removeWorktree":true}` also deletes the worktree once the pane is closed, and reports `worktreeCleanup` as `removed`, `kept`, `failed` or `not_applicable`. The default is `false`: `done`, `failed` and a plain `stop` never delete a worktree, so unmerged work is never lost.

The `agy2pi` CLI drives the same kind of child from Antigravity CLI and reuses this package's core; see [agy2pi](../agy2pi/README.md). The two keep separate state and each manages only the subagents it spawned.

### Tools

One tool, named `subagent` by default (`toolName` renames it). Every call takes `action` plus the fields for that action.

| Field | Type | Actions | Required | Meaning |
|---|---|---|---|---|
| `action` | string | all | yes | `spawn`, `steer`, `inspect` or `stop`. |
| `id` | string | all | spawn, steer, stop | `^[a-z][a-z0-9_-]{0,31}$`, unique per parent session. It is also the herdr agent name and the run directory name. Omit it for `inspect` to list every run in this session. |
| `objective` | string | spawn | yes | The task text. |
| `context` | string | spawn | no | Optional background, appended as a `# Context` section. |
| `cwd` | string | spawn | no | Optional working directory. `~` expands. |
| `worktree` | boolean | spawn | no | `true` creates a worktree and runs there. Default `false`. |
| `tools` | string[] | spawn | no | Replaces the child's default tool set; keep `codemode` if the task needs it. |
| `skills` | string[] | spawn | no | Extra skill paths. |
| `model` | string | spawn | no | Passed straight to the child's `pi` argv. |
| `thinking` | string | spawn | no | Passed straight to the child's `pi` argv. |
| `message` | string | steer | yes | Text sent after interrupting the running turn. |
| `removeWorktree` | boolean | stop | no | `true` deletes the worktree after the pane closes. Default `false`. |

Error codes: `invalid_id`, `duplicate_id`, `unknown_id`, `max_concurrent`, `not_ready`, `cancelled`, `spawn_failed`, `steer_failed`, `not_in_herdr`.

It talks to herdr's local socket, not CLI subprocesses. For startup readiness it checks `agent.get` every 100ms until `interactive_ready`, capped at 30s. There is zero UI rendering and zero per-turn context injection, so the main session's prefix cache stays intact.

### Recovery

Reloading or resuming a parent session replays its pending notifications, not its runs. Messages marked `historical` are for reference only. A previous `needs_input` is not a live question. Do not use `steer` or `stop` on the old id: it may now refer to a different run.

Use `inspect` for current runs. If work is unfinished, check any remaining pane, output and worktree before starting a new run. Results not yet staged in the outbox are not recovered automatically.

### Files

- `<agent-dir>/pi-herdr-subagents-lite/runs/<runKey>/` holds `result.json`, `questions.json` and one `output-<seq>.md` per turn with a non-empty answer. `seq` is that turn's `result.json` sequence, so a later `steer` never overwrites an earlier answer. An empty turn writes no file.
- Undelivered settlements sit in `<agent-dir>/pi-herdr-subagents-lite/outbox.json.d/`. The old `outbox.json` is still readable.
- The child session lives at `<agent-dir>/pi-herdr-subagents-lite/sessions/<runKey>/session.jsonl`, apart from the run files. A path handed to the parent agent never leads to the transcript.
- `runKey` is generated per spawn (`<ms timestamp>-<8 base36 chars>-<id>`). The same id in another parent session or a parallel spawn gets its own directories, so an old `result.json` never reaches a new run.
- The first subagent tool call inside herdr prunes expired directories in both trees according to `runRetentionMs`.

## Configuration

One global file: `<agent-dir>/pi-herdr-subagents-lite/config.json`. `<agent-dir>` defaults to `~/.pi/agent` and follows `PI_CODING_AGENT_DIR`. There is no project config. A missing file means all defaults.

```jsonc
{
  // Default true. false = no subagent tool.
  "enabled": true,
  // Default "subagent". Must match ^[a-z][a-z0-9_]{0,31}$.
  "toolName": "subagent",
  // Default ["ask"]. Comma-joined into --exclude-tools; [] sends no flag. Patterns like "mcp__*" work.
  "excludeTools": ["ask"],
  // Default 16, range 1..64. At the limit spawn and steer return max_concurrent.
  "maxConcurrent": 16,
  // Default 2000, range 200..100000 characters. Longer answers are cut in the settlement; the full text stays in output-<seq>.md.
  "summaryMaxChars": 2000,
  // Default 500, range 0..10000 ms. 0 = deliver each result at once.
  "aggregateWindowMs": 500,
  // Default 3000, range 100..60000 ms. No idle after esc within this window = close the pane and reopen it.
  "interruptGraceMs": 3000,
  // Default 900000, range 0..86400000 ms. 0 = off. Soft window for a running child that has produced no new turn: one "stalled" notice, no pane kill.
  "stallWarnMs": 900000,
  // Default ["quit", "reload"]. Values: new, resume, fork, quit, reload.
  "closeChildrenOn": ["quit", "reload"],
  // Default 2592000000 (30 days), range 0..31536000000 ms. 0 = never prune.
  "runRetentionMs": 2592000000,
  // Default {}. Per-tool prompt overrides, keyed by tool id. "" clears a text, [] clears the rules. The values below are the built-in text, so keeping them changes nothing.
  "guidance": {
    // Fixed tool id, not the configured toolName.
    "subagent": {
      "description": "Run subagents in isolated contexts. Results arrive as messages.",
      "promptSnippet": "",
      "promptGuidelines": [
        "tool-name: Delegate context-heavy exploration, long-running tasks, and independent work that can run in parallel. Keep small, focused checks local.",
        "tool-name: After spawn, do not wait or poll.",
        "tool-name: On needs_input, reply with steer only for live questions. Ask the user first if it is their decision."
      ],
      "spawnNote": "Do not repeat the delegated work. Do other work or end the turn."
    },
    "request_input": {
      "description": "Send questions to the parent agent. Answers arrive as messages.",
      "promptSnippet": "",
      "promptGuidelines": [
        "tool-name: Ask independent questions together. Do not ask in prose."
      ]
    }
  }
}
```

Strict JSON, read once at load. An unknown key, a wrong type or an out-of-range number stops the extension at load with one message naming every problem.

Run `/reload` or restart pi after editing the config.

`guidance` overrides the tool descriptions, snippets, guidelines, and `subagent.spawnNote`, not parameter descriptions or result messages. Omitted fields keep the default. `""` clears a text field, `[]` clears the rules, and `tool-name` inside a default guideline is replaced by the configured tool name. Keys are the fixed ids `subagent` and `request_input`; renaming the tool does not rename them.

`closeChildrenOn` lists the shutdown reasons that close child panes. When the parent session ends with a listed reason (`new`, `resume`, `fork`, `quit`, `reload`), its child panes close. Any other reason leaves the panes running and only stops delivery and watching. Default `["quit", "reload"]`.

## Docs

| Document | Content |
|---|---|
| [ARCHITECTURE](docs/ARCHITECTURE.md) | Module boundaries, dependency direction, invariants and test points |
| [GLOSSARY](docs/GLOSSARY.md) | The only source for terms |
| [Modules](docs/modules/) | What code cannot tell |
| [Decisions](docs/decisions/) | One file per decision |
| [Spec 0001](docs/specs/0001-v1-contract.md) | The v1 contract, kept for history and deprecated |
| [Spec 0002](docs/specs/0002_v2_architecture_spec.md) | The current v2 contract |
| [Spec 0003](docs/specs/0003-agy2pi-cli.md) | The agy2pi CLI and AGY skill contract |
| [Spec 0004](docs/specs/0004-model-facing-prompts.md) | The model-facing prompt text on both sides |
| [Research](docs/research/) | Measurements of herdr and pi |
| [CHANGELOG.md](CHANGELOG.md) | Release notes |

## Development

```bash
pnpm check     # lint + import graph + tsc + unit tests
pnpm test:e2e  # real machine: isolated herdr session + temp agent dir; needs herdr, pi and auth.json
```

`test:e2e` stays out of `pnpm check`. The whole suite is skipped when `herdr`, `pi` or `~/.pi/agent/auth.json` is missing; `PI_E2E_KEEP=1` keeps the temp directory and `PI_E2E_MODEL` overrides the child model.

## Credits

| Project | Borrowed |
|---|---|
| [earendil-works/pi](https://github.com/earendil-works/pi) | Extension API, package layout, official examples |
| [fyang93/pi-herdr-subagents](https://github.com/fyang93/pi-herdr-subagents) | Integration tests on an isolated herdr session |
| [modem-dev/pi-herdr-subagents](https://github.com/modem-dev/pi-herdr-subagents) | herdr launch and lifecycle |
| [purboo/pi-durable-subagents](https://github.com/purboo/pi-durable-subagents) | Async delivery, idempotency, report-once results |

## License

MIT, see [LICENSE](LICENSE).
