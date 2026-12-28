# LumenGrid operator and project reading guide

**28 December 2026 · Local review edition**

The existing Candela Technologies portal now supports per-circuit streetlight operation across an equipment fleet. Start with the [illustrated operator manual](../frontend/public/fleet-operator-manual.pdf). Open [the local website](http://127.0.0.1:4384/) on the review Mac. The **Local simulation** label identifies the isolated practice environment.

## Before opening a light or changing anything

1. Sign in with the account appropriate to the task. In this local simulation only, select **Moderator portal** or open [moderator sign in](http://127.0.0.1:4384/moderator/login). The moderator login is `moderator@candela.example`. The monitoring login is `admin@candela.example`. Their local password is `CandelaReview!2026`.
2. Check the location at the top of the page and the controller, relay and sensor on the card. The same relay number on another controller describes different equipment.
3. Check **View connected bulbs**, the last contact time, calibration status and any maintenance lock. Opening the card reads its status. Pressing a switch is a separate action.
4. Use the whole-circuit meter reading when all intended lamps work normally. Enter the unit shown on the meter. A reference voltage is optional. The plate wattage or a relay coil rating cannot supply the measured current.
5. Read **Unknown** as a request for more evidence. A stale heartbeat, missing sensor or shared CT cannot identify a failed lamp. The feedback display distinguishes requested state, device receipt, output, available auxiliary contact and sensed load.

## First review in the website

| Open | Try it | Evidence to look for |
| --- | --- | --- |
| Home | Choose a site, press Installed lights, then open an energy card. | The light count opens a filtered list. The energy card opens the corresponding period. |
| My Lights | Choose Add Lights, select a relay, enter quantity and watts, and inspect the preview. | Distinct light IDs, group assignment and the new total load. Cancel a practice draft or confirm a deliberate addition. |
| Controllers | Open a controller, then a relay, Health and Edit. | Separate editable display ID and permanent hardware address, installed components and freshness of received data. |
| Calibration | Select NIT Warangal → Administrative Block → LG001 → Relay 2 / CT2. Open Connected Bulbs. | Initial fixture has three 30 W lights. Its simulated current reference is 435 mA (0.435 A). Start and confirm to watch three cycles. Stop is available. |
| Automation | Open Relay circuit → SIM001 South gate, then Preview seven days. | Sunset, scheduled ON, next sunrise, scheduled OFF and duration. Save requires separate confirmation. |
| Reports | Select LG002 / RLY1. View group current and power, period, coverage and source. | The ten identical lights have a 1.460 A healthy reference. A sustained 1.168 A at comparable voltage suggests two possibly failed. Inspection locates them. |
| Alerts and Maintenance | Open the simulated earlier inspection and its repair ticket. | Review the observation and time. Assign a technician, start the repair, record costs and parts, verify, then close. Before/after images and the work timeline stay with the ticket. |
| Map | From Home choose Map and select a controller, circuit or pole marker. | A pole marker locates equipment. Group-CT fault evidence belongs to the circuit. |
| Settings and Help | Choose a language, open a guide and select Show me how. | English, Telugu and Hindi operator flows; replayable first-use tour. Advanced diagnostics are available to authorized roles. |

## A saved example to inspect

Open [demo maintenance ticket 36](http://127.0.0.1:4384/maintenance?ticket=36) in this running review. It records the LG002/Relay 1 simulated partial-load episode. The sensor estimated two possible failures and later recovered when the virtual load returned to normal. The work order remains open for a human to verify and close. For the original readings or a fresh installation with different record IDs, use the [recorded demonstration](platform-evidence/electrical-simulation-verification.json).

## Operating modes and field boundaries

| Mode | What can be reviewed |
| --- | --- |
| Local simulation | Virtual device identities, TEST acknowledgements, generated measurements, fault injection, calibration, schedule execution and repairs. The simulator reports physical output DISABLED. |
| Real CT-only | Once the sensor and its calibration have been verified, a device can monitor current. A qualified person provides independent load transitions for supervised calibration. |
| Commissioned live | A documented board mapping, approved circuit and matching device grants are required. Manual operation, automatic calibration and autonomous switching each have their own commissioning controls. |

The existing LG001 records describe a 4G IoT Gateway V2.0, ESP32-WROOM-32UE, SIMCOM A7670C, GPIO16/17 modem UART, conditioned CT input on GPIO32 and an Omron G2RL-14 5 V DC relay. The physical relay GPIO, active polarity, driver, contactor compatibility and actual installed-load reference still require field verification. Before approving a physical installation, use the [hardware identification checklist](HARDWARE_IDENTIFICATION.md) and the [single-channel acceptance record](../stage2/Documentation/HARDWARE_ACCEPTANCE.md). The remaining qualified-person checks include startup state, isolation, wiring, ratings, sensor conditioning, ground truth for the reference meter, available contact feedback and a site-specific recovery test. A signed firmware update is a future provisioning feature. The review package contains source and test code; it supplies no device password or authorization to flash equipment.

## Implementation coverage against the project brief

| Brief | Where the implementation can be reviewed |
| --- | --- |
| 1–5 · architecture, interface, navigation, overview and hierarchy | A common inventory feeds the geographic and equipment trees. Home, global search and location filters link divisional records, controller relay groups and individual bulbs. Settings controls language and eligible Advanced mode. |
| 6–9 · equipment, lights and switching | The controller registry separates identity and label, checks reported capacities, records lifecycle changes and protects archived or replaced units. Relay settings include contactor ID, sensor, lamp characteristics, optional supply voltage and power factor. The bulb wizard supports bulk creation, import, edits, moves and recovery. Shared relay control requests a deliberate confirmation. |
| 10–14 · independent calibration and failure estimates | Each controller/relay/sensor has its own sessions and versioned profiles. The routine preserves a previous accepted calibration when a new run fails. Separate circuit-reference information records the healthy load and its estimated per-lamp share. Stable valid observations of comparable loads support group-level fault estimates. [Calibration walkthrough](CALIBRATION_WORKFLOW.md) |
| 15–16 · electricity use and reports | Electrical reports cover circuit, controller, division, site and organization. Bulb history presents measured group evidence alongside estimated allocations. Reports show reference, voltage where available, power, energy, cost, source, operating time and coverage. Period and scope filters apply to CSV, Excel and PDF exports. |
| 17–20 · solar schedules, offline operation, communication and traffic | Rules inherit from site → division → controller → circuit. Valid locally stored windows, a trustworthy clock, maintenance constraints and overrides govern operation. The protocol records identity, expiry, acknowledgement and observed state separately. A compact reporting mode is available for suitable firmware. [Fleet automation and sizing](FLEET_AUTOMATION.md) |
| 21–24 · faults, repairs, maps and device health | Distinct observations open and recover a fault after persistence checks. Repair records keep a technician, work log, cost, photos and verification. Site, controller, circuit and pole positions can be recorded. Hardware health shows reported measurements only. [Firmware capability contract](FIRMWARE_CAPABILITIES.md) |
| 25–27 · access, help and commissioning | Super administrator, location administrator, technician, operator and viewer have backend-checked permissions. The existing administrator role and protected moderator account remain available. Device writers and per-channel operator grants are enforced separately in Firebase. Illustrated help and the hardware checklist cover everyday operation and commissioning. |
| 28–30 · recovery, tests and delivery | The integrated review uses timeouts, retries, monitored simulator processes, historical indexing and read-only report workers. The test record identifies the limits of the benchmark and the tested software paths. [Verification and limitations](PLATFORM_FIELD_TESTS.md) |

## Reference library

The [complete document index](DOCUMENT_INDEX.md) includes the current operator guides, technical records and historical editions.

- [Installation, data locations, migration and rollback](PLATFORM_FIELD_INSTALL.md)
- [Verification, simulation fixtures and outstanding field work](PLATFORM_FIELD_TESTS.md)
- [Electrical reports, measurement methods and estimate thresholds](ELECTRICAL_REPORTS_AND_CALIBRATION.md)
- [Platform architecture](ARCHITECTURE.md), [relay groups and inventory](EQUIPMENT.md), [gateway operations](GATEWAY_OPERATIONS.md) and [reporting traffic](PLATFORM_OPERATIONS.md)
- [Firebase branch structure](../stage2/Firebase/database-structure.example.json), [validated rules](../stage2/Firebase/database.rules.json) and [command and measurement contracts](../stage2/Documentation/COMMUNICATION.md)
- [Earlier platform verification](../PLATFORM_VERIFICATION.md), [previous fleet tests](FLEET_TEST_RESULTS.md), [calibration evidence](calibration-evidence) and [complete website guide](../COMPLETE_WEBSITE.md)
