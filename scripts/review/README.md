# Run the Candela portal with a local gateway simulator

The demo runs PostgreSQL and Firebase Authentication/Realtime Database emulators on loopback. Ten virtual controllers expose 38 independently monitored TEST channels with synthetic waveform, calibration, energy and cost history. Every receiver reports inhibited output.

## Operate the Entrance streetlight

Open **Locations → NIT Warangal → Administrative Block → 30 W bulbs → Entrance streetlight** as the demo moderator. The switch controls LG001 / RLY1. The status and current come from CT1. Opening this page reads the channel. On a shared circuit, review every affected light and confirm before switching.

Choose **Calibrate Light** to open the same circuit form used by the Calibration sidebar. Use **View Connected Bulbs** to check its load, then enter the steady ON current from a meter. For the five 30 W lights initially assigned to LG001 relay 1, enter the simulated combined reference `0.730 A`. The 435 mA example on LG001 relay 2 uses `0.435 A` and LG002 relay 1 `1.460 A`. After editing bulb loads, use the new combined reference. A CT shared across two relays cannot calibrate either relay independently. Choose **Start Calibration**, review the affected circuit, then **Confirm and start** to collect three OFF/ON pairs. **Stop Calibration** cancels the run. The wizard saves a successful result and shows its six measurements in the downloadable calibration report. **Calibrate Another Relay** keeps the selected controller. Open **Calibration History** to filter recorded attempts, download a report or restore an earlier eligible profile.

Real CT-only equipment requires independent load switching during acquisition. Commissioned hardware additionally requires per-channel approval and active supervision for automatic cycling. LG001’s physical relay pin and polarity still need verification.

| Location and division | Controller / group | What to try |
| --- | --- | --- |
| NIT Warangal · Administrative Block | LG001 · Entrance streetlight | The original bulb retains its own historical identity. Relay 1 now switches five 30 W fixtures together. The other relay groups have three, eight and one high-mast fixture. |
| NIT Warangal · Hostel Loop | LG011 · Residence lane | See four 30 W lamps share one circuit. Two additional relay groups share one CT, and one relay has no CT mapping. Independent current and calibration are unavailable on these three groups. |
| Hanamkonda Transit Plaza · East Apron / West Apron | HM201 · Passenger entrance / Bus bays | Open the high-mast diagram, compare its two independent relay/CT channels, and view the simulated resolved incident in **Alerts**. |
| NIT Warangal · Administrative Block | LG002 · Transit approach | Switch between two separately monitored relays with ten and six lamps. |
| NIT Warangal · Hostel Area | LG003 · Station approach | Compare relay groups with four, seven and five lamps. The separate legacy bulb with display ID LG003 remains unassigned and has no Firebase readings. |
| Kazipet Rail Square · Station Forecourt / Service Lane | HM305 · Forecourt lamps / Service access | Compare five active forecourt lamps with the three-lamp service circuit whose maintenance lock begins enabled. Release or reapply the lock in the local exercise as appropriate. |

Pick a controller under **Controllers**, choose a group and open **Control and calibrate**. Each group has a distinct Firebase path and accepts TEST receipts independently. Use the location selector and map to compare the simulated sites. Historical currents and estimated costs are demonstration values.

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

   Keep this terminal open. The first start initializes PostgreSQL, runs the migrations, seeds the two accounts and devices, generates the emulator rules for the 38 independently monitored demo channels, and loads six hours of sample waveforms and a 30-day archive of simulated one-minute readings for each channel. The launcher prints the URL when the app is ready. Dependency installation needs registry access unless npm has a complete cache. The Firebase CLI downloads the RTDB emulator JAR on first use. For a machine with a predownloaded JAR, set `FIREBASE_EMULATORS_PATH` to the directory containing `firebase-database-emulator-v4.11.2.jar`.
5. Open **http://127.0.0.1:4384**. Use the ordinary admin sign-in with **admin@candela.example**, or the **moderator sign-in** with **moderator@candela.example**. Both local accounts use **CandelaReview!2026**. The moderator can operate virtual lights, calibrate their sensors and edit inventory. The admin can monitor. Open **Calibrate Light**, select a controller and relay, and review the scope and meter reference for the selected circuit.
6. To stop the review, press Ctrl+C once and wait for the terminal command to finish. Start it again with the same command to reuse the data. Starting a second copy while the first one is running reports the occupied port.

## What you can verify

Reference profiles and sample windows are synthetic. LG001 includes 720 closely spaced windows across six hours plus 30 days of simulated night lighting at one-minute intervals. Historic readings include the total current on each circuit and estimated operating time, energy and cost. Existing recorded windows and user calibration profiles are preserved when restarting an older review. The older Firebase feed is seeded with state transition pairs matching the waveform history. The virtual gateway publishes fresh waveforms to the exact controller, relay and CT path while the backend acknowledges uploads. The simulator reads each circuit’s active installed wattage before generating its waveform. Historical single-bulb records remain in the legacy feed. New observations on the upgraded circuit describe the whole group. During observed calibration it uses the operator's expected virtual state. A successful TEST command sets that group’s virtual lamp ON or OFF. The simulator captures a fresh waveform and preserves the virtual state across a restart. A newer schedule or maintenance lock takes precedence. Observed calibration supplies an independent OFF/ON test load for its duration. The receiver always reports physical output DISABLED.

The review API reads the current tariff and uses it for applicable cost estimates. Energy estimates depend on the viewing period and observations. You can compare LG001's consumption with LG003's unavailable readings in the same 30 W group.

Run the read-only smoke test from a second terminal, in the same extracted project directory, while the launcher is running.

```sh
bash -c 'source scripts/review/env.sh && node scripts/review/smoke.mjs'
```

It checks the generated channel-specific Firebase rules on the active namespace, all 38 independently monitored online TEST channels, denied anonymous access, admin and moderator login, role-specific control access, fresh TEST heartbeat and inhibited output, the seeded profiles, legacy sync, waveform history, positive LG001 energy and cost, and missing LG003 data.

To exercise independent relay acknowledgements, finish or cancel any in-progress calibration on the two transit plaza groups, then run the local TEST command check. It requests the opposite of each HM201 channel’s latest detected state, verifies matching receipts and a fresh corresponding CT waveform for each virtual lamp, and confirms that both physical outputs remain inhibited.

```sh
bash -c 'source scripts/review/env.sh && node scripts/review/check-receipts.mjs'
```

For the browser-based version, install the Stage 2 website test dependencies and Google Chrome, then run `node frontend/tests/group-switch-review.mjs` while the review is open. It selects both HM201 groups on **Controllers → Switch several groups**, checks the list of affected bulbs, submits the requests, and verifies the two separate TEST receipts in the UI and API.

To repeat the three calibration demonstrations with Chrome, run the following command from the project root after installing the browser test dependencies. The moderator's first run locks the chosen circuit. Each completed run saves a new simulated profile. The check downloads and verifies the three reports, restores an older version on the last circuit and returns that circuit to the new profile.

```sh
npm ci --include=dev --prefix stage2/Website/tests
node frontend/tests/multi-calibration-review.mjs
```

To repeat the example meter reading of 435 mA, use `node frontend/tests/multi-calibration-review.mjs --435mA`. It selects mA in the browser, calibrates LG001 relay 2 at 0.435 A and checks both other active profiles remain independent.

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
