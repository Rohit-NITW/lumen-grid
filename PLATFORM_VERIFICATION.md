# Candela Technologies Stage 2 acceptance report

## Operator review on 28 December 2026

The existing `platform/stage2` portal was backed up and tested locally with the NITW Entrance streetlight, four virtual gateways and six simulator channels. The operator entry point is [Entrance streetlight](http://127.0.0.1:4384/bulbs/1/overview). A new browser session can choose **Use demo moderator**, then **Sign in**.

| Check | Result |
| --- | --- |
| Bulb control | Chrome found the keyboard-accessible switch above the fold at 1280 × 800 and 390 × 844. Opening the page sent zero relay commands. LG001 reported separate TEST receipts and fresh CT readings of 0.147 A ON and 0.004 A OFF in one run. |
| Shared relay and faults | The HM201 shared circuit listed six affected lights. Cancelling sent zero commands. Both open pages showed the induced missing-load fault, then recovered to 0.885 A ON and 0.025 A OFF. The other relay retained its command ID. |
| Automatic calibration | The mobile LG001 bulb wizard accepted 0.146 A, collected six distinct OFF/ON captures, and saved a profile with a detected ON current of 0.145 A. The LG011 group test separately verified mA conversion, affected-light confirmation, cancellation and authorized profile restoration. |
| Recovery | Suspending the LG001 simulator made the switch unavailable after heartbeat expiry. Retry left it unavailable until a new heartbeat arrived. Stopping Firebase database responses disabled the control. After a full Auth/RTDB emulator restart, the open page recovered and retained the LG001 calibration and last command ID. An interrupted app initialization displayed a working Retry action and returned the moderator to the original bulb URL. |
| Inventory and history | Browser checks covered renaming, archiving and restoring bulbs, organization management, 7-day and 30-day reporting, optional curves, missing readings, mobile layout, and CSV, XLSX and PNG downloads. |
| Physical inhibition | The host firmware checks exercised GPIO32 acquisition with relay output disabled and rejected missing pin, polarity and bench approval. FIFO recovery, acknowledgement loss and duplicate handling passed. Physical switching remains pending hardware commissioning. |

The final backend suite passed 65 tests against a disposable PostgreSQL database. All 27 Stage 2 and history fixture tests passed. The history regression also advanced the clock 45 days, checked recent coverage and verified that restarting a second time added no duplicate readings.

Before the update the original bulb page had neither an ON/OFF switch nor a calibration button. An old virtual session displayed a physical inspection warning after cancellation. The local portal process was absent while its database and gateway processes were still alive. The Firebase emulator log recorded a Java heap exhaustion and shutdown of the database namespace even though its port remained open. Pending virtual uploads were also retransmitted every second while waiting for receipt. The review now checks database responses, backs off duplicate uploads, bounds reads and supervises/restarts the local services. Holding the Java process unresponsive with its port still open triggered an automatic emulator replacement. LG001 then produced a fresh heartbeat.

The original weekly LG001 coverage was 4.87%. Six of the preceding days had approximately 14 minutes of fixture history each. The chart now distinguishes missing coverage and suppresses weak period comparisons. The 30-day demonstration archive is confined to simulation. The running portal reported 99.61% weekly and 99.70% monthly coverage after updating the demonstration history. The corresponding bulb API requests took 84 ms and 178 ms on the review machine.

## Release scope and evidence

The target is the existing Candela portal, extended from local commit `b0ad3b7`. Its React interface, Express API, PostgreSQL inventory, persistent SQLite CT processor and Firebase Auth/Realtime Database emulators were exercised together. The local review uses a real browser and synthetic gateway identities. Waveforms, receipts, historical bills and program acknowledgements in that environment are simulated. No hardware was flashed, no contact was operated, and no production rule, user, database or Render service was changed.

The hardware owner reports earlier LG001 CT and cellular operation. That earlier result is distinct from acceptance of the integrated firmware on the ESP32-WROOM-32UE board. A physical contact change, 30 W accuracy, actual gateway recovery after power loss and mobile network performance require a witnessed test on LG001. See the [board evidence](docs/HARDWARE_IDENTIFICATION.md) and the [commissioning procedure](stage2/Documentation/HARDWARE_ACCEPTANCE.md).

## Executed results

| Verification | Outcome |
| --- | --- |
| Complete PostgreSQL/HTTP regression | 61 passed with zero failures or skips, using its own disposable real database. |
| Standalone signal, CT and commissioning suite | 22 passed with zero failures or skips. This suite overlaps the focused gateway checks recorded separately. |
| Firebase authorization and recovery | Java 21 Auth and RTDB emulator suite completed with exit code zero. The independently generated second-channel rules were also exercised. |
| Browser review | Login, exact-ID search, local preferences, inventory, individual/shared CT, graph windows, 6 × manual and 6 × automatic captures, review/save/discard/restore and distinct TEST acknowledgements passed. The 390 px mobile layout fit its viewport. CSV, XML worksheet inside XLSX and full-size PNG downloads passed. |
| Firmware and frontend | ESP32 Arduino Core 3.3.12 compiled the inhibited release and a second build with synthetic modem/authentication settings. A build requesting physical output failed its three commissioning assertions as expected. The Vite production web build passed. [Firmware measurements](stage2/FirmwareTests/RESULTS.md) |

The production-mode Node smoke test installed both runtime lockfiles in a clean directory, ran the actual startup script against a fresh local PostgreSQL database, and confirmed creation of the CT store, the login and gateway pages, four built assets, both role-specific logins, secure HttpOnly cookies, and denied unauthenticated CT access. The local Docker image build remains unverified. Docker Desktop stopped its daemon at its first-use license screen before completing the build. Render was not deployed.

## Acceptance cases

Numbers match the requested acceptance list. **Software** means an executed test on a real software component. **Simulation** means a real software component was exercised with synthetic device or electrical evidence. **Physical pending** identifies the open field test.

| Cases | Scenario and result | Evidence |
| --- | --- | --- |
| 1–3 | **Software + simulation.** Both login roles, the original location/division/wattage hierarchy, archived reports, the legacy Firebase feed and Auth sign-in work on local fixtures. Deployed users and field gateways require a staging compatibility check. | [Portal HTTP tests](backend/src/tests/integration.test.js), [legacy reader](backend/src/tests/firebase-pages.test.js), [Auth](stage2/Firebase/checks/auth.mjs) |
| 4–6 | **Software.** The setup wizard persists a controller and four or ten distinct mapped relay groups. Invalid CT assignments are rejected. | [Equipment tests](backend/src/tests/equipment.test.js), [browser wizard](frontend/tests/equipment-wizard.mjs) |
| 7–9 | **Software.** One bulb, five in one transaction and two further bulbs on an existing group produced the expected membership and total watts. | [Equipment tests](backend/src/tests/equipment.test.js) |
| 10–15 | **Software.** Rename, duplicate rollback, moving groups, archiving, restoration and preservation of original device/history keys were exercised. Permanent removal is restricted to eligible inventory-only records. | [Equipment tests](backend/src/tests/equipment.test.js) |
| 16–18 | **Software.** Changing rated watts or expected current recalculates the group expectation and flags calibration for review. Revision checks reject a stale edit. | [Equipment tests](backend/src/tests/equipment.test.js) |
| 19–20, 22–23 | **Software + simulation.** Location-scoped search and group membership identify the affected lights. The ON/OFF control delivers a channel-specific TEST command; the matching virtual gateway returns its own receipt. Sibling channels retain their command state. | [Portal browser](frontend/tests/gateway-review.mjs), [two-channel receipts](scripts/review/check-receipts.mjs) |
| 21 | **Physical pending.** The designated relay contact, polarity, startup behavior and conformity between commanded state and the actual 30 W load remain unverified. The supplied firmware inhibits actuation. | [Hardware acceptance sheet](stage2/Documentation/HARDWARE_ACCEPTANCE.md) |
| 24–26 | **Simulation.** Timestamped 400-sample ADC frames were delivered, durably acknowledged and checked against known waveforms for DC removal and RMS. Malformed and clipped windows are rejected. | [Signal tests](stage2/Backend/signal.test.mjs), [waveform protocol](stage2/Firebase/checks/waveforms.mjs) |
| 27–28 | **Simulation.** Three guided OFF/ON pairs and an automatically sequenced virtual gateway were exercised. The different automatic closed-loop fixture uses six scoped virtual relay commands. The local website also supports three virtual cycles while keeping TEST output disabled. | [Browser calibration](frontend/tests/gateway-review.mjs), [closed-loop test](stage2/Firebase/checks/web-backend.mjs), [review-before-save](frontend/tests/automatic-review.mjs) |
| 29–32 | **Software + simulation.** Cancellation, lost communication, reboot, discarded capture, interrupted database commit, disjoint calibration bounds and restoring a previous profile were exercised. Versioned profiles survive service restart on durable storage. | [Processor integration](stage2/Backend/integration.test.mjs), [operator workflow](frontend/tests/gateway-review.mjs) |
| 33–34 | **Simulation.** Without a verified scale the output is relative; with a known synthetic reference the computed amperes match the fixture. Real sensor calibration and its uncertainty are pending. | [Signal conversion](stage2/Backend/signal.test.mjs), [CT bench](stage2/Firebase/checks/ct-bench.mjs) |
| 35–39 | **Simulation.** Five comparable loads at 5 A, a drop to 4 A, zero current with ON output, current with OFF output and excessive current were evaluated. A shared CT can flag its group only. | [Fault engine](backend/src/tests/fault-engine.test.js) |
| 40–42 | **Software + simulation.** Live, seven-day and 30-day charts use time-stamped observations. Browser tests exercise historical drilldown, current history, blank inputs, daily/weekly/monthly grouping and custom dates. | [Platform browser](frontend/tests/platform-review.mjs), [individual bulb browser](frontend/tests/bulb-overview.mjs) |
| 43–46 | **Software + simulation.** Covered time is clipped to the selected range. Meter deltas, estimated units, tariff multiplication, prior-period comparisons, shared CT allocation and missing periods have dedicated checks. | [Electrical interval tests](stage2/Backend/electrical-history.test.mjs), [individual bulb tests](backend/src/tests/bulb-overview.test.js), [legacy history](backend/src/tests/live.test.js) |
| 47–49 | **Software + simulation.** Repeated observations do not open duplicate incidents. Acknowledgement and confirmed recovery record separate events. The map displays unresolved fault and maintenance states. | [Incident lifecycle](backend/src/tests/incidents.test.js), [fault engine](backend/src/tests/fault-engine.test.js) |
| 50–53 | **Software.** 19:46 and 19:49 minute handles, multiple rules, crossing midnight and daylight-saving transitions were exercised. | [Scheduler evidence](docs/AUTOMATION.md), [calendar tests](backend/src/tests/automation-time.test.js) |
| 54–57 | **Software + simulation.** A 365-day calendar, sunset offsets, temporary early-ON override, cancellation/expiry and resumption of ordinary timing were exercised. The optional external forecast import requires network access. | [Calendar and priorities](backend/src/tests/automation-time.test.js), [schedule integration](stage2/Firebase/checks/automation.mjs) |
| 58–59 | **Simulation.** A limited offline plan retained its checksum, expired at its horizon, rejected stale time and suppressed unsafe replay. Lost upload acknowledgements, restart, reconnection and FIFO draining were exercised. | [Host schedule](stage2/FirmwareTests/schedule.cpp), [host queue](stage2/FirmwareTests/queue.cpp), [processor restart](stage2/Backend/integration.test.mjs) |
| 60–61 | **Software + simulation.** Maintenance blocks new ON/calibration requests. Portal roles, exact Firebase user/device assignments, disabled writers and mismatched receipts were tested; command and schedule approvals are independently scoped. | [Equipment and roles](backend/src/tests/equipment.test.js), [generated channel rules](stage2/Firebase/checks/generated-channel.mjs), [commissioning tests](stage2/Backend/commissioning.test.mjs) |
| 62–64 | **Software.** Desktop and 390 px mobile navigation, locale/theme preferences and report exports were exercised in Chrome. The report checks inspect CSV text, the XLSX worksheet and chart-image dimensions. PDF uses the browser's print dialog. | [Browser workflow](frontend/tests/platform-review.mjs), [equipment wizard](frontend/tests/equipment-wizard.mjs) |
| 65 | **Software.** Vite built the deployable frontend. The Node service served it with authenticated API calls and local PostgreSQL, SQLite and Firebase emulators. Standalone firmware compilation is documented separately. | [Local launcher](scripts/review/README.md), [firmware build evidence](stage2/FirmwareTests/RESULTS.md) |

## Reproduce the checks

Install dependencies and build from the project root using the [installation guide](PLATFORM_GUIDE.md). Install Google Chrome for the browser checks, Python 3 for rule generation and Java 21 for the Firebase emulators. Keep the local simulator running for the browser and smoke checks. The full PostgreSQL suite starts its own disposable database on port 55432.

```sh
npm test
npm test --prefix stage2/Backend
npm run check --prefix stage2/Firebase
npm run check:generated --prefix stage2/Firebase
npm ci --prefix stage2/Website/tests
node frontend/tests/platform-review.mjs
node frontend/tests/bulb-overview.mjs
node frontend/tests/gateway-review.mjs
node frontend/tests/automatic-review.mjs
node frontend/tests/equipment-wizard.mjs
node frontend/tests/group-switch-review.mjs
node frontend/tests/map-status.mjs
bash -c 'source scripts/review/env.sh && node scripts/review/smoke.mjs'
bash -c 'source scripts/review/env.sh && node scripts/review/check-receipts.mjs'
```

## Remaining acceptance limits

- The released sketch supports one LG001 relay/CT channel. Additional independent controllers, high-mast branches, schedules, acknowledgements and histories were exercised using virtual devices. Additional physical drivers, pin assignments and per-board commissioning are required for a field fleet.
- A site with a shared CT reports aggregate amps. Its per-bulb energy allocation uses connected rated watts and is labeled as an estimate. A directly reporting meter can supply metered kWh. Unknown time, an absent reference and missing voltage stay unknown.
- The local history includes six hours of closely spaced frames and shorter sample windows on 30 earlier days per channel. Gaps are meaningful. No continuous historical consumption is imputed into those gaps.
- Earlier production users, Firebase rules, secrets and Render deployments were outside this isolated acceptance run. A real modem, battery-backed time, flash endurance, TLS/reconnection on a SIM, observed relay contacts, low-load CT accuracy and hardware watchdog recovery need a supervised bench test.
- The web service currently uses one durable SQLite writer for CT history. A multi-instance Render deployment, long-term production throughput, uptime and billing-grade metering have not been certified. The simulator can run on one machine with local services active.
