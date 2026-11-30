# Verification

Run `npm run build` and `npm test` from the repository root. The tests exercise PostgreSQL migrations, session and role checks, approvals, tariffs, inventory, monitoring and the development controller API.

The live-mode integration tests use the two supplied LG001 Firebase payloads. They verify the displayed API values for status, current, simulation flag and device time, missing energy and cost, exact-ID matching, globally unique inventory, missing-device behavior, and the transition when a device starts or stops reporting.

For a deployed smoke test, sign in as moderator, add LG001 in the correct location and division, then compare its current, status and timestamp with the newest Firebase push record. Register an unused ID to verify the dash placeholders. The private reader credentials and a deployed Render service are required for this final remote check.

On 30 November 2026 the production frontend build passed, all 27 API tests passed against an isolated PGlite PostgreSQL engine, and the Render Blueprint passed Render’s published JSON schema. The host sandbox blocked native PostgreSQL shared-memory allocation. Browser checks covered moderator sign-in, adding a location, division and bulb, both LG001 history records, and the five missing-reading placeholders for LG003. Firebase inputs for these checks were the supplied samples. The private production connection and Render deployment require the owner’s secrets.
