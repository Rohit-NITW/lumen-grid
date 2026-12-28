# Set up the relay database

1. Sign in to the Firebase Console as a project administrator. Select your existing LumenGrid project and the regional Realtime Database instance used by LG001. In **Data** download an **Export JSON** backup using the node menu. Select the root for a full backup, or back up all affected branches. In **Rules** copy the entire published text into a private file named `current.rules.json`. Keep the backup private.
2. Under **Authentication → Sign-in method**, verify Email/Password is enabled. In **Users** locate the existing LG001 device account and confirm its UID against both the original private Config.h and `gatewayRegistry/LG001/writerUid`. Under **Data** also verify `gatewayRegistry/LG001/enabled` is Boolean true. The incoming sketch requires all three to agree. If the existing registry differs, review the role predicates before publishing.
3. Create a separate operator account in **Authentication → Users → Add user**. Copy its UID. Under **Data**, use **+** to create `relayOperators/LG001/<operator UID>` as Boolean true. This is the only new data you need to create by hand on an existing correctly registered LG001 installation. The gateway creates health and acknowledgements. The website creates commands and websiteTest. The structure example is a reference, never a root import.
4. Merge the supplied rules into a **candidate** copy of the existing rules. From the extracted Firebase folder run the command below with your own path. The helper handles standard JSON, refuses to overwrite files, and preserves existing branches semantically. If your exported rules contain comments, edit a copy of the text and insert the relayOperators, relayStage1, stage2Raw and stage2Ack branches inside the existing rules object, adding commas as required. Compare the backup and the candidate.

```text
py merge_rules.py "C:\LumenGridBackup\current.rules.json" "C:\LumenGridBackup\stage2-merged.rules.json"
```

5. Inspect existing root grants, rules matching wildcard siblings and the rules governing the registry. A broad parent read or write grant cannot be revoked by adding a restrictive child. Check that operators and other gateways cannot edit either `writerUid`, `enabled` or the operator allowlist. A root wildcard or a legitimate admin-only rule needs human review. If production grants cannot safely be narrowed, a separate RTDB instance in the same Firebase project is an option where the plan supports it. Copy only the verified registry entry and operator allowlist to the new instance, use the complete Stage 1 policy there, then use that instance's DB_HOST and databaseURL on the two clients. Existing monitoring stays on its original instance.
6. Test the policy with the included RTDB and Authentication emulator checks. From the **Firebase** folder on Windows with Node.js 22 and JDK 21 available, run `npm ci`, then `npm run check`. This starts an emulator bound to localhost, seeds synthetic roles and runs the cases against the demo project. The check covers Stage 1 commands, Stage 2 waveforms, backend acknowledgements and Email/Password sign-in. To evaluate the final combined policy, use a scratch copy of this folder, put the candidate in its `database.rules.json`, rerun, and add your existing monitoring permission cases there.
7. In the console's **Rules** editor paste the reviewed merged candidate. Use **Rules Playground** where available, or the local emulator, to check the cases below. Confirm existing monitoring succeeds for its normal writer and that unrelated users are denied. Click **Publish** only after the merged policy passes. The Hosting deployment is separate and does not publish database rules.
8. Run the actual website-only ON/OFF test. In Device TEST mode prove an ON/OFF round trip. For rollback restore the backed-up rules in **Rules → Publish** and restore the old gateway sketch if required. Keep the data backup for recovery. A root data import overwrites existing nodes.

| Role / operation | Expected |
|---|---|
| Signed out, read health or write any command | Denied |
| Unassigned user or another device, command LG001 | Denied |
| Assigned operator, write websiteTest or a fresh current-session valid command | Allowed |
| Assigned operator, write health, acknowledgements or grant another operator access | Denied |
| Assigned device, write health and its own valid acknowledgements | Allowed |
| Assigned device, issue a command or write another device | Denied |
| Any normal client, change LG001 writerUid or enabled | Denied |
| Wrong target, stale session, invalid result, malformed fields, premature replacement or expired command | Denied |
| Existing monitoring client, original authorized reads and writes | Same results as in the backed-up rules |
| Original current, history, latest, registry and other devices | No new Stage 1 data writes there |

**Rule behavior.** A writer must satisfy its role, non-deletion guard, complete schema, allowed keys and valid types. Commands are single-slot per channel. A client cannot overwrite a pending command until its matching receipt or expiry, except on a new device session. The first command of a new session has sequence 1. Subsequent sequences increase exactly by one. A receipt retry can advance the server delivery timestamp while every substantive field stays identical. Exact-leaf reads keep each user's visible data scoped to LG001. Only a trusted administrator can maintain the role mapping under the intended combined policy.

**References.** [RTDB rules and cascading grants](https://firebase.google.com/docs/database/security/core-syntax) · [Validation and server time](https://firebase.google.com/docs/database/security/rules-conditions) · [Rules emulator](https://firebase.google.com/docs/rules/emulator-setup).


## Stage 2 waveform transport

The ESP32 writes a whole waveform to `stage2Raw/<device>/RLY1/CT1`. The enabled UID in `gatewayRegistry/<device>/writerUid` authorizes that write. The backend validates and stores the measurement, then writes `{batchId, receivedAt}` at `stage2Ack/<device>/RLY1/CT1`. Only that device may read this receipt through ordinary Firebase rules. A new batch can replace its predecessor after the earlier ID appears in the trusted receipt. Identical retries are allowed before or after receipt. Untimed batches carry `timestamp: 0` and `timeKnown: false`. The ADC sample vector must contain exactly indices 0 through 399.

The backend service identity requires authorized RTDB access for reading the raw mailbox and registry and writing receipts, plus authentication permissions for operator token checks. Store that credential in the backend secret environment. The hardware account uses its existing gateway UID. Only operator Firebase web configuration belongs in the browser.

The rules in this directory are additions for the supplied Stage 1 relay console and Stage 2 mailbox. Combine them offline with the actual monitoring deployment policy. An earlier development version may already have a different `stage2Raw` rule. The merge helper stops on such conflicts. Review the differences, replace that branch in the *candidate* with the shipped version and add the new `stage2Ack` branch before testing. Existing Stage 1 gateway paths remain available. Do not replace or import the production database root using the example JSON.

To reproduce the automated checks, select a Java 21 runtime (`java -version`), Node 22 and available loopback ports 9000, 9099, 4400 and 4500. Run `npm ci` in the sibling Backend directory first. Then run `npm ci` and `npm run check` inside this Firebase directory. The final integration checks start the actual Node web service with a disposable SQLite database bound to the emulators. The tests seed local emulator identities and fixtures, then exercise the device and operator roles, malformed ADC batches, delayed delivery, replacement protection, repeated writes, email/password sign-in and disabling a gateway. The Node integration test signs in with synthetic credentials, uploads a known waveform, waits for a receipt, confirms one persisted row after replay, and checks CSV export. It also runs the timed calibration sequence with simulated GPIO output changes. A separate case calls the real scoped command writer under assigned and unassigned UIDs. The backend and firmware still require an end-to-end commissioning run against the merged staging configuration.


For CT-only commissioning the operator can create an observed session with fresh TEST health and output DISABLED. The operator confirms the independently switched bench load at every capture. The backend stores the six observations and their source. An observed session issues zero relay commands. A successful TEST command handshake, when deliberately requested in the relay console, returns TEST_RECEIVED with output DISABLED. The GPIO contact state during boot and loss of power requires a physical check.

### Physical command enrollment

The supplied configuration leaves all physical command permissions off. Keep the `relayCommissioning` subtree empty through software-only tests. A future supervised hardware deployment requires matching private `ctId`, an approved `manual` flag, and independent approvals for `automatic` and `schedule` when those stages pass. Only the trusted backend and project administrators manage enrollment. LIVE commands from ordinary browser identities are denied. Follow the [hardware acceptance record](../../docs/HARDWARE_IDENTIFICATION.md) before any production change.
