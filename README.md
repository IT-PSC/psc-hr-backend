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

## Dedicated demo seed

The seed is a reset for a dedicated database. It requires `ALLOW_DEMO_SEED=true` and a loopback database name ending in `_demo` or `_uat`. Configure separate local file storage for the demo. For the local demo instance provisioned in this workspace, run from the backend directory:

```sh
export DATABASE_URL="postgresql://m4:$(cat ../.demo-local/db-password)@127.0.0.1:55438/psc_hrm_demo"
export DIRECT_URL="$DATABASE_URL"
export FILE_STORAGE_DIR="$PWD/../.demo-local/storage"
npx prisma migrate deploy
ALLOW_DEMO_SEED=true npm run prisma:seed
```

Use `ALLOW_DEMO_SEED=true npm run prisma:seed:missing` with the same overrides to add the module fixtures to an existing demo without a reset. For the demo AP document `DEMO-AP-002`, sign in as `ap-checker@psc.local` to check it and `ap-approver@psc.local` to approve it. These demo-only accounts use the documented demo password and OTP.

For the existing Docker Compose development database at `localhost:5434/psc_hr`, use `ALLOW_DEMO_SEED=true npm run prisma:seed:local-demo` with that database configured in `.env`. The command verifies the original demo accounts and employee IDs before adding fixtures. It preserves existing records and workflow progress.

To browse it, keep those environment overrides and start the API locally with external services disabled:

```sh
REDIS_ENABLED=false FIREBASE_PUSH_ENABLED=false TELEGRAM_BOT_TOKEN= \
  CLOUDINARY_URL= CLOUDINARY_CLOUD_NAME= CLOUDINARY_API_KEY= CLOUDINARY_API_SECRET= \
  AUTH_DEMO_2FA=true npm run start:dev
```

Point the frontend's `VITE_API_BASE_URL` at the local API. Set `DEMO_REFERENCE_DATE` to a date in YYYY-MM-DD format to reproduce the same six preceding complete months.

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
