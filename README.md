# Krikbuzz Live

## Match details and real cricket feed

The exhibition now rotates through fictional fixtures and displays the striker, non-striker, bowler, batting and fielding teams, current and required run rates, chase target, and bowling figures. The next exhibition fixture is shown separately. The estimated start assumes the remaining scheduled legal balls and can change when an innings ends early. Existing databases are migrated automatically. Older deliveries do not have bowler or non-striker records.

To view real matches, obtain a Cricket Data API key and set it before starting the server in PowerShell.

```powershell
$env:CRICKET_API_KEY = "YOUR_CRICKET_DATA_KEY"
$env:CRICKET_REFRESH_MS = "60000"
npm start
```

Use the **Real matches** selector to view provider fixtures and scorecards. Provider requests are cached on the server. Its free plan allows 100 requests per day, so the 60-second default can exceed that quota quickly when scorecards are open. Choose `CRICKET_REFRESH_MS` to fit the provider plan. Cricket Data says scores can be several minutes behind real time and its live score guide says data can arrive within a minute. Current striker and bowler are shown only when the provider supplies them. Required rate assumes a standard T20 or ODI chase and is omitted for detected revised targets. Test matches do not have a fixed overs limit.

The real feed is a read-only view. Predictions, chat, ball replay and AI questions still apply to the simulated `demo` match. A licensed delivery-level feed and stable delivery IDs are needed to extend those features to real matches without inventing missing balls.

Additional endpoints are `GET /api/fixtures`, `GET /api/real-matches` and `GET /api/real-matches/:id`.

A mobile-first cricket match centre with a persistent, continuously simulated demo. The server and browser client use Node.js built-ins and standard web APIs.

## Run locally

Install Node.js 22.13 or later. On Windows, double-click `Start Krikbuzz.cmd`. The launcher starts the server on an available port and opens the browser. Keep its window open while using the app. The GitHub repository does not include a bundled Node runtime.

Alternatively, from this directory run

```sh
npm run open
```

For a fixed port and manual browser navigation, run

```sh
npm start
```

Open http://localhost:3000 after `npm start`. The automatic launcher selects an available port and prints its URL. No npm packages are required. SQLite may emit an experimental-feature warning on Node 22. The server creates `data/krikbuzz.sqlite` on first start. Set `DATA_DIR` to use a different location.

The simulator emits a delivery every 2.5 seconds and continues across innings. Set `SIMULATOR_INTERVAL_MS` to change the interval, capped at 3,000 ms. Set it to `off` for manual testing. `PORT` controls the HTTP port.

Fans can create an account from the screen. To provision an administrator, set `ADMIN_EMAIL` and `ADMIN_PASSWORD` before the first start with that email. The password must be at least 10 characters. Existing users retain their role. Example PowerShell commands follow.

```powershell
$env:ADMIN_EMAIL = "admin@example.test"
$env:ADMIN_PASSWORD = "replace-with-a-long-local-password"
npm start
```

## AI provider

Set `LLM_BASE_URL`, `LLM_API_KEY` and `LLM_MODEL` to use an OpenAI-compatible chat-completions endpoint. The base URL should include the provider's API prefix, such as `https://your-provider.example/v1`. Keep the key in the server environment.

Commentary is broadcast immediately from delivery facts. With an LLM configured, an asynchronous model generates a commentary sentence. Numeric claims and several unsupported delivery events are rejected, and provider errors leave the original fact-based line in place. Chat is checked locally and, when configured, by the model. A provider failure blocks the message. The model can classify unfamiliar questions into supported intents. Answers are assembled from SQLite aggregates or stored commentary. Without provider credentials, the app uses deterministic commentary, moderation rules and supported question patterns. This fallback has limited language coverage.

## API

| Method | Route | Input or result |
| --- | --- | --- |
| GET | `/api/health` | `{"status":"ok"}` |
| POST | `/api/auth/signup` | `{email,password,name}` |
| POST | `/api/auth/login` | `{email,password}` |
| GET | `/api/matches` | Match snapshots |
| GET | `/api/matches/:id` | Current snapshot and completed innings |
| GET | `/api/matches/:id/balls?since=0` | Ordered balls strictly after the sequence |
| GET | `/api/matches/:id/scorecard` | Batting figures and extras, optional `innings` query |
| POST | `/api/matches/:id/predictions` | `{innings,over,bucket}` |
| GET | `/api/matches/:id/leaderboard` | Settled points |
| GET / POST | `/api/matches/:id/chat` | Recent messages / `{text}` |
| POST | `/api/matches/:id/ask` | `{question}` → `{answer}` |
| POST | `/api/matches/:id/simulate` | Administrator only |

Signup and login return `{token,user}`. Send the token in the `Authorization: Bearer <token>` header for predictions, chat and simulation. The demo match ID is `demo`. Over indices start at zero and innings IDs increase across the continuous simulation. The snapshot's `predictInnings` and `predictOver` identify the next open over. Buckets are `0-5`, `6-10` and `11+`. An exact bucket earns 10 points, an adjacent bucket earns 3, and the remaining bucket earns 0. An unfinished over is settled if the innings ends. Unplayed overs earn zero points.

Connect to `/ws?matchId=demo&since=<seq>` for messages with type `ball`, `snapshot`, `chat` and `commentary`. Ball messages carry the increasing sequence, current score and updated batting and bowling scorecard. On reconnect, send the last sequence received. Replay is written in order before subscription and a snapshot follows. A single Node event loop prevents a new delivery from interleaving with that handoff. The browser deduplicates by sequence, sends a heartbeat every 30 seconds and reconnects with backoff.

## Verification

```sh
npm test
```

The tests start an isolated server with a temporary database. They cover authentication, roles, prediction locking and settlement, score totals, chat moderation and rate limits, grounded answers, bucket boundaries, and replay followed by live delivery to 50 clients. The one-second live delivery assertion is local to the test machine.

## Architecture and limits

SQLite stores deliveries, users, sessions, predictions and chat. The simulator commits each delivery and its updated state in one transaction before broadcasting. Legal deliveries advance overs. Wides add extras without advancing the legal-ball count. The service worker caches the app shell and the browser retains the last score and batting scorecard for offline viewing after a successful visit.

At 100,000 fans, outbound bandwidth, per-socket buffering and a single event loop become the first constraints. SQLite operations are synchronous. The current implementation runs one simulator and one hub in one process. For multiple instances, move authoritative writes to a shared database, elect one simulator, publish committed events through Redis or a durable event stream, and fan out from independently scaled hubs. Keep sequence-based replay in durable storage and define a consistent replay-to-live handoff on each hub. Measure queue depth, delivery latency, reconnect load and slow clients before sizing capacity. Redis pub/sub and multi-instance deployment are not included.

This app is deployed at `https://krikbuzzlive-twf7.onrender.com`. Its current demo match is simulated. A Cricket Data API key is required to show real matches. Render's free instance can sleep when idle, and local SQLite data requires a persistent disk to survive instance restarts.
