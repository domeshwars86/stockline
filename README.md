# Stockline

Stockline traces inventory purchases and sales for a small trading business. The dashboard shows the value of remaining stock, units on hand and the FIFO cost of units sold. Every sale links back to the batches it consumed.

**Local links** · [Dashboard](http://localhost:3000) · [API](http://localhost:3000/api) · [Health](http://localhost:3000/api/health) · [Readiness](http://localhost:3000/api/ready)

**Temporary HTTPS demo** · [Dashboard](https://hand-outline-visual-scanner.trycloudflare.com/) · [Authenticated API](https://hand-outline-visual-scanner.trycloudflare.com/api) · [Health](https://hand-outline-visual-scanner.trycloudflare.com/api/health) · [Readiness](https://hand-outline-visual-scanner.trycloudflare.com/api/ready)

The demo was verified on 23 December 2026. Sign in with the separately shared reviewer credentials. This [Cloudflare Quick Tunnel](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) depends on the host PC, Docker and a running tunnel. Its hostname changes when the tunnel restarts. For a persistent release see [deployment](deploy/README.md).

## Quick start

For a PC-independent review deployment see [Render setup and free plan limits](deploy/README.md#render-review-deployment). The web service wakes on request. A free Render database expires after 30 days.

Use Node.js 24.6 or later in the 24 LTS line, npm, Docker with Linux containers and Compose v2 or newer. Local ports 3000, 55432 and 19092 must be available. Use Chrome for the local browser test. GitHub Actions installs Chromium.

### Windows PowerShell

```powershell
npm.cmd ci
npm.cmd run setup
docker compose up --build -d --wait
Get-Content -LiteralPath .private/login.txt
```

### macOS or Linux

```sh
npm ci
npm run setup
docker compose up --build -d --wait
cat .private/login.txt
```

Read the login only on your private screen. Setup generates a random password and a separate database password. It preserves an existing configuration. Keep `.private/login.txt` and `.env` private. The server uses the encoded bcrypt hash in `LOGIN_HASH`. Do not share shell output that contains credentials. Open **http://localhost:3000** exactly so the origin matches. The container migrates PostgreSQL and provisions Kafka before starting Express and the consumer. `docker compose stop` stops this project while keeping the data.

### 90-second walkthrough

1. Sign in, check **Live**, and select **Run 9 events**. Watch acknowledgements and committed quantities change. A run lasts about nine seconds.
2. Select that run in the scope list. Look for 73 units, ₹11,939.00 remaining and ₹10,181.00 FIFO cost sold. **All inventory** includes earlier runs. The progress strip in that view describes the latest run.
3. Select PRD001, or its suffixed equivalent, to narrow the ledger. The totals still refer to the selected scope. Select the sale of 25 units. On small screens tap the sale for its sheet and use the close button or Escape to return.
4. Choose **View ledger**, clear the product filter and search for a purchase reference such as `#03`. Try the sales filter, inspect the earlier sale of 60, refresh and sign out.

### Development and CLI

For a host process, stop the app container first if it is running. Use the same commands in PowerShell with `npm.cmd`.

```sh
docker compose stop app
npm run infra
npm run bootstrap
npm run dev
```

`npm run dev` builds the React client and watches the TypeScript server. Rebuild with `npm run build` after web edits. For compiled execution use `npm run build` and then `npm start`. `npm run migrate` and `npm run topic` run the two bootstrap steps separately.

In a second terminal at the repository root, choose **one** producer command per new run.

```sh
npm run simulate
npm run simulate -- --fast
docker compose exec -T app node server/dist/manage.js simulate
```

The last form runs in a running app container and needs no host Node installation. The CLI uses PostgreSQL for run coordination only. It can publish while the app is stopped if Kafka, PostgreSQL and the schema are ready. The consumer catches up on startup. An acknowledgement only means Kafka accepted a message. Check the returned UUID under `GET /api/simulations/:id` for actual applied and rejected counts.

## Architecture

```text
React or CLI → durable run request → ordered Kafka producer
            → inventory-events, keyed by product_id
            → stockline-v1 consumer → one PostgreSQL transaction per record
            → committed rows → LISTEN / NOTIFY → Express SSE → fresh React reads
```

- **Ordering.** The producer waits for all in-sync replicas, uses idempotent sends and a product key. Equal keys stay on one partition with a fixed partition count. The worker processes sequentially. Different products need no global order. Additional producers must use the same key and partitioning convention.
- **Recovery.** A consumer offset is the checkpoint for the next record. Only after database commit does the consumer commit its offset. On failure it closes and rejoins with bounded exponential backoff. A failure between commits can deliver the same record again. Unique broker coordinates and optional event IDs make that safe. The database and Kafka have independent commits, so delivery remains at least once.
- **Concurrency.** Transaction-scoped locks serialize the first purchase and deduplication checks. Row locks serialize changes to each product and its open batches. Oversells reject in full before any stock decrement. A terminal rejection is committed to the ledger. A database failure instead rolls back the transaction and leaves the offset for retry.
- **Refresh.** PostgreSQL notifies subscribers after commit. The server also checks a committed revision every 1.5 seconds. The browser reads authoritative snapshots on connection, change and reconnect, cancels superseded requests and polls every five seconds while reconnecting. Older pages keep a cursor and offer a new-records button. A selected sale stays pinned until the user changes it or changes scope.
- **Lifecycle.** One Node process serves the built React files, Express, the producer scheduler and a supervised consumer. Health checks cover the database and consumer heartbeat. SIGTERM and SIGINT close streams, finish publishing, disconnect Kafka and drain database connections. Compose restarts the process after failure.

### Event contract

Topic `inventory-events` accepts one unwrapped JSON object per message. These can be sent individually with key `PRD001` on a fresh product.

```json
{"product_id":"PRD001","event_type":"purchase","quantity":50,"unit_price":100.0,"timestamp":"2025-07-12T10:00:00Z"}
```

```json
{"product_id":"PRD001","event_type":"sale","quantity":12,"timestamp":"2025-07-12T10:01:00Z"}
```

Product IDs start with an ASCII letter or digit and may contain letters, digits, dots, underscores and hyphens, up to 64 characters. Quantity is an integer from 1 through 1,000,000. Use ISO timestamps with seconds, a timezone and up to millisecond precision. Times display in UTC. Numeric or decimal-string purchases cost ₹0.01 through ₹999,999,999.99 per unit. No exponent notation. Sales ignore a supplied price.

First-party messages carry `event-id` and `run-id` headers. Retries reuse a stable UUID and step number and identical body bytes. Reusing an ID with a different body produces a conflict. Two separately published, untagged messages have different offsets and both count. Equal times use durable ingestion sequence. An unseen event older than its product’s last applied time is rejected because accepting it would require recosting subsequent sales. Malformed data, late events, stock shortages and ID conflicts appear under **Rejected**. Safe replays are excluded from financial totals and ledger pages.

### Data and exact money

[Migration](server/migrations/001_inventory.sql) · [FIFO arithmetic](server/src/finance.ts) · [Consumer transaction](server/src/ingest.ts) · [Simulator](server/src/simulator.ts)

| Table | Purpose |
| --- | --- |
| products | Product key and last applied event time |
| events | Sequence, broker coordinates, logical ID, fingerprint, event and ingestion times, outcome and rejection reason |
| inventory_batches | Immutable purchase reference, original units, unit price, purchase time and remaining units, including depleted rows |
| sales | Sale reference, units sold and cumulative allocation cost for that sale |
| sale_allocations | One row per batch used in a sale, with units, exact unit cost and generated subtotal |
| runs, sessions, schema_versions | Run progress, hashed session tokens and migration history |

The single currency is INR. Lossless JSON parsing converts decimal digits to integer paise. BigInt and PostgreSQL integer or numeric aggregates keep multiplication and sums exact. API money values are decimal strings with two places. Aggregate quantities and database IDs are strings to avoid numeric truncation. Average cost divides remaining cost by units, rounded half up for display. A depleted product shows zero value and an undefined average, rendered as a dash.

For the first sale of PRD001, 50 × ₹100 + 10 × ₹120 = **₹6,200**. This leaves 20 at ₹120. Another purchase adds 20 at ₹135. Selling 25 then takes 20 × ₹120 = ₹2,400 and 5 × ₹135 = ₹675, an 80/20 split costing **₹3,075**. The last 15 units are worth ₹2,025. FIFO cost measures the purchase cost consumed by sales. The system does not infer revenue or profit.

| Product | Units left | Inventory cost | Average |
| --- | ---: | ---: | ---: |
| PRD001 | 15 | ₹2,025.00 | ₹135.00 |
| PRD002 | 28 | ₹2,114.00 | ₹75.50 |
| PRD003 | 30 | ₹7,800.00 | ₹260.00 |

Across the nine inputs, 170 purchased units equal 97 sold plus 73 remaining. ₹22,120.00 purchased equals ₹10,181.00 sold at cost plus ₹11,939.00 remaining. The first clean run uses these product IDs. Later runs append a short unique suffix. Reserve those codes for the simulator to keep run totals isolated.

## API

Business endpoints require an authenticated cookie or HTTP Basic. Use HTTPS for remote connections. The following example prompts for the generated password.

```sh
curl --user reviewer http://localhost:3000/api/overview
```

On Windows use `curl.exe`. Login sets a 30-minute HttpOnly, SameSite=Strict cookie, Secure on HTTPS. Logout invalidates the stored token. Browser POSTs require the configured origin and `X-Stockline: 1`. Login and Basic requests are limited to 12 per minute per IP and simulation starts to six. Errors use `{"error":{"status":400,"message":"..."}}`.

| Route | Behavior |
| --- | --- |
| GET /api/health, /api/ready | Public liveness and dependency readiness, HTTP 503 while degraded |
| POST /api/login | JSON with `id` and `password` |
| GET /api/session, POST /api/logout | Restore current user or return null, invalidate current session |
| GET /api | Protected route index |
| GET /api/overview | Consistent totals, products, latest sale, run list, optional `run` UUID |
| GET /api/ledger | Newest first, optional `product`, `search`, `kind`, `run`, `limit` (1–50) and `cursor` from `next` |
| GET /api/sales/:id | Oldest-first purchase links, timestamps, units, prices, cost and reconciliation |
| POST /api/simulations | Send a UUID `Idempotency-Key`. HTTP 202 returns `id`. Reuse that key on request retry |
| GET /api/simulations/:id | Published, applied, rejected and failed counts |
| GET /api/stream | Authenticated server-sent revision and health messages |
| GET /api/revision | Authenticated revision and health for clients behind proxies that buffer streams |

On [Cloudflare Quick Tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) the browser checks the revision every 1.25 seconds because the service does not support SSE. To test this transport elsewhere, open the dashboard with `?transport=poll`. The client fetches stock and ledger data when the committed revision changes.

## Verification

Run after setup and infrastructure startup. The tests create isolated local databases, topic names and groups. They leave them available for debugging. They never clear the main stock or remove a volume.

```sh
npm run lint
npm run typecheck
npm test
npm run build
npm run test:assets
npm run test:slice
npm run test:integration
npm run test:browser
```

The slice sends two purchases and one sale. Integration reads [independent fixtures](tests/fixtures/scenario.json) and checks every committed step, allocation and balance. It also injects an allocation error and a failure after database commit, tests recovery, simultaneous sales, replay, validation, authentication and rate limits. Playwright uses a separate compiled server on port 37123 and captures viewport screenshots under ignored `evidence/`. For a local Docker release with the generated login, run `node scripts/check-local.mjs --demo` after a complete run. The [CI workflow](.github/workflows/ci.yml) repeats the checks with real services.

## Operational limits and troubleshooting

- If readiness is 503, inspect `docker compose ps` and `docker compose logs --tail 60 app kafka db`. Use `127.0.0.1:19092` from the host and `kafka:9092` inside the network. Never point a second consumer group at a different topic with the same database by accident.
- If the browser shows stale data, check readiness and the event stream, then use **Retry**. Check the exact origin on a 403. Local loopback HTTP is for development only.
- Restart with `docker compose up -d --wait`. Keep the original database password and volumes. A repeated start resumes an unfinished run using the original identities. A terminal publish error marks unacknowledged steps failed. If an acknowledgement was lost, verify the ledger before starting another run.
- One broker, one database and in-process rate limits suit a demonstration. A larger installation needs replication, backups, per-user access, bounded stock/run listings, stronger monitoring and shared limits. Preserve broker data and database coordinates together during disaster recovery.
- This project was implemented with OpenAI Codex assistance. Review the code, tests and hosting assumptions before sharing it.
