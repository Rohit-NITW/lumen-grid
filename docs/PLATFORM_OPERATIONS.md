# Platform operation and sizing

## Data ownership and integration

| Record | System of record | Key or behavior |
| --- | --- | --- |
| Organizations, locations, divisions, gateways, relay groups, bulbs and tariff | PostgreSQL | Stable integer IDs and unique device/relay keys. The displayed bulb ID and Firebase identity are separate. Existing accounts retain their login IDs and approval state. |
| Legacy bulb readings | RTDB `devices/<hardware_id>/readings/<event-key>` | Exact-case device match and a numeric acquisition timestamp. The API keeps a keyed PostgreSQL history, checks the latest tail, and reconciles older arrivals in bounded pages. A missing feed has unknown readings. |
| Gateway session, output and operator commands | RTDB `relayStage1/<device>/<relay>` | Controllers send a fresh heartbeat, operators submit a targeted command. A receipt matches command ID, mode, boot session, sequence and requested state. The calibrated CT independently measures load. |
| Raw CT and acknowledgement | RTDB `stage2Raw/<device>/<relay>/<ct>` and `stage2Ack/<…>` | A persistent device FIFO feeds the mailbox. The backend classifies and commits before acknowledging. A duplicate batch with different contents is rejected. The portal subscribes to raw changes. |
| Acquisition settings | RTDB `stage2Capture/<device>/<relay>/<ct>` | The backend writes a versioned request. The gateway reports its applied version, effective cadence and queue counters at its heartbeat. A diagnostic burst has an expiry. |
| Calibration, accepted CT intervals and graphs | SQLite file on backend disk | Profiles are versioned per channel. Raw ADC data has short retention. Processed histories and historical profiles remain available. Approved active versions are also mirrored to the private RTDB profile branch. |
| Automation, maintenance and faults | PostgreSQL | Versions, overrides, acknowledgements, audit entries and fault history persist independently of a browser session. Firmware stores a bounded RTC-time schedule locally. A remote lock gains on-device effect once its receipt matches. |
| Schedule transport | RTDB `automationPrograms/<device>/<relay>` and `automationReceipts/<device>/<relay>` | Compact time spans, generation, validity horizon, lock, TEST/LIVE mode and the device's stored receipt. [Schedule examples](AUTOMATION.md) |

The backend uses authenticated website sessions and checks the operator's permission on each mutation. Sensitive control paths check the device-specific operator grant as well. The secret-backed server owns derived values, calibration results and receipts for committed raw windows. Existing production rules for other branches must be preserved when installing a rules candidate. See the [command and waveform examples](../stage2/Documentation/COMMUNICATION.md) and [Firebase example structure](../stage2/Firebase/database-structure.example.json).

## Add another supported channel in staging

1. Use **Controllers → Add controller** to record the gateway, site, relay key and CT key. Confirm all identifiers against its firmware. The LG001 compatibility URL is `/gateways/LG001`. Additional channel pages use `/gateways/<device>/<relay>/<ct>`. The upstream hardware identities retain their original names.
2. For example, stage the additional *simulated* device using this private server configuration. The entry identifies a feedback channel and carries no hardware pin or polarity information.

   ```json
   [{"device":"LG002","relay":"RLY2","ct":"CT2","commissioned":false}]
   ```

3. Put the same array in a local file such as `extra-channels.json` and in the server environment variable `STAGE2_EXTRA_CHANNELS`. Generate the matching rules offline. Both scripts write to a new candidate filename.

   ```sh
   python3 stage2/Firebase/channel_rules.py extra-channels.json stage2-candidate.json
   python3 stage2/Firebase/merge_rules.py current-rules.json merged-candidate.json --platform-rules stage2-candidate.json
   ```

   If the merger reports a difference in a previously deployed Stage 1 or Stage 2 branch, compare old and new grants and validations manually. Retain working permissions for the provisioned devices. Never grant read/write at the database root. Run reviewer and emulator tests before publishing a staging rules update. [Generated channel authorization test](../stage2/Firebase/checks/generated-channel.mjs)
4. Provision the gateway UID and operator assignments. Verify each reported heartbeat and raw frame contains the correct physical channel identity. An inventory-only relay with no compatible firmware stays unconfirmed. Additional actual hardware needs its own board mapping, ADC resources, driver, commissioning and compatible receiver. The included board firmware targets one physical channel.
5. Verify receipt, profile, report and maintenance behavior independently for every channel. The local review auto-generates its isolated rules and starts simulated devices. It strips external credentials. The production endpoint and on-device firmware default to inhibited output. Daily field operations require signed commissioning results. [Gateway operations](GATEWAY_OPERATIONS.md)

## Reporting traffic and storage

The physical capture contains 400 12-bit ADC readings over 200 ms at 2 kHz. A representative compact JSON frame containing four-digit ADC values used 2,277 bytes including identifiers, timing and status. Actual metadata and values can vary. At a nominal 30-second interval this yields 2,880 windows a day per CT. These numbers cover raw waveform payload in one direction using decimal MB/GB.

| CT channels | Windows/day | Raw payload/day | Raw payload/30 days |
| ---: | ---: | ---: | ---: |
| 1 | 2,880 | 6.56 MB | 0.197 GB |
| 4 | 11,520 | 26.23 MB | 0.787 GB |
| 10 | 28,800 | 65.58 MB | 1.967 GB |

For another cadence multiply by `30 / interval_seconds`. Add cellular TLS/HTTP traffic, authentication, heartbeat and schedule polling, requests and responses, connection re-establishment and retries. In particular, frequent short modem requests can consume more traffic than the raw frames. Measure a representative 24-hour session on the actual SIM before selecting a plan. The physical queue holds 128 windows, about 64 minutes of normal 30-second acquisitions when empty. At capacity the device preserves pending frames and drops new windows. No software can reconstruct the missing interval from that queue.

The RTDB mailbox retains the current frame and receipt per channel. Most long-term history resides on the backend disk or PostgreSQL. RTDB download charges also include protocol overhead, authenticated responses and additional clients. A frequently polling legacy reader and duplicate downloads can dominate a small installation. Use Firebase **Realtime Database → Usage**, Google Cloud billing and measured disk growth for sizing. Firebase documents one GB of included RTDB storage on Blaze, then USD 5/GB, and 360 MB/day of included downloads, then USD 1/GB. An illustrative constant 2 GB stored and 500 MB/day downloaded over 30 days gives about USD 9.20 for those two line items. Actual bills also depend on project usage and plan. There are no Firebase Functions in this application. PostgreSQL, backend compute/disk and the SIM plan are separate. [Firebase pricing](https://firebase.google.com/pricing) · [RTDB billing metrics](https://firebase.google.com/docs/database/usage/billing)

For example, 1 KB of retained processing metadata per window would grow by about 86 MB per channel in 30 days, before SQL indexes, raw retention, WAL and backups. Measure the actual SQLite file, WAL, PostgreSQL tables and backup files. The integrated SQLite writer is designed for one service replica with a persistent disk. Horizontal scaling and fleet-level modem throughput require separate capacity validation.
