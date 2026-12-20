# Wedding RSVP 💍

A self-hosted system for sending wedding invitations over WhatsApp and managing RSVPs in Hebrew.
Each guest receives a personal WhatsApp template message with a unique link to a Hebrew RTL RSVP website. On the website the guest answers yes, no or undecided, sets the number of adults and children with +/− counters, and can update the answer until the deadline. No account is needed, and no AI service is involved.

* **Personal RSVP website** (`/rsvp/<token>`):
  * mobile first, botanical design: cream, pistachio, caramel and brown, with olive branches and lavender (inline SVG), Frank Ruhl Libre headings;
  * the couple's photographs: a full-width hero with the names and date, and a "רגעים שלנו" gallery (swipeable carousel on phones, a three-column grid of even tiles cropped around each photo's focus point on desktop, full-screen lightbox showing the whole photo with arrows, keyboard and swipe);
  * countdown cards, Waze and Google Maps buttons, add to calendar;
  * multiple-choice answers sized to each invitation (adults, children, live total);
  * food requirements (vegan or vegetarian meal counts, allergies with mandatory details) and transportation (with a mandatory pickup location);
  * a confirmation screen; answers can be edited until the deadline.
  * Section order: sticky cream navigation (links + menu) → hero photo with a wavy edge → "עד החתונה נשארו" countdown cards → RSVP in a pistachio panel (pill answers, question boxes) → gallery → details band (reception time, date, venue) → Waze/Google Maps/calendar → footer.
  * Icons are thin-outline lucide-react vectors (strokeWidth 1.5); the public site contains no emojis, and emojis typed into Settings texts are stripped before display (`src/lib/rsvp/text.ts`).
  * **Photos** (admin → "תמונות באתר"): upload, replace, reorder, choose the hero photo and its focus point, write alt texts. Web versions are AVIF/WebP in several widths with all metadata (EXIF, GPS) removed; the untouched originals stay private in `data/uploads/photos/originals`. Photos are personal and are never committed to Git.
  * The admin decides which questions appear and which are mandatory. The dashboard, filters and Excel export include meals, allergies and transport.
  * Texts, images, colors and switches are all editable in Settings.
* **Secure links:** random unguessable tokens, revoke or regenerate from the guest page, anti-enumeration rate limits, and no ids or phone numbers in URLs.
* **Campaigns:** Save the Date, official invitation, final confirmation and reminder.
  * Each kind has its own approved template with a dynamic URL button.
  * The history is kept.
  * Save the Date answers are tracked separately and never counted as confirmed.
* The original WhatsApp **chatbot** flow is still available as an optional legacy mode (off by default).
* Hebrew RTL admin dashboard: totals, adults and children, response rate, per-group stats, a searchable guest table, conversation viewer, manual edits, and Excel/CSV export
* Guest import from Excel, CSV, a pasted list, or manual entry. Israeli numbers are normalized to `+972` and duplicates are blocked
* Official **WhatsApp Cloud API** only: templates, an image header, reply buttons, delivery statuses, and a signed webhook
* Legacy chatbot only: **Claude** (structured JSON output, validated against a schema) or a built-in Hebrew rule parser for understanding replies. A **deterministic state machine** decides what happens next. The AI never writes to the database
* Off switches for sending and reminders (`WHATSAPP_SENDING`, `REMINDERS`, Settings). The website keeps working while they are off. Stale messages and outdated reminders are dropped after a long pause
* Backup and restore of all data, including images (`npm run db:backup` / `db:restore`)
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
Then go to the guest list and click ↗ next to a guest to open their personal RSVP page, or use **תצוגת האתר** for a preview with a sample guest. To send invitations, use **קמפיינים**, then open the link from the message in **סימולטור וואטסאפ**. In simulator mode nothing is sent.
To try the legacy chatbot, switch the flow in Settings → "אתר אישורי ההגעה". The simulator has ready-made scenarios for it.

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
| `npm run db:backup` | Backup of all data and images → `backups/*.json.gz` |
| `npm run db:restore -- <file> [--replace]` | Restore a backup (refuses to overwrite existing guests without `--replace`; never resends queued messages) |
| `npm run photos:import -- <folder or manifest.json> [--replace]` | Add photographs in bulk (same processing as the admin page); a manifest sets order, alt texts, focus points and the hero |
| `npm run hash-password -- "…"` | Generate `ADMIN_PASSWORD_HASH` for production |
| `npm run simulate:wedding -- --reset 300` | **Wipes guests** in the dev DB, then plays a fictional 300-guest wedding through the real pipeline and checks every dashboard statistic (simulator mode only) |

## Tests

* **Unit:** Hebrew NLU (all spec phrases plus edge cases), the conversation engine (full conversations, guard rails), phone normalization, Cloud API request bodies, the live-send safety latch, webhook signatures, and log redaction.
* **Integration** (PostgreSQL): full webhook → queue → engine → reply flows, duplicate webhooks, unknown senders, opt-out, takeover, pause, delivery failures, unsupported message types, the 24-hour window, budgets, the reply cap, reminders, import/export round trips, and Claude fallback (Claude mocked).
* **300-guest wedding** (`tests/integration/wedding-300.test.ts`): 30 scenarios: couples, families, totals then a breakdown, buttons, changes of mind, cancellations, ambiguous replies, escalation, corrections, over the guest limit, duplicate webhooks, opt-out, failed delivery, and no consent. Each of the 300 guests is checked against its exact expected outcome, and every dashboard statistic is checked against independently computed totals. Also checks for no duplicate messages, nothing stuck, and reminders only to eligible guests.
* **Reliability and safety** (`reliability.test.ts`, `setup.test.ts`, `claude-request.test.ts`): worker crash recovery, no blind resend after a crash, retry with backoff, then permanent failure; double-clicked sends; concurrent reminder runs; separate budgets; simulator mode making no network call even with credentials and approval set; simulator messages never sent in cloud mode; test-mode allow-listing; production config validation; X-Forwarded-For spoofing; the read-only connection check; and the exact Claude request shape (SDK mocked).
* **RSVP website** (`tests/unit/rsvp-website.test.ts`, `tests/integration/rsvp-website.test.ts`):
  * Links: token format; valid, invalid, revoked and regenerated links.
  * Answers: submit, update, decline and undecided; guest limits, adults only, deadline, disabled and after the wedding.
  * Concurrency: duplicate and concurrent submissions; separation between guests; privacy of the public view and API.
  * Save the Date separation and statistics.
  * Campaigns: dedupe, consent, missing link and concurrent sends.
  * The Cloud API URL-button body; reminders with links, off switches and lateness; stale and after-wedding messages; sending disabled.
  * WhatsApp replies in the website flow; backup and restore.
* **E2E** (Playwright):
  * The legacy suite: login, import, search, invitations, a full simulator conversation, the dashboard, manual edits, takeover, settings, pause and exports.
  * The website (`website.spec.ts`): desktop and iPhone viewports, RTL, no horizontal overflow, counters and limits, submit and update, invalid links and headers, the calendar file, admin preview, copy, regenerate and revoke a link, a campaign, and dashboard statistics.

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
    (admin)/               dashboard, guests, campaigns, import, simulator, settings, activity
    rsvp/[token]/          public RSVP website (+ calendar file)
    api/                   admin APIs, public RSVP API, WhatsApp webhook, simulator APIs
  proxy.ts                 session gate for all pages/APIs
  lib/
    rsvp/                  personal links, submission rules, abuse guard, time/calendar helpers
    conversation/          inbound processor; legacy chatbot: NLU (rules + Claude), state machine, Hebrew copy
    whatsapp/              Cloud API provider, simulator, webhook parsing, outbound policies
    queue/                 PostgreSQL job queue + handlers
    guests/                import, export, admin services
    campaigns.ts, invitations.ts, reminders.ts, backup.ts, settings.ts, stats.ts, auth.ts, logger.ts …
  worker/index.ts          background worker process
prisma/                    schema, migrations, seed
tests/                     unit / integration / e2e
```
