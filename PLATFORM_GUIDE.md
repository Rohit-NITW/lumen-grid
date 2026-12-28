# Candela Technologies · LumenGrid Stage 2

## Open the complete website

1. Open [Moderator sign-in](http://localhost:4384/moderator/login). Click **Use demo moderator**, then **Sign in**. The local username is `moderator@candela.example` and the local password is `CandelaReview!2026`. For a read-only review, use [Admin sign-in](http://localhost:4384/login), `admin@candela.example`, and the same local password.
2. Select **NITW** at the top. Search **LG001** or **Administrative Block**. Use **My Lights** to open the entrance streetlight. **Home → Locations** also opens the original location, division and wattage views.
3. Open **Controllers → LG001 → Control and calibrate**, or select **Calibration**. Check the heartbeat, commanded state, controller response and detected load. In this review LG001 has a simulated CT and inhibited relay output. **LG003** has no reporting feed and shows missing readings. A missing measurement remains distinct from a measured zero.
4. Open **Settings**. Choose **Advanced** under **View** to see engineering details and raw waveforms. Choose your appearance and language. The navigation and common controls support English, Telugu and Hindi. Several technical forms and diagnostic messages use English.
5. The simulator, PostgreSQL, API and Firebase emulators run together. To start them on another computer, install Node with npm, Java 21, Python 3, Bash and OpenSSL. In the extracted project run the following commands. The first start requires npm and emulator downloads. [Full local setup and service addresses](scripts/review/README.md)

```sh
npm ci --include=dev
npm ci --include=dev --prefix stage2/Backend
npm ci --include=dev --prefix stage2/Firebase
npm run build
npm run review
```

## What changed from the original website

| Existing area | Integrated change |
| --- | --- |
| Login, workspace and locations | The existing account approval flow and site hierarchy now lead to a searchable, role-aware lighting directory, organization settings, map and high-mast views. |
| Inventory and reports | Stable bulb identities, bulk add/move, rename, archive/restore, per-bulb history, shared circuit labeling and seven-/30-day comparisons. Legacy Firebase keys and historical reports remain readable. |
| Gateway and calibration | Per-channel operator permissions, relay confirmation and receipt, independently sensed current, guided CT capture, review-before-save and profile restoration. |
| Operations | Fault acknowledgement and recovery, technician maintenance, time sliders, solar/overnight programs, weather override, limited offline schedules and exportable reports. |
| Firmware | Independent acquisition and modem work, bounded durable waveform delivery, confirmed receipts, reporting diagnostics and a channel-specific fail-closed physical commissioning gate. |

The exact code changes relative to the original local website are available in the project's Git history. The [acceptance report](PLATFORM_VERIFICATION.md) identifies the tested workflows and open field checks.

## Lights, controllers and permissions

In **Settings → Organizations and locations** enter an organization name and save it. Choose a location and organization, then click **Save location assignment**. These groupings organize locations within the shared portal. Roles apply across that workspace.

Open **Settings → Locations** to create a location and a division. Use **Controllers → Add controller** for the guided setup. Enter the real hardware identity, lighting location, relay groups and CT assignments. Name each group for the street or high-mast circuit it serves. Open **Manage bulbs** on an existing group to add more. The registered gateway ID and each bulb's internal database identity survive display-name changes. Group membership or load changes flag its calibration for review. The equipment guide covers each action, archived devices, bulk edits and role assignments. [Equipment and access guide](docs/EQUIPMENT.md)

On the channel page drag the switch or use the keyboard arrows. Read the affected bulb names before confirming. **TEST_RECEIVED** means the gateway saw the request with output disabled. On commissioned hardware check the matching command receipt, reported output and an independent calibrated CT window. For several streets use **Controllers → Switch several groups**. Select the groups and stagger time, click **Review groups**, inspect the affected lights and confirm. An unconfigured, locked or offline group has its own result. Keep this page open while issuing the batch. **Stop remaining requests** cancels subsequent submissions. Already issued requests can complete.

## Open one bulb

1. Pick **NITW**. In the search box type **LG001**, then choose the bulb result. From the original hierarchy choose **Locations → NITW → Administrative Block → 30 W → LG001**. The bulb page shows its ID, installation, gateway, CT group, recent reading, status, operating hours and estimated cost.
2. In its history chart select **Live** for the latest five minutes, or choose **Last 1 hour**, **Last 24 hours**, **Last 7 days**, **Last 30 days** or your own dates. Select **Current**, **Units**, **Cost** or **Hours**. Choose **Daily**, **Weekly** or **Monthly** to inspect totals. The consumption summary compares today, seven days and thirty days with the same elapsed time in the preceding period.
3. Open **Report history** to inspect the original event rows. Use the calibration link to review the CT or the edit/archive options if your role permits. Renaming a display ID keeps its history attached.
4. For a shared circuit choose **LG011 → Residence lane** in the controller directory. Four 30 W lamps share one CT. The graph labels that CT's current as a group reading. The lamp's kWh allocation is based on its share of rated watts. For a high-mast choose **Hanamkonda Transit Plaza → HM201** and compare **Passenger entrance** with **Bus bays**. In **Kazipet Rail Square → HM305**, the **Service access** circuit starts under a maintenance lock. [Demo inventory and walkthrough](scripts/review/README.md)

## Calibrate without a USB cable

1. In **Calibration**, confirm the selected controller, group and sensor. Check that the controller is reporting. A technician must verify the sensor circuit and independently switch the bench load during physical CT-only calibration.
2. For the review select **Simulation method → Guide me through six captures**. Enter `0.146` in **Measured reference current** to use the *synthetic* reference. On actual equipment enter the independently measured steady true-RMS current. Leaving it blank permits relative load detection.
3. Click **Start calibration**. Confirm and then click **Collect waveform** for OFF, ON, OFF, ON, OFF, ON. Keep the requested state steady until the capture is accepted. **Run all three simulated cycles** completes the same six virtual observations automatically in the local review.
4. Watch the cycle indicators. After all six captures pass, review the result and click **Save calibration profile** to use it. **Discard result** keeps the current profile active. The backend removes DC offset, estimates RMS and noise across windows, checks clipping and separation, and saves different ON and OFF thresholds. A valid current conversion is required for absolute amperes. The 30 W rating alone cannot establish a current scale.
5. **Stop calibration** ends an active session. To revert, select a previous **Profile version** and click **Restore selected profile**. Historic measurements retain their acquisition profile. For signal quality open **Settings → View → Advanced**, return to the channel and inspect raw ADC, RMS history, diagnostics and queue status. A timed diagnostic burst expires automatically.
6. Physical automatic calibration requires explicit group confirmation, the LIVE firmware/runtime gates, a separate automatic-calibration approval, fresh feedback and a permitted operator. A successful physical sequence ends ON. The shipped LG001 firmware inhibits actuation. [Physical commissioning checklist](stage2/Documentation/HARDWARE_ACCEPTANCE.md)

## Read the electrical reports

- Open **Calibration → Electrical history** for the selected CT. Pick **Live**, **Last 7 days**, **Last 30 days**, a calendar preset or a custom range. Change metric, inspect the tooltip, select a day to drill down, use the brush to zoom or select **Show table**. CSV and Excel export the values, **Chart image** saves the visible plot, and **Print / PDF** opens the browser print dialog.
- **Reports** gives location and division rollups. On the LG001 channel, **Units** means the registered load's rated watts × covered ON seconds ÷ 3,600,000. A 30 W light observed ON for 30 minutes contributes 0.015 kWh and ₹0.12 at ₹8/kWh. CT readings measure current. The rated-watt calculation produces an energy estimate. An actual meter register supplied by a gateway is shown separately in the device history.
- Old push-key readings, timestamped gateway state transitions and Stage 2 CT reports remain supported. Only consecutive valid transition events within the same gateway session can close an event pair. Older periodic ON gaps beyond the legacy threshold and missing CT intervals contribute no estimate. Reports display coverage. Sorting, acquisition time, clock quality and timezone matter when comparing a new Firebase row with a website time filter.
- A shared CT measures the total circuit. A decline from 5 A to 4 A on five comparable 1 A bulbs can indicate approximately one bulb-equivalent missing. An individual bulb needs independent electrical evidence for a confirmed fault. The overview counts the group CT once. Per-bulb allocations for shared groups are estimates based on registered watts and membership. Past per-bulb attribution after reassignment requires a historical membership reconstruction.
- Use **Settings → Edit unit cost** to change the tariff. The original inventory dashboard can reprice at the current tariff. The CT interval ledger retains the rate at capture for its historical cost view. For savings enter the comparison baseline watts on the electrical report. Savings apply only to covered time.

## Schedules, alerts and recovery

Open **Automation**, select the location and relay group, then define an interval or template. Drag the endpoints or enter exact minutes. Preview, save and synchronize the version. Look for a matching **STORED** receipt. Use the solar calendar to save the site coordinates and timezone. Review the 365-day table before using sunrise or sunset offsets. Check the target list and duration before using **Turn on lights early**. Cancelling or expiring the override returns control to the applicable schedule. The detailed guide covers rotation, excluded groups, offline execution, the finite device horizon and retry limits. [Scheduler and firmware protocol](docs/AUTOMATION.md)

Open **Alerts** or the bell. Filter by group and incident status. Acknowledge a fault, record the assigned technician and repair notes, or follow the link to its graph. Maintenance blocks new ON operations and calibration. Check that the controller stored the new lock generation. An offline gateway cannot receive an immediate remote lock. A software lock cannot isolate an electrical supply. Follow the on-site commissioning and isolation procedure for physical work. [Hardware acceptance](stage2/Documentation/HARDWARE_ACCEPTANCE.md)

## Prepare the LG001 firmware

The local website works with the simulator alone. For a later supervised **CT-only** installation, first save the working firmware, private gateway settings, board configuration and partition layout. A qualified technician must verify the installed CT conditioning and board connections. The [hardware identification report](docs/HARDWARE_IDENTIFICATION.md) records the evidence for this board; the [signed commissioning sheet](stage2/Documentation/HARDWARE_ACCEPTANCE.md) describes each remaining observation.

1. In Arduino IDE open **Boards Manager**, install **esp32 by Espressif Systems 3.3.12**, and select **ESP32 Dev Module** for this classic ESP32. Open the sketch in `stage2/LumenGrid_Relay_Stage1`.
2. Keep the shipped relay pin and active level at `-1`, the physical flag at zero and bench approval at zero. Have the responsible operator enter this single gateway's private Firebase settings into its own local configuration. Keep those settings outside Git.
3. Select **Verify**. A qualified operator who has verified the isolated test setup can later select the identified USB port and use **Upload** for this CT-only image. Preserve the existing flash/partition setup. Verify the TEST heartbeat, inhibited output and GPIO32 frame in staging before collecting the six bench windows. [Firmware settings and verification](stage2/FirmwareTests/README.md)

## Stage and deploy on Render

1. Review locally first. The SQL schema, firmware and rules in this archive make no changes to a remote service until deployed. The original local release is identifiable by commit `b0ad3b7`.
2. Take a recoverable snapshot of the current application revision, environment and database. Export PostgreSQL with `pg_dump -Fc` using a private connection and verify restoration into a separate database with `pg_restore`. Export the deployed Realtime Database rules and user-managed configuration separately. For SQLite use the running database's SQLite backup API or `.backup` command. Copying only the main file while WAL writes continue can omit committed readings.
3. Create a **staging** Firebase project or isolated instance with test identities. Preserve the original `gatewayRegistry/<device>/writerUid` mapping. Assign a *different* Firebase operator UID under `relayOperators/<device>/<uid>`. Use server-only service credentials. The ordinary reader needs only RTDB read access. The backend that acknowledges waveforms, checks Auth users and submits operator-scoped commands requires the documented additional privileges. [Firebase identity and rules setup](stage2/Firebase/ADMIN_SETUP.md)
4. Form a rules candidate from the saved existing rules and the Stage 2 rules. Inspect conflicting branches manually. The included rules are the Stage 2 subtree definitions. Preserve the legacy `devices` writer permissions. Add `".indexOn": ["timestamp"]` to the existing `devices/$device/readings` rule for faster polling. Do not replace the entire production database or permissions with emulator fixtures. Run the isolated rules tests before publishing only the reviewed rules to staging.
5. Use the existing web service and PostgreSQL database for an upgrade. A fresh staging environment can use Render **New → Blueprint**, repository, and Blueprint path `render-stage2.yaml`. Choose unique staging names. The free inventory Blueprint describes the old service. For durable Stage 2 history use a web service with a persistent disk at `/var/data` and a backed-up PostgreSQL instance. Keep one writer process for the SQLite store. Check the selected plan before creating paid resources. [Render Blueprint reference](https://render.com/docs/blueprint-spec) · [Persistent disks](https://render.com/docs/disks)
6. In **Environment → Edit** use `.env.example` as the field list. Set `DATABASE_URL`, a private `JWT_SECRET`, `NODE_ENV=production`, `DEMO_MODE=false`, the staging RTDB URL and the two private service-account JSON values. Set `STAGE2_ENABLED=true`, `STAGE2_STORE_PATH=/var/data/lg001.sqlite` and `STAGE2_OPERATOR_UIDS` to the approved portal-email/Firebase-UID map. Set `FRONTEND_URL` to the service HTTPS origin. Leave all LIVE approvals disabled. On a fresh inventory DB set private **different** 10–72-byte values for `MODERATOR_PASSWORD` and `ADMIN_PASSWORD`. The suggested first login IDs are `moderator@candela.example` and `admin@candela.example`. Use real mailboxes under a domain you control for accounts requiring email delivery. [Render environment configuration](https://render.com/docs/configure-environment-variables)
7. Push the reviewed commit to the staging deployment branch when ready, then **Manual Deploy → Deploy latest commit** or sync the staging Blueprint. Startup applies the SQL migrations. Check the deploy log, `/api/health`, login, role permissions, a known gateway identity, one timestamped waveform, one matching receipt, a missing-device dashboard and one profile restore. Restart the service and check the same profile and history again. [Render deploys](https://render.com/docs/deploys)
8. Each additional feedback channel requires registered equipment, matching firmware, an exact device/relay/CT route, reviewed Firebase rules and its own authorization. See the technical contract. Services with verified hardware may separately allow manual actuation, automated calibration and offline schedule execution. No additional board pins are supplied in this release. [Integration contract and operating costs](docs/PLATFORM_OPERATIONS.md)
9. For rollback, stop command issuance, confirm safe hardware state on site, restore the previous service revision and its matching secrets, and validate the earlier reader. When a schema downgrade is required, restore the tested backup into a separate database and repoint after verification. Preserve newer telemetry and event exports before switching. Roll back Firebase rules and firmware independently using reviewed known-good versions.

## Troubleshooting LG001

| What you see | What to check |
| --- | --- |
| Old status or a new Firebase record appears late | Compare the immutable hardware ID, exact case, RTDB instance and path `devices/LG001/readings`. Check `deviceId`, numeric millisecond timestamps, and the website time filter. The poller reads the latest eight and reconciles earlier keys in pages. A backdated row or a missing timestamp index can wait for a reconciliation sweep. |
| Waveform appears but current is missing | Inspect clipping and calibration. Restore a valid profile for this exact channel or repeat calibration with a verified reference current. |
| Receipt appears while current stays zero | Check the receipt mode and subsequent independently timestamped CT window. A TEST receipt leaves output disabled. On a commissioned channel allow for sampling and settling, and inspect the CT assignment. |
| Graph or cost shows a gap | Check the acquisition clock, profile, reporting interval, tariff and coverage. Unknown observations can leave cost unavailable. Open the device report history to see the original evidence. |
| Login works and controls are unavailable | Confirm the portal permission, the operator UID mapping, the gateway-specific grant, its heartbeat and maintenance state. A registered inventory group needs an active compatible gateway to provide feedback. |

See the [acceptance report](PLATFORM_VERIFICATION.md) for the executed software tests and pending physical tests.
