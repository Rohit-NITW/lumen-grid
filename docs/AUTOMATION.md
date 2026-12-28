# Schedules, solar times and offline controller operation

## Create a schedule

1. Sign in with schedule permission. Select a location, then open **Automation → Schedule**. Each row represents one physical relay group. Select its name. The bulb count and controller name help identify the intended output.
2. Select **Add time**. Enter the local turn-on and turn-off times, or drag the two handles. Drag the green bar to move both ends together. Focus a handle with Tab and press an arrow key to move by the selected snap value. **Zoom** enlarges the timeline horizontally. A turn-off time before the start crosses midnight. Selecting Monday and entering 22:00 to 06:00 includes Tuesday morning.
3. Use the weekday checkboxes for weekly and weekend timing. Set first and last dates for a festival or temporary period. Set both to the same day for one occurrence. Add further intervals to the same group. Overlapping or zero-length intervals produce a validation message.
4. Choose **Next 24 hours** or **Next seven days**. The preview multiplies proposed scheduled hours by the group's installed rated watts, then uses the configured unit price. The preview describes the proposed schedule before manual or maintenance overrides. It is an estimate.
5. Under **Apply to**, select only the intended groups. **Save draft** keeps a version in PostgreSQL. **Save and sync** compiles a controller program and queues it for delivery. Saving a draft, dragging a handle and viewing a preview have no physical switching effect. Copy one group's timing to other selected groups with this same selection. A TEST receiver displays **Stored on controller (TEST)** after recording its program. Physical status comes from the separate relay and CT evidence.
6. Use **Templates and previous schedules** to load a previous version into the editor or save a named template. Check the preview and save it as a new version to synchronize a restoration. **Undo** and **Redo** apply to the current editor session.

## Configure the solar calendar

Open **Automation → Solar calendar**, choose the location, record its verified latitude, longitude, and IANA time zone, then select **Save location**. The default zone is Asia/Kolkata. The backend calculates a rolling 365-day calendar from the current date. A fresh query automatically extends the window. Date search and day, week, month and year views use the same entries.

Under **Correct or import solar times**, enter a day and both local times, or download the template. Import a CSV or an ordinary XLSX workbook using the first sheet. The columns are `Date`, `Sunrise`, `Sunset`. Use YYYY-MM-DD and HH:MM. Duplicate dates and invalid times are rejected. Missing import dates retain calculated coverage. Manual corrections take priority over future provider imports. **Import 7 days from Open-Meteo** fetches the local sunrise and sunset times when the provider is reachable. [Open-Meteo daily forecast fields](https://open-meteo.com/en/docs)

In the schedule editor, switch either boundary from **Clock time** to **Sunrise** or **Sunset**, then enter the offset in minutes. For a dusk-to-dawn interval use Sunset −15 and Sunrise +10. The gateway receives the resulting UTC intervals. A day with no astronomical crossing or a nonexistent local wall time is skipped. Repeated wall-clock times at the autumn clock change use the earlier occurrence. Local obstructions, terrain and weather can cause actual ambient light to differ. The calculation uses NOAA's published fractional-year approximation. [NOAA solar equations](https://gml.noaa.gov/grad/solcalc/solareqns.PDF)

## Overrides and rotation

Open **Automation → Overrides**, select the lighting groups, choose a duration, and click **Turn on selected lights early**. Options include a fixed duration, custom minutes, until the next scheduled transition, until sunrise or sunset, and until cancelled. The list displays active overrides and remaining minutes. **Cancel override** restores the applicable lower-priority schedule after it is synchronized. Saving while the controller is offline leaves the change pending. Gateways already holding a time-limited override use its stored expiry while offline.

Maintenance lock has highest priority. A direct manual override has priority over a rainy-weather request. The newest overlapping request of the same priority wins. Normal schedule and rotation apply afterward. A remote maintenance request pending acknowledgement does **not** establish physical isolation. A qualified technician must follow the site's physical isolation procedures before servicing.

Under **Rotation**, select the participating groups and minimum required group count. Choose a fixed order, a daily rotation, or least observed ON hours. The eligible groups must have active bulbs, reviewed assignments, no active fault, and no maintenance lock. Lowest-hours mode excludes groups without an observation history. Rounded elapsed hours in this mode derive from observed, rated-watt legacy history associated with active group bulbs. The scheduler uses the most observed member as the shared group's history. Where insufficient eligible groups exist, it uses available eligible ones and cannot guarantee the requested coverage. Each participant needs a synchronized schedule to receive a normal program.

## Delivery protocol

PostgreSQL retains drafts, versions, selected active versions, solar settings and corrections, overrides, templates, rotations and receipts. Keep normal database backups and include migrations 007-automation and 007-retry-budget when deploying. Solar calculations use local date/zone and yield minute-resolution UTC boundaries. The server normally refreshes its seven-day compilation every 15 seconds and detects daily window changes. Each program carries at most 120 nonoverlapping ON spans. The controller fetches the small generation value first, normally every 20 seconds. It fetches the larger payload only for a new generation. Commands and heartbeats can run between modem exchanges.

Example schema for the `automationPrograms/LG001/RLY1` path:

```json
{"schema":1,"deviceId":"LG001","relayId":"RLY1","mode":"TEST","generation":41,"start":1800000000,"end":1800604800,"locked":false,"count":1,"spans":[[1800001200,1800004800]]}
```

Times are Unix seconds. The end of each ON interval is exclusive. Intervals outside the snapshot boundaries, an old or conflicting generation, more than 120 spans, overlapping spans, a mismatched device or relay, corrupt persistence or a mode mismatch prevent installation. A locked program has zero ON spans. An empty Firebase array may be absent. The client authenticates with its assigned gateway identity. Only the server writes programs. Restricted rules authorize the enabled gateway to read its own program and write a receipt matching its current issued generation, relay and mode. A receipt uses Unix **milliseconds** from a Firebase server timestamp.

```json
{"deviceId":"LG001","relayId":"RLY1","mode":"TEST","generation":41,"result":"STORED","receivedAt":1800000010000}
```

The receipt path is `automationReceipts/LG001/RLY1`. A matching receipt represents durable program storage. The server reuses each program generation when retrying. Program publication uses a monotonic Firebase transaction, spaced retries and a six-attempt budget per generated version. Once Firebase has a version, the server can wait for the gateway to return without repeated program writes. The operator can save and sync a new version after repairing configuration or connectivity.

## Physical commissioning and offline checks

The supplied LG001 build keeps drive inhibited. It uses the confirmed WROOM-32 board, modem UART2 RX16/TX17, Airtel modem configuration and GPIO32 CT input. No relay pin or trigger polarity has been assigned. A deployed Stage 1 device can continue reporting its existing data with no schedule support. A compatible receiver is required for the stored-program acknowledgement.

The only ready firmware mapping in this package is LG001/RLY1/CT1. Additional database relay rows support schedule editing and pending synchronization. Each future controller needs a verified pin/polarity mapping and matching firmware handler before it can receive or actuate its assigned channels. Avoid adding unverified relay GPIOs to the working LG001 build.

1. Keep the output inhibited and validate the TEST receipt, capture times, CT display and observed calibration against a supervised bench. Record the device ID, firmware build, board revision, relay board input requirements, active level, GPIO, off-at-boot behavior and qualified signoff.
2. Set a short TEST schedule with one upcoming interval. Verify local storage acknowledgement. Interrupt cellular access across both boundaries. The independently scheduled ESP32 task uses its last trusted server time plus the monotonic clock to choose the currently applicable interval. With power maintained this continues within the seven-day horizon. Upon reconnection it reconciles current state; it never replays all missed transitions. Capture network, firmware and instrument results separately.
3. Reboot with cellular cut. Stored schedule and generation survive in NVS. The shipped board has no confirmed battery-backed real-time clock. It keeps drive inhibited after boot until a fresh trusted heartbeat establishes time. A stored maintenance lock continues to suppress ON. A running schedule expires to the safe OFF request at the end of its valid horizon. A direct manual command holds against the previous program generation until a newer program incorporates the override.
4. Power cycle, present a stale schedule, make the network unavailable while sending a new lock, and interrupt a program transfer. Confirm a new program receipt appears only after persistent storage. A remote lock that never reached the gateway leaves the old local program in effect; isolate electrical work at the site.
5. Enable physical scheduling only after independent hardware commissioning and supervised low-voltage trials. The receiver requires an explicitly configured LIVE relay/polarity build **and** the separate `AUTOMATION_RELAY_COMMISSIONED=1` compile flag. The deployment must have the global approval in `STAGE2_LIVE_COMMISSIONED`, the matching triplet in `STAGE2_LIVE_CHANNELS`, private registry approval for scheduled operation and explicitly list the exact `deviceId/relayId` in `AUTOMATION_LIVE_CHANNELS` and provide a fresh compatible gateway identity. A TEST device refuses LIVE programs. The default server sends TEST programs. Physical relay switching and light output remain unverified until the owner records hardware results.

## Software validation

Run the Node calendar and scheduler tests and the host-side controller-plan test from the project root:

```sh
node --test backend/src/tests/automation-time.test.js
c++ -std=c++17 stage2/FirmwareTests/schedule.cpp -o /tmp/lumengrid-schedule-test
/tmp/lumengrid-schedule-test
```

The integration fixture at `stage2/Firebase/checks/automation.mjs` requires a fresh loopback RTDB emulator and the installed root and Stage 2 npm dependencies. It starts a dedicated PostgreSQL instance on 55485, migrates its own database, starts a temporary local HTTP server and uses authenticated Firebase test identities. From the repository root with Java on PATH:

```sh
stage2/Firebase/node_modules/.bin/firebase emulators:exec --config stage2/Firebase/firebase.json --project demo-platform-automation-tests --only database "node stage2/Firebase/checks/automation.mjs"
```

The executed integration fixture passed PostgreSQL migration, moderator login, draft and preview, a full solar year, program synchronization, correct device receipt, wrong-device and wrong-generation denial, early-ON override and maintenance lock/release. The four time-engine tests and host-side C++ test passed for overnight intervals, minute precision, DST, astronomical estimates, manual corrections, priority, expired programs, overlap, stored checksums and restart time inhibition. The live solar forecast import needs provider network access. No physical relay, mains load or cellular outage was tested by this software fixture.

The final ESP32-WROOM-32 Core 3.3.12 build with automatic schedule and capture settings compiled at 331,692 bytes flash and 23,724 bytes global RAM. A second compile with placeholder credentials included the modem/network code at 533,170 bytes flash and 26,600 bytes global RAM. Both used inhibited relay output and unchanged GPIO32 CT input. No firmware was flashed during validation.

A headless Chromium test exercised the native scheduler on the isolated local portal. It checked minute-handle keyboard operation at 19:46 and 19:49, a simultaneous overnight rule, preview and persistent draft, the 365-row calendar and a 390-pixel mobile viewport without horizontal page overflow. Its fixture location and controller were removed after the test.

To test an additional candidate rules mapping with Python 3, run for example:

```sh
npm run check:generated --prefix stage2/Firebase
```

The test generates an isolated LG002/RLY2/CT2 rules candidate. Device-specific command consumption, acknowledgement, raw capture writes, capture-setting reads, schedule retrieval and acknowledgement all passed. The unrelated account and disabled device checks were denied as expected. No cloud rules are deployed by this test.
