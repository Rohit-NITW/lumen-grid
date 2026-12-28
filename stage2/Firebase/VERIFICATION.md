# Firebase verification, 28 December 2026

## Commissioning regression, 28 December 2026

The final Firebase Auth and RTDB emulator run exited successfully with Java 21, the candidate rules loaded into local emulators, the real Node backend and disposable SQLite storage. The suite exercised gateway authentication, exact device ownership, delayed ADC batches and duplicate/retry handling. For a simulated LIVE heartbeat, ordinary browsers, gateways, an unassigned operator and a wrong or absent CT enrollment were refused. A trusted scoped writer with operator assignment and the exact private enrollment succeeded.

The CT-only case retained six independently labelled windows and their original batch IDs and capture times while writing zero relay commands. The separate loopback-only virtual relay harness completed three OFF/ON cycles with six matching commands and six acknowledgements, timed waveform acquisition and a persisted 0.15 A calibration profile. Physical relay operation and staging deployment were outside this run. The focused portal, CT and commissioning unit/integration run passed all 31 tests.

The hardware was simulated. The tests used an actual local Node web service, temporary SQLite storage, the Firebase Authentication emulator and the Firebase Realtime Database emulator. No staging or production service-account key was needed.

| Executed check | Verified outcome |
|---|---|
| Original Stage 1 relay suite | Existing session, expiry, mode, operator/device role, receipt, duplicate and pending command constraints passed. |
| Raw waveform mailbox | A registered enabled gateway can submit its own 400-sample frame, including a delayed or explicitly untimed frame. Wrong scope, altered retry samples or output, early replacement, deletion, malformed windows, unauthorized readers/writers and self-issued receipts are denied. |
| Acquisition settings and diagnostic heartbeat | The enabled gateway read its own server-published settings and wrote valid diagnostic metadata in its heartbeat. Older firmware kept its original health shape. The rules rejected out-of-bounds queue depth and capture interval, operator/device writes to settings, and outsider/guest reads. |
| Authentication REST flow | Email/password signup and sign-in with synthetic accounts succeeded. Incorrect passwords and anonymous protected reads were rejected. An assigned gateway wrote a heartbeat. The operator could read that heartbeat and could not write it. |
| Backend HTTP to RTDB to SQLite | The protected web API rejected anonymous and gateway-as-operator calls. The synthetic device uploaded a known waveform and read a matching durable acknowledgement. Resending the frame left one history row. Its computed RMS was within tolerance and its ID appeared in the CSV export. |
| TEST mode relay guard | TEST health claiming ON, a TEST receipt claiming APPLIED/ON, and an attempted automatic start with TEST health were rejected. The backend left the command mailbox empty. A native TEST header check called boot, ON, OFF and ON against a driver stub with no GPIO functions declared. All returned DISABLED/TEST_RECEIVED as applicable. |
| Externally switched CT-only bench | Synthetic TEST/DISABLED health remained active for three OFF/ON cycles with operator observations. Six waveform uploads and acknowledgements completed, and the relay command mailbox remained empty after every capture. Each of the six saved observations matched the uploaded state label, waveform batch ID and device capture timestamp. The profile recorded its operator-observed source. A missing reference kept amperes unknown. |
| Closed-loop automatic calibration | A simulated LIVE gateway with an explicitly commissioned test configuration completed three alternating OFF/ON cycles using six scoped backend relay commands, six matching device receipts and six fresh ADC captures. The real backend enforced stabilization delays and persisted a profile with the fixture’s 0.15 A reference. TEST mode refused automatic calibration. |
| Backend authorization override | The actual scoped Firebase Admin command writer was denied when its UID had no assignment. The assigned operator’s command persisted. |

Run `npm ci` in Backend and in Firebase. From Firebase run `npm run check` with Node 22 and Java 21 on PATH. The executed environment used Node 22.23.5, Temurin 21.0.13.1, Firebase CLI 14.8.0 and database emulator 4.11.2. Permission-denied messages are expected outputs of denial tests. The success criterion is exit code zero.

These results apply to the supplied candidate rules. The deployment also requires verification of the merged rules in the target configuration and physical commissioning of the controller, CT and load.
