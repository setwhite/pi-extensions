# pi-codex-reset-lite

Shows announced and completed Codex usage resets in the footer while a Codex model is active.

English | [简体中文](README.zh-CN.md)

<!-- generated:docs -->
[Install](#install) · [Usage](#usage) · [Data and privacy](#data-and-privacy) · [Troubleshooting](#troubleshooting) · [Docs](#docs) · [Development](#development)

Source: [src/index.ts](src/index.ts) · [Tests](test/) · `pnpm -C packages/pi-codex-reset-lite check`
<!-- /generated:docs -->

## Install

```bash
pi install npm:pi-codex-reset-lite                  # npm
pi install ./packages/pi-codex-reset-lite           # local checkout
pi -e ./packages/pi-codex-reset-lite/src/index.ts   # this process only
```

Requires Node `>= 22.19` and Pi 1.12+. The package has no runtime dependencies or settings.

## Usage

Select an `openai-codex` model. The footer shows the most relevant reset news in your local time zone:

```text
reset possible 1/11 01:00–15:30 · card use by 1/20 08:00
```

Switch to another provider and the text disappears. Checks stop too.

`reset` restores usage directly. `card` is a banked reset that you redeem yourself. It appears only when there is current news.

| Command | Action |
| --- | --- |
| `/codex-reset` | Check now and show details, the original post and its link. Works with any model. |

| Status | Meaning |
| --- | --- |
| `possible` | The time is approximate or estimated. `/codex-reset` says when AIHOT estimated it. |
| `planned`, `by` | The post gives a time, or a deadline. |
| `announced` | Announced without a time. |
| `not confirmed` | The announced time passed today without confirmation. |
| `in progress`, `started`, `mostly done` | Rollout news. `in progress` does not prove that the reset started. |
| `partial`, `done` | Today's result: some accounts confirmed, or the source confirmed completion. |
| `canceled` | The announcement was withdrawn today. |
| `pending` | There is an update without a clear result. |
| `use by` | Published deadline for redeeming a card. It does not mean that your account has one. |
| `last` | No current news. This is the most recent known reset. |

This is public news, not your account. It cannot tell whether your own usage was reset. For that, use a quota extension such as `@narumitw/pi-usage`; both can run together.

## Data and privacy

- Data comes from [AIHOT](https://aihot.news/codex-reset), a third-party service. Reset posts are public, but times and classifications can be wrong.
- Requests are anonymous GETs to `aihot.news`. The extension does not read or send Pi credentials, prompts or account data.
- While a Codex model is active, it checks for a new revision every 10 minutes and downloads news only when it changed. All Pi processes share `<agent-dir>/pi-codex-reset-lite/cache.json`. You can delete this file at any time.
- The model never sees this news. The extension adds no tools or context.
- [AIHOT's terms](https://aihot.news/terms) allow free personal, non-commercial and internal use. Commercial products need written permission. The MIT license covers this code, not AIHOT data.

## Troubleshooting

- **Nothing in the footer:** check that the provider is `openai-codex`. The same model through another provider does not count. Print and JSON modes have no footer.
- **`reset unavailable`:** the last check failed and there is no news from the past six hours. Run `/codex-reset` for the reason. Network errors retry after one minute, server errors after ten or later if the server asks.
- **`reset no news`:** the source responded but listed no relevant event.

## Docs

| Document | Content |
|---|---|
| [ARCHITECTURE](docs/ARCHITECTURE.md) | Modules, invariants and trade-offs (Chinese) |
| [CHANGELOG](CHANGELOG.md) | Release notes (Chinese) |

## Development

See the [repository README](../../README.md#development) for commands.

## License

MIT. See [LICENSE](LICENSE).
