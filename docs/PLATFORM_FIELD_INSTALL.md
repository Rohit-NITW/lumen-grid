# Install, start and recover the local review

## On the review Mac

Open [LumenGrid](http://127.0.0.1:4384/). The frontend and API share port 4384. The local review also runs PostgreSQL on 55484, the Firebase Realtime Database emulator on 9101 and the Authentication emulator on 9200. The active project namespace is `demo-candela-platform`.

The working checkout is `~/Downloads/lumen-grid`. The running review uses `~/Documents/Codex/2026-11-30/my/outputs/LumenGrid-Stage2-Platform`. The private backup taken before this update is `~/Downloads/LumenGrid private full backup 2026-12-28_221400`. On this Mac, the existing Java 21 installation and Firebase JAR cache are in `~/Documents/Codex/2026-11-30/my/work/stage2-qa`.

## From the release ZIP

Extract the full archive into a writable directory. Work from the extracted `LumenGrid` directory. Use Node.js with npm, Bash, Python 3, OpenSSL and 64-bit Java 21. The review was tested using Node 22.23.5. See the [review setup notes](../scripts/review/README.md) for dependency-engine and Java details.

```sh
npm ci --include=dev
npm ci --include=dev --prefix stage2/Backend
npm ci --include=dev --prefix stage2/Firebase
npm run build
bash scripts/review/start.sh
```

The dependency and first-time Firebase emulator downloads require internet access or suitable local caches. The review launcher itself selects loopback endpoints, clears inherited service credentials, applies pending migrations, restores local emulator data and starts the virtual controllers. Wait for the displayed review URL. On a new installation, building the 30-day archive for all channels takes longer than subsequent starts. On the supplied Mac a startup shell can use the existing JAR and JDK:

```sh
export FIREBASE_EMULATORS_PATH="$HOME/Documents/Codex/2026-11-30/my/work/stage2-qa"
export JAVA_HOME="$FIREBASE_EMULATORS_PATH/java/Contents/Home"
export PATH="$JAVA_HOME/bin:$PATH"
bash scripts/review/start.sh
```

Use one review launcher at a time. In a second terminal, from the same directory, check the operating service:

```sh
bash -c 'source scripts/review/env.sh && node scripts/review/smoke.mjs'
bash -c 'source scripts/review/env.sh && node scripts/review/verify-fleet-archive.mjs'
```

For a browser regression install the browser test dependencies with `npm ci --include=dev --prefix stage2/Website/tests`. The Chrome tests use the installed Google Chrome channel. `node frontend/tests/field-portal.mjs` exercises read-only navigation, historical work orders, report charts, a seven-day solar preview and mobile layouts. Run `npm test` for the separate disposable PostgreSQL regression suite. Other browser exercises deliberately create demo records, issue virtual switch commands or save simulated calibrations. Their names and scope are listed in the [test record](PLATFORM_FIELD_TESTS.md).

## Preserve existing data during an upgrade

1. Finish or stop active calibration in the website. Gracefully stop the review supervisor. A foreground launcher accepts Ctrl+C. For the background review on this Mac, identify the PID recorded in `.data/platform-review/session.json`, verify the process is the review launcher in the expected directory, and send that supervisor SIGTERM. Wait until PostgreSQL and the emulator export finish.
2. Save the complete checkout and running review tree, including hidden files and the entire `.data/platform-review` directory. This preserves the PostgreSQL cluster, SQLite calibration and waveform archive, local certificate/credential configuration, project namespace and Firebase emulator Auth/RTDB export. A source ZIP alone cannot restore site records.
3. Install the updated source and bundle over the same application paths while preserving private configuration and local data. Use the reviewed launcher for migrations. Existing equipment IDs and active calibration versions are retained. 013 adds controller identity and lifecycle data. 015 adds scope-based schedules. 016 adds location-admin authorization, maintenance and map pins. 017 records work-order locations at detection. The SQLite meter store extends the existing per-channel archive.
4. Check that the right project name is displayed. Verify known equipment, historical readings, calibration versions, device permissions, monitored output and the operating smoke test. In a real deployment use a separate staging project and the documented commissioning process.

## Roll back on this Mac

The pre-upgrade backup has two sibling directories, `checkout` and `review-runtime`, and a `RESTORE.md`. Restore a consistent pair using these steps:

1. Gracefully stop the current supervisor and wait for its children to exit. Retain a separate dated copy of the entire current runtime and checkout so post-upgrade repairs, readings and edits remain recoverable.
2. Restore the saved `checkout` to the original Downloads checkout path and `review-runtime` to the original runtime path. Restore full directories including hidden files and symbolic links. A complete directory restore avoids leaving newer migrations or compiled files beside an older version.
3. Start the restored runtime with its own launcher and original environment. Check the original known equipment, historical readings, active calibration versions and local accounts. The matched pre-upgrade copy contains 14 active profiles.
4. Handle post-upgrade records as a separate reconciliation task against the saved newer copy. A full snapshot restores its original point in time. Running schema-down commands on a populated site can remove schedules, photos, ticket history or location grants. An isolated rollback rehearsal is recorded in the test report.

Keep the private backup with the operator. The distributable ZIP contains source, compiled website, manuals and verification evidence. Private databases, Git metadata, credentials, dependency directories and operating logs stay in the private backup.

## If the website fails to load

- Check [the API health endpoint](http://127.0.0.1:4384/api/health). A healthy response reports PostgreSQL. Use the emulator and per-channel smoke tests for the rest of the system.
- Check `.data/platform-review/supervisor.log`, `seed.log`, `postgres.log`, `emulators.log`, `portal.log` and the selected virtual controller log. Confirm all ports belong to the same review session and review plugin/JDK versions if startup fails.
- If a controller is offline, wait for a fresh heartbeat and reading before operating its circuit. If a report has blank values, check its date range and measurement coverage. An empty energy period can be a correct result.
