# LumenGrid Stage 2 · one relay and one CT

This release targets the existing LG001 gateway, relay RLY1 and sensor CT1. LG001 is the 4G IoT Gateway V2.0 with ESP32-WROOM-32 and SIMCOM A7670C-LNNV. The released build reads the existing GPIO32 (ADC1_CH4) CT input and inhibits the relay. ESP32 UART RX is GPIO16 and TX is GPIO17. Start with the emulator and this CT-only configuration. Enabling physical relay control requires the evidence in [Hardware configuration and acceptance](Documentation/HARDWARE_ACCEPTANCE.md). The results for each software layer are in [Verification](Documentation/VERIFICATION_STAGE2.md).

## What goes where

| Folder | Purpose |
|---|---|
| Website/public | Existing Firebase operator console with relay control, waveform and calibration controls |
| Backend | Node 22 service, trusted signal processing, automatic calibration coordinator, SQLite history and profiles |
| LocationPortal | Existing React/Express/PostgreSQL website from commit 8a74902, including the location → division → wattage → bulb navigation and an optional embedded console for LG001 |
| LumenGrid_Relay_Stage1 | Complete Arduino sketch folder. Open the matching .ino inside it. |
| Firebase | Candidate RTDB rules, merge tool and local emulator tests |
| FirmwareTests | Native queue recovery tests, Core 3.3.12 compile instructions and results |

The operator console uses the existing Firebase operator account. The location portal retains its existing logins and inventory. A location portal session opens the console, and Firebase independently checks operator authorization. Keep the existing gateway identity and password. Store its private configuration locally. Only the public Firebase web application settings belong in Website/public/firebase-config.js.

## 1. Back up before commissioning

1. Save the original ZIPs, working firmware, board settings, partition table and private gateway configuration. Use the supported board backup procedure before changing flash. Keep flash erase disabled.
2. In Firebase Console, select **Realtime Database → Data** and export a private JSON backup. In **Rules** save the entire published rules file. Record the enabled flag and writer UID for LG001 and the operator assignment. Retain an appropriate backup of the existing location portal database.
3. If upgrading the intermediate Stage 2 service, back up its SQLite database with the SQLite online backup function or stop the process and make a consistent database/WAL backup. The new service adds tables on startup. Reuse its persistent store to retain profiles and measurements.

## 2. Run the isolated tests

Install Node 22.13 or later, npm and Java 21. Use a local checkout and no production credentials. The Firebase suite uses the demo project and synthetic accounts. Run from the release root.

```sh
npm ci --prefix Backend
npm test --prefix Backend
npm ci --prefix Firebase
npm run check --prefix Firebase
```

For the optional location portal build use `npm ci --prefix LocationPortal` followed by `npm run build --prefix LocationPortal`. The browser fixture requires Google Chrome and the test dependencies in Website/tests. Run `npm install --prefix Website/tests` followed by `npm test --prefix Website/tests`. After the portal build, run `npm run test:portal --prefix Website/tests` to check the embedded-console entry point. For the pinned firmware compile and host queue tests use [the firmware test instructions](FirmwareTests/README.md).

## 3. Configure staging Firebase

1. In a staging project, enable Email/Password authentication. Configure LG001, its UID assignment and a separate operator using [Firebase setup](Firebase/ADMIN_SETUP.md). Verify the operator is listed at relayOperators/LG001 and has the Boolean value true.
2. Use Firebase/merge_rules.py on a private copy of the published rules. Resolve any conflicts with the earlier Stage 2 raw-data branch in the candidate file. Test the **combined** candidate in the emulator, including any existing site-specific reader and writer tests. Publish only that reviewed candidate to staging.
3. A waveform occupies stage2Raw/LG001/RLY1/CT1 until its exact batch ID receives a backend acknowledgement at stage2Ack/LG001/RLY1/CT1. Existing relay commands and GPIO acknowledgements use relayStage1/LG001/RLY1. Access to calculated measurements goes through the authenticated backend.
4. Enter the staging project's public web configuration in Website/public/firebase-config.js. Add the staging web origin's hostname to Firebase Authentication's authorized domains if needed. Provision a dedicated backend service identity with RTDB read access to registry/telemetry/health, write access needed for receipts and the ability to check Firebase Authentication users. Keep the existing website reader separate. The automatic coordinator issues commands using the initiating operator's scoped database identity.
5. Keep service credentials, device passwords, authentication tokens and data backups out of Git and out of this ZIP.

## 4. Start the backend and website

Set the variables listed in Backend/.env.example. For the Airtel single-channel deployment, the firmware identity is LG001, the relay is RLY1 and the sensor is CT1. Use the same three identifiers in CHANNELS_JSON. For a local run set STORE_PATH to a writable persistent file on your machine and GOOGLE_APPLICATION_CREDENTIALS to the private file path of the staging service account. Replace FIREBASE_DATABASE_URL with the full HTTPS Realtime Database URL. Keep automaticCommissioned false. Enter the actual lamp rating and current tariff in CHANNELS_JSON. Omitting the tariff leaves cost unknown.

From Backend, start the app with `node --env-file=.env.local server.mjs` after creating the private file. Open http://localhost:3000 and sign in. The same service hosts the website and its authorized API. The health endpoint is /api/health. The background loop processes data while the browser is closed. A healthy HTTP process alone does not prove the gateway is sending measurements.

### Deploy to Render staging

1. Push the release source to your own private repository. Keep Backend and Website together at the repository root. In Render choose **New → Web Service**, select the repository/branch and use the Node runtime.
2. Leave **Root Directory** empty so the build can see both folders. Build command: `npm ci --prefix Backend`. Start command: `node Backend/server.mjs`. Use Node 22.13+ and set health check path to `/api/health`.
3. Select a single always-on service with a persistent disk. Mount it at `/var/data` and set STORE_PATH to `/var/data/lumengrid-stage2.sqlite`. SQLite stores the profiles, sessions, history and durable receipts. An ephemeral filesystem or separate instances with separate disks can lose those records. [Render persistent disks](https://render.com/docs/disks)
4. Under **Environment → Secret Files**, add the private backend credential as `firebase-admin.json`. Set GOOGLE_APPLICATION_CREDENTIALS to `/etc/secrets/firebase-admin.json`. Add FIREBASE_DATABASE_URL and CHANNELS_JSON from step 4. Keep passwords and service-account JSON out of the public web configuration.
5. Deploy. Open the service URL, verify sign-in and confirm that authenticated receipt/history checks pass on staging.
6. To integrate with the existing location portal, apply the portal changes from this release to its existing repository. The portal code changes are in LocationPortal/backend/src/app.js and LocationPortal/frontend/src/pages/Explore.jsx. Set STAGE2_CONSOLE_ORIGIN on the portal to the exact HTTPS console origin. Set PORTAL_ORIGIN on the Stage 2 backend to the exact HTTPS portal origin. Use origins without a trailing slash. Redeploy the two services with the existing portal database, secrets and branch configuration. Open **Locations → location → division → wattage → LG001 → Open relay control and CT calibration**. Sign in with the assigned Firebase operator. Browsers with restricted embedded authentication can use **Open in a separate tab**.

The portal keeps its existing PostgreSQL inventory, tariff and historical analytics. The embedded console shows Stage 2 waveform-derived estimates from its persistent backend. Set its tariff explicitly when the approved tariff changes. Treat the two estimates as separate views of the same lamp. Adding their totals would double-count consumption.

### Apply the location portal update to an existing Git checkout

The two portal files have already been updated in the original Downloads/lumen-grid checkout and in the included LocationPortal folder. In either copy, review the changes with `git diff` where applicable, build, and deploy the reviewed portal commit to its existing Render service. Use the commands below only for another checkout that still needs the change. Replace the sample path with the extracted patch location. The first command checks compatibility. Review local changes or merge manually if it fails.

```sh
git apply --check /path/to/Documentation/LocationPortal-stage2.patch
git apply /path/to/Documentation/LocationPortal-stage2.patch
git diff --check
npm run build
```

## 5. Compile and bring up the physical gateway

Follow [Hardware configuration and acceptance](Documentation/HARDWARE_ACCEPTANCE.md) and [Firmware tests](FirmwareTests/README.md). Select **esp32 by Espressif Systems 3.3.12 → ESP32 Dev Module**. Keep your board's verified flash/partition settings. For a staging bench test, set DB_HOST, API_KEY, EMAIL, PASSWORD and EXPECTED_UID in a private Config.h to the values for that same staging project. The supplied host identifies the existing project. Change it when testing in staging. Register the LG001 ID and the staging user's UID in the staging registry. Preserve the Airtel APN. Use the output-inhibited build for the initial communication and CT tests. Keep CT_ADC_PIN=32, RELAY_PIN=-1, RELAY_ACTIVE_LOW=-1 and LUMENGRID_PHYSICAL=0 in the distributed LG001 configuration. The photograph suggests an Omron relay. Its part number and the board-level driver remain unknown. First establish the control path, polarity, electrical configuration and inactive reset behavior using the hardware procedure. The first permitted LIVE image is for an isolated low-voltage contact test after that sign-off. Keep server-side automaticCommissioned=false throughout that test.

## 6. Calibrate and check live feedback

### CT-only bench calibration with the relay inhibited

1. Complete the sensor and isolation checks in the hardware guide. Start the backend with automaticCommissioned=false. With a fresh TEST heartbeat and DISABLED output, open **Current monitoring** and choose **CT-only · independently switched bench load**. The input is GPIO32. Use a staging database and store for bench measurements, especially if the bench load differs from the configured lamp wattage. Keep only one running gateway writer for LG001 in that project. No Stage 2 reference current has been established for LG001.
2. Use an approved independently switched bench load and a suitable true-RMS meter. Enter a measured reference only if obtained on this exact setup. Leave it blank to get raw counts and, after a successful profile, ON/OFF thresholds. The prior 0.13 A test is background information.
3. Start the session and confirm the independent bench setup. Set the load externally to the requested OFF or ON state, verify it independently, choose **Collect waveform** and confirm the observed state. Hold the state until the website accepts the fresh stabilized waveform. Repeat OFF then ON three times. The website lists each accepted window's state, acquisition time and batch ID. The saved profile links each observation to the clean waveform the backend used. This procedure issues no relay commands.
4. Check the six captures, waveform quality, threshold separation and whether the displayed amperes have a measured reference. If the gateway changes mode or restarts, inspect the bench and begin a fresh session. Restore the bench to the intended state yourself at completion.

### Relay-driven calibration after manual LIVE commissioning

1. Verify **Online**, **LIVE**, the channel and last heartbeat. **Last requested state** is what the operator requested. **Last reported GPIO output** is the ESP32 readback. **Detected load** and **Calibrated current** come from the CT. Check the acquisition timestamp for freshness.
2. Obtain a stable ON current using a suitable independent true-RMS instrument. Enter that value under **Measured reference current**. A 30 W rating alone does not determine current. Leave the field blank to obtain thresholds in ADC counts without an amperes conversion.
3. Select **Guided switching → Start calibration**. Set the requested output with **Turn OFF** or **Turn ON**, confirm the command and wait for a matching acknowledgement. Click **Collect waveform**. The backend waits five seconds for stabilization and then requires a new valid window. Normal capture cadence is about 30 seconds. Do this for OFF and ON three times; progress appears below the buttons.
4. Inspect the waveform, raw RMS, separate ON/OFF thresholds and resulting current. The backend removes the DC offset and uses the median of ten 50 Hz cycle RMS values to reduce transient noise. Clipping, excessive variation or inadequate separation can reject a capture or profile. Keep a known good profile until the new one passes. To retry, correct the cause and start a fresh session.
5. To stop, click **Stop calibration**, then verify output. To restore, select a saved profile and click **Restore selected profile**. The profile lives in the backend, so subsequent gateway restarts use the same thresholds automatically.
6. Only after signed hardware acceptance, change the channel's automaticCommissioned flag to true. Select **Automatic switching**, enter the reference current if available, click **Start calibration** and confirm the explicit switching dialog. Six acknowledged state requests and clean captures complete three cycles. Success finishes ON. Stop or failure halts subsequent commands. A command already submitted can still complete. Always check actual output.
7. Review the timestamped history, RMS trend, alerts and Download history CSV. Raw windows are retained for 24 hours; derived measurements and profile history persist. A zero reading, unknown reading and clipped measurement have different meanings. An unknown acquisition time is represented by a receipt time in the history display and excluded from timed estimates.

## 7. Recovery, capacity and rollback

The firmware stores up to 128 committed waveform windows. At roughly 30 seconds per window this is about 64 minutes of nominal outage capacity. The firmware favors unacknowledged records when full; newer windows can be dropped. Invalid windows or power loss before a capture commits can also leave gaps. The first appended waveform on a boot without trusted time is retained with capture uptime and unknown wall time. An estimated kWh increment uses the preceding classified state within the supported coverage interval. The backend excludes long gaps and intervals spanning a gateway reboot. Treat cost as estimated, based on rated wattage and configured tariff.

| Symptom | Check |
|---|---|
| Gateway online, CT empty | Check CT_ADC_PIN, acquisition timing, flash mount and raw mailbox. Verify backend credential and disk, then inspect the trusted ack ID. |
| Relay responds, load unknown | Check the last acquisition time, signal quality and active calibration. A LIVE GPIO response does not establish load current. |
| No amperes | Check the active profile's measured current reference and ADC clipping/noise. |
| Data stops after one batch | Compare raw and ack batch IDs; check Firebase authorization, service logs and SQLite writes. The gateway retains its FIFO head until it sees a matching receipt. |
| Calibration stalls | Verify actual relay state, clock, fresh LIVE session and waiting interval. Clip/noise rejection, a reboot or a stale session can require another capture or a fresh session. |
| Portal iframe blocked | Check exact origins on both services; use the separate-tab link to distinguish embedding problems from authentication problems. |

For rollback, end any automatic session and confirm the physical relay state locally. Restore the previous known-good firmware and service revisions, restore the saved rules after testing legacy clients and keep Stage 2 data/backups for diagnosis. Do not import an entire Firebase root over active readings.
