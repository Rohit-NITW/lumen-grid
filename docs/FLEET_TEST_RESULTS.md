# Multi-controller verification record

Local review on 28 December 2026. The existing Candela React and Express application ran against PostgreSQL, SQLite, Firebase Authentication and Realtime Database emulators, and six authenticated virtual controllers. Checks used Chrome at desktop and 390-pixel mobile widths. Physical commissioning requires separate field acceptance.

## Calibration evidence

Each link opens an actual report downloaded from the selected channel. Each run used six distinct sensor captures and saved its own version. The browser checked that other channels retained their active versions. A previous version was restored and the tested version reactivated on the selected circuit.

| Controller / relay / current sensor | Reference | Captures | Downloaded profile version |
| --- | ---: | --- | --- |
| LG001/RLY1/CT1 | 0.73 A | 3 OFF / 3 ON | [7029281f-8e55-42e2-9d0c-7cbdcbdab0a7](fleet-evidence/LG001-RLY1-CT1.json) |
| LG001/RLY2/CT2 | 0.435 A | 3 OFF / 3 ON | [067a93a9-2a93-4c06-97bf-ecd2ca2cf744](fleet-evidence/LG001-RLY2-CT2.json) |
| LG002/RLY1/CT1 | 1.46 A | 3 OFF / 3 ON | [55c4cce5-9355-4c8c-8e1b-ba74df3ac7c4](fleet-evidence/LG002-RLY1-CT1.json) |

The operator could not change the active target or start a conflicting calibration. Changing selection before starting cleared the entered reference and consent. A shared sensor or missing sensor showed a specific reason and offered configuration to an authorized operator. The browser verified both shared mappings on LG011 and its unassigned relay.

## Operator checks

| Requested check | Observed result |
| --- | --- |
| 1–4. Select three targets and preserve independent profiles | See the three downloads above. The circuit/sensor IDs, recorded bulb IDs, reference values, observations and versions are stored per target. |
| 5–8. Add ten bulbs, edit a display ID, delete five, restore them | Chrome submitted a ten-record preview, retained the edited bulb's permanent identity, cancelled and confirmed deletion, and recovered the five records from Recycle Bin. |
| 9–10. Reassign equipment and check dependent lists | Chrome moved bulbs across sites. The NIT Warangal Administrative Block picker contained LG001 and LG002. Hostel Area contained LG003. LG001 offered four relays. LG002 offered two. Relay 2 on LG001 showed 3 bulbs, 90 W and CT2. |
| 11–13. Synchronize a shared switch and interpret OFF | Cancelling the six-light HM201 confirmation sent zero commands. Two pages agreed on ON and OFF. The adjacent relay retained its state. The grey OFF view showed no individual failure estimate. |
| 14. Handle missing or shared current sensors | Independent calibration was unavailable. The active measurements and reference on a different circuit were unaffected. |
| 15–16. Recover connectivity and handle startup failures | Pausing only HM201/RLY1 disabled its switch in both tabs. Retry kept it disabled until a fresh heartbeat arrived. Resuming the same simulator restored the OFF view. An induced portal initialization error offered a working Retry. |
| 17. Desktop, mobile and language flows | The duty screens worked on desktop and at 390 px. Hindi and Telugu tests checked field order, input conversion, consent, start/stop, failed/complete/review states, guide highlights and restore preconditions. The language test intercepted commands. |
| 18. Keep uncommissioned physical output inhibited | All 14 independent simulator measurement channels reported TEST/DISABLED. An explicit LIVE switch request was rejected, preserving the existing command ID and output. Host tests verified CT-only GPIO32 sampling, inhibited ON/OFF, and compile-time rejection of unverified relay settings. |
| Additional inventory, reporting and access checks | Valid CSV/XLSX import, invalid rows, duplicate-ID prevention including concurrent requests, filtered export and bulk editing were exercised. An isolated 70-relay/65-sensor fixture and nonsequential hardware keys verified support beyond the former limit. A browser registered and renamed a four-relay high-mast controller, kept its immutable identity and layout, and archived a second controller whose hardware counts were unknown. Migration upgrade/rollback/re-upgrade and role-based denial were exercised. |

## Runtime and regression results

- **73 backend tests passed.** The disposable PostgreSQL suite exercised inventory, access, transactions, schedules, faults and versioned restoration.
- **33 Stage 2, transport and archive tests passed.** Tests covered waveform processing, scope, commissioning, history and registration.
- **540 seconds of continuous monitoring.** 27 of 28 samples returned a healthy API and a fresh heartbeat with physical output DISABLED. One sample coincided with the planned API-only reload for the final release. The supervisor restored the API and the three active versions were verified again. The Firebase Realtime Database process kept the same PID throughout. Its sampled resident memory ranged from 76 to 730 MiB.
- Each of the 14 independent measurement channels had at least 30 days of simulated history. The earlier LG003 legacy bulb without a Firebase feed retained its historical missing-data behaviour.
- During the first load trial, the local Firebase Java process exhausted its earlier heap allocation. The interrupted LG001/RLY2 run did not replace its prior profile. The released supervisor, emulator settings and receiver use bounded memory, streaming listeners, lower idle traffic and retry backoff. The completed runs and continuous check above used the updated configuration.

## Reproduce the checks

Run `npm run build` followed by `npm test` for the portal suite. Run `node --test stage2/Backend/*.test.mjs scripts/review/archive.test.mjs scripts/review/firebase-stream.test.mjs` for Stage 2, transport and history. The [local review guide](../scripts/review/README.md) describes dependencies, the read-only smoke test, and how to run local switching exercises. The [firmware validation guide](../stage2/FirmwareTests/README.md) lists the host and compile checks.

Browser coverage is in [circuit selection](../frontend/tests/circuit-selection.mjs), [bulb management](../frontend/tests/manage-bulbs.mjs), [multi-target calibration](../frontend/tests/multi-calibration-review.mjs), [shared switching and reconnect](../frontend/tests/fleet-relay-runtime.mjs) and [operator languages](../frontend/tests/operator-languages.mjs). Run the write-capable exercises only against their indicated local simulator or disposable database. They actively change virtual circuit state and calibration versions.
