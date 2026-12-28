# Validation record · LG001 / RLY1 / CT1

This release extends the supplied Stage 1 relay package and the first Stage 2 calibration milestone. All runtime validation described below used isolated data, generated waveforms, local storage or emulator identities. The owner confirms prior CT and Firebase operation on LG001. The current integrated Stage 2 CT, relay and cellular stack still requires board commissioning.

| Area | Verification | Result |
|---|---|---|
| Firmware compatibility | LG001 firmware and output guard, Arduino CLI 1.4.1, esp32:esp32:esp32, Core 3.3.12 | The CT-only release and the CT-only build with dummy authentication values compiled. A negative build check rejected LIVE with unknown relay GPIO and polarity. The host test exercised 400 GPIO32 ADC reads, repeated startup and ON/OFF receipt with the relay GPIO driver unavailable. [Build details](../FirmwareTests/RESULTS.md) |
| Legacy firmware | Archive comparison of cellular modem, TLS trust roots and relay driver files | Cellular.cpp, Cellular.h, TrustRoots.h and RelayControl.h match supplied sources. |
| Waveform recovery | C++17 host test linked against the same file-backed FIFO class as firmware | Restart reconstruction, incomplete writes, mismatched or lost acknowledgement, retry identity, FIFO ordering, capacity and corrupt head handling passed. |
| Backend and signal processing | Node tests with synthetic ADC inputs, temporary SQLite stores, HTTP requests and a simulated gateway | 18 tests passed. Covered DC offset, distorted waveforms, clipping, unstable calibration, reference conversion, hysteresis, session timeout, restore, late/repeated samples, restart, outage and CT-only operator observations. Automatic mode requires commissioning and confirmation. |
| Firebase permission boundary | Java 21, Firebase Authentication emulator, Realtime Database emulator and synthetic gateway, operator and unrelated identities | Existing relay protocol, role checks, mailbox shape and replacement, offline samples, protected backend receipts and disabled gateway cases passed. |
| Communications integration | Real backend process and SQLite with emulated Firebase Email/Password and RTDB | Gateway uploads, durable receipt, duplicate retry, authorized history/CSV, denied requests and TEST-mode switching guard passed. The CT-only workflow saved six operator-confirmed windows while the relay command mailbox stayed empty. Amperes stayed unavailable without a measured reference. The accepted clean window ID, capture time and filtered RMS are bound to each operator observation, including rejection of a clipped earlier window in the backend regression. In the separate synthetic LIVE scenario six automatic commands, six simulated device acknowledgements and six stabilized captures produced a persisted three-cycle profile with a synthetic 0.15 A reference. The real scoped command writer also denied an unassigned identity. |
| Operator UI | Headless Chrome at 390 px with isolated API responses | Guided start/collect/stop, reference value, disabled automatic option, cancel/accept confirmation, profile restore, current and energy labels, CSV, mobile layout and the CT-only external-state confirmation dialog passed. Raw counts remained visible without a current reference. |
| Existing website | Production Vite build, 29 portal regression tests with an isolated PostgreSQL-compatible database, Chrome desktop test with controlled API responses | Build and suite passed. LG001 console opened from the bulb in its division and the original navigation stayed available. Portal build and all 29 tests passed again for the CT-only release. |
| Physical and hosted operation | WROOM-32 power cycle, real 4G reconnect and TLS, flash endurance, CT transfer accuracy at 30 W, relay boot levels/contacts, true lamp behavior, cloud quotas and deployed site permissions | Pending commissioning on the actual board and in the intended project. |

## Changes from the approved milestone

- Enabled actual GPIO32 samples on LG001 while relay output is inhibited. The active level and GPIO are both explicitly unknown. Added website calibration from six independently observed OFF/ON bench windows without issuing relay commands.
- Replaced overwrite-only delivery with a bounded persistent device FIFO and application-level acknowledgement after database commit. Replays retain their original capture IDs.
- Added per-task deadline monitoring and queue recovery. Kept the original modem, TLS and relay control paths.
- Added persistent sessions, versioned server-side profiles, operator checks, guided stabilization and commissioning-gated six-step automatic calibration.
- Added window-quality checks, time-aware history, measured current from a reference, estimated rated-power energy/cost, mismatch alerts and authenticated CSV downloads.
- Integrated the existing console into the PostgreSQL-backed location hierarchy with two optional origin settings. No portal schema migration is required for this integration.

## Operational limits

- A 128-record queue can buffer approximately 64 minutes under the nominal cadence. After saturation, new windows can be lost. A corrupt head is retained for investigation.
- Without known acquisition time, timestamped energy and calibration exclude the sample. An operator can still see its receipt. History is sampled, so transitions between acquisition windows have timing uncertainty.
- The owner’s earlier 0.13 A test supplies no current reference for this configuration. The operator-observed method captures ADC thresholds independently of the relay. Save a calibrated amperes profile only with a contemporaneous instrument reference.
- CT calibration estimates current for the installed signal chain. It cannot establish real power, power factor, meter-grade accuracy, fixture health or the safe state of a physical contact by itself. Rated-power energy excludes unsupported gaps and may differ from metered energy.
- Keep a single backend instance on durable storage. The backend reads Firebase periodically, so traffic includes polling overhead. Export and back up persistent profiles and history before moving the database.
- The previous portal estimate and the Stage 2 estimate use different telemetry. Treat each as a view of LG001; avoid summing them together. Compare their date coverage before comparing consumption.
- The staged rules are validated with the supplied policy. Re-run the emulator suite on the merged copy of your deployed policy before rollout. Live firmware credentials, actual supply behavior and physical acceptance are site-specific.

See [Hardware acceptance](HARDWARE_ACCEPTANCE.md) for step-by-step checks and the information needed from the installer.
