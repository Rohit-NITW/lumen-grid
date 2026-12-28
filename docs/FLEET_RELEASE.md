# LumenGrid multi-controller release

## Open the local review

Open [Calibrate Lights](http://127.0.0.1:4384/calibration) on the review Mac. Select **Use demo moderator**, then **Sign in**. The local operator is `moderator@candela.example`. The monitoring account is `admin@candela.example`. Both local accounts use `CandelaReview!2026`.

The [illustrated operator manual](../frontend/public/fleet-operator-manual.pdf) covers sign-in, circuit selection, calibration, adding bulbs, bulk imports, switching, fault interpretation and recovery. The website also offers 16 task guides under **Help**, a first-visit tour, and English, Telugu and Hindi language settings. The PDF is available under **Help → Download manual**.

## What to try

| Local demonstration circuit | Connected lights | First check |
| --- | ---: | --- |
| NIT Warangal / Administrative Block / LG001 | 5, 3, 8 and one high-mast circuit across four relays | Choose Relay 2. Its three 30 W bulbs total 90 W. CT2 measures the complete circuit. |
| NIT Warangal / Administrative Block / LG002 | 10 and 6 across two relays | Compare its Relay 1 with LG001 Relay 1. Each has its own sensor identity and profile. |
| NIT Warangal / Hostel Area / LG003 | 4, 7 and 5 across three relays | Change the division and check the controller and relay choices. |
| NIT Warangal / Hostel Loop / LG011 | Dedicated, shared and unassigned sensor examples | Choose a shared or missing sensor. Read the reason independent calibration is unavailable. |
| Hanamkonda Transit Plaza / HM201 | Two independently switched high-mast groups | Review the list of lights affected by a shared switch. Compare the other relay before and after. |
| Kazipet Rail Square / HM305 | Two relay groups | Inspect circuit history and the service circuit’s maintenance lock. |

These counts describe the supplied review fixture. A controller's authenticated capability report or a technician's verified hardware record determines its supported channels. Declaring a count in inventory does not commission a physical output.

## Feature checklist

| Area | Where to verify |
| --- | --- |
| Organizations, locations and divisions | Use Settings for organizations. In Locations, add a site with its first division, or add a division to an existing site. |
| Controller directory and automatic discovery | Controllers shows ID, site/division, online state, last contact, relay and light counts, and active faults. Check connection reads the registered controller's capabilities. Unknown counts can remain empty. |
| Relay and sensor configuration | Open a controller. Edit its relay name or current sensor. Physical channel keys stay fixed. Configure current sensors manages sensor names. Archiving is blocked while active mappings remain. |
| Dedicated calibration | Choose a location, division, controller and relay. Check bulb names/IDs, rated watts, sensor, last calibration and reference. Enter A or mA and confirm all affected lights before cycling. |
| Independent profiles | A sensor-scale version and circuit-reference version preserve the channel and load snapshot. Previous versions, JSON reports, an authorized restore, advisory review dates and reminders after load changes are available. |
| Add and bulk import | Open Bulbs → Add Bulb or begin on a relay card. Review the existing and projected wattage, quantity, generated IDs or imported rows, and confirmation. CSV and XLSX support row-level validation. |
| Searchable bulb maintenance | Select visible records, correct an ID, bulk edit watts, move to another site/relay, delete selected bulbs or restore them from Recycle Bin. Database uniqueness and revision checks handle conflicting edits. |
| Clear operating state | Switch feedback combines command acknowledgement and fresh measured current. An OFF circuit has a grey bulb. An ON circuit with missing current prompts inspection. Aggregate current does not establish an individual failed-bulb count. |
| Guidance and review | Global search, recently opened equipment, unassigned bulbs, equipment needing review, equipment activity, help and retained exports are available. Simple navigation is the default. Authorized technicians can select Advanced in Settings. |
| Existing operations | Bulb and circuit histories, seven-day and thirty-day graphs, electricity cost, high-mast diagrams, schedule synchronization, fault notifications and maintenance remain in the integrated portal. |
| Operating modes | The local simulator uses authenticated virtual devices and TEST receipts. Real CT-only mode keeps relay output inhibited. Commissioned live operation requires the target's verified authorization. Automatic live cycles have additional checks. |

## Running a fresh copy

Use the [local startup guide](../scripts/review/README.md) for prerequisites, installation, the emulator namespace, sample accounts and the read-only smoke test. Extract the entire ZIP before running commands. Source, firmware, dependency lockfiles, generated frontend assets, Firebase rules, migrations, tests and project documentation are included. Install the packages from their lockfiles on the destination machine. Local accounts in the review namespace are seeded there.

Use the [database migration and rollback guide](CONTROLLER_MIGRATION.md) to upgrade an existing installation. On the review Mac, the private pre-update backup is in Downloads/LumenGrid-before-multi-controller-20261228. Its RESTORE.md documents the independent PostgreSQL, SQLite and Firebase snapshots, their timing and the tested restoration procedure. Private data, tokens, database files and production credentials are outside the distributable release.

## Verification and hardware acceptance

See [the release test record](FLEET_TEST_RESULTS.md) for tested workflows and their outcomes. See [firmware capability reporting](FIRMWARE_CAPABILITIES.md) for the registered device manifest and the shipped board’s reporting limits. See [hardware acceptance](../stage2/Documentation/HARDWARE_ACCEPTANCE.md) for witnessed commissioning. GPIO32 is the previously established LG001 current-input configuration. Its physical relay GPIO, polarity, startup behaviour and field acceptance remain unverified. The release's host firmware checks cover inhibited operation. No physical relay or mains circuit was operated during this review.
