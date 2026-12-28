# LG001 communication and calibration contract

The firmware's cellular worker serializes requests to the RTDB REST API over its verified TLS session. The acquisition task samples independently and commits accepted windows to its flash FIFO. The web browser reads protected telemetry from the backend; relay state and gateway heartbeat use the existing Stage 1 protocol. A healthy heartbeat and a recent CT sample are distinct checks.

| Data | Authoritative writer | Reader and meaning |
|---|---|---|
| gatewayRegistry/LG001 and relayOperators/LG001 | Project administrator | Bounds the gateway UID and operator assignment |
| relayStage1/LG001/RLY1/health | LG001 | Heartbeat, current relay session, TEST/LIVE and output |
| relayStage1/LG001/RLY1/command | Assigned operator, or backend scoped to that operator | Device validates an expiring command for the active session |
| relayStage1/LG001/RLY1/acknowledgements | LG001 | A matching command ID, sequence, session, requested state and outcome establish the device response |
| stage2Raw/LG001/RLY1/CT1 | Enabled LG001 writer | Backend reads immutable pending frame |
| stage2Ack/LG001/RLY1/CT1 | Trusted backend | LG001 removes its head record only after a matching batch receipt |
| SQLite on persistent disk | Backend | Derived readings, alerts, energy intervals, calibration progress, profile versions and committed batch identities |

**One raw frame** contains deviceId, relayId, ctId, bootId, sequence, batchId, capture uptimeMs, timeKnown, Unix timestamp in milliseconds, output, sampleRateHz, sampleCount, adcBits and integer samples. The signed-in device is authorized for the channel. The backend checks the channel again and checks consistency of the three-part hexadecimal batch ID against bootId and sequence. The normal frame has 400 samples, 2,000 samples per second and 12-bit codes. A false timeKnown uses timestamp zero. Stage 1 relay messages retain their original schema. The intermediate raw format is accepted under its compatibility path; run the merge tests against any existing site rules.

**One successful delivery** saves the sample and derived changes in a SQLite transaction before publishing its waveform receipt. Firmware reads the receipt on a separate scheduler turn. A matching retry produces the same history row. A conflicting payload with a reused ID is rejected. Command receipts and waveform receipts are independent.

**Current measurement** uses a DC-removed whole-window RMS and a median of ten cycle RMS values. Profile creation checks three OFF captures and three ON captures for separation relative to measured spread. Thresholds are placed at one-third and two-thirds of the accepted gap. A measured ON reference scales the square-root noise-corrected RMS response. Close to the thresholds the classifier uses hysteresis. An uncertain interval is excluded from estimated energy. Current above the profile's characterized range needs independent validation.

**Single-channel bandwidth example.** Four hundred four-digit decimal samples plus delimiters and metadata are roughly 2.3 kB/frame. At one frame per 30 seconds this is about 6.6 MB/day or 200 MB/30 days in waveform uploads before retries. Include heartbeat traffic, command polls, receipt checks, SIM overhead, TLS and backend reads when sizing quotas. Verify actual provider counters on the bench.

In CT-only operation the gateway sends measured GPIO32 windows with relay output DISABLED. A TEST command receipt has no physical contact or load-state meaning. For a CT-only profile the operator explicitly confirms the independently switched bench load at each of six captures. Without a measured current reference the profile can distinguish states in ADC counts and amperes remain unavailable.
