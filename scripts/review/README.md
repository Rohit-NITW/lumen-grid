# Run the Candela portal with a local gateway simulator

The demo runs PostgreSQL and Firebase Authentication/Realtime Database emulators on loopback. Four virtual gateways expose six independent TEST channels with synthetic waveform, calibration, energy and cost history. Every receiver reports inhibited output.

| Location and division | Controller / group | What to try |
| --- | --- | --- |
| NITW · Administrative Block | LG001 · Entrance streetlight | Compare the 30 W reporting bulb with LG003, whose Firebase feed is absent. |
| NITW · Hostel Loop | LG011 · Residence lane | See four 30 W lamps share one CT. Open its electrical report and compare with the single LG001 lamp. |
| Hanamkonda Transit Plaza · East Apron / West Apron | HM201 · Passenger entrance / Bus bays | Open the high-mast diagram, compare its two independent relay/CT channels, and view the simulated resolved incident in **Alerts**. |
| Kazipet Rail Square · Station Forecourt / Service Lane | HM305 · Forecourt lamps / Service access | Compare five active forecourt lamps with the three-lamp service circuit whose maintenance lock begins enabled. Release or reapply the lock in the local exercise as appropriate. |

Pick a controller under **My Lights**, choose a group and open **Control and calibrate**. Each group has a distinct Firebase path and accepts TEST receipts independently. Use the location selector and map to compare the simulated sites. Historical currents and estimated costs are demonstration values.

## Install and start

1. Extract the source ZIP into a directory your user account can write to. Open a terminal in the directory containing the root `package.json`, `frontend/`, `backend/`, and `stage2/`. Use a regular user account on macOS or Linux. Embedded PostgreSQL requires a supported native CPU/OS combination.
2. Install Node.js with npm, a 64-bit OpenJDK 21, Bash, Python 3 and OpenSSL. Ensure `node --version`, `npm --version`, `java -version`, and `openssl version` work in that terminal. If Java is installed outside PATH, set `JAVA_HOME` and add `$JAVA_HOME/bin` to PATH. The locked runtime was exercised on macOS arm64 with Node 22.23.5, npm 10.9.9 and OpenJDK 21.0.13.1. A transitive Firebase package declares Node >=24.12 and npm can emit an engine warning on Node 22. Node 24.12+ satisfies that declared engine.
3. Install each locked dependency tree and build the frontend. Include dev dependencies because they provide the local PostgreSQL binaries, Firebase CLI, and frontend compiler.

   ```sh
   npm ci --include=dev
   npm ci --include=dev --prefix stage2/Backend
   npm ci --include=dev --prefix stage2/Firebase
   npm run build
   ```

4. Start the review from that same directory.

   ```sh
   bash scripts/review/start.sh
   ```

   Keep this terminal open. The first start initializes PostgreSQL, runs the migrations, seeds the two accounts and devices, generates the emulator rules for the six explicit demo channels, and loads six hours of sample waveforms plus short recorded windows on the previous 30 days for each channel. The launcher prints the URL when the app is ready. Dependency installation needs registry access unless npm has a complete cache. The Firebase CLI downloads the RTDB emulator JAR on first use. For a machine with a predownloaded JAR, set `FIREBASE_EMULATORS_PATH` to the directory containing `firebase-database-emulator-v4.11.2.jar`.
5. Open **http://127.0.0.1:4384**. Use the ordinary admin sign-in with **admin@candela.example**, or the **moderator sign-in** with **moderator@candela.example**. Both local accounts use **CandelaReview!2026**. The moderator can run observed CT calibration and edit inventory. The admin can monitor. Open **Calibration** for the LG001 waveform, current, calibration history and CSV.
6. To stop the review, press Ctrl+C once and wait for the terminal command to finish. Start it again with the same command to reuse the data. Starting a second copy while the first one is running reports the occupied port.

## What you can verify

Reference profiles and sample windows are synthetic. LG001 includes 720 closely spaced windows across six hours plus short observed windows on each of the preceding 30 days. The older Firebase feed is seeded with state transition pairs matching the waveform history. The virtual gateway publishes a new frame and matching legacy status approximately every eight seconds while the backend acknowledges uploads. During observed calibration it uses the operator's expected virtual state. A successful TEST command sets that group’s virtual lamp ON or OFF. The simulator captures a fresh waveform and preserves the virtual state across a restart. A newer schedule or maintenance lock takes precedence. Observed calibration supplies an independent OFF/ON test load for its duration. The receiver always reports physical output DISABLED.

The review API reads the current tariff and uses it for applicable cost estimates. Energy estimates depend on the viewing period and observations. You can compare LG001's consumption with LG003's unavailable readings in the same 30 W group.

Run the read-only smoke test from a second terminal, in the same extracted project directory, while the launcher is running.

```sh
bash -c 'source scripts/review/env.sh && node scripts/review/smoke.mjs'
```

It checks the generated channel-specific Firebase rules on the active namespace, all six online TEST channels, denied anonymous access, admin and moderator login, role-specific control access, fresh TEST heartbeat and inhibited output, the seeded profiles, legacy sync, waveform history, positive LG001 energy and cost, and missing LG003 data.

To exercise independent relay acknowledgements, finish or cancel any in-progress calibration on the two transit plaza groups, then run the local TEST command check. It requests the opposite of each HM201 channel’s latest detected state, verifies matching receipts and a fresh corresponding CT waveform for each virtual lamp, and confirms that both physical outputs remain inhibited.

```sh
bash -c 'source scripts/review/env.sh && node scripts/review/check-receipts.mjs'
```

For the browser-based version, install the Stage 2 website test dependencies and Google Chrome, then run `node frontend/tests/group-switch-review.mjs` while the review is open. It selects both HM201 groups on **Controllers → Switch several groups**, checks the list of affected bulbs, submits the requests, and verifies the two separate TEST receipts in the UI and API.

## Service addresses and persistence

| Service | Local address or storage |
| --- | --- |
| Complete website and authenticated API | 127.0.0.1:4384 |
| PostgreSQL database `candela_review` | 127.0.0.1:55484 |
| Firebase RTDB emulator, instance `demo-candela-platform` | 127.0.0.1:9101 |
| Firebase Authentication emulator | 127.0.0.1:9200 |
| Firebase emulator hub and logging | 127.0.0.1:4454 and 127.0.0.1:4554 |
| Processed CT readings and profiles | `.data/platform-review/waveforms.sqlite` |

`scripts/review/env.sh` defines the review addresses and credentials. The user running the launcher owns `.data/platform-review/`, which stores PostgreSQL files, emulator snapshots, SQLite, logs and the generated local session secret. Keep it private. Firebase Auth/RTDB export on orderly shutdown. PostgreSQL and SQLite retain their own data on disk. A new gateway boot uses a new batch identifier and the same provisioned emulator account.

The simulator authenticates to Firebase as its own gateway identity for raw waveforms, Stage 1 heartbeat, and command acknowledgements. The seed and synthetic legacy feed use emulator-only administrative requests. The portal maps the local moderator to `candela-review-moderator`. The launcher clears inherited Firebase credential variables and HTTP proxies, binds services to loopback, and checks the expected local URLs and demo namespace. The seeded public passwords belong only to this local review.

If startup fails, inspect `.data/platform-review/postgres.log`, `emulators.log`, `seed.log`, `virtual-gateway.log`, and `portal.log` for the failed service. Keep the data directory to preserve previous profiles and measurements.
