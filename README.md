# Prowider — Lead Generation & Automatic Distribution System

A simple full-stack web app built with **Next.js**, **PostgreSQL**, **Prisma**, and **real-time updates**.

When a customer submits a service enquiry, the app automatically sends that lead to **3 eligible service providers** based on fixed rules, prevents duplicate enquiries, respects each provider's monthly limit of **10 leads**, and updates provider dashboards **live without refreshing the page**.

> **Live Demo URL:** _(Paste your deployed Vercel URL here)_  
> **GitHub Repository:** _(Paste your GitHub URL here)_  
> **Test Tools Password:** Set in `.env` as `ADMIN_TEST_KEY`

---

## What Can You Do in This App?

The app has 3 main pages:

1. **`/request-service` (Customer Enquiry Form)**  
   Anyone can submit a request by entering their name, mobile number, city, service type (no service is pre-selected), and requirement description.
2. **`/dashboard` (Provider Dashboard)**  
   Shows all 8 providers in one place with their services, monthly limit (10), leads received, remaining quota, and full lead list. Includes search, service filter, pagination, and **automatic live updates** (no browser refresh needed).
3. **`/test-tools` (Protected Testing Panel)**  
   Locked behind a password (`ADMIN_TEST_KEY`) so normal visitors cannot reset quotas or fake payments. Lets reviewers test:
   - Creating 1, 10, or 20 leads at the exact same time
   - Duplicate mobile number rules
   - Payment webhooks (success, failed, duplicate, and invalid signature)
   - Turning a provider active/inactive
   - Retrying pending leads and failed email notifications

---

## How Lead Distribution Works

There are **3 services** and **8 providers**. Every provider can receive up to **10 leads per month**.

- **Providers 1, 2, 3, 4** offer **Service 1** and **Service 3**.
- **Providers 5, 6, 7, 8** offer **Service 2** and **Service 3**.

Every new lead is sent to **exactly 3 providers**:

| Service | Always Receives (Mandatory) | Rest Picked Fairly (Rotation) |
| --- | --- | --- |
| **Service 1** | Provider 1 | 2 providers from **Providers 2, 3, 4** |
| **Service 2** | Provider 5 | 2 providers from **Providers 6, 7, 8** |
| **Service 3** | Providers 1 & 4 | 1 provider from **Providers 2, 3, 5, 6, 7, 8** |

**Important safety rules:**
- The rotation position is **saved in PostgreSQL**, so restarting the server never resets whose turn is next.
- No provider ever gets the same lead twice.
- Inactive providers and providers who reached **10/10** leads do not receive new leads.
- If a required (mandatory) provider is inactive or full, the lead is **not** partially assigned. It is saved as **`PENDING_ALLOCATION`** with the reason clearly recorded so it can be retried later.

---

## Duplicate Enquiry Rule

- The same mobile number **cannot** submit the same service twice.
- The same mobile number **can** submit a different service.

Example:
- `9999999999` + **Service 1** → Allowed
- `9999999999` + **Service 2** → Allowed
- `9999999999` + **Service 1** again → **Rejected (409 Conflict)**

This rule is enforced directly inside **PostgreSQL**, so it works even if two identical requests arrive at the exact same millisecond.

---

## Database Design (Simple Overview)

All data is stored in **PostgreSQL** (no SQLite, JSON files, or temporary in-memory arrays):

| Table | What It Stores |
| --- | --- |
| `services` | Service 1, Service 2, and Service 3 |
| `providers` | All 8 providers, active status, monthly quota (`10`), leads used, and subscription status |
| `provider_services` | Which services each provider offers |
| `service_allocation_rules` | Mandatory providers, rotation pool, and the saved rotation cursor |
| `leads` | Every customer enquiry (with a unique rule on `mobile + service`) |
| `lead_assignments` | Which 3 providers received each lead (no duplicates allowed) |
| `notifications` | Email notification status (`PENDING`, `SENT`, `FAILED`) and error details |
| `payments` | Provider subscription payment records (`PENDING`, `SUCCEEDED`, `FAILED`) |
| `payment_events` | Log of every webhook received (including duplicates and invalid signatures) |
| `realtime_events` | Event log used to push live updates to the dashboard |

**Built-in PostgreSQL protections:**
- Unique constraint prevents duplicate `(mobile, service)` leads.
- Unique constraint prevents assigning the same lead to the same provider twice.
- Unique constraint prevents processing the same webhook `event_id` twice.
- Check constraint guarantees `leads_used` is always between `0` and `10`.

---

## How Simultaneous Requests & Real-Time Updates Work

- **Handling 10 or 20 requests at once:**  
  Each enquiry runs inside one database transaction. It locks the service's rule row and candidate providers in a fixed ID order (`1 → 8`) so two requests can never overwrite each other, go over quota, or cause deadlocks. If anything fails, the whole transaction rolls back cleanly so no half-finished lead is saved.
- **Live dashboard updates (no refresh needed):**  
  Whenever a lead is assigned, a notification changes, or a payment resets a quota, an event is saved in `realtime_events`. The dashboard listens to `/api/events/stream` (Server-Sent Events) and updates automatically right away. If the connection drops, it reconnects and temporarily uses auto-polling as a backup.
- **Failed email recovery:**  
  Email notifications are sent *after* the lead is safely saved in PostgreSQL. If an email fails, the lead and its 3 provider assignments are **not lost** — the error is saved so you can retry the email later without creating duplicate leads.

---

## Payment Webhook Security (Simple Overview)

1. When a provider requests a subscription (`POST /api/subscribe`), the app creates a **`PENDING`** payment. It does **not** activate the subscription or reset the quota yet.
2. When the payment gateway sends a callback to `POST /api/webhook/payment-success`:
   - **Signature check:** The server verifies the HMAC-SHA256 signature header (`x-webhook-signature`) against the exact raw request body using `WEBHOOK_SECRET`. Fake or modified requests are rejected with **`401 Unauthorized`**.
   - **Duplicate protection:** Every webhook has a unique `event_id`. If the same event arrives again, it is safely ignored (`DUPLICATE_IGNORED`) and the quota is **not** reset a second time.
   - **Failed payments:** `payment.failed` events are saved in history without changing the provider's quota or subscription.
   - **Successful payments:** Valid `payment.succeeded` events mark the payment `SUCCEEDED`, set the subscription `ACTIVE`, and reset the provider's monthly quota back to **`10`**.
3. The `/test-tools` page lets reviewers simulate all of these cases safely without exposing `WEBHOOK_SECRET` to the browser.

---

## How to Run Locally

### 1. What You Need
- **Node.js 20+**
- **PostgreSQL** (free cloud database from [Neon](https://neon.tech) or [Supabase](https://supabase.com), or Docker)

### 2. Install Packages
```bash
git clone <your-repo-url>
cd Prowider
npm install
```

### 3. Add Environment Variables
Copy `.env.example` to `.env` and fill in your values:

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Your PostgreSQL connection string |
| `WEBHOOK_SECRET` | Secret string used to verify payment webhooks |
| `ADMIN_TEST_KEY` | Password to unlock `/test-tools` |
| `SESSION_SECRET` | Secret string used to sign login cookies |

### 4. Create Database Tables & Sample Data
*(Optional local DB: run `docker compose up -d` if you use Docker.)*

```bash
npm run db:generate
npm run db:migrate:deploy
npm run db:seed
```
This creates the tables and adds **3 services** and **8 providers** (10 leads quota each).

### 5. Start the App
```bash
npm run dev
```
Open these pages in your browser:
- `http://localhost:3000/request-service` — Submit an enquiry
- `http://localhost:3000/dashboard` — Watch leads arrive live
- `http://localhost:3000/test-tools` — Run tests (unlock with `ADMIN_TEST_KEY`)

### 6. Run the Automated Test Script (Optional)
With `npm run dev` running in one terminal, run this in a second terminal:
```bash
npm run test:verify
```
It tests database health, duplicate prevention, mandatory providers, webhook security, invalid/duplicate webhooks, a 20-lead simultaneous burst, and quota limits.

---

## How to Deploy Live (Vercel + Neon)

1. Push this project to **GitHub** (do **not** commit `.env` or `.env.local`).
2. Create a free PostgreSQL database on **[Neon](https://neon.tech)** and run migrations + seed:
   ```bash
   DATABASE_URL="your-neon-url" npx prisma migrate deploy
   DATABASE_URL="your-neon-url" npm run db:seed
   ```
3. Go to **[Vercel](https://vercel.com)** → **Add New Project** → import your GitHub repo.
4. In **Settings → Environment Variables**, add:
   - `DATABASE_URL`
   - `WEBHOOK_SECRET`
   - `ADMIN_TEST_KEY`
   - `SESSION_SECRET`
5. Click **Deploy**.
6. Open `/api/health` on your live URL to confirm the database is connected (`services: 3`, `providers: 8`).

---

## API Endpoints (Quick Reference)

| Method | Endpoint | What It Does |
| --- | --- | --- |
| `GET` | `/api/health` | Checks if the database is connected and seeded |
| `POST` | `/api/leads` | Saves a new customer enquiry and assigns it to 3 providers |
| `GET` | `/api/dashboard` | Returns provider quotas, rotation status, and filtered leads |
| `GET` | `/api/events/stream` | Live Server-Sent Events stream for dashboard updates |
| `POST` | `/api/subscribe` | Creates a `PENDING` payment record (does not activate yet) |
| `POST` | `/api/webhook/payment-success` | Verifies webhook signature, prevents duplicates, handles failed/paid events |
| `GET` | `/api/test/overview` | *(Protected)* Loads quotas, pending leads, failed emails, and webhook history |
| `POST` | `/api/test/simulate-webhook` | *(Protected)* Tests success, failed, duplicate, or invalid-signature webhooks |
| `POST` | `/api/test/retry-allocation` | *(Protected)* Retries pending lead allocation(s) |
| `POST` | `/api/test/retry-notification` | *(Protected)* Retries failed email notification(s) |
| `POST` | `/api/test/toggle-provider` | *(Protected)* Sets a provider active or inactive for testing |
