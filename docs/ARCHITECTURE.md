# Architecture

A map of this fork for people about to change it: how to build it, where each feature lives,
how data moves, what differs from upstream, and where the risks and opportunities are.
Feature behaviour is documented in the other files in `docs/`; this one links them together.

Snapshot: `main` at `fecc5fb` (2026-10-23). Upstream base: `f4784d6`, LuxAlgo/trade-journal
as merged on 2026-10-15.

## At a glance

- A self-hosted trading journal: one Next.js process and one SQLite file. Broker sync and
  statement import, round-trip reconstruction, analytics, a daily journal, chart analysis on
  live market data, trade replay, backtesting, and AI on top.
- Size: about 107,000 lines of TypeScript in `apps/web/src` and `packages/*/src`, plus 31,000
  lines of tests. The fork adds about 123,000 lines over upstream.
- Three workspace packages:

  | Package              | Published as                 | Role                                                    |
  | -------------------- | ---------------------------- | ------------------------------------------------------- |
  | `packages/core`      | `@luxalgo/journal-core`      | Pure analytics: no I/O and no third-party dependencies  |
  | `packages/importers` | `@luxalgo/journal-importers` | Statement parsers and format detection                  |
  | `apps/web`           | (private)                    | Next.js 15 app: pages, API routes, server code, workers |

## Stack

| Concern         | Choice                                                                                               |
| --------------- | ---------------------------------------------------------------------------------------------------- |
| Runtime         | Node 22+ (`engines`; Docker and CI use 22); pnpm 11.0.8 (`packageManager`)                           |
| Web             | Next.js 15 (App Router, `output: "standalone"`), React 19, Tailwind 4, Radix UI                      |
| Database        | SQLite through better-sqlite3 (synchronous) and drizzle-orm; WAL; no migration tool                  |
| Candle charts   | `@luxalgo/vela` (patched in-app, see [Charts](#chart-analysis-and-market-data)); Pine through PineTS |
| Other charts    | recharts (dashboard, reports), echarts (heatmap, research, video intelligence)                       |
| AI              | Vercel AI SDK 7: Anthropic, OpenAI, Google Gemini, any OpenAI-compatible server                      |
| Broker sync     | `@luxalgo/broker-sdk` only (CONTRIBUTING forbids direct broker API code)                             |
| Auth            | Optional password (signed sessions) and OpenID Connect (`openid-client`, `jose`)                     |
| Tests and gates | vitest 3 (+ jsdom), `tsc --noEmit`, prettier, a dependency licence check. There is no ESLint.        |

## Build, run and test

```bash
corepack enable            # or install pnpm 11.0.8 another way
pnpm install --frozen-lockfile
pnpm dev                   # http://localhost:3000, data in apps/web/data/
pnpm preview               # production build + start, same data
docker compose up -d       # single container, data in ./data
```

The CI gates (`.github/workflows/ci.yml`), in order, with timings measured on a busy 16-core
build host:

| Gate                                 | Command                                 | Time   | Result at `fecc5fb`                                  |
| ------------------------------------ | --------------------------------------- | ------ | ---------------------------------------------------- |
| Formatting                           | `pnpm format:check`                     | ~65 s  | pass                                                 |
| Types (all packages, `next typegen`) | `pnpm typecheck`                        | ~65 s  | pass                                                 |
| Tests                                | `pnpm test`                             | ~70 s  | 1,611 pass, 12 skipped (live), 1 timeout (see below) |
| Licences                             | `node scripts/check-licenses.mjs`       | <1 s   | pass                                                 |
| Package builds                       | `pnpm -r --filter "./packages/*" build` | ~20 s  | pass                                                 |
| App build                            | `pnpm build`                            | ~7 min | pass                                                 |

Notes:

- The root scripts call `pnpm` recursively, so `pnpm` must be on `PATH`; `corepack pnpm …` alone
  is not enough for `typecheck`.
- `review-export.test.ts` ("exports a paginated PDF …") embeds a subset of Noto Sans and takes
  5.2–5.4 s on a loaded machine, over vitest's 5 s default, so it fails there. It passes on a
  quiet machine. See [Quality hotspots](#quality-hotspots).
- Live tests are skipped unless `LIVE_MARKET_DATA`, `LIVE_YOUTUBE` or `LIVE_RESEARCH` is set;
  they call the real services.
- `scripts/benchmark-journal.py` measures a running journal's API; `scripts/verify-features.py`
  is a feature smoke check; `scripts/research/reference.py` is the numpy/scipy reference the
  strategy-research tests compare against.
- Configuration is environment only: `.env.example` lists every variable. Each background
  feature has an `off` switch (`JOURNAL_BACKGROUND_ALERTS`, `JOURNAL_AI_DIGESTS`,
  `JOURNAL_EXTERNAL_ANALYSIS`, `JOURNAL_VIDEO_INTELLIGENCE`, `JOURNAL_STRATEGY_RESEARCH`,
  `JOURNAL_UPDATE_CHECK`).

## Module map

Paths below are relative to `apps/web/src` unless they start with `packages/`.

| Area                      | Where                                                                                                                        | Docs                                          |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| Pages                     | `app/**/page.tsx`: 25 of 26 are client components that fetch through `lib/use-api.ts`                                        |                                               |
| API                       | `app/api/**/route.ts` (112 route files), every one wrapped by `handler()` in `server/api.ts`                                 |                                               |
| Storage                   | `db/schema.ts`, `db/bootstrap.ts` (schema and `migrate()`), `db/index.ts` (connection), lazy add-on stores in `server/**`    | `README.md`                                   |
| Import and sync           | `app/import`, `app/api/import`, `packages/importers`, `server/{executions,rebuild,sync,broker-trades}.ts`                    | `importers.md`, `trade-corrections.md`        |
| Analytics                 | `packages/core` (round trips, metrics, equity, aggregates, Edge Score), `server/trades-query.ts`, `app/api/stats`            | `edge-score.md`, `performance-trends.md`      |
| Daily journal and notes   | `app/journal`, `app/notebook`, `app/playbooks`, `app/progress`, `app/missed`, `server/{goals,lessons}.ts`                    | `calendar-insights.md`                        |
| Charts                    | `app/charts`, `components/{analysis-chart,chart-*,layers-panel,zones-panel,indicators-panel,pine-editor}.tsx`, `lib/chart-*` | `charts.md`                                   |
| Market data               | `server/market-data/*` (one adapter per source), `lib/{market-data,live-market,live-store}.ts`                               | `market-data.md`                              |
| Trade replay and MAE/MFE  | `components/trade-market-data.tsx`, `lib/{trade-replay,excursions}.ts`, `app/api/trades/[key]/market-data`                   | `market-data.md`                              |
| Backtesting               | `packages/core/src/backtest.ts`, `lib/backtest-*.ts`, `server/backtest`, `components/backtest/*`, `app/backtest`             | `backtesting.md`                              |
| AI                        | `server/{ai,ai-structured,ai-stream,ai-scope}.ts`, `server/ai-agent/*`, `server/ai-digests/*`, `app/api/ai/**`               | `ai-chat.md`, `ai-coaching.md`, `ai-scope.md` |
| Alerts and workers        | `instrumentation-node.ts`, `server/background-alerts/*`, `app/alerts`, `public/sw.js`                                        | `alerts.md`, `web-app.md`                     |
| External analysis         | `server/external-analysis/*`, `lib/youtube.ts`, `app/external`                                                               | `external-analysis.md`                        |
| Video intelligence (beta) | `packages/core/src/claims.ts`, `server/video-intelligence/*`, `app/video-intelligence`                                       | `video-intelligence.md`                       |
| Strategy research (beta)  | `packages/core/src/research/*`, `server/strategy-research/*`, `app/research`                                                 | `strategy-research.md`, `trading/`            |
| Prop firms                | `lib/prop-firms.ts`, `server/prop-firms.ts`, `components/prop-firm-*.tsx`                                                    | `prop-firms.md`                               |
| Auth                      | `middleware.ts`, `server/auth.ts`, `server/oidc/*`, `app/login`                                                              | `authentication.md`                           |
| Languages                 | `lib/i18n.ts`, `lib/i18n/*` (Spanish), `components/i18n.tsx`                                                                 | `i18n.md`                                     |
| Installable app, updates  | `app/manifest.ts`, `lib/pwa.ts`, `instrumentation-client.ts`, `server/update-check.ts`                                       | `web-app.md`, `updates.md`                    |

## Data flow

### Storage

- One database, `journal.db`, in `JOURNAL_DATA_DIR` (default `./data` next to the process;
  `/data` in Docker). `db/index.ts` keeps one better-sqlite3 connection on `globalThis`.
- `openJournalDatabase` (`db/bootstrap.ts`) enables WAL and foreign keys, retries
  `SQLITE_BUSY` (build workers open the file at once), then runs `migrate()` in one
  `IMMEDIATE` transaction: `CREATE TABLE IF NOT EXISTS`, then additive `ALTER TABLE`s guarded by
  `PRAGMA table_info`. There is no schema version.
- Two kinds of table:
  - **Bootstrap tables**, declared in drizzle (`db/schema.ts`) and in `BOOTSTRAP_SQL`: upstream's
    23 (accounts, executions, trades, import sources and batches, journal days, notes and
    folders, playbooks and rule checks, progress, missed trades, settings, attachments, CSV
    candles, excursions, prop firms) plus the fork's 6 chart tables (`chart_analyses`,
    `chart_analysis_snapshots`, `chart_plan_reviews`, `chart_trade_links`, `chart_scripts`,
    `economic_events`).
  - **Add-on tables**, about 30, each created on first use by its own store's DDL and accessed
    with raw prepared SQL: trade corrections, OIDC sessions, AI conversations and digests, note
    passages, alerts and push subscriptions, the chart workspace, backtest sessions, goals,
    external analysis (`external_*`), video intelligence (`vi_*`) and strategy research
    (`sr_*`).
- Secrets at rest are AES-256-GCM (`server/crypto.ts`) with a key from `JOURNAL_SECRET` or a
  generated `data/.secret`: broker credentials, AI and market-data keys, the VAPID key, OIDC
  tokens. Journal content (fills, trades, notes) is plaintext.
- Attachments and chart images are BLOBs in the database, not files.
- Export (`app/api/export`): CSV of trades, or a JSON dump of the bootstrap tables without
  credentials. There is no restore; the documented backup is to stop the app and copy the data
  directory.

### Import and sync

Every source of fills ends in `insertExecutions`, then a rebuild of the account's trades.

1. **Browser** (`app/import/page.tsx`): the file is read whole; text is decoded by
   `lib/decode-import.ts` (UTF-16 sniffing), PDF and XLSX are base64. The page posts
   `mode: "preview"` to `/api/import`.
2. **Route** (`app/api/import/route.ts`): checks timezone and options, turns XLSX into a
   statement (`server/xtb-import.ts`), then picks a parser:
   - AI statement parsing (`server/ai-import.ts`, OpenAI or Anthropic only), replayed on commit
     from an encrypted 30-minute preview token;
   - a column mapping (`parseWithMapping`), optionally suggested by `/api/ai/suggest-mapping`;
   - IBKR Flex XML (`parseFlexXmlImport`);
   - otherwise `parseAuto` (`packages/importers/src/detect.ts`): 13 header signatures first,
     then the history adapters (MetaTrader, MT5 deals, TradingView, generic), whose trade rows
     are rebuilt into fills by `history/reconstruct.ts`. No match returns `needsMapping` and the
     page opens the column mapper.
3. **Preview**: reconciliation (IBKR Flex, XTB holdings, NinjaTrader account mapping and fees
   in `server/ninjatrader-import.ts`); the first 50 rows go back to the page.
4. **Commit**: the browser sends the file again and the server parses it again.
5. **Other entry points**: broker sync (`server/sync.ts`: decrypt credentials,
   `@luxalgo/broker-sdk` `fetchSnapshot()`, `brokerTradesToExecutions`) on account creation or
   the account's Sync action; manual fills (`app/api/executions`).
6. **`insertExecutions`** (`server/executions.ts`, one transaction): validates rows (lenient for
   imports and sync, strict for manual), refuses hashes from older parser versions, skips fills
   the user removed (`removed_fills`), applies the default fee, and inserts with
   `ON CONFLICT DO NOTHING` on `(account_id, content_hash)`. The hash (`server/ids.ts`) is
   SHA-256 over symbol, side, quantity, price, time and the history group.
7. **Rebuild** (`server/rebuild.ts`): loads every fill of the account, runs core
   `buildRoundTrips` (FIFO, LIFO or weighted average; global symbol multipliers), upserts each
   trade by its key `account|symbol|direction|openedAt[|import:group]` (plus `|1`, `|2`, … when
   two cycles share that key) keeping annotation columns, and deletes trades whose key no longer
   exists.
8. **Corrections** (`server/fill-corrections.ts`): edit, add or remove a fill, rebuild, and move
   annotations and references to the new trade key. Account transfers (`server/account-data.ts`)
   do the same. Imports, sync and manual entry do not (see hotspots).

Currencies are display-only (`server/currency-conversion.ts`); multipliers are one global
`SYMBOL=n` map in settings, and changing it rebuilds every account.

### Analytics and reads

- `packages/core` holds the domain model (`types`), `round-trips`, `metrics`
  (`computeOverview`), `equity`, `aggregate` (by symbol, tag, mistake, playbook, weekday, hour,
  duration, month), `edge-score`, `analysis` (filters, R), `time`, `adherence`, `returns`, and
  the fork's `behaviour`, `backtest`, `claims`, `indicators` (RSI) and `research/*`.
- `queryTrades` (`server/trades-query.ts`) is the single read path (21 callers). It filters by
  account, playbook, direction and asset class in SQL, and by date and symbol in JavaScript
  after decoding each row. `/api/stats` returns the whole dashboard in one response;
  `/api/calendar` computes a month.
- The CONTRIBUTING rule "the app renders, core computes" mostly holds. Exceptions in
  `apps/web`: `tradeStatus` (breakeven tolerance) in `server/trades-query.ts`,
  `lib/performance-trends.ts`, `lib/calendar-insights.ts`, `lib/excursions.ts`,
  `lib/trade-explorer.ts`, `lib/goals.ts`, `lib/day-context.ts`.
- Requests: `middleware.ts` only checks that a session cookie exists; `handler()` does the
  real work (CSRF via `Sec-Fetch-Site`/`Origin`, session signature, error mapping, `public`
  routes for auth). Validation is hand-written per route (`server/validation.ts`,
  `server/request-fields.ts`). `useApi` shares in-flight GETs and never lets a refresh join a
  read that started before a write.

### Chart analysis and market data

- **Vela integration** (`components/analysis-chart.tsx`): Vela and vela-pinets load lazily.
  Fixes go in at two levels:
  - registry-wide: `applyPatternFixes` (Elliott, Shark point counts) and
    `applyCalculationFixes` (fixed-range volume profile, anchored VWAP, Fibonacci direction);
  - per chart instance, by wrapping Vela internals: `vela-depth-fix.ts` (drawings over
    series), `vela-dash-fix.ts` (off-screen dashes), `vela-view-limits.ts` (zoom limits), the
    visible-range profile renderer and a native VWAP with a session time zone.

  Pine runs through `TimeframePineEngine` → `FallbackPineEngine` (Web Worker, main-thread
  fallback) → `PineWorkerEngine`. Trades, missed trades, sessions and zones are one native
  overlay indicator per chart (`components/chart-overlays.ts`).

- **Charts page** (`app/charts/page.tsx`): `ChartLab` loads settings, sources, analyses,
  scripts and preferences; `ChartBoard` owns one symbol's board. Edits are debounced 1.2 s and
  saved through `lib/save-queue.ts` as the whole board (drawings, layers, indicators, zones,
  plan), with a PNG at most every 15 s. Each save also writes that day's snapshot
  (`server/analysis-snapshots.ts`, one row per analysis per journal day).
- **Into the journal**: "Add to journal" appends the day's snapshot image to the day note;
  `components/day-analyses.tsx` lists the day's versions; AI reviews fetch the day's candles
  (`server/day-price-action.ts`). Note that `/api/analysis` is upstream's trade analytics, not
  chart analyses.
- **Workspace and watchlist**: `app/charts/workspace` stores Vela's workspace document in
  `chart_workspaces`; the watchlist (up to 40 symbols) polls quotes every 30 s while visible.
- **Market data** (`server/market-data/*`): keyed sources (Alpaca, OANDA, LSE) and keyless ones
  (Binance, Coinbase, Bybit, OKX, Kraken, Yahoo, Nasdaq) behind one provider interface;
  `aggregate.ts` builds missing timeframes. `transport.ts` paces each host, caps concurrency
  and queue, shares identical requests, honours `Retry-After`, and caches up to 512 responses or
  64 MiB in memory. `http.ts` pages history four windows at a time, up to 20,000 candles.
  Live prices: one upstream WebSocket per instrument (Binance, Bybit, Coinbase) in a
  process-wide map, relayed to browsers over SSE (`app/api/market-data/stream`); other sources
  are polled. Ticks go into `lib/live-store.ts` and reach React through
  `useSyncExternalStore`, so the board does not re-render per tick.
- Remote candles are never stored in the database; imported CSV candles are
  (`market_csv_datasets`).
- **MAE/MFE**: `POST /api/trades/[key]/market-data` fetches candles and runs
  `estimateExcursions` (`lib/excursions.ts`); the result is stored in `trade_excursions` only
  after the user confirms the price basis.

### Replay and backtesting

- **Trade replay** (`components/trade-market-data.tsx`): a replay data source reveals candles
  one at a time; a `requestAnimationFrame` loop forms each candle (`lib/trade-replay.ts`). The
  chart registers its screenshot for the AI critique.
- **Replay sessions**: the order engine is pure (`packages/core/src/backtest.ts`: `placeOrder`,
  `stepBar`, `backtestReport`); `components/backtest/session-workspace.tsx` steps it per
  candle and saves the session (one JSON document in `backtest_sessions`, 200 kept).
- **Strategy tester** (`components/backtest/strategy-tester.tsx`): runs a Pine `strategy()` on
  a hidden Vela chart and reads its trades; the AI writes or fixes scripts (`lib/pine-ai.ts`).
  It is separate from strategy research's daily portfolio engine.

### Extras

- **AI** (`server/ai.ts`): `runAi`, `streamAi` and `runAiObject` (JSON schema output, checked
  by hand). Provider errors become fixed messages. Keys are encrypted settings; environment
  keys win. `server/ai-scope.ts` validates filters and builds the scope line.
  - Chat agent (`server/ai-agent/*`): up to 8 steps, 12 read-only tools (trades, stats, candles,
    days, notes, lessons, external opinions, chart analyses), each result capped at 16,000
    characters and limited to the conversation's scope.
  - Coaching routes in `app/api/ai/**` are one-shot calls, streamed as NDJSON.
  - Digests (`server/ai-digests/*`) run a chat turn on a schedule and deliver it as an alert.
  - What leaves the server: trade rows, notes, chart text and up to 3 chart images, whole
    statements for AI import, note passages for embeddings, all to the provider chosen in
    Settings.
- **Background workers** (`instrumentation-node.ts`): seven in-process singletons on
  `globalThis`: the alert engine (5 s), RSI indicator alerts (15 s), urgent reminders (30 s),
  digests (60 s), external analysis (15 min), video intelligence (60 s), research (10 min).
  Delivery (`server/background-alerts/delivery.ts`) routes through preferences, quiet hours and
  pauses to Web Push (own VAPID implementation) and one webhook (e.g. ntfy).
- **External analysis**: daily, per followed YouTube channel, reads the feed and captions
  (InnerTube, unofficial), summarizes with the AI (`summarize.ts`), and shows the opinions on
  the day page.
- **Video intelligence** (beta): extracts claims with verified quotes from transcripts, then
  `packages/core/src/claims.ts` scores them on stored candles deterministically (Wilson
  intervals, Brier scores, simulated setups, a mirror-claim sign test).
- **Strategy research** (beta): `packages/core/src/research/*` backtests 7 catalogue strategies
  on Binance daily bars with walk-forward, holdout, Deflated Sharpe and PBO, checked against
  `scripts/research/reference.py`; monitoring keeps a paper ledger and never places orders.
- **Prop firms**: a cash ledger in minor units, kept apart from trading P&L.
- **Languages**: the English text is the key; Spanish lives in `lib/i18n/*`; a missing entry
  shows English.
- **Beta gate** (`server/beta-features.ts`): beta pages, API routes (404) and workers stop when
  switched off.

## What differs from upstream

`docs/fork-addons.md` is the authoritative list: every upstream file the fork touches, how to
resolve a conflict there, and the files each add-on owns. In short:

- **Size**: 166 commits over `f4784d6`; 487 files added and 170 upstream files modified
  (+128k/−3k lines).
- **Added features**: the Charts section (analyses, layers, zones, indicators on other
  timeframes, Pine scripts, workspace, watchlist), live and keyless market data, animated
  replay, backtesting, background and urgent alerts with Web Push, the AI chat agent, digests and
  coaching, Google Gemini, external analysis, video intelligence, strategy research, trade
  corrections, Spanish, single sign-on, the installable app, the update notice, beta features.
- **Bug fixes in upstream code** from the September 2026 audit (security, reads after writes,
  importer parsing, accounts and exports). They are listed in `fork-addons.md` and are
  candidates to propose upstream.
- **Integration style**: add-ons are new files plugged in through Next.js conventions and
  `NAV` entries, with their own tables, so upstream merges stay small. The exceptions are the
  heavily changed upstream files `components/trade-market-data.tsx`, `components/shell.tsx`,
  the trade and day pages, and `server/executions.ts`.
- **Upstream has moved on**: LuxAlgo `main` (`31b99fd`, 2026-11-29) has 15 commits the fork lacks:
  broker-sdk 0.6.0 (Binance USDⓈ-M futures sync, Webull fix), identical partial fills kept on
  sync, IBKR Flex execution rows only, a Hyperliquid CSV importer, manual trades with several
  targets closing, the day P&L chart in the display timezone, negative amounts after a currency
  symbol, and the 0.2.0 package release. A trial merge conflicts in 6 files: `CHANGELOG.md`,
  `components/manual-trade-entry.tsx`, `server/executions.ts`,
  `packages/importers/src/{numbers,types}.ts` and `packages/importers/tests/importers.test.ts`.
- **Repository identity**: the README's clone URL and `DEFAULT_UPDATE_REPO`
  (`server/update-check.ts`) point at `saurasanchezpablo/trade-journal`, while this checkout's
  origin is `TheOlympusCloud/trade-journal`. Docker images have no `.git`, so they use the
  default unless `JOURNAL_UPDATE_REPO` is set.

## Tests and coverage

- 170 test files and 1,624 tests: 152 files in `apps/web/tests`, 13 in `packages/core/tests`,
  5 in `packages/importers/tests` (jsdom where components render). Titles state product
  invariants, as CONTRIBUTING asks.
- There is no coverage tool in the repo. As a proxy, the share of source files that some test
  imports directly (indirect coverage through API routes is not counted):

  | Area                      | Files imported by a test | Share of lines in those files |
  | ------------------------- | ------------------------ | ----------------------------- |
  | `apps/web/src/server`     | 69 / 116                 | 71%                           |
  | `apps/web/src/lib`        | 100 / 132                | 65%                           |
  | `packages/core`           | 13 / 22                  | 62%                           |
  | `packages/importers`      | 13 / 30                  | 48%                           |
  | `apps/web/src/app`        | 99 / 144                 | 46%                           |
  | `apps/web/src/components` | 46 / 156                 | 36%                           |

- The largest files no test imports: `app/charts/page.tsx` (2,647 lines),
  `components/analysis-chart.tsx` (1,522), `components/prop-firm-tracker.tsx` (1,236),
  `components/backtest/session-workspace.tsx` (1,098), `app/page.tsx` (951),
  `app/video-intelligence/page.tsx` (902), `components/chart-overlays.ts` (652).
- Tests of the Vela patches use hand-made fakes, not the real Vela renderer.

## Quality hotspots

Ordered by risk. Each was confirmed in the code at `fecc5fb`.

1. **Annotations lost when an import re-keys a trade.** A trade's key includes its opening
   time. When imported, synced or manual fills move a cycle's opening (earlier history imported
   later), `rebuildAccount` deletes the old row with its notes, tags, mistakes, rating,
   playbook and stops, and `insertExecutions` does not move rule checks, chart links,
   attachments or note references. Corrections and transfers already carry them over with
   their own code. Upstream behaviour, no test.
2. **Whole-account work on every write and read.** Each insert rebuilds every trade of the
   account; a multiplier change rebuilds all accounts. Reads decode every trade row and filter
   dates and symbols in JavaScript; `/api/calendar`, `/api/journal/[date]` and `/api/trades`
   load every trade. better-sqlite3 is synchronous, so this blocks the same event loop as the
   seven background workers. Indexes on `notes(trade_key)` and `trades(playbook_id)` are
   missing.
3. **Background workers assume one process.** Cooldowns, in-flight sets and requeue-on-start
   are per process, so two processes double alerts, re-run video jobs and fail each other's
   digests. Urgent reminders start even with `JOURNAL_BACKGROUND_ALERTS=off`.
4. **AI spend and hang risk.** Background AI calls pass no abort signal or timeout. The default
   Anthropic model is `claude-opus-5`, used by background jobs too. Only video intelligence
   records token use; there is no budget or daily cap.
5. **Fragile Vela patching.** Fixes wrap private Vela methods and silently do nothing when one
   is renamed; `@luxalgo/vela` is a caret range (`^0.7.7`). Vela setup is repeated in six
   places with different fix sets: `components/backtest/backtest-chart.tsx` never applies the
   drawing fixes, so Elliott counts, Fibonacci direction and volume profile in a backtest depend
   on whether Charts was opened first in the tab.
6. **Market-data cache misses for Yahoo and OKX.** `transport.ts` decides a page is history from
   `end`, `to` or `endTime`; Yahoo pages use `period2` and OKX pages `after`, so their finished
   candles expire after 15 s instead of the documented hour. Yahoo is the most throttled source.
7. **Backtest progress can be lost.** The session's `pagehide` save uses `keepalive` with no size
   guard, so a body over the browsers' 64 KB keepalive limit is dropped; the other autosaves
   guard at 50,000 characters (`lib/use-autosave.ts`) and 60,000
   (`components/chart-workspace.tsx`). Its 700 ms debounce restarts on every revealed
   candle, so nothing saves while playing fast.
8. **Unbounded growth.** Chart snapshot rows (with PNGs up to 4 MB) are never pruned; YouTube
   transcripts are kept until their channel is removed, and `SELECT v.*`
   (`server/external-analysis/store.ts`) reads them where they are not used.
9. **Import and export edges.** Text imports have no size cap and travel twice; a malformed
   `mapping` returns a 500 instead of a 400. The JSON export reads image BLOBs only to drop them
   and omits the fork's tables (including `removed_fills`, so removed fills return after a
   migration).
10. **Duplicated math.** MAE/MFE is computed in four places (`lib/excursions.ts`,
    `lib/trade-context.ts`, core `backtest.ts`, core `claims.ts`); RSI twice (core for alerts,
    PineTS on the chart) with no test that they agree; VWAP three ways.
11. **Very large components**: `ChartBoard` (about 2,000 lines in `app/charts/page.tsx`),
    `layers-panel.tsx` (1,803), `analysis-chart.tsx` (1,522), `prop-firm-tracker.tsx` (1,236),
    `trade-market-data.tsx` (1,128; also the main merge-conflict hotspot),
    `server/ai-agent/tools.ts` (953).
12. **Smaller items**: the sign-in throttle trusts `X-Forwarded-For`; `server/crypto.ts` runs
    `scryptSync` on every encrypt or decrypt when `JOURNAL_SECRET` is set; `accounts.auto_sync`
    is editable but nothing schedules a sync; no test checks that every `t("…")` has a Spanish
    entry, and duplicate keys across `lib/i18n/*` silently override; the PDF export test runs
    close to its 5 s timeout.

## Opportunities

Ranked by value for effort. Effort: S under a day, M one to three days, L more.

| #   | Opportunity                                                                                                                             | Kind        | Effort |
| --- | --------------------------------------------------------------------------------------------------------------------------------------- | ----------- | ------ |
| 1   | One annotation-preserving rebuild shared by import, sync, manual entry, transfers and corrections (hotspot 1); worth proposing upstream | Fix         | M      |
| 2   | Merge upstream's 15 commits: Binance futures and Webull sync, Hyperliquid import, partial-fill and importer fixes (6 conflicting files) | Feature     | M      |
| 3   | Reliable gates: a timeout for the PDF export test, an exact Vela pin and a contract test that every patched Vela method exists          | Quality     | S      |
| 4   | One shared `mountVela()` applying every fix, used by all six charts (fixes the backtest gap)                                            | Fix         | S–M    |
| 5   | Cache finished Yahoo and OKX candle pages for an hour (`ttlMs` in the adapters)                                                         | Performance | S      |
| 6   | Backtest saves: throttle instead of debounce, guard the `keepalive` size                                                                | Fix         | S      |
| 7   | Abort signals and timeouts on all AI calls; a cheaper background model setting; a token ledger with a daily cap                         | Cost/safety | S + M  |
| 8   | Date and symbol filters in SQL (padded UTC window, expression index), server-side paging for `/api/trades`, the two missing indexes     | Performance | M      |
| 9   | Auto-sync scheduler for accounts with `auto_sync` (the setting exists; same pattern as the other workers)                               | Feature     | M      |
| 10  | Import hardening: size cap, mapping shape check; export the fork's tables and offer an online backup through better-sqlite3 `backup()`  | Fix         | S–M    |
| 11  | A leader lock (SQLite row with heartbeat) so only one process runs the workers                                                          | Robustness  | M      |
| 12  | Retention: deduplicate or prune chart snapshot images, prune transcripts, select only needed columns                                    | Performance | S–M    |
| 13  | "Backtest this plan": open a replay session seeded from a day's chart analysis (drawings and plan)                                      | Feature     | M      |
| 14  | Incremental rebuild of only the touched cycles, and rebuilds and large parses in a worker thread                                        | Performance | M–L    |
| 15  | Move `tradeStatus`, trends, calendar insights, goals and one MAE/MFE module into core; an RSI parity test against PineTS                | Refactor    | M      |
| 16  | Persistent candle cache in SQLite (survives restarts, spares keyless sources, faster backtests and replays)                             | Feature     | M–L    |
| 17  | Split `ChartBoard` into hooks (autosave, alerts, overlays) and panels; split the agent tools per tool                                   | Refactor    | M–L    |
| 18  | Small hardening: cache the derived key, trust `X-Forwarded-For` only behind a configured proxy, an i18n completeness test               | Quality     | S      |
| 19  | Restore from the JSON export, so backups round-trip                                                                                     | Feature     | L      |
| 20  | Parameter sweeps and walk-forward in the strategy tester, run in a worker                                                               | Feature     | L      |
