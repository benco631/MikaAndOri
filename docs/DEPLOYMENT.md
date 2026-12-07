# Production deployment

The repository ships one Docker image that runs the web app, the worker, and migrations, plus a Compose file.

## 1. Server

A small Linux VM (1 vCPU / 2 GB RAM is plenty) with Docker, and a domain pointing to it.
Webhooks require **HTTPS**, so put a reverse proxy with automatic TLS in front, for example Caddy:

```
# /etc/caddy/Caddyfile
rsvp.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

Compose binds the app and Postgres to `127.0.0.1` only. Only the proxy is exposed.
Caddy appends the client address to `X-Forwarded-For`, so set `TRUST_PROXY=yes` to rate-limit logins per client.
Without it, all clients share one login rate-limit bucket. That is safe, but a brute-force attempt can briefly lock you out too. Never set it when the app is reachable directly.

## 2. Configure `.env`

```bash
cp .env.example .env
```

Set at least:

| Variable | Value |
|---|---|
| `POSTGRES_PASSWORD` | a long random password (also read by docker compose) |
| `APP_BASE_URL` | `https://rsvp.example.com`. Personal links (`/rsvp/<token>`) are built from it, and WhatsApp fetches the invitation image from here. It must match the URL in the Meta templates' button |
| `TRUST_PROXY` | `yes` behind Caddy/nginx (see above). Needed for per-client rate limits on the public RSVP pages too |
| `WHATSAPP_SENDING` | `enabled` (default) or `disabled`. When disabled, nothing is sent and queued messages wait, while the RSVP website keeps working |
| `REMINDERS` | `enabled` (default) or `disabled`. A server-level off switch for automatic reminders (there is also a switch in Settings) |

In production the app **refuses to start** with the development `SESSION_SECRET` or without `ADMIN_PASSWORD_HASH`. In cloud mode it also refuses the placeholder webhook secrets. Security headers (CSP `frame-ancestors`, HSTS) are added automatically in production.
| `ADMIN_PASSWORD_HASH` | output of `npm run hash-password -- "long passphrase"` (single-quoted, as printed) |
| `ADMIN_PASSWORD` | empty (ignored in production anyway) |
| `SESSION_SECRET` | 48+ random characters |
| `WHATSAPP_*` | see [WHATSAPP_SETUP.md](WHATSAPP_SETUP.md). Keep `WHATSAPP_LIVE_SEND_APPROVED` empty until you're ready |
| `NLU_MODE` / `ANTHROPIC_API_KEY` | see [CLAUDE_SETUP.md](CLAUDE_SETUP.md) |

`DATABASE_URL` is set by Compose for the containers.

## 3. Start

```bash
docker compose --profile app up -d --build
docker compose logs -f web worker
```

Startup order: `db` (healthy) → `migrate` (`prisma migrate deploy`) → `web` + `worker`.
Check `https://rsvp.example.com/api/health` → `{"ok":true}`.

## 4. Updates

```bash
git pull
docker compose --profile app up -d --build   # migrations run automatically
```

## 5. Backups

The app has its own backup format. It is portable between servers and includes the uploaded images:

```bash
npm run db:backup                                   # → backups/wedding-backup-<time>.json.gz
npm run db:restore -- backups/wedding-backup-….json.gz            # only into an empty database
npm run db:restore -- backups/wedding-backup-….json.gz --replace  # overwrite everything
```

In containers, run these with `docker compose exec web npm run db:backup`. The admin can also download a backup from Settings → פרטיות ונתונים.

A restore never sends messages: anything that was still queued is marked as skipped, and guests' personal links keep working. A plain `pg_dump` also works:

```bash
docker compose exec -T db pg_dump -U wedding wedding_rsvp | gzip > backup-$(date +%F).sql.gz
```

If you use `pg_dump`, also back up the `uploads` volume (the invitation image). Backups contain guest personal data: store them encrypted and delete them after the wedding.

## Lightweight hosting and long pauses

* **Website only.** With `WHATSAPP_SENDING=disabled`, the app needs only `web` and Postgres. The worker can stay stopped, and guests can still open their links and answer. A small VM, or any Node host with a managed Postgres, is enough.
* **Resuming after weeks or months.** Old queued messages are dropped when they expire (reminders after 12h, invitations and campaigns after 7 days). Reminder rules that became due more than 48 hours ago are skipped. Nothing automated is sent after the wedding day. So restarting the worker never sends outdated reminders. Check the dashboard, then send a new campaign if needed.

## 6. Operations

* **Pause everything:** the pause button in the dashboard header (automated invitations, reminders, and bot replies wait in the queue).
* **Failed jobs:** "יומן ותור" lists failed and dead jobs and today's usage (invitations/reminders and conversation replies are counted separately).
* **Worker health:** the worker writes a heartbeat every minute. The setup page shows it, and warns if none was seen for 3 minutes. Every minute the worker also requeues jobs from a crashed worker (after 10 minutes) and deletes finished jobs older than 7 days and webhook dedupe keys older than 30 days.
* **Restarts are safe:** queued work is in Postgres. A message whose send was interrupted by a crash is never resent automatically. It is flagged on the guest for you to check.
* **Scaling:** you can run several `worker` replicas safely (`SKIP LOCKED`). For several `web` replicas, add rate limiting at the proxy (the built-in limiter is per process).
* **Logs** are JSON lines with phone numbers and message text redacted. Use `LOG_LEVEL=warn` for quieter output.
* **After the wedding:** export the data (Settings → פרטיות ונתונים), then "מחיקת כל נתוני האורחים", and delete backups.
