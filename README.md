# LumenGrid

A full-stack smart lighting monitoring and electricity consumption management application, built with React/Vite, Tailwind CSS, Express, PostgreSQL and Sequelize. It includes approval-based authentication, an administrator portal, read-only lighting monitoring, consumption analytics and a secure controller ingestion API.

## Quick start: self-contained local demo

Requirements: **Node.js 22.12+**, npm, and a supported Linux/macOS/Windows platform for the development PostgreSQL binaries. Run as a regular user, not root. Internet access is needed for dependency installation. Ports 4000, 5173 and 5432 must be available.

```bash
npm ci
npm run setup:demo
npm run dev
```

Open **http://localhost:5173**. The first page is the sign-in screen.

`setup:demo` creates a root `.env` with generated JWT and controller secrets. It never overwrites an existing `.env`. With `EMBEDDED_POSTGRES=true`, `npm run dev` starts a real local PostgreSQL server, runs versioned migrations, seeds the demo once, and starts Express and Vite. Data persists under `.data/demo`; subsequent restarts preserve registrations, approvals, tariff history and readings. Keep the development process running.

| Account         | Login page     | Email                      | Password         |
| --------------- | -------------- | -------------------------- | ---------------- |
| Monitoring user | `/login`       | `operator@lumengrid.local` | `DemoUser!2026`  |
| Administrator   | `/admin/login` | `admin@lumengrid.local`    | `DemoAdmin!2026` |

The **Use demo account** buttons fill these credentials; they do not bypass authentication. Use these accounts only for the local sample dataset. If you customize demo credentials in `.env`, type your chosen values manually.

The seed contains four locations, 22 divisions, seven wattage categories per division, individual bulbs, 30 days of measured-energy fixtures plus a baseline, and pending/approved/rejected applicants. All monitoring values come from PostgreSQL, not frontend fixtures. Seeding never changes an already-populated demo location dataset. Re-running the application does not advance sample readings: old sample data correctly appears stale and eventually falls outside the default date range.

## Docker setup

Requirements: Docker Engine and Docker Compose v2. You do not need a separately installed PostgreSQL server.

For a sample installation, first create `.env` with `npm run setup:demo` (or copy `.env.example` and provide the required values, including `POSTGRES_PASSWORD`, JWT secret and controller key; set `DEMO_MODE=true`). Then:

```bash
docker compose up --build
```

Open **http://localhost:4000**. Express serves the built frontend and `/api` on the same origin. Docker starts PostgreSQL, waits for it to become healthy, applies migrations and seeds the demo only when `DEMO_MODE=true`. The database is persisted in the `postgres_data` named volume. No database port is exposed to the host.

The default Docker app binding is `127.0.0.1:4000` for local use. Adjust the binding/reverse proxy deliberately for server deployment. Use a URL-safe database password, or percent-encode it when constructing a PostgreSQL connection URL. `NODE_ENV=development` is appropriate for the local HTTP demo; `NODE_ENV=production` enables Secure session cookies and requires HTTPS. Demo seeding refuses production mode.

Stop containers without deleting data:

```bash
docker compose down
```

The Docker configuration was supplied but not executed in the build environment because Docker was unavailable.

## Use an existing PostgreSQL server

1. Create an empty PostgreSQL database and an application user allowed to create tables and indexes for migrations.
2. Copy `.env.example` to `.env` at the repository root.
3. Set `DATABASE_URL`, a random `JWT_SECRET` of at least 32 characters, `FRONTEND_URL`, and any seed settings. Set `EMBEDDED_POSTGRES=false`.
4. For the sample data, set `DEMO_MODE=true` and a random `CONTROLLER_API_KEY` of at least 32 characters. For an empty production installation, keep `DEMO_MODE=false`.

```bash
npm ci
npm run db:migrate
npm run db:seed       # sample installation only
npm run dev
```

For a single-server build:

```bash
npm run build
npm start
```

Then open **http://localhost:4000** (or your HTTPS server origin). `npm start` expects migrations and initial setup to have been run. The Docker entry point handles these steps automatically for a single app container.

### First administrator without sample records

Set `ADMIN_EMAIL`, `ADMIN_PASSWORD`, optional `ADMIN_NAME`/`ADMIN_CONTACT`, and `INITIAL_UNIT_COST` in `.env`, then run:

```bash
npm run db:migrate
npm run db:admin
```

This creates an approved administrator and initial tariff if needed. It never promotes an existing normal user and never silently changes an existing administrator password. Production locations/divisions/bulbs are provisioned through your controlled database import or Sequelize scripts. This version deliberately provides no bulb switching controls or inventory editing UI.

## Application workflow

1. Register with name, email, password confirmation, designation and contact number.
2. The new account is stored with `USER` role and `PENDING` status.
3. Sign in at `/admin/login` as an administrator and open **User approvals**.
4. Accept or reject the request, optionally recording remarks. The decision is stored atomically with administrator and timestamp.
5. An approved user signs in at `/login` and opens a location, division, wattage category, then individual bulb table.
6. Select a bulb ID to view its cumulative/interval reading history and lifetime measured consumption.
7. Use **Energy analytics** for six charts, date filters and location/division filters.
8. Administrators can change the current tariff from the dashboard or **Settings**. Users can view but cannot edit the tariff.

The administrator interface has its own login route and protected approval dashboard within the same application origin. API authorization is enforced server-side even if a user manually visits an administrator URL.

## Energy accounting rules

- `energy_readings.energy_consumed` stores **normalized interval increments in kWh**, with six decimal places. This is the authoritative source for period totals.
- `raw_value` retains the original meter value, and `reading_type` records its interpretation.
- The first `CUMULATIVE` reading establishes a baseline and contributes **0 kWh**. Subsequent readings contribute `current raw value − previous raw value`.
- An `INTERVAL` reading contributes exactly the reported interval amount. A bulb has one provisioned `reading_mode`; switching modes in telemetry is rejected.
- Historical status snapshots are not added together to calculate energy. Joining status and energy histories does not multiply totals because each is aggregated separately before joining the inventory.
- Reading timestamps are unique per bulb. Optional `event_id` is also unique per bulb. An identical retry returns success with `duplicate: true` and adds no energy. A retry with different contents returns `409`.
- Ingestion locks the bulb row in a PostgreSQL transaction. Concurrent retries cannot both add consumption.
- Out-of-order readings and decreasing cumulative counters return `409`; they do not change the baseline or silently invent usage. Handle a physical meter replacement through a controlled provisioning/import process with a new meter identity. There is no automatic reset endpoint in this release.
- Future timestamps beyond five minutes are rejected. Controllers should maintain synchronized clocks.
- A measured increment is attributed to the date of its reading timestamp. This version does not interpolate a long interval across day boundaries. Send frequent readings when accurate daily allocation matters.
- Dates use **Asia/Kolkata**. `from` and `to` are inclusive local calendar dates; SQL uses start-inclusive/end-exclusive instants. Date ranges support up to 366 days.
- Status counts are the **current latest states**, independent of the selected reporting period. Bulbs without reports are marked unknown. Reports older than five minutes are identified in the bulb table.
- Costs at every level use **selected-period measured kWh × the current configured rate**. Currency is rounded to two decimals only at the output boundary with Decimal.js. Historical rates remain available for audit. This is current-rate cost analysis, not historical tariff billing or a tax-inclusive utility invoice.
- The first and last readings of a date range may represent an interval that began before that range. This application reports increments by timestamp, as stated above, rather than interpolating a meter boundary.

## Controller integration

No hardware communication is implemented. A ready-to-use authenticated HTTP ingestion API is provided:

```http
POST /api/controller/energy-update
Content-Type: application/json
X-API-Key: <provisioned device key>
```

Cumulative payload:

```json
{
  "controller_id": "CTRL-001",
  "bulb_id": 1,
  "status": "ON",
  "reading_type": "CUMULATIVE",
  "cumulative_kwh": 123.456789,
  "timestamp": "2026-11-25T12:00:00+05:30",
  "event_id": "controller-boot-42-reading-101"
}
```

Use a timestamp after the bulb's last accepted reading and a counter at least as large as the previous counter. The timestamp above illustrates the format; do not replay it as current data. `reading_type` defaults to `CUMULATIVE` if omitted.

An interval-mode bulb sends `"reading_type": "INTERVAL"` and `"interval_kwh": 0.125` instead of `cumulative_kwh`. Send exactly one matching energy field. Both modes support up to six decimal places and a per-reading raw maximum of 999,999,999 kWh.

A new reading returns `201` with `reading_id`, `energy_added` and `duplicate: false`; an identical retry returns `200`. The first cumulative reading also returns `baseline: true`. Both the status and reading history commit in one transaction.

The seed provisions one sample gateway per location using the `.env` `CONTROLLER_API_KEY`. Production controllers should have separate keys and explicit bulb assignments. Only SHA-256 key hashes are stored in the database. The controller ID does not authorize a device by itself.

For a real controller, set the following environment variables without placing secrets in shell history, then run `npm run controller:provision`:

| Variable          | Purpose                              |
| ----------------- | ------------------------------------ |
| `DEVICE_ID`       | Stable controller identifier         |
| `DEVICE_NAME`     | Human-readable gateway name          |
| `DEVICE_API_KEY`  | Random key of at least 32 characters |
| `DEVICE_BULB_IDS` | Comma-separated existing bulb IDs    |

Provisioning refuses to silently reassign bulbs owned by another controller. Reusing a controller ID rotates its key hash. Store the corresponding key on the physical device through your device provisioning process.

`monitoringEvents` in `backend/src/services/ingestion.js` emits after a successful commit, providing a future WebSocket/SSE integration hook. The current UI polls every 30 seconds while visible. For multiple backend instances, replace this in-process hook with a shared event bus before adding push delivery.

## API reference

Responses use JSON. Browser sessions use an eight-hour JWT in an HttpOnly, SameSite=Strict cookie. Production adds Secure. Axios sends credentials automatically. An API client can retain the login cookie. Authentication middleware also supports an externally supplied valid Bearer JWT; this application does not expose a separate token-issuance endpoint.

All endpoints below except health/config, registration/login and controller ingestion require an approved account. Administrator endpoints and tariff mutations additionally require `ADMIN`.

| Method | Endpoint                                    | Purpose                                                    |
| ------ | ------------------------------------------- | ---------------------------------------------------------- |
| GET    | `/api/health`                               | PostgreSQL connectivity check                              |
| GET    | `/api/config`                               | Public demo flag, currency, timezone, polling interval     |
| POST   | `/api/auth/register`                        | Submit a pending registration                              |
| POST   | `/api/auth/login`                           | Approved-user login                                        |
| POST   | `/api/auth/admin-login`                     | Dedicated administrator login                              |
| POST   | `/api/auth/logout`                          | Clear the session cookie                                   |
| GET    | `/api/auth/profile`                         | Current account without password hash                      |
| GET    | `/api/admin/requests`                       | Paginated pending requests                                 |
| GET    | `/api/admin/users`                          | Paginated users, optional `status`                         |
| PUT    | `/api/admin/users/:id/approve`              | Approve a pending request, optional `remarks`              |
| PUT    | `/api/admin/users/:id/reject`               | Reject a pending request, optional `remarks`               |
| GET    | `/api/admin/history`                        | Paginated decisions with administrator details             |
| GET    | `/api/locations`                            | All locations and period totals                            |
| GET    | `/api/locations/:id`                        | Location details and summary                               |
| GET    | `/api/locations/:locationId/divisions`      | Divisions and period totals                                |
| GET    | `/api/divisions/:id`                        | Division details, parent location and summary              |
| GET    | `/api/divisions/:divisionId/wattages`       | Wattage categories, counts and costs                       |
| GET    | `/api/divisions/:divisionId/bulbs`          | Paginated bulbs in a division                              |
| GET    | `/api/divisions/:divisionId/bulbs/:wattage` | Paginated wattage-specific bulbs                           |
| GET    | `/api/bulbs/:id/status`                     | Latest status, lifetime measured kWh and current-rate cost |
| GET    | `/api/bulbs/:id/energy`                     | Paginated readings in the selected period                  |
| GET    | `/api/monitoring/summary`                   | Overall current counts and period totals                   |
| GET    | `/api/electricity/rate`                     | Current electricity rate                                   |
| PUT    | `/api/electricity/rate`                     | Append an immediate rate change; admin only                |
| GET    | `/api/electricity/rate-history`             | Paginated rate audit history; admin only                   |
| GET    | `/api/electricity/cost-summary`             | Overall energy and current-rate cost                       |
| GET    | `/api/analytics/consumption`                | Locations, divisions, wattages, daily data and summary     |
| GET    | `/api/analytics/cost`                       | Current-rate cost datasets                                 |
| GET    | `/api/analytics/status-distribution`        | Current on/off/unknown counts                              |
| POST   | `/api/controller/energy-update`             | Device-authenticated telemetry ingestion                   |

Common query parameters:

- `from=YYYY-MM-DD&to=YYYY-MM-DD`: default is the last seven days including today, in IST.
- `page=1&limit=20`: maximum page size 100 for bulbs, readings, users and history.
- Bulb lists: `search=<name-or-code>` and `status=ON|OFF|UNKNOWN`.
- User list: `status=PENDING|APPROVED|REJECTED`.
- Consumption/cost analytics: `location_id=<id>` and optional `division_id=<id>`. Daily trends, wattage totals and summary use this scope. The location chart deliberately compares all locations; the division chart compares divisions of the selected location.

Error responses use `{ "message": "...", "code": "..." }`, with field details for schema validation. Common statuses: `400` invalid input, `401` missing/invalid authentication, `403` insufficient permissions or unapproved user, `404` missing record, `409` conflicting approval/reading, `429` rate limit.

### Registration example

```json
{
  "full_name": "Example Engineer",
  "email": "engineer@example.com",
  "password": "ChooseAStrongPrivatePassword",
  "confirm_password": "ChooseAStrongPrivatePassword",
  "designation": "Electrical Engineer",
  "contact_number": "+91 98765 43210"
}
```

Client-supplied roles or approval statuses are rejected. Pending users receive exactly: `Your registration is pending approval.`

## Code organization

| Path                       | Responsibility                                                        |
| -------------------------- | --------------------------------------------------------------------- |
| `frontend/src/pages/`      | Authentication, dashboard, drill-down, analytics, approvals, settings |
| `frontend/src/components/` | Shared layout, charts, accessible dialogs and controls                |
| `frontend/src/context.jsx` | Session state, reporting period and polling hooks                     |
| `frontend/src/api.js`      | Axios client, formatting and date helpers                             |
| `backend/src/config/`      | Environment and Sequelize configuration                               |
| `backend/src/models/`      | Normalized models and associations                                    |
| `backend/src/migrations/`  | Versioned, transactional PostgreSQL schema migrations                 |
| `backend/src/seeders/`     | Sample records and non-demo administrator bootstrap                   |
| `backend/src/middleware/`  | Authentication, role enforcement, origin checks and errors            |
| `backend/src/routes/`      | REST routes and request validation                                    |
| `backend/src/services/`    | Monitoring aggregates, exact costs and controller normalization       |
| `backend/src/tests/`       | Integration tests covering workflows and data correctness             |
| `backend/src/scripts/`     | Controlled controller provisioning                                    |
| `scripts/`                 | Development, Docker startup, isolated test database and setup         |
| `docs/`                    | Architecture and verification notes                                   |

The database includes `users`, `approval_history`, `locations`, `divisions`, `controllers`, `bulbs`, `bulb_status`, `electricity_rates`, and `energy_readings`, plus Sequelize migration bookkeeping. Foreign keys, unique constraints, nonnegative quantity constraints, state checks and indexes are created by migrations. Runtime startup never uses `sequelize.sync({ alter: true })`.

## Verification

```bash
npm run build
npm test
```

`npm test` creates its own disposable **real PostgreSQL** cluster on port 55432, ignores the application `DATABASE_URL`, migrates and seeds it, exercises the APIs, then stops and removes the test cluster. It must run as a regular user. The frontend production build must exist before the static/deep-link serving test.

The integration suite verifies authentication and roles, pending/approved/rejected workflows, atomic approval history, protected cookies and origin checks, hierarchy totals, cost rounding, tariffs and history, all required monitoring APIs, pagination, empty periods, date boundaries, controller keys/ownership, baselines, interval mode, out-of-order/reset rejection, conflicting duplicate payloads, concurrent retries and frontend deep-link serving.

See `docs/VERIFICATION.md` for the checks completed in the delivery environment and their limits.

## Deployment notes

This project requires a Node.js host and PostgreSQL. It is not a static frontend-only application and has not been deployed to a production host.

- Serve the built frontend and API on the same origin, as the provided Express server does. Configure your reverse proxy to forward all API requests and SPA paths.
- Use HTTPS with `NODE_ENV=production`; set the actual origin in `FRONTEND_URL`. Enable `TRUST_PROXY=1` only behind exactly one trusted proxy.
- Use a private database, least-privilege runtime credentials, verified database TLS where needed (`DB_SSL=true`), and platform-managed secrets.
- Set `DEMO_MODE=false` and bootstrap a private administrator. Do not expose the seeded demo accounts to production.
- Apply migrations as a controlled release step before starting multiple app replicas. Back up PostgreSQL and retain rate/approval/reading history.
- Passwords are bcrypt-hashed with cost 12. JWTs expire in eight hours. Middleware rechecks current database role and approval status on every request. Logout clears the current browser cookie; this release does not maintain a central token revocation list.
- Login/registration and controller routes have rate limits. The built-in limiter is process-local; use a shared limiter or reverse-proxy policy for a multi-instance deployment.

Password recovery, email notifications, user suspension, hardware switching, scheduled ingestion jobs, live WebSockets and utility tariff billing are outside this version's requested monitoring workflow.
