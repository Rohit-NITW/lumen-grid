# Single-channel CT operation and acceptance

The release firmware and deployment defaults inhibit physical switching. The gateway identity is LG001/RLY1/CT1. Enabling a physical path requires an independently verified board configuration, explicit global approval, exact channel approval and private Firebase enrollment. Automatic calibration has a separate approval. The owner-reported component markings and outstanding bench checks are recorded in [hardware identification](HARDWARE_IDENTIFICATION.md).

## Operator workflow

1. Open the registered gateway from the inventory group. Check the reported gateway mode, latest heartbeat, detected load state and last raw capture. The supplied LG001 firmware inhibits the relay output. A TEST receipt confirms that the controller received a request.
2. Open CT calibration. For a CT-only test, select the externally switched bench method. Enter a true-RMS reference measurement in amperes to enable the current scale. Record whether the load is visibly OFF or ON before collecting each step. Complete OFF, ON, OFF, ON, OFF, ON. Without a reference or a verified conversion the site can report relative ON/OFF detection and leaves amperes unknown.
3. Open Advanced view to inspect the raw waveform, filtered RMS and successive captures. Clipped ADC samples, unstable cycle RMS, overlapping OFF/ON bands and poor separation prevent acceptance. The prior active profile stays available. Use the profile selector and restore action to select a previously saved version.
4. An explicitly commissioned LIVE group additionally needs a fresh clean, timed CT capture from the current device boot, online gateway, authorized operator, a confirmed current group membership and an inactive maintenance lock. Physical calibration defaults to 60-second windows after stabilization. The sampling window requires at least three clean readings. Invalid or highly variable windows interrupt collection. End each physical test by confirming the actual load and relay position with the responsible technician.
5. The current thresholds are separate for entry to ON and exit to OFF. Rated watts and observed ON duration produce estimated kWh. Multiplying the estimate by the selected tariff produces estimated cost. A lifetime meter value requires a real cumulative meter reading.

## Sampling and reporting

In Advanced view, **CT reporting and diagnostics** shows the controller's reported period, pending queue occupancy, invalid windows and drops since boot. A normal period of 5–60 seconds persists on the ESP32. The default is 30 seconds. During a diagnostic session the window period can be 2–10 seconds for up to 10 minutes. Enter zero minutes to return to normal. The ADC always acquires 400 samples at 2 kHz. Transfer delays over 4G can make the arrival cadence slower than the capture cadence. The actual timestamp belongs to the captured waveform.

Only a user with the calibration permission and a matching Firebase operator assignment can update the setting. The server publishes a versioned request under `stage2Capture/LG001/RLY1/CT1`. The device polls the request and confirms the applied version in its heartbeat. The panel shows a pending state until a matching version arrives. Lease expiry uses the gateway's elapsed timer after checking the server time, including during a disconnect. Pending raw windows remain durable up to the 128-window queue capacity. The firmware keeps the oldest unacknowledged samples and counts newer dropped windows after the queue fills. Drop and invalid-window counts reset at boot.

The normal interval, diagnostic interval and validation are implemented for the confirmed single ADC acquisition path. Calibration with a configured sample window requests a temporary 5-second cadence and releases it after the session, unless a user has an active diagnostic lease. The timing, flash endurance, queue saturation, ADC accuracy and cellular throughput on the individual hardware unit still require commissioning.

## Maintenance and faults

In **Alerts → Maintenance**, select the group, enter the technician and reason, and apply the lock. The portal blocks new ON and calibration requests as soon as the lock is recorded. Verify the controller receipt and its mode. An offline device can have a pending lock. A receipt in TEST confirms only the simulated output. Electrical isolation and physical verification belong to the approved site procedure.

The group view reports measured current, configured expected current and a group-level fault estimate for comparable loads. A shared CT cannot identify a failed bulb within the group. Check the equipment list and inspect suspected faults locally. Acknowledgement records that someone reviewed an incident. Recovery records subsequent observations that meet its recovery condition.

## Reproducible software checks

- In the package root run `node --test backend/src/tests/fault-engine.test.js backend/src/tests/stage2.test.js stage2/Backend/*.test.mjs` with the dependencies installed.
- In `stage2/Firebase`, run `npm ci` followed by `npm run check` with Java 21 available. Install the sibling Backend package dependencies first. The runner uses synthetic Auth and isolated Realtime Database credentials. Checks cover Stage 1 access, Stage 2 waveform authorization, duplicate handling, delayed upload, CT-only and virtual relay calibration and command scoping.
- In `frontend` run `npm run build`. The firmware acceptance procedure and exact board/core selection are in the Stage 2 hardware guide.

The release PostgreSQL and HTTP suite passed 61 tests, including incident deduplication, authorized acknowledgement, recovery and group filtering. The separate focused CT, signal and fault suite passed 29 tests, overlapping some HTTP cases. The Firebase emulator suite exited successfully. A local gateway applied a bounded diagnostic request, reported the matching request version, period and queue counters, then returned to its normal review setting. The local review also exercised a denied viewer lock, a moderator lock, server-side rejection of ON and calibration while locked, a matching virtual-controller receipt and a matching release receipt. The physical relay, mains wiring, contactor response, CT gain and a 30 W streetlight were not exercised by this software test.
