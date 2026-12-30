# PSC HR Backend

NestJS 11 + Prisma + PostgreSQL API for the [hr-system](../hr-system) SPA (PSC HR + Finance).

## Stack

| Layer | Choice |
|-------|--------|
| API | NestJS 11, REST, Swagger |
| DB | PostgreSQL + Prisma |
| Jobs | BullMQ + Redis |
| Auth | JWT access + refresh, TOTP in production, demo 2FA only for local/UAT |
| TZ | Asia/Phnom_Penh |

## Quick start

```bash
# Infra
docker compose up -d postgres redis
# Postgres is on host 5434. Redis is on host 6380.

cp .env.example .env
# DATABASE_URL host port is 5434 (compose mapping). REDIS_PORT is 6380.
# Set REDIS_ENABLED=false to boot without Redis.

npm install
npx prisma migrate deploy
npx prisma db seed
npm run start:dev
```

| URL | Purpose |
|-----|---------|
| http://localhost:3001/api | API base |
| http://localhost:3001/api/docs | Swagger UI |
| http://localhost:3001/api/docs-json | OpenAPI JSON |
| http://localhost:3001/api/health | Health |

SPA:

```bash
# hr-system/.env
VITE_API_BASE_URL=http://localhost:3001/api
```

## Demo logins

| Email | Password | Roles |
|-------|----------|-------|
| `admin@psc.local` | `Password123!` | system_admin, employee |
| `hr@psc.local` | `Password123!` | hr, employee |
| `finance@psc.local` | `Password123!` | finance_manager, employee |
| `manager@psc.local` | `Password123!` | manager, employee |
| `employee@psc.local` | `Password123!` | employee |

Login returns tokens for every role. Production rejects seed passwords.

Employee IDs match SPA personas (`emp-01`, `emp-04`, `emp-06`, `emp-03`, `emp-10`).

## Auth flow

1. `POST /api/auth/login` → tokens
2. `Authorization: Bearer <accessToken>` on subsequent calls
3. `POST /api/auth/refresh` / `POST /api/auth/logout`

RBAC uses the same Module × Action × Scope matrix as the SPA (`src/common/roles`).

## Money bridges

| Action | Event | Finance result |
|--------|-------|----------------|
| `POST /api/payroll-psc/runs/:id/approve-md` | `payroll.psc.approved` | draft `FinPayrollPosting` |
| `POST /api/accounts-payable/requests/:id/approve` (USD) | `ap.document.approved` | draft `FinApPaymentProposal` |

Events are idempotent via `IntegrationEvent.eventId`.

## Workers

With `REDIS_ENABLED=true` and Redis up:

- Queues: `punch-reminders`, `telegram`, `exports`
- Enqueue: `POST /api/workers/*`
- See `src/workers/README.md`

`TELEGRAM_BOT_TOKEN` stays in backend `.env` only — never in the SPA.

## Scripts

| Script | Description |
|--------|-------------|
| `npm run start:dev` | API watch mode |
| `npm run build` | Compile |
| `npm run prisma:migrate` | `prisma migrate dev` |
| `npm run prisma:seed` | Seed demo users + permissions |
| `docker compose up -d` | Postgres + Redis |

## Env

See `.env.example` for `DATABASE_URL`, `JWT_*`, `REDIS_*`, `SWAGGER_ENABLED`, `TELEGRAM_BOT_TOKEN`.

### Firebase web push

Use the existing PSC HRM Firebase web app. In Firebase Project settings, copy the public web config and generate a Web Push certificate key under Cloud Messaging. Set `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`, and `VITE_FIREBASE_VAPID_KEY` in the frontend build environment before deploying the HTTPS site.

Store the Firebase Admin service-account JSON for the same project on the server only. Set `FIREBASE_CREDENTIALS_PATH` to that file, or inline it as `FIREBASE_SERVICE_ACCOUNT_JSON`. Keep it out of the frontend and source control. Deploy the Prisma migration before enabling push on the backend.

In **Notifications**, select **Enable browser push**, allow permission, and select **Send FCM test**. **Copy FCM token** copies the current browser’s token for diagnosing delivery. Notification sound is a per-account preference on the current browser. Background notification sound is controlled by the browser and operating system.

Workflow alerts are saved in the recipient's Notifications inbox. When Firebase push is configured, an outbox worker claims committed alerts, groups pending push messages per recipient, and retries temporary failures. Push payloads contain no workflow details. Apply `20261229105000_notification_push_outbox` before deploying the workflow notification update.
