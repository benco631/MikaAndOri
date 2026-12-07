# Architecture

## Components

```
                ┌──────────────── Next.js (web) ────────────────┐
 Admin ───────► │ RTL dashboard · admin APIs · proxy (session)  │
 (browser)      │                                               │
 Meta ────────► │ /api/webhooks/whatsapp  (HMAC verified)       │──┐ store message (idempotent)
 WhatsApp       └───────────────────────────────────────────────┘  │ enqueue job
                                                                   ▼
                                     ┌───────── PostgreSQL ─────────┐
                                     │ Guest · Message · Job · Audit│
                                     │ Settings · UsageCounter      │
                                     └──────────────────────────────┘
                                                   ▲
                ┌──────────────── Worker ──────────┴────────────────┐
                │ claim jobs (FOR UPDATE SKIP LOCKED)               │
                │  process_inbound → NLU → decide() → replies       │
                │  send_message   → policy checks → WhatsApp API    │
                │  schedule_reminders (every 5 min)                 │
                └───────────────────────────────────────────────────┘
```

* **Web**: Next.js 16 App Router. Server components read the DB directly. Client components call the admin JSON APIs.
* **Worker**: a separate Node process (`src/worker/index.ts`). Any number of workers can run safely.
* **Queue**: the `Job` table. Jobs survive restarts and are claimed with `SKIP LOCKED`. Failed jobs retry with exponential backoff (5s·2ⁿ, up to 1h) and become `DEAD` after `maxAttempts`. `DeferError` postpones a job without using an attempt (pause, budget). Jobs stuck in `RUNNING` for 10 minutes (crashed worker) are recovered by the worker's once-a-minute maintenance. Maintenance also deletes finished jobs after 7 days and webhook dedupe keys after 30 days, and writes a heartbeat to `SystemState` for the setup page.

## Inbound message flow

1. Meta POSTs to `/api/webhooks/whatsapp`. The `X-Hub-Signature-256` header is checked against the raw body with `WHATSAPP_APP_SECRET`, using a timing-safe comparison.
2. Each message is stored as a `Message` row. `waMessageId` is **unique**, so Meta's retries and duplicate deliveries are dropped. A `process_inbound` job is enqueued with idempotency key `inbound:<wamid>`.
3. Status updates (`sent/delivered/read/failed`) are deduplicated through `WebhookEvent` and applied **monotonically**: `read` never goes back to `delivered`, and a late `failed` never overrides a confirmed delivery.
4. The worker runs `processInbound`:
   * unknown sender → stored, never answered
   * opted out → stored, ignored
   * human takeover → stored, flagged for the admin, no automatic reply
   * messaging paused → deferred
   * auto-reply cap per guest per day reached → flagged (loop protection)
   * otherwise: **interpret** (buttons map directly; text goes to NLU) → **decide** (pure) → **apply** in one transaction with the guest row locked (`SELECT … FOR UPDATE`) → replies are queued with idempotency keys `reply:<messageId>:<n>`

## Understanding replies vs. deciding what to do

```
guest text ──► NLU ──► Interpretation (JSON, zod-validated) ──► decide(state, guest, wedding, interp) ──► Decision
                │                                                     (pure function, unit tested)
                ├─ rules  (src/lib/conversation/nlu-rules.ts, deterministic Hebrew parser)
                └─ claude (src/lib/conversation/nlu-claude.ts, structured output, no tools)
```

* `Interpretation` = `{ intent, adults, children, total, bare_number, ambiguous }`. The schema is validated twice: by Claude's structured-output format and again with zod.
* Claude's prompt fences the guest text as `<guest_message>` and labels it untrusted data. The model can only *describe* the message. It cannot change state, call tools, or reach the database.
* In `claude` mode, trivial replies ("כן", "לא") skip the model. Any API error, refusal, schema failure, or exhausted daily AI budget falls back to the rule parser.

### Conversation state machine (`src/lib/conversation/engine.ts`)

Stored in `Guest.conversationState`:

```
not_invited ─invite─► awaiting_rsvp ─yes─► awaiting_adults ─► awaiting_children ─► awaiting_confirmation ─confirm─► confirmed
                          │  │                   ▲   total w/o split ─► awaiting_breakdown ──┘          │   ▲         │
                          │  └─no──► declined ◄──┼──────────── "לא נוכל" (any stage) ─────────────────┘   │   change ┘
                          └─maybe─► undecided    └──────── "צריך לתקן" / mismatch / over max ◄─────────────┘
any stage ─"הסירו אותי"─► opted_out (terminal)
```

Invariants:

* **Confirmation only after the summary:** `rsvpStatus=CONFIRMED` is set only from `awaiting_confirmation` when the guest says yes.
* **No guessing:** a total without a breakdown asks "מתוך N, כמה מבוגרים?". Children are derived only by arithmetic from stated values. Exception: when children are not invited, adults = total, and the guest still confirms the summary.
* **Changes are safe:** a confirmed guest keeps their confirmed numbers until new numbers are confirmed.
* **Limits:** over `maxGuests` or over 30 people → ask again and flag for the admin. Sums that don't match → ask again.
* **Unclear replies:** a short clarification, re-asking the pending question. After 3 unclear replies the conversation escalates to a human, and the bot stops replying to unclear messages.
* **Answered guests:** "thanks" gets no reply (avoids loops). Unrelated questions are forwarded to the couple once.

## Outbound policies (`src/lib/whatsapp/outbound.ts`)

Checked by the worker **immediately before** every send:

| Rule | Effect |
|---|---|
| Cloud mode, message created in simulator mode (`payload.mode`) | skipped `created_in_simulator` |
| Cloud mode, safe test mode on, number not on the test list | skipped `test_mode` (invitation returns to "not sent") |
| Guest opted out | skipped (only the opt-out acknowledgement is allowed) |
| Messaging paused | automated messages deferred; admin messages allowed |
| Human takeover | bot replies skipped |
| Template message without `consentStatus=GRANTED` | skipped + flagged |
| Free-form/interactive message outside 24h of the guest's last message | skipped + flagged (WhatsApp customer-service window) |
| Daily template budget (`dailyMessageLimit`, default 250 = Meta's starting tier) reached | invitation/reminder deferred 1h |
| Daily reply budget (`dailyReplyLimit`) reached | conversation reply deferred 1h (separate budget, so invitations never starve replies) |
| Retryable API error (429, 5xx, throttling codes, connection failure) | back to `QUEUED`, budget refunded, retried with backoff |
| Permanent API error or timeout | `FAILED`, guest flagged with a Hebrew explanation of the Meta error code |

**At-most-once sending.** A message is moved `QUEUED → SENDING` atomically before the provider call. If a worker finds a message still in `SENDING`, the process died mid-call, so it is marked `FAILED` ("send_interrupted") and flagged, not resent. A timeout is handled the same way, because Meta may have accepted the message. For wedding invitations, a possible missed message the admin can see is better than a duplicate the guest receives.

**Webhook atomicity.** An inbound message row and its `process_inbound` job are created in one transaction. A status update and its dedupe key are also one transaction. Delivery statuses never go backwards. A delivered/read receipt beats "failed" in either order, because it proves receipt.

Invitations and reminders are **templates** (allowed outside the window). Bot replies are **free-form or interactive buttons** (only inside the window, which is always open right after the guest writes).

Duplicate prevention: invitations use key `invite:<guest>:<n>` and are skipped when an active invitation exists (unless the admin explicitly resends). Reminders use `reminder:<guest>:<invitedAt>:<rule>`.

## Reminders (`src/lib/reminders.ts`)

Rules are `after_invite N days` or `before_deadline N days`. Every 5 minutes the worker sends **at most one** reminder per eligible guest: the latest rule that is due. Missed older rules are skipped rather than sent in a burst. Reminders are spaced at least 20h apart, stop after the deadline, and are not sent between 21:00 and 09:00 or on Shabbat (Friday 14:00 to Saturday night), Israel time.

Eligible: `PENDING` or `UNDECIDED`, invitation sent, consent granted, not under takeover.

## Security model

* **Admin auth**: one admin password (bcrypt hash in production) → HS256 JWT in an `httpOnly`, `SameSite=Strict`, `Secure` (production) cookie, 12-hour TTL. Login is rate-limited (10 per 15 min). The client address comes from the right-most `X-Forwarded-For` entry only with `TRUST_PROXY=yes`; otherwise the header is ignored, because it is spoofable. In production the app refuses to start with the development session secret or without a password hash. In cloud mode it also refuses placeholder webhook secrets.
* **Gatekeeping**: `src/proxy.ts` blocks every page and API except login, the webhook, health, and media. `adminRoute()` checks the session again, rejects cross-origin mutations (Origin check), and rate-limits per IP.
* **Webhook**: HMAC-SHA256 over the raw body and a size cap. Only requests with a bad signature are rate-limited, so genuine Meta deliveries are never throttled. The verify-token handshake uses a timing-safe comparison.
* **Untrusted input**: guest text is length-capped and stripped of control characters, and is only ever interpreted into a fixed schema. Spreadsheet exports neutralize formula injection (`=`, `+`, `-`, `@`). Uploads are checked by magic bytes and stored under random names.
* **PII**: the logger redacts phone-like numbers and sensitive keys. Audit logs store IDs and counts, never names, numbers, or message text. Cloud API error messages are not logged verbatim, because they may echo phone numbers.
* **Data rights**: per-guest JSON export, full export, per-guest deletion (messages cascade), and "delete all guest data". All of these are audited.
* **Secrets**: only environment variables (`.env` is git-ignored).

### Known limits

* The rate limiter is in-memory per web process. If you run several web instances, add a limiter at the reverse proxy.
* Single admin account (no roles).
* Template wording is defined in Meta. The app sends parameters ({{1}}…{{6}}) and renders a local preview for the dashboard and simulator.
