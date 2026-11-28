# Delivery verification

Verified on 25 November 2026 with Node.js 24.22.3 and a real PostgreSQL 17.6 instance. This report describes completed checks, not a claim of production deployment.

| Check | Result |
| --- | --- |
| PostgreSQL cluster initialization | Passed |
| Sequelize initial schema migration | Passed |
| Demo database seeding | Passed |
| Vite production frontend build | Passed |
| Backend integration suite | **24 passed, 0 failed** across 3 suites |
| Production dependency audit | **0 reported vulnerabilities** (`npm audit --omit=dev`) |
| Served SPA entry/deep-link routes | Passed through the Express HTTP integration suite |
| Browser rendering and interactive UI QA | Not verified: the managed browser-preview relay was unavailable |
| Docker build / Docker Compose startup | Not executed: Docker was unavailable |
| Production deployment | Not created; requires a Node.js host and PostgreSQL |
| Physical controller communication | Not implemented, as requested; authenticated HTTP ingestion was tested |

The final successful checks were `npm run build`, `npm test`, and `npm audit --omit=dev`. The test command created a disposable PostgreSQL database, ran migrations and seed data, tested the HTTP endpoints, and removed its test database afterward.

## Tested behavior

- Health and public configuration endpoints.
- Built frontend entry routes and deep links.
- Invalid credentials, protected JWT cookies, logout and cross-origin mutation rejection.
- Administrator-only login and server-side role enforcement for requests, decisions and tariff changes.
- Registration validation, password hashing, email normalization and rejection of client-supplied privileges.
- Exact pending-approval message, approval/rejection workflows, authenticated access after approval and immutable decision history.
- Every location/division/wattage/bulb monitoring route, individual status and reading history.
- Measured energy totals that reconcile across the hierarchy, independent current status counts, and cost calculations at the current rate.
- Pagination, search and status filters; invalid dates/IDs; empty reporting periods.
- All analytics datasets, location/division scoping, IST day boundaries and decimal rounding.
- Tariff updates with retained history and unchanged consumption.
- Controller key validation, bulb assignment checks, precision limits and future timestamp rejection.
- Zero-energy cumulative baselines, subsequent measured differences and status history.
- Identical retries, conflicting retries, out-of-order readings, meter resets and reading-mode mismatches.
- Three concurrent submissions of one controller event producing exactly one new increment.
- Interval-meter ingestion and retry deduplication.
- Newly ingested controller readings appearing in monitoring responses.

The Sequelize dependency uses a tested UUID 11 override to avoid the vulnerable transitive UUID version reported by the dependency audit. Application secrets, local databases and node_modules are intentionally absent from the deliverable archive. The supplied lockfile pins the dependency tree; installation recreates it.
