# Run the Candela portal with a local gateway simulator

This review runs the complete Candela website with a real local PostgreSQL server, Firebase Authentication and Realtime Database emulators, and one simulated gateway. The fixture contains NITW → Administrative Block → LG001 and LG003. Both bulbs have a 30 W rating. LG001 reports synthetic load and waveform data. LG003 shows dashes while its Firebase feed is absent.

## Install and start

1. Extract the source ZIP into a directory your user account can write to. Open a terminal in the directory containing the root `package.json`, `frontend/`, `backend/`, and `stage2/`. Use a regular user account on macOS or Linux. Embedded PostgreSQL requires a supported native CPU/OS combination.
2. Install Node.js with npm, a 64-bit OpenJDK 21, Bash, and OpenSSL. Ensure `node --version`, `npm --version`, `java -version`, and `openssl version` work in that terminal. If Java is installed outside PATH, set `JAVA_HOME` and add `$JAVA_HOME/bin` to PATH. The locked runtime was exercised on macOS arm64 with Node 22.23.5, npm 10.9.9 and OpenJDK 21.0.13.1. A transitive Firebase package declares Node >=24.12 and npm can emit an engine warning on Node 22. Node 24.12+ satisfies that declared engine.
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

   Keep this terminal open. The first start initializes PostgreSQL, runs the migrations, seeds the two accounts and devices, starts the emulators with the shipped Firebase rules, and loads six hours of sample waveforms. The launcher prints the URL when the app is ready. Dependency installation needs registry access unless npm has a complete cache. The Firebase CLI downloads the RTDB emulator JAR on first use. For a machine with a predownloaded JAR, set `FIREBASE_EMULATORS_PATH` to the directory containing `firebase-database-emulator-v4.11.2.jar`.
5. Open **http://127.0.0.1:4383**. Use the ordinary admin sign-in with **admin@candela.example**, or the **moderator sign-in** with **moderator@candela.example**. Both local accounts use **CandelaReview!2026**. The moderator can run observed CT calibration and edit inventory. The admin can monitor. Open **Gateway & CT** for the LG001 waveform, current, calibration history and CSV.
6. To stop the review, press Ctrl+C once and wait for the terminal command to finish. Start it again with the same command to reuse the data. Starting a second copy while the first one is running reports the occupied port.

## What you can verify

The two reference profiles and 720 time-stamped waveforms are synthetic. They span six hours in a fresh dataset. The older Firebase feed is seeded with state transition pairs matching the waveform history. The virtual gateway publishes a new frame and matching legacy status approximately every eight seconds while the backend acknowledges uploads. During observed calibration it uses the operator's expected virtual state. All simulated relay commands use TEST mode and the physical output stays disabled.

The review API reads the current tariff and uses it for applicable cost estimates. Energy estimates depend on the viewing period and observations. You can compare LG001's consumption with LG003's unavailable readings in the same 30 W group.

Run the read-only smoke test from a second terminal, in the same extracted project directory, while the launcher is running.

```sh
bash -c 'source scripts/review/env.sh && node scripts/review/smoke.mjs'
```

It checks exact Firebase rules on the active namespace, denied anonymous access, admin and moderator login, role-specific control access, fresh TEST heartbeat and inhibited output, the seeded profiles, legacy sync, waveform history, positive LG001 energy and cost, and missing LG003 data.

## Service addresses and persistence

| Service | Local address or storage |
| --- | --- |
| Complete website and authenticated API | 127.0.0.1:4383 |
| PostgreSQL database `candela_review` | 127.0.0.1:55483 |
| Firebase RTDB emulator, instance `demo-candela-complete` | 127.0.0.1:9100 |
| Firebase Authentication emulator | 127.0.0.1:9199 |
| Firebase emulator hub and logging | 127.0.0.1:4453 and 127.0.0.1:4553 |
| Processed CT readings and profiles | `.data/complete-review/waveforms.sqlite` |

`scripts/review/env.sh` defines the review addresses and credentials. The user running the launcher owns `.data/complete-review/`, which stores PostgreSQL files, emulator snapshots, SQLite, logs and the generated local session secret. Keep it private. Firebase Auth/RTDB export on orderly shutdown. PostgreSQL and SQLite retain their own data on disk. A new gateway boot uses a new batch identifier and the same provisioned emulator account.

The simulator authenticates to Firebase as its own gateway identity for raw waveforms, Stage 1 heartbeat, and command acknowledgements. The seed and synthetic legacy feed use emulator-only administrative requests. The portal maps the local moderator to `candela-review-moderator`. The launcher clears inherited Firebase credential variables and HTTP proxies, binds services to loopback, and checks the expected local URLs and demo namespace. The seeded public passwords belong only to this local review.

If startup fails, inspect `.data/complete-review/postgres.log`, `emulators.log`, `seed.log`, `virtual-gateway.log`, and `portal.log` for the failed service. Keep the data directory to preserve previous profiles and measurements.
