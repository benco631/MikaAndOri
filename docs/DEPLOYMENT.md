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

## 2. Configure `.env`

```bash
cp .env.example .env
```

Set at least:

| Variable | Value |
|---|---|
| `POSTGRES_PASSWORD` | a long random password (also read by docker compose) |
| `APP_BASE_URL` | `https://rsvp.example.com` (WhatsApp fetches the invitation image from here) |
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

```bash
docker compose exec -T db pg_dump -U wedding wedding_rsvp | gzip > backup-$(date +%F).sql.gz
```

Also back up the `uploads` volume (the invitation image). The database contains guest personal data: store backups encrypted and delete them after the wedding.

## 6. Operations

* **Pause everything:** the pause button in the dashboard header (automated invitations, reminders, and bot replies wait in the queue).
* **Failed jobs:** "יומן ותור" lists failed and dead jobs and today's usage.
* **Scaling:** you can run several `worker` replicas safely (`SKIP LOCKED`). For several `web` replicas, add rate limiting at the proxy (the built-in limiter is per process).
* **Logs** are JSON lines with phone numbers and message text redacted. Use `LOG_LEVEL=warn` for quieter output.
* **After the wedding:** export the data (Settings → פרטיות ונתונים), then "מחיקת כל נתוני האורחים", and delete backups.
