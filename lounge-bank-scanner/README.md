# @discord-aibot/lounge-bank-scanner

Unverified scaffold — written without seeing the actual repos. Validate every
`TODO(verify)` against real code in Claude Code before merging.

## What it does
- `BankStore` holds a rolling message buffer per channel ("lounge") across all
  connected guilds.
- `scanAllBanks()` slices each bank into overlapping time windows and scores
  each window: message volume, reaction/reply engagement, sentiment, and topic
  relevance.
- Scoring tries Allied (OpenAI) → Axis (Anthropic) → heuristic fallback, same
  tier pattern as `soundproof`'s `allied-axis-intelligence.ts`.
- `replaceNotificationWithHighlight()` swaps a channel's raw notification for
  the top-scored highlight, or suppresses it entirely below threshold.

## Distributing across Mac + Windows Server
`scanAllBanks` takes whatever `BankStore` it's given. Split guilds into two
sets (e.g. odd/even guild ID hash) and run one process per machine against
its own `BankStore`, each populated only with its assigned guilds' banks.
No shared state needed unless you want cross-machine dedup — not built here.

## Per-repo integration (Discord-AIBot monorepo: overmoderator, airhornbot,
## calm-discord-bot) and discord-hub

1. Add as a workspace dependency:
   `"@discord-aibot/lounge-bank-scanner": "workspace:*"` in each package.json.
2. On every `messageCreate` event, call `store.push(...)` to feed the bank —
   **TODO(verify)**: confirm each bot's actual event handler file/name.
3. On a schedule (or before dispatching a would-be notification), call
   `scanAllBanks(store, config)` and pass the top result through
   `replaceNotificationWithHighlight`.
4. Wire `alliedProvider`/`axisProvider` in `providers.ts` to whatever OpenAI/
   Anthropic client instances already exist — **do not** create new API
   clients/keys; soundproof's `allied-axis-intelligence.ts` is the reference
   to reuse or port from.

## discord-hub as sibling/backup

Per your call: discord-hub gets the same package but is **not** the
orchestrator — each bot scans and notifies independently; discord-hub's copy
is a passive mirror/backup path, not a coordination point. If it currently
*does* coordinate anything for these bots, flag that — this assumes it
doesn't yet.

## Known gaps (flagged, not silently assumed)
- No real OpenAI/Anthropic wiring — `callOpenAI`/`callAnthropic` throw on
  purpose so the heuristic fallback is exercised until real clients are
  wired.
- No persistence — banks are in-memory only; restarts lose history. Confirm
  whether that's acceptable or whether Redis (already used in soundproof for
  fleet sync) should back this too.
- No dedup across the two machines if a guild's messages somehow land in both
  banks — shouldn't happen with a clean guild-set split, but not enforced.
- Cost: every scan window that reaches Allied/Axis is a paid LLM call. No
  rate limiting beyond `minMessages`/`windowMs` — needs your sign-off before
  running on a schedule in production, per your infra/cost approval rule.
