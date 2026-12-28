# Workers (BullMQ + Redis)

Queues registered in `src/modules/queue`:

| Queue | Processor | Purpose |
|-------|-----------|---------|
| `punch-reminders` | `PunchRemindersProcessor` | In-app reminder, plus Telegram when the employee enabled a chat id |
| `telegram` | `TelegramProcessor` | Outbound Telegram via `TELEGRAM_BOT_TOKEN` |
| `exports` | `ExportsProcessor` | Scoped CSV → requester-only `StoredFile` + notification |

Job runs are audited in `JobRun` (`GET /api/workers/jobs`).

## Local Redis

```bash
docker compose up -d redis
```

Compose publishes Redis on host port **6380** so this API does not share another local Redis on 6379. Set `REDIS_PORT=6380` in `.env`.

Production requires Redis. Set `REDIS_ENABLED=false` only for local API boot without workers; punch and Telegram enqueue then record `skipped` jobs. Export still runs inline when Redis is disabled.

The API scans attendance every minute and enqueues each due check-in/check-out reminder once per employee per Phnom Penh day. Telegram is sent only when that employee set `telegramEnabled`. The destination chat id is the company value saved by HR Admin / System Admin, otherwise `TELEGRAM_DEFAULT_CHAT_ID`. Employees, managers, and finance cannot type their own chat id.

## HTTP enqueue helpers (JWT + permission)

- `POST /api/workers/punch-reminder`
- `POST /api/workers/telegram`
- `POST /api/workers/export`
- `GET /api/workers/jobs?queue=`

`TELEGRAM_BOT_TOKEN` / `TELEGRAM_DEFAULT_CHAT_ID` stay in backend `.env` only — never in the SPA. The SPA may receive the public bot username and `https://t.me/<bot>?start=connect` so a new user can open the bot and tap Start.
