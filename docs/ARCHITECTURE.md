# Lighting data and access

PostgreSQL owns the location → division → bulb hierarchy. The globally unique bulb code is the hardware ID. The moderator assigns inventory through authenticated API routes. The browser reads reports through the same Express service.

The backend obtains a Google OAuth access token using server-only service account credentials. For each registered bulb it reads the latest push key at `devices/<bulb_code>/readings` and checks the embedded device ID. A separate forward scan imports historical keys in bounded batches. The per-device cursor, last snapshot and new samples commit together. The PostgreSQL primary key on bulb and Firebase sample key makes repeat reads idempotent. Hardware can continue writing to Firebase while the website is offline.

The supplied hardware schema has a millisecond timestamp, current in amps, status, device ID and simulation flag. A missing device produces a null latest snapshot. A failed authenticated read marks the bulb unavailable and is retried on the next scan. The UI displays the last hardware timestamp so an old report remains identifiable. PostgreSQL keeps the imported history for selected-period reporting. Cost requires a measured energy value.

The browser refreshes visible monitoring pages every 30 seconds. Date filters apply to history and energy totals. The latest state and current remain visible across reporting periods. User authentication, moderator decisions and tariff updates use PostgreSQL. A role migration maps previous privileged accounts to moderators and previous monitoring accounts to admins. Public registration creates a pending admin and rejects client-supplied privileges.

The development demo uses the original PostgreSQL fixtures and authenticated controller ingestion endpoint. Production reads hardware exclusively through the Firebase reader.
