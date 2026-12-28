# Controller, sensor and circuit migration

## Before updating

Record the deployed revision and environment settings. Stop API writers, gateway synchronization and scheduling workers before taking matching PostgreSQL and SQLite backups. Use the deployment's secret store for credentials. With the database URL and SQLite path already exported, these commands produce consistent, separate snapshots.

```sh
pg_dump --format=custom --file=lumengrid-before.dump "$DATABASE_URL"
sqlite3 "$STAGE2_STORE_PATH" ".backup 'lumengrid-before.sqlite'"
pg_restore --list lumengrid-before.dump
sqlite3 lumengrid-before.sqlite 'PRAGMA integrity_check;'
```

Retain the existing Firebase rules, registered writer assignments and commissioning configuration. Test changes against a disposable PostgreSQL database, a copy of the SQLite file and the Firebase emulators first.

## Upgrade

Run `npm run db:migrate` from the repository root against the intended database. Migration 011 adds controller capability evidence and archive fields. Existing device IDs, relay IDs, bulb IDs, references and historical records are retained. Each relay receives a persistent circuit ID. Existing assigned CT keys receive sensor IDs scoped to the controller. Newly registered controllers with unknown capabilities have no inferred channels. A verified technician declaration or authenticated hardware report can populate channel keys. Newly created relays have no CT assignment until configured.

A sensor can monitor several relay circuits. These mappings stay visible in equipment. Independent calibration and attributable circuit energy require a dedicated sensor. A hardware report inconsistent with existing assignments leaves those assignments intact for review.

The website can address any saved, supported mapping at `/api/stage2/channels/{device}/{relay}/{ct}`. Historical SQLite profiles retain the original three-part key. New versions add the circuit ID, sensor ID, bulb ID snapshot, hardware configuration version, operator, reference, thresholds, OFF/ON observations and quality. Newly accepted profiles persist the sensor scale and circuit reference as separately versioned, linked records in the same SQLite transaction. They carry stable hardware and circuit IDs when those were available. Prior profiles retain their original metadata. The previous single-controller URL remains available to existing installations.

Use `STAGE2_CHANNELS` for an explicit JSON roster of channel triples. Existing deployments with `STAGE2_EXTRA_CHANNELS` continue to load. Physical commands additionally require the existing exact-channel server commissioning grants, appropriate gateway mode and authenticated per-device operator assignment. Automatic calibration requires separate automatic permission and device enrollment. Registering equipment or uploading capability evidence grants no output permission.

A saved profile has an advisory review date. Set `STAGE2_CALIBRATION_REVIEW_DAYS` to the site review interval in days. The default is 365 days. Reaching that date displays a reminder. The profile remains active, and separately commissioned controls continue to use their normal permissions. Load changes also request a review independently of this date.

## Check the update

Open Controllers and compare the controller IDs, division names, relay keys, assigned sensors and bulb totals with the backup. Verify an existing channel's historical profile and readings. In the simulator, calibrate two relays on one controller and a relay on another controller. Verify the three profile versions at their corresponding channel URLs. A relay with no CT or a shared CT should explain why independent calibration is unavailable.

## Rollback

Stop every writer before rollback. Keep a second backup of the post-upgrade state if it contains operator changes. Restore the pre-upgrade PostgreSQL dump into a **fresh database** with `pg_restore --exit-on-error --no-owner --dbname="$RESTORE_DATABASE_URL" lumengrid-before.dump`. Restore the SQLite snapshot to a new path. Verify the database, then point the previous application revision at that matched pair and its original Firebase rules and configuration. Resume in monitoring mode and verify device identities and historical reports before considering any commissioned operation.

Migration 011 also has a guarded `down` for empty or untouched evaluation databases. It declines to discard new controller metadata or recreate the old per-controller unique-sensor rule while shared mappings exist. A matched snapshot restore is the operational rollback for installations that have new records. Reverting code alone does not roll back stored data.

Migration 012 adds a durable, expiring calibration reservation to each relay. Inventory requests reaching a separate application process still respect the active reservation. The Stage 2 coordinator takes an exclusive PostgreSQL advisory lock before opening its SQLite store. Run one Stage 2 coordinator per portal database. A second coordinator fails startup before it can read or reset active sessions. The operating system releases the lock when its database connection closes. If its database connection drops, the coordinator pauses hardware operations, retries the lock, then interrupts previously running calibrations for operator review before resuming monitoring. PostgreSQL remains the authority for equipment and reservations, and the configured persistent SQLite file remains the authority for measurement history.

Restoring a saved profile requires the current group revision and the exact active profile version shown on screen. A stale selection receives a conflict response and the operator can refresh before retrying.

## Calibration attempts and measurement source

The first launch of this revision adds the SQLite attempt journal and binds the acquisition file to either simulation or physical measurement. Start a review with its dedicated simulator database. A production or CT-only installation uses its own physical acquisition file. The software rejects a file already bound to the other mode. Existing synthetic profiles identify legacy review files during upgrade. A file containing unidentified historical measurements requires a separate new file for simulation.

Completed profiles and the most recent previously retained session are preserved. Earlier failed attempts which the previous software already replaced cannot be reconstructed. Subsequent attempts keep their permanent IDs, equipment context, individual observations and terminal status. Changing filters or opening a history record has no effect on active profiles. Follow the backup steps above before migration and retain the pre-upgrade SQLite snapshot for rollback.
