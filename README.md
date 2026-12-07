# Wedding RSVP 💍

A self-hosted system for sending wedding invitations over WhatsApp and managing RSVPs in Hebrew.
Guests answer in natural Hebrew ("אני ואשתי מגיעים", "אנחנו ארבעה", "תשנה אותנו משלושה לשניים").
The system understands the reply, asks short follow-up questions, summarizes the final numbers,
and marks attendance as confirmed only after the guest approves the summary.

* Hebrew RTL admin dashboard: totals, adults and children, response rate, per-group stats, a searchable guest table, conversation viewer, manual edits, and Excel/CSV export
* Guest import from Excel, CSV, a pasted list, or manual entry. Israeli numbers are normalized to `+972` and duplicates are blocked
* Official **WhatsApp Cloud API** only: templates, an image header, reply buttons, delivery statuses, and a signed webhook
* **Claude** (structured JSON output, validated against a schema) or a built-in Hebrew rule parser for understanding replies. A **deterministic state machine** decides what happens next. The AI never writes to the database
* Configurable reminders with no duplicates. Reminders skip nights and Shabbat, and never go to guests who answered, opted out, or have no consent
* Persistent PostgreSQL job queue with retries, idempotency keys, and a global pause switch
* **A local mode that needs no credentials.** It includes a WhatsApp simulator, so nothing is ever sent

> **Safety:** real WhatsApp messages are sent only when `WHATSAPP_MODE=cloud` **and**
> `WHATSAPP_LIVE_SEND_APPROVED=yes`. In addition, the admin must type a confirmation phrase
> (`שלח N`) for every live invitation batch. The default is the simulator.
> On top of that, **safe test mode** (on by default) restricts cloud sending to an allow-list of test numbers
> until you turn it off on the setup page (🔌 חיבור וואטסאפ). Messages created in simulator mode can never be sent for real.

## Quick start (local, no credentials)

Requirements: Node.js 22+ (tested on 24), Docker.

```bash
npm install
cp .env.example .env                 # defaults: simulator + rule-based Hebrew NLU
npm run db:up                        # PostgreSQL in Docker on localhost:5433
docker compose exec db psql -U wedding -d wedding_rsvp -c "CREATE DATABASE wedding_rsvp_test;"   # for tests
npx prisma migrate deploy
npm run db:seed                      # fictional wedding + samples/guests-sample.csv
npm run dev                          # web (http://localhost:3000) + background worker
```

Log in with the dev password from `.env` (`ADMIN_PASSWORD`, default `change-me-dev`).
Then open **סימולטור וואטסאפ**, pick a guest, send an invitation, and reply as the guest.
You can also use the ready-made scenarios: ambiguous replies, cancellations, number changes, opt-out, duplicate webhooks, and delivery failures.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Next.js dev server + worker (`tsx watch`) |
| `npm run build` / `npm start` | Production build / server |
| `npm run worker` | Background worker (queue, reminders) |
| `npm test` | Unit + integration tests (Vitest, real PostgreSQL test DB) |
| `npm run test:e2e` | Playwright browser tests (starts its own server on :3100, test DB) |
| `npm run db:migrate` | Create/apply migrations in development |
| `npm run db:seed` | Fictional sample data (refuses to run in production) |
| `npm run hash-password -- "…"` | Generate `ADMIN_PASSWORD_HASH` for production |
| `npm run simulate:wedding -- --reset 300` | **Wipes guests** in the dev DB, then plays a fictional 300-guest wedding through the real pipeline and checks every dashboard statistic (simulator mode only) |

## Tests

* **Unit:** Hebrew NLU (all spec phrases plus edge cases), the conversation engine (full conversations, guard rails), phone normalization, Cloud API request bodies, the live-send safety latch, webhook signatures, and log redaction.
* **Integration** (PostgreSQL): full webhook → queue → engine → reply flows, duplicate webhooks, unknown senders, opt-out, takeover, pause, delivery failures, unsupported message types, the 24-hour window, budgets, the reply cap, reminders, import/export round trips, and Claude fallback (Claude mocked).
* **300-guest wedding** (`tests/integration/wedding-300.test.ts`): 30 scenarios: couples, families, totals then a breakdown, buttons, changes of mind, cancellations, ambiguous replies, escalation, corrections, over the guest limit, duplicate webhooks, opt-out, failed delivery, and no consent. Each of the 300 guests is checked against its exact expected outcome, and every dashboard statistic is checked against independently computed totals. Also checks for no duplicate messages, nothing stuck, and reminders only to eligible guests.
* **Reliability and safety** (`reliability.test.ts`, `setup.test.ts`, `claude-request.test.ts`): worker crash recovery, no blind resend after a crash, retry with backoff, then permanent failure; double-clicked sends; concurrent reminder runs; separate budgets; simulator mode making no network call even with credentials and approval set; simulator messages never sent in cloud mode; test-mode allow-listing; production config validation; X-Forwarded-For spoofing; the read-only connection check; and the exact Claude request shape (SDK mocked).
* **E2E** (Playwright): login, import, search, invitations, a full simulator conversation, the dashboard, manual edits, takeover, settings, pause, and exports.

Tests use the database `wedding_rsvp_test`. They refuse to run against a database whose name does not contain `test`.

## Documentation

* [ARCHITECTURE.md](ARCHITECTURE.md): components, data flow, conversation state machine, and security model
* [docs/WHATSAPP_SETUP.md](docs/WHATSAPP_SETUP.md): Meta app, phone number, templates, webhook, and going live
* [docs/CLAUDE_SETUP.md](docs/CLAUDE_SETUP.md): enabling Claude for reply understanding
* [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md): production deployment with Docker Compose
* `samples/guests-sample.csv`: fictional import example (Hebrew headers, one duplicate, one invalid number)

## Project layout

```
src/
  app/                     Next.js App Router (Hebrew RTL UI + API routes)
    (admin)/               dashboard, guests, import, simulator, settings, activity
    api/                   admin APIs, WhatsApp webhook, simulator APIs
  proxy.ts                 session gate for all pages/APIs
  lib/
    conversation/          NLU (rules + Claude), pure state machine, Hebrew copy, inbound processor
    whatsapp/              Cloud API provider, simulator, webhook parsing, outbound policies
    queue/                 PostgreSQL job queue + handlers
    guests/                import, export, admin services
    reminders.ts, invitations.ts, settings.ts, stats.ts, auth.ts, logger.ts …
  worker/index.ts          background worker process
prisma/                    schema, migrations, seed
tests/                     unit / integration / e2e
```
