# Candela Technologies • complete website

For the current platform features and review workflow, use the [Stage 2 platform guide](PLATFORM_GUIDE.md). This document records the original single-channel portal integration.

The admin and moderator enter through the existing Candela portal. Dashboard, locations, divisions, bulbs, tariff and access requests use the original navigation. LG001 adds a Gateway & CT page for its single CT1 and RLY1 channel. It uses the same signed-in session.

## Start the local review

The verified review used Node 22.23.5, npm 10.9.9, Bash, OpenSSL and Java 21. From this folder run the following commands.

```sh
npm ci --include=dev
npm ci --include=dev --prefix stage2/Backend
npm ci --include=dev --prefix stage2/Firebase
npm run build
npm run review
```

The launcher starts the local Firebase emulators, PostgreSQL, virtual gateway and portal. Leave that terminal open during the review. A fresh workspace gets two calibrated sample profiles, about six hours of waveform history, legacy readings and new simulated samples. Review storage persists under `.data/platform-review`. Service addresses, prerequisites, a read-only smoke check and restart instructions are in the [local review guide](scripts/review/README.md).

| Open locally | Email | Local password |
| --- | --- | --- |
| [Moderator login](http://localhost:4384/moderator/login) | moderator@candela.example | CandelaReview!2026 |
| [Admin login](http://localhost:4384/login) | admin@candela.example | CandelaReview!2026 |

## Walk through the site

1. Sign in as moderator. **Overview** shows inventory and energy. **Manage inventory** lets you add a location, a division in that location, and a bulb with its exact gateway ID and rated watts. **Admin requests** lets you approve or reject access requests made at `/register`. The **Edit** button beside the electricity rate updates the tariff.
2. Open **Locations → NITW → Administrative Block → 30W bulbs**. Select **LG001** for older device reports and the link to **Gateway & CT**. The sidebar also opens the gateway directly. **LG003** demonstrates a registered bulb awaiting its first report.
3. Open **Gateway & CT**. Check the last heartbeat, detected load, calibrated current, raw ADC graph and RMS history. The receiver and the command receipt have separate fields. A moderator can press **Test ON command** or **Test OFF command** and watch the receipt. The virtual gateway reports **Disabled** for its physical output.
4. In **CT calibration**, enter a synthetic reference current such as **0.146 A** for this review, then click **Start calibration**. Confirm the dialog, follow the displayed OFF or ON prompt and click **Collect waveform**. Once that capture is accepted, do the next one. The sequence is **OFF → ON → OFF → ON → OFF → ON**. The simulator supplies each load state. Allow the panel to show the next prompt before clicking again. After six accepted captures, inspect the saved profile and thresholds. Select a previous version to try **Restore**. A profile without a current reference can classify the load but cannot convert ADC counts to amperes.
5. Scroll to the gateway history to review earlier captures or export CSV. Open **Energy analytics** and select the review date range. Sign out and try the admin login to see the same monitoring data with read-only gateway access.

## How estimates work

For a 30 W streetlight, one observed hour ON contributes 0.030 kWh. At ₹8/kWh that is ₹0.24. The estimate uses the bulb’s rated watts and elapsed time between eligible timestamped observations. RMS current supports load detection and calibration. A real-energy meter supplies measured kWh when available.

The legacy importer reads `devices/<exact bulb ID>/readings`. It supports old periodic samples, timed ON/OFF event pairs and explicit meter fields. The dedicated Stage 2 path processes timestamped ADC batches into classified CT intervals. For LG001 the integrated report uses the older reporting source before CT coverage begins and CT coverage from its first timed classification onward. Missing coverage stays unknown. Other bulbs retain their own reporting sources. Selecting a tariff or date range in the portal changes the corresponding cost estimate. The gateway’s all-time estimate adds the recorded interval costs at their acquisition rates. The device-report modal preserves the original Firebase history for inspection.

PostgreSQL stores accounts, approvals, inventory, tariff and legacy reporting data. The Stage 2 SQLite store persists waveform history, accepted intervals and calibration versions. Firebase carries gateway events, waveform batches, health, TEST commands and receipts.

## Render deployment after review

1. Choose a staging Firebase project for the first deployment. Verify the existing LG001 device UID in `gatewayRegistry/LG001/writerUid`. Create or select a separate operator identity in Firebase Authentication. Grant that UID Boolean `true` at `relayOperators/LG001/<operator UID>`. Review and test the merged rules with the existing device paths before publishing them to the target instance. Follow the [Firebase setup and rules guide](stage2/Firebase/ADMIN_SETUP.md).
2. Keep the existing read-only service account for `FIREBASE_SERVICE_ACCOUNT_JSON`. Create a separate server-only Stage 2 identity with RTDB data read/write access for receipts and the scoped command writer, plus the ability to read Firebase Authentication user records. Put its JSON in `STAGE2_SERVICE_ACCOUNT_JSON`. Store both JSON values privately in Render. The command writer also checks the moderator’s mapped UID, active Firebase account, gateway registration and gateway-specific grant. [Firebase roles](https://firebase.google.com/docs/projects/iam/roles-predefined-product) · [Admin Database SDK](https://firebase.google.com/docs/database/admin/start)
3. The root `render.yaml` describes the original inventory service. The supplied `render-stage2.yaml` is an opt-in example with a paid, single-instance web service, a persistent disk at `/var/data`, and paid PostgreSQL for a new deployment. Review pricing before applying it. For an **existing** Blueprint, apply its Stage 2 web service settings to the Blueprint file already linked to that service, keeping your existing database, service name, region and approved plan. For a **new staging** Blueprint, use **New → Blueprint**, select the repository and enter `render-stage2.yaml` as the Blueprint path. Select a distinct staging service name and database. [Blueprint reference](https://render.com/docs/blueprint-spec) · [Persistent disks](https://render.com/docs/disks)
4. In the web service, choose **Environment → Edit**. Set the Firebase database URL for the target instance. Set `STAGE2_ENABLED=true`, `STAGE2_STORE_PATH=/var/data/lg001.sqlite` and `STAGE2_OPERATOR_UIDS` to a JSON map such as `{"moderator@candela.example":"YOUR_ACTUAL_OPERATOR_UID"}`. Supply both private Firebase JSON values. Use the existing PostgreSQL and JWT settings. On a fresh database, set separate private admin and moderator passwords of 10–72 bytes. Local simulation settings and credentials belong only in the review launcher. [Environment settings](https://render.com/docs/configure-environment-variables)
5. When ready to release, push the reviewed code to the connected deployment branch and synchronize the approved Blueprint changes. Check the web service’s deploy logs and `/api/health`. Sign in as moderator, verify the inventory bulb ID matches LG001, and open **Gateway & CT**. Check the actual heartbeat and timestamp, ingest a known staging waveform and confirm its receipt and history row. Verify that history and profiles survive a service restart and that an admin login can read and cannot submit a TEST command. [Render deploys](https://render.com/docs/deploys)

## Hardware boundary

This website exposes TEST command acknowledgement and observed CT calibration for LG001. The supplied CT-only firmware keeps physical relay output inhibited. The integrated physical system still needs a verified relay GPIO, polarity and electrical configuration, CT front end, and a measured low-current reference. Follow the [hardware acceptance procedure](stage2/Documentation/HARDWARE_ACCEPTANCE.md) with the hardware team. The [earlier Stage 2 verification report](stage2/Documentation/VERIFICATION_STAGE2.md) documents the firmware and protocol evidence separately from this portal review.
