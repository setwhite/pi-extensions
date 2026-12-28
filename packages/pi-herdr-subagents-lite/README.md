# pi-herdr-subagents-lite

Each subagent runs as a separate pi process in its own herdr tab; results arrive later as messages.

English | [简体中文](README.zh-CN.md)

<!-- generated:docs -->
[Install](#install) · [Quick start](#quick-start) · [Usage](#usage) · [Files and boundaries](#files-and-boundaries) · [Recovery and troubleshooting](#recovery-and-troubleshooting) · [Configuration](#configuration) · [Docs](#docs) · [Development](#development)

Source: [src/index.ts](src/index.ts) · [Tests](test/) · [E2E](test/e2e/) · `pnpm -C packages/pi-herdr-subagents-lite check`
<!-- /generated:docs -->

![pi-herdr-subagents-lite: a subagent spawns into its own herdr tab and reports its result asynchronously](https://raw.githubusercontent.com/setwhite/pi-extensions/main/packages/pi-herdr-subagents-lite/assets/cover.png)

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

`spawn` creates a herdr tab (and a checkout with `worktree: true`), starts the child pi, waits for it to be interactive, submits the objective and returns:

```json
{"id":"alpha","status":"running"}
```

A new herdr tab opens and the child starts working. Do not wait for it in the same turn: a `[subagent alpha] done` message arrives later, with the summary and the absolute path of the full answer.

A question from the child arrives as `needs_input`; answer it with `steer`.

## Usage

```json
{"action":"steer","id":"alpha","message":"Also check the Windows branch."}
{"action":"inspect","id":"alpha"}
{"action":"stop","id":"alpha"}
```

- `steer` without `after` changes direction now. On a running child it interrupts the current turn with `esc`, waits for idle, then sends the message. If the child does not become idle within `interruptGraceMs`, it closes the pane and reopens it on the same session. It never sends blind input when agent status is unknown or the old pane cannot be closed. For a queued subagent the message joins the task it is about to get.
- `inspect` without `id` lists every subagent in the session; with `id` it returns that one only: status, what it waits for, how long it has run, what it said last, and its own subagents.
- `stop` is idempotent and closes the pane, along with any subagents it started. Queued work that waits for it is cancelled too and listed in `alsoCancelled`. A failed close keeps the handle and retries on the next `stop`. `{"action":"stop","id":"alpha","removeWorktree":true}` removes the worktree, then closes the pane, and reports `worktreeCleanup` as `removed`, `kept`, `failed` or `not_applicable`. The default is `false`: `done`, `failed` and a plain `stop` never delete a worktree, so unmerged work is never lost.

The status bar shows how many are running, queued or waiting for an answer. `/subagents` lists them all, including those that have no tab yet.

### Link subagents

`after` makes a subagent wait until others are done. It starts with their results in hand; they do not pass through the main session:

```json
{"action":"spawn","id":"api","objective":"Find every caller of the old API."}
{"action":"spawn","id":"docs","objective":"Find every page that documents the old API."}
{"action":"spawn","id":"plan","after":["api","docs"],"objective":"Write a migration plan from both reports."}
```

The main session only hears from `plan`, with paths to both upstream answers. If an upstream subagent fails or asks a question, the main session is told and the rest keeps waiting: `steer` the upstream one to finish, or `stop` it to cancel what depends on it.

The same field covers the common shapes:

| Shape | How |
|---|---|
| Parallel | `spawn` each one without `after` |
| Pipeline | each step `after` the previous one |
| Fan-in | the last one `after` all the others |
| Review, then rework | `spawn` a reviewer with `after: ["writer"]`, then `steer` `writer` with `after: ["reviewer"]` |
| Continue in the same checkout | `cwd: "@writer"` uses the directory or worktree of `writer` |
| Hierarchy | `subagents: 3` lets this subagent run its own |

`steer` with `after` adds a turn and does not interrupt the current one. It continues the same session, so the subagent remembers its earlier work.

By default a subagent cannot spawn. `subagents: N` lets it run up to N at a time. Those N are reserved from `maxConcurrent`, so the whole tree stays under the limit. It counts as done only when its own subagents are done.

The `agy2pi` CLI drives the same kind of child from Antigravity CLI and reuses this package core; see [agy2pi](../agy2pi/README.md). The two keep separate state and each manages only the subagents it spawned.

### Tools

One tool, named `subagent` by default (`toolName` renames it). Every call takes `action` plus the fields for that action.

| Field | Type | Actions | Required | Meaning |
|---|---|---|---|---|
| `action` | string | all | yes | `spawn`, `steer`, `inspect` or `stop`. |
| `id` | string | all | spawn, steer, stop | `^[a-z][a-z0-9_-]{0,31}$`, unique per parent session. It is the herdr agent name; omit it for `inspect` to list every run in this session. |
| `objective` | string | spawn | yes | The task text. |
| `after` | string[] | spawn, steer | no | Ids of existing subagents to wait for. Starts when all are done and receives their results directly. |
| `subagents` | integer | spawn | no | Lets it run up to this many subagents of its own. Without it, it cannot spawn. |
| `context` | string | spawn | no | Optional background, appended as a `# Context` section. |
| `cwd` | string | spawn | no | Optional working directory; default is the parent pi session directory. `~` expands; `@id` uses that subagent's directory or worktree. |
| `worktree` | boolean | spawn | no | `true` creates a worktree and runs there. Default `false`. |
| `tools` | string[] | spawn | no | Replaces the child default tool set; keep `codemode` if the task needs it. |
| `skills` | string[] | spawn | no | Extra skill paths. |
| `model` | string | spawn | no | Passed straight to the child `pi` argv. |
| `thinking` | string | spawn | no | Passed straight to the child `pi` argv. |
| `message` | string | steer | yes | Text sent after interrupting the running turn. |
| `removeWorktree` | boolean | stop | no | `true` removes the worktree, then closes the pane. Default `false`. |

Error codes: `invalid_id`, `duplicate_id`, `unknown_id`, `invalid_params`, `worktree_in_use`, `not_ready`, `cancelled`, `spawn_failed`, `submission_unconfirmed`, `steer_failed`, `not_in_herdr`.

It talks to the herdr local socket, not CLI subprocesses. Startup readiness checks `agent.get` every 100ms until `interactive_ready`, capped at 30s. There is no per-turn context snapshot; only settlements are injected, so the main session prefix cache stays intact.

In a codemode script the tool returns an object instead of text, so fields such as `status` and `runs` can be read directly.

## Files and boundaries

- `<agent-dir>/pi-herdr-subagents-lite/runs/<runKey>/` holds `result.json`, `questions.json` and one `output-<seq>.md` per turn with a non-empty answer. `seq` matches that turn in `result.json`, so a later `steer` never overwrites an earlier answer. An empty turn writes no output file.
- The subagents of a session and who waits for whom are recorded in `<agent-dir>/pi-herdr-subagents-lite/fleets/<session id>/`. A subagent that may spawn keeps its own record in its run directory.
- Undelivered settlements live in `<agent-dir>/pi-herdr-subagents-lite/outbox.json.d/`. The old `outbox.json` is still readable.
- The child session lives at `<agent-dir>/pi-herdr-subagents-lite/sessions/<runKey>/session.jsonl`, apart from the run files. A path handed to the parent agent never leads to the transcript.
- `runKey` is generated per spawn (`<ms timestamp>-<8 base36 chars>-<id>`). The same id in another parent session or a parallel spawn gets its own directories, so an old `result.json` never reaches a new run.
- The first subagent tool call inside herdr prunes expired directories in these three trees according to `runRetentionMs`.

Safety boundaries:

- Model-facing results only include `id`, status, `cwd`, worktree path, summary/questions and the full-text output path. `sessionFile`, `runDir`, `paneId` and `workspaceId` stay internal; error text replaces local paths with `<path>` and pane ids with `<pane>`. This is not a sandbox: the parent can still read disk or call herdr.
- A child only gets `request_input`, unless `subagents` lets it spawn. Default `excludeTools` removes `ask`. A human can take over the pane at any time.
- Full answer text stays in `output-<seq>.md`; messages carry a summary cut at `summaryMaxChars`. Worktree deletion is explicit only, so unmerged changes survive `done`, `failed` and a plain `stop`.

## Recovery and troubleshooting

- `submission_unconfirmed` means the prompt may have arrived without an acknowledgment. The pane and worktree are kept under observation. Check `inspect` before retrying.
- After `/reload`, or when you reopen the session after pi crashed, running subagents and queued work are picked up again. Quitting pi closes the panes but keeps the sessions: resume the parent session and `steer` the unfinished one. It continues where it was, and work that waits for it still does.
- If the same session is opened in a second pi, the later one manages the subagents. The earlier one says so and stops.
- Messages marked `historical` come from a run this session no longer manages. They are for reference only; do not `steer` or `stop` that id.
- A child pane or agent that disappears mid-run settles as `failed` with the herdr error, such as `agent_not_found` or `agent_not_running`. Worktrees are kept. The stale pane handle is discarded, so a later `steer` reopens the pane on the same session; start a new run if you do not want to continue.
- A `stalled` notice is not a failure: it reports the current status and silence window, leaves state unchanged, and warns once per window. Use `inspect`, `steer` or `stop` as needed.
- HTTP 429, rate limits, quota errors or aborted turns settle as `failed` with `errorKind` (`rate_limited`, `aborted` or `error`). Nothing retries automatically or switches models; the pane stays for takeover.
- If herdr reports `blocked` (approval or dialog in the child pane), the run becomes `needs_input` and asks you to answer in the pane, then `steer` again. No keys are sent blindly.
- `not_in_herdr` means the parent pi is not running in a herdr pane. Start it there; there is no fallback.
- Invalid configuration stops extension load with one message naming every problem field; fix the file and run `/reload` or restart pi.
- A corrupt or malformed `result.json` settles the run as `failed` immediately and releases its concurrency slot.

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
  // Default 16, range 1..64. Work above the limit is queued and starts in order.
  "maxConcurrent": 16,
  // Default 2000, range 200..100000 characters. Longer answers are cut in the settlement; the full text stays in output-<seq>.md.
  "summaryMaxChars": 2000,
  // Default 500, range 0..10000 ms. 0 = deliver each result at once.
  "aggregateWindowMs": 500,
  // Default 3000, range 100..60000 ms. No idle after esc within this window = close the pane and reopen it.
  "interruptGraceMs": 3000,
  // Default 900000, range 0..86400000 ms. 0 = off. Soft window for a running child that has produced no new turn: one "stalled" notice, no pane kill.
  "stallWarnMs": 900000,
  // Default ["quit"]. Values: new, resume, fork, quit, reload. Panes left open are picked up again when the session reopens.
  "closeChildrenOn": ["quit"],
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
        "tool-name: When one subagent needs another's result, spawn both now and link them with after. You hear from the last one, plus any failure or question.",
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

Strict JSON, read once at load. An unknown key, a wrong type or an out-of-range number stops the extension at load with one message naming every problem. Run `/reload` or restart pi after editing the config.

`guidance` overrides the tool descriptions, snippets, guidelines and `subagent.spawnNote`, not parameter descriptions or result messages. Omitted fields keep the default. `""` clears a text field, `[]` clears the rules, and `tool-name` inside a default guideline is replaced by the configured tool name. Keys are the fixed ids `subagent` and `request_input`; renaming the tool does not rename them.

`closeChildrenOn` lists the shutdown reasons that close child panes. When the parent session ends with a listed reason (`new`, `resume`, `fork`, `quit`, `reload`), its child panes close. Any other reason leaves panes running; they are picked up when the session reopens. Default `["quit"]`.

## Docs

| Document | Content |
|---|---|
| [ARCHITECTURE](docs/ARCHITECTURE.md) | Module boundaries, data flow, invariants and safety constraints |
| [CHANGELOG.md](CHANGELOG.md) | Release notes |

## Development

Test commands and prerequisites are maintained in the [repository README](../../README.md#development).

## Credits

| Project | Borrowed |
|---|---|
| [earendil-works/pi](https://github.com/earendil-works/pi) | Extension API, package layout, official examples |
| [fyang93/pi-herdr-subagents](https://github.com/fyang93/pi-herdr-subagents) | Integration tests on an isolated herdr session |
| [modem-dev/pi-herdr-subagents](https://github.com/modem-dev/pi-herdr-subagents) | herdr launch and lifecycle |
| [purboo/pi-durable-subagents](https://github.com/purboo/pi-durable-subagents) | Async delivery, idempotency, report-once results |

## License

MIT, see [LICENSE](LICENSE).
