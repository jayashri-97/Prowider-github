# Prowider — Lead Generation & Automatic Distribution System

Full-stack technical assignment built with **Next.js 15 (App Router, TypeScript)**, **PostgreSQL**, **Prisma ORM**, **Server-Sent Events (SSE)**, and **HMAC-SHA256 verified payment webhooks**.

> **Live Demo URL:** _(Add your deployed Vercel/Render URL here after deployment)_  
> **Repository:** _(Add your GitHub repository URL here)_  
> **Test Tools Passkey:** Configured via `ADMIN_TEST_KEY` environment variable (do not commit production secrets).

---

## Features Implemented

| Requirement | Route / Endpoint | Highlights |
| --- | --- | --- |
| Public Customer Enquiry Form | `/request-service`, `POST /api/leads` | No pre-selected service, Zod validation, DB-level `UNIQUE (mobile_normalized, service_id)` duplicate check across concurrent requests |
| Automatic Lead Distribution | `src/lib/lead-distribution.ts` | Persistent rules & round-robin cursors stored in PostgreSQL, mandatory provider enforcement, `FOR UPDATE` row locking, deadlock-free lock ordering, `PENDING_ALLOCATION` with recorded reason if mandatory/pool unavailable |
| Provider Dashboard | `/dashboard`, `GET /api/dashboard` | Displays all 8 providers, services offered, monthly quota (`10`), leads received, remaining quota, search, service filter, pagination |
| Automatic Real-Time Updates | `GET /api/events/stream` | PostgreSQL-backed SSE stream (works across multi-instance/serverless deployments!) with automatic reconnect + polling fallback and card highlight flashes |
| Subscription & Payment Webhooks | `POST /api/subscribe`, `POST /api/webhook/payment-success` | Creates `PENDING` payment only; HMAC-SHA256 raw-body verification with `crypto.timingSafeEqual`; `event_id` uniqueness; payment state guard; handles `payment.failed`; full webhook audit history |
| Error Handling & Recovery | `src/lib/notifications.ts`, `/api/test/retry-notification`, `/api/test/retry-allocation` | Email failures never roll back or lose leads; records failure reason & attempts; safe retry never creates duplicate assignments |
| Protected Testing Panel | `/test-tools`, `/api/test/*` | Passkey-protected (`ADMIN_TEST_KEY` + signed HttpOnly cookie); generate 1/10/20 simultaneous leads, duplicate rule test, webhook simulator (success, failed, duplicate, invalid signature), provider active toggle, retry controls |

---

## Allocation Rules

Every assigned lead goes to **exactly 3 unique providers**. Each provider has a monthly quota of **10 leads**.

| Service | Mandatory Provider(s) | Rotation Pool | Picked from Pool |
| --- | --- | --- | --- |
| **Service 1** | Provider 1 | Providers 2, 3, 4 | 2 |
| **Service 2** | Provider 5 | Providers 6, 7, 8 | 2 |
| **Service 3** | Providers 1, 4 | Providers 2, 3, 5, 6, 7, 8 | 1 |

**Provider Setup**
- **Providers 1–4:** Service 1 and Service 3
- **Providers 5–8:** Service 2 and Service 3

---

## Database Design

All critical business state is stored in **PostgreSQL** (no SQLite, JSON files, or in-memory storage).

```mermaid
erDiagram
  SERVICES ||--o{ PROVIDER_SERVICES : offered_by
  PROVIDERS ||--o{ PROVIDER_SERVICES : offers
  SERVICES ||--|| SERVICE_ALLOCATION_RULES : has_rule
  SERVICES ||--o{ LEADS : receives
  LEADS ||--o{ LEAD_ASSIGNMENTS : distributed_as
  PROVIDERS ||--o{ LEAD_ASSIGNMENTS : receives
  LEADS ||--o{ NOTIFICATIONS : triggers
  PROVIDERS ||--o{ NOTIFICATIONS : notified_for
  PROVIDERS ||--o{ PAYMENTS : requests
  PAYMENTS ||--o{ PAYMENT_EVENTS : logs
```

### Key Database-Level Constraints
- `leads`: `UNIQUE (mobile_normalized, service_id)` — enforces duplicate enquiry rule atomically even under simultaneous submissions.
- `lead_assignments`: `UNIQUE (lead_id, provider_id)` — guarantees no provider ever receives the same lead twice.
- `notifications`: `UNIQUE (lead_id, provider_id, channel)` — guarantees retries never create duplicate notification rows.
- `providers`:
  - `CHECK (monthly_quota > 0)`
  - `CHECK (leads_used >= 0 AND leads_used <= monthly_quota)` — hard ceiling preventing quota overflow even if application bugs occur.
- `payments`: `UNIQUE (payment_ref)`.
- `payment_events`: `UNIQUE (event_id)` — guarantees duplicate webhook deliveries are ignored atomically.
- `service_allocation_rules`: stores `mandatory_provider_ids`, `pool_provider_ids`, and persistent `rotation_cursor` so round-robin state survives server restarts.
- `realtime_events`: append-only `BIGSERIAL` event log powering cross-instance SSE dashboard updates.

---

## How Lead Distribution & Concurrency Are Handled

All lead creation and distribution runs inside a single PostgreSQL transaction in [`src/lib/lead-distribution.ts`](src/lib/lead-distribution.ts):

1. **Insert Lead First**: Inserting into `leads` immediately triggers PostgreSQL's `UNIQUE (mobile_normalized, service_id)` constraint. Concurrent duplicate submissions cleanly roll back and return `409 Conflict` without touching any provider quota or rotation cursor.
2. **Deterministic Lock Ordering (Deadlock-Free)**:
   - Lock order is strictly `leads` → `service_allocation_rules` → `providers` (sorted ascending by `id`).
   - Payment webhooks lock `payments` → `providers`.
   - No cycle can exist in the lock graph, preventing deadlocks even during 20 simultaneous mixed-service bursts.
3. **Mandatory Rule Enforcement**: Every mandatory provider is checked for `is_active = true` and `leads_used < monthly_quota`. If any mandatory provider is inactive or exhausted, the lead is marked `PENDING_ALLOCATION` with the exact reason recorded and **0 partial assignments**.
4. **Persistent Round-Robin Rotation**: Walking forward from `(rotation_cursor + 1) % pool.length`, the allocator selects eligible pool providers and persists the new `rotation_cursor` in PostgreSQL. Restarting the app never resets rotation order.
5. **Atomic Guarded Quota Increment**:
   ```sql
   UPDATE providers
   SET leads_used = leads_used + 1, updated_at = NOW()
   WHERE id = $1 AND is_active = true AND leads_used < monthly_quota
   ```
   The transaction asserts `rowCount === 1` for all 3 selected providers; any failure rolls back the entire allocation atomically.
6. **Notification Isolation**: Notification rows (`PENDING`) are created inside the transaction, while actual email dispatch runs **after commit**. If sending fails, the lead and all 3 assignments remain safely stored, and the notification row is marked `FAILED` for retry.
7. **Retryable Transaction Errors**: Transient serialization/deadlock errors (`P2034`, `40001`, `40P01`) automatically retry up to 3 times with jitter.

---

## Webhook Security & Duplicate Event Prevention

Implemented in [`src/lib/webhook-security.ts`](src/lib/webhook-security.ts) and [`src/lib/payments.ts`](src/lib/payments.ts):

1. **Raw Body HMAC-SHA256 Verification**: `POST /api/webhook/payment-success` reads the raw byte string (`await req.text()`) before JSON parsing and validates the `x-webhook-signature: sha256=<hex>` header using `crypto.timingSafeEqual` against `process.env.WEBHOOK_SECRET`.
2. **Invalid Signature Isolation**: Forged signatures are rejected with `401 Unauthorized` and logged under a synthetic `invalid_<uuid>` key so attackers cannot poison a legitimate gateway `event_id`.
3. **Atomic Idempotency**: Every valid webhook inserts its `event_id` into `payment_events` (`UNIQUE`). Replayed or concurrent duplicate deliveries hit the unique constraint, increment `delivery_count` for visibility, return `200 OK` (`DUPLICATE_IGNORED`), and **never reset quota again**.
4. **Payment State Machine Guard**: Inside `SELECT ... FROM payments WHERE payment_ref = $1 FOR UPDATE`, only `PENDING` payments can transition to `SUCCEEDED` or `FAILED`. Even a brand new `event_id` referencing an already-settled payment is recorded as `IGNORED_ALREADY_SETTLED` without resetting quota.
5. **Protected Test Tools**: `WEBHOOK_SECRET` never leaves the server. `/test-tools` and all `/api/test/*` routes require authenticating with `ADMIN_TEST_KEY`, which issues an HMAC-signed HttpOnly session cookie. Ordinary visitors cannot call test webhooks or activate subscriptions.

---

## Local Setup & Installation

### 1. Prerequisites
- Node.js 20+ (tested on Node 24)
- PostgreSQL 15+ (local install, Docker, Neon, or Supabase)

### 2. Clone & Install
```bash
git clone <your-repo-url>
cd Prowider
npm install
```

### 3. Configure Environment Variables
Copy `.env.example` to `.env`:
```bash
cp .env.example .env
```

| Variable | Required | Description |
| --- | --- | --- |
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `WEBHOOK_SECRET` | Yes | Shared secret for HMAC-SHA256 webhook verification |
| `ADMIN_TEST_KEY` | Yes | Passkey to unlock `/test-tools` and `/api/test/*` |
| `SESSION_SECRET` | Yes | Secret used to sign HttpOnly session cookies |
| `SIMULATE_NOTIFICATION_FAILURE_RATE` | No | Optional `0`–`1` failure probability for email testing |

### 4. Start PostgreSQL (optional Docker helper)
```bash
docker compose up -d
```

### 5. Run Migrations & Seed Database
```bash
npm run db:generate
npm run db:migrate:deploy
npm run db:seed
```
`prisma/seed.ts` is **idempotent**: it creates the 3 services, 8 providers, and 3 allocation rules without resetting `rotation_cursor` on re-runs.

### 6. Start Development Server
```bash
npm run dev
```
Open:
- `http://localhost:3000/request-service` — Customer Enquiry Form
- `http://localhost:3000/dashboard` — Real-Time Provider Dashboard (open alongside `/request-service` in a second tab!)
- `http://localhost:3000/test-tools` — Protected Testing Panel (unlock with `ADMIN_TEST_KEY`)

### 7. Automated Verification Script
With the server running locally:
```bash
npm run test:verify
```
Verifies DB health, duplicate enquiry constraint, mandatory assignment rule, `/api/test/*` auth protection, invalid/valid/duplicate webhooks, a 20-lead simultaneous burst, and quota invariants across all 8 providers.

---

## Deployment Guide (Vercel + Neon PostgreSQL)

1. **Create a PostgreSQL Database** on [Neon](https://neon.tech) or [Supabase](https://supabase.com) and copy the connection string (`DATABASE_URL`).
2. **Push Migrations & Seed** against your production DB:
   ```bash
   DATABASE_URL="postgresql://..." npx prisma migrate deploy
   DATABASE_URL="postgresql://..." npm run db:seed
   ```
3. **Deploy to Vercel**:
   - Push this repository to GitHub.
   - Import the repo in Vercel.
   - Set environment variables in Vercel Project Settings:
     - `DATABASE_URL`
     - `WEBHOOK_SECRET` (generate with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`)
     - `ADMIN_TEST_KEY` (strong passkey for evaluators)
     - `SESSION_SECRET` (random 32-byte hex string)
   - Vercel automatically runs `npm run build` (`prisma generate && next build`).
4. **Verify Live Deployment**:
   - Visit `/api/health` → confirm `"database": "connected"` and `services: 3, providers: 8`.
   - Open `/dashboard` and `/request-service` in two tabs → submit a lead → confirm instant live update without refreshing!
   - Open `/test-tools` → unlock with `ADMIN_TEST_KEY` → run concurrency burst, duplicate rule, webhook tests, and retry flows.

---

## API Documentation

### `GET /api/health`
Returns database connectivity status and seeded record counts.

### `POST /api/leads`
Creates a customer enquiry and atomically distributes it to 3 providers.
- **Body:**
  ```json
  {
    "customerName": "Aarav Sharma",
    "mobileNumber": "9876543210",
    "city": "Bengaluru",
    "serviceId": 1,
    "description": "Need complete consultation and service setup."
  }
  ```
- **Responses:**
  - `201 Created`: `{ leadId, status: "ASSIGNED" | "PENDING_ALLOCATION", assignedProviders, pendingReason, notifications }`
  - `400 Bad Request`: Zod validation errors
  - `409 Conflict`: Duplicate `(mobileNumber, serviceId)` enquiry rejected at DB level

### `GET /api/dashboard`
Query params: `search`, `serviceId` (`1|2|3`), `providerId` (`1..8`), `page`, `pageSize`.  
Returns live KPIs, persistent rotation cursors, and paginated leads per provider.

### `GET /api/events/stream`
Server-Sent Events endpoint (`text/event-stream`) backed by the PostgreSQL `realtime_events` table. Supports `Last-Event-ID` header for seamless reconnection.

### `POST /api/subscribe`
Creates a `PENDING` payment record only (never activates subscription or resets quota).
- **Body:** `{ "providerId": 1 }`
- **Response (`201`):** `{ message, payment: { paymentId, paymentRef, providerId, status: "PENDING", ... } }`

### `POST /api/webhook/payment-success`
Processes signed payment gateway callbacks.
- **Header:** `x-webhook-signature: sha256=<HMAC-SHA256 hex of raw request body>`
- **Body:**
  ```json
  {
    "event_id": "evt_12345",
    "event_type": "payment.succeeded",
    "payment_ref": "pay_1_..."
  }
  ```
  (`event_type` also supports `"payment.failed"` with optional `"failure_reason"`.)
- **Responses:**
  - `200 OK`: `PROCESSED` (subscription active + quota reset to `10`), `PAYMENT_FAILED`, `DUPLICATE_IGNORED`, or `IGNORED_ALREADY_SETTLED`
  - `401 Unauthorized`: `INVALID_SIGNATURE`
  - `404 Not Found`: Unknown `payment_ref`

### Protected Testing APIs (`/api/test/*`)
Require either the HttpOnly session cookie (from `POST /api/test-auth/login`) or the `x-admin-test-key` header matching `ADMIN_TEST_KEY`:
- `GET /api/test/overview` — Provider quotas, rules, pending leads, failed notifications, payments, webhook audit log
- `POST /api/test/simulate-webhook` — `{ mode: "success" | "failed" | "duplicate" | "invalid_signature", providerId?, paymentRef?, eventId? }`
- `POST /api/test/retry-allocation` — `{ leadId? }` (omit to retry all pending leads)
- `POST /api/test/retry-notification` — `{ notificationId? }` (omit to retry all failed emails)
- `POST /api/test/toggle-provider` — `{ providerId, isActive }`
