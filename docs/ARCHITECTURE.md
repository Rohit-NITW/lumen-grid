# Architecture and operational contracts

LumenGrid keeps browser presentation, HTTP authorization and data accounting separate. React has no sample location arrays, telemetry constants or client-authoritative cost totals. Every dashboard view requests its records from Express. PostgreSQL is the source of truth.

## Data relationships

| Parent     | Child            | Cardinality / purpose                                       |
| ---------- | ---------------- | ----------------------------------------------------------- |
| Location   | Division         | One to many; a division belongs to one location             |
| Division   | Bulb             | One to many; wattage is an indexed bulb attribute           |
| Controller | Bulb             | One to many; device credentials are bound to assigned bulbs |
| Bulb       | Bulb status      | Historical on/off snapshots and measured lifetime kWh       |
| Bulb       | Energy reading   | Raw meter values and normalized increments                  |
| User       | Approval history | Applicant and administrator are separate foreign keys       |
| User       | Electricity rate | Administrator who recorded each immutable tariff entry      |

Bulb inventory remains separate from telemetry histories. Current status is selected by `recorded_at DESC, id DESC`; it is not a mutable field that can diverge from history. Measurement precision is six decimals, tariff precision is four decimals, and output currency precision is two decimals.

## Controller transaction

1. Validate the JSON body, device key, timestamp and energy precision.
2. Start a PostgreSQL transaction and lock the target bulb row.
3. Verify controller ownership and configured measurement mode.
4. Resolve duplicate event IDs/timestamps against the original payload, including status.
5. Reject reordered readings and decreasing counters.
6. Compute the interval increment using decimal arithmetic.
7. Insert the normalized reading and corresponding status snapshot.
8. Commit, then emit the optional in-process monitoring event.

The unique `(bulb_id, reading_timestamp)` and `(bulb_id, external_id)` indexes are the final database backstop. A single bulb's row lock serializes ingestion for that bulb across application instances while unrelated bulbs can ingest independently.

## Query correctness

The monitoring query pre-aggregates the two one-to-many histories separately. The latest status subquery emits one row per bulb, and the period-energy subquery emits one summed row per bulb. Joining these results to inventory cannot create the status-times-reading Cartesian multiplication that inflates many monitoring dashboards.

`is_active=true` defines the current monitored inventory. Lifetime history remains in the database. The selected calendar range applies to energy increments, while counts and status use the current active inventory. Reporting dates are converted from IST to SQL instants, with an exclusive upper boundary.

All database query values are passed through Sequelize replacements or model query APIs. Dynamic query fragments come only from fixed server-side templates; user text is never used as a table name, SQL expression or SQL fragment.

## Sessions and administrator decisions

A successful sign-in creates a signed JWT in a protected cookie. The user ID is the JWT subject. Every protected request reloads the account and checks approval; administrator routes also check the current database role. Client-provided role/status fields are rejected during registration.

Approval changes lock the applicant row and require its current status to be pending. The user status and approval history are committed together. A concurrent second decision returns a conflict instead of recording an inconsistent decision.

Rate changes append new history rows. The latest effective row is selected consistently by effective time and ID. The UI recalculates after a change and normal users have no mutation permission.

## Scaling points

- Reading and status indexes cover bulb/timestamp queries; reading timestamp indexes support period aggregation.
- Lists of bulbs, readings, accounts and audit history are paginated.
- Connection pooling is capped at ten connections per application instance by default.
- For large fleets, introduce time-based history partitioning and database-maintained daily rollups after defining retention and late-reading reconciliation policies.
- Multiple replicas require a shared rate-limit store and a shared telemetry event bus if push updates are added.
- Production deployments should use a separately provisioned PostgreSQL server. The bundled PostgreSQL development launcher is intended for local development and tests.

## Intentional scope

Monitoring pages are read-only with respect to hardware. The backend accepts device telemetry but does not simulate live hardware, guess consumption from wattage, or issue switching commands. Demo readings are explicitly labeled sample data. The initial release retains historical tariffs but reports costs using the current configured rate rather than reconstructing historical electricity bills.
