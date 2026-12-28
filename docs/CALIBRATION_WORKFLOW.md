# Calibrating an individual circuit

Verified on 28 December 2026 in the LumenGrid local simulator. Open [Calibration](http://127.0.0.1:4384/calibration) and choose **Use demo moderator** followed by **Sign in**. These actions address the existing website and database. Local review uses six virtual controllers and fourteen independent measurement channels.

## What changed

The previous selector collapsed into a target-specific form. It offered no direct controller ID search, no side-by-side relay cards and no combined calibration history. The individual bulb opened a separate dialog. The old acquisition database kept one mutable attempt per channel and separate completed profile versions. Later runs could overwrite evidence about an unsuccessful attempt.

The sidebar now opens New Calibration with an empty target. Type a controller ID or choose location, division and controller. Relay cards use registered hardware assignments. Operators can search or filter these cards, inspect the circuit’s bulbs and sensor, or select a different controller without editing its inventory. The wizard, controller link and bulb link use the same scoped engine. Equipment settings require their own permission and confirmation. The History tab retains future unsuccessful attempts, and lists saved profiles alongside them.

## Operate a circuit

1. Open **Calibration → New Calibration**. Enter the controller ID in **Find a controller by ID or name**, or choose a location, division and controller. When a controller serves multiple divisions, choose the intended entry and verify the division on the selected circuit.
2. Choose **Calibrate** or **Recalibrate** on the relay card. Use **View Connected Bulbs** to check the bulb IDs, wattages and total load. Confirm that the current sensor matches the intended circuit.
3. With all connected lights on, enter their measured combined reference current. For the local LG001 Relay 2 example, use **435 mA** or **0.435 A**. The inventory for this circuit has three 30 W bulbs.
4. Choose **Start Calibration**. Review the controller, relay, sensor, affected lights and current, then choose **Confirm and start**. Simulation collects three fresh OFF/ON pairs. **Stop Calibration** ends the active attempt. The previous valid version stays active if a run fails or is stopped.
5. On success, choose **Calibrate Another Relay** to keep the controller or **Change Controller** to select a different one. **Calibration History** filters by location, division, controller, relay, sensor, date and status. Open a row to see measurements, download its report, or restore an eligible earlier version with authorization.

For a missing or shared sensor, the screen explains the restriction before allowing calibration. A shared sensor across different relays cannot supply a relay-specific reading. For a single relay with several bulbs, the reading belongs to their combined load. Load changes request a review of the circuit reference.

## Saved calibration evidence

All three active versions survived a browser refresh and an API process restart. Each downloadable JSON report contains the captured measurements, affected equipment, reference and coefficients, source, operator and profile version.

| Controller / relay / sensor | Reference | Bulbs | Distinct measurements | Saved report |
| --- | ---: | ---: | --- | --- |
| LG001/RLY1/CT1 | 0.730 A | 5 | 3 OFF + 3 ON | [05bd968e-34f3-49fb-a14a-60d07688ee37](calibration-evidence/LG001-RLY1-CT1.json) |
| LG001/RLY2/CT2 | 0.435 A | 3 | 3 OFF + 3 ON | [f33da42e-528c-43a5-9531-75fecdb81cb9](calibration-evidence/LG001-RLY2-CT2.json) |
| LG002/RLY1/CT1 | 1.460 A | 10 | 3 OFF + 3 ON | [2782e160-aa67-4dd7-9f9e-a234de30d98b](calibration-evidence/LG002-RLY1-CT1.json) |

## Verification record

| Brief checks | Observed result |
| --- | --- |
| 1–3. Sidebar and controller selection | A clean sidebar entry and a stale completed tab lock both showed the selector. The LG001 cards and dropdown showed four registered relays. LG002 showed two. Direct controller search, parent changes and filters limited the available targets. |
| 4–7. Calibration and persistence | Three simulator runs each produced six distinct ordered captures. Eighteen observations and the three profile documents were checked. Browser refresh and API restart preserved the active versions and references listed above. |
| 8. Other relays | An adjacent relay and a relay on a different controller retained their command, receipt, physical output and profile. The steady-load regression kept one simulated sibling ON and another OFF across all six target transitions. The demo also includes independent background lighting programmes. |
| 9. Bulb and controller entries | Selecting an LG003 bulb and opening its controller card both led to the same Relay 2 / CT2 circuit and all seven connected bulbs. An outdated bulb link could not start a different group. |
| 10. Shared or missing CT | The two shared groups and the unassigned group displayed their specific restriction. The authorized configuration link opened the mapped relay editor. Cancel issued no write. |
| 11. Cancellation, disconnection and return | A real simulation session was stopped and its prior profile was retained. Suspending the two receivers of a separate simulated controller made it offline and disabled Start. Fresh data from the resumed receivers enabled Start without a selection change. |
| 12. Rapid changes | Delayed responses for a previous channel could not replace the new selection. Switching targets cleared the old reference and confirmation. An inconsistent controller/relay link was rejected. |
| 13. Physical outputs | All fourteen available measurement channels reported TEST mode and DISABLED output. Switching approval for unverified physical hardware was unavailable. |
| 14. Desktop and mobile | Chrome exercised the selector, relay cards, details, history and walkthrough on desktop and at 390 px. Filtered CSV and report downloads were checked against their record IDs. Hindi and Telugu wizard controls were also exercised. |

The regression suites passed 76 backend tests and 36 Stage 2, virtual transport and archive tests. The [test directory](../frontend/tests/) contains the browser exercises. The write-capable calibration and reconnection exercises target the local simulator.

## Hardware and historical limits

LG001's physical relay pin and polarity are unverified. Physical output stays disabled. Real CT-only work uses the verified sensor setup and an independently switched approved load. Live automatic switching requires verified hardware and separate commissioning approval. This release was exercised with simulated measurements.

Earlier completed profiles are preserved. A failed attempt already overwritten by the older implementation cannot be recovered. Where a legacy profile lacks its original site snapshot, its details identify the current equipment registration. Use the [migration guide](CONTROLLER_MIGRATION.md) for backups, acquisition source isolation, and rollback.
