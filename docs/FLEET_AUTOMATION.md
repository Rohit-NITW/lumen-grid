# Fleet automation, offline operation and acquisition

## Configure a circuit

1. Sign in with schedule-management permission and open **Lighting schedules** in Simple view. Select a location, division, controller or individual relay circuit.
2. For sunset operation, expand **Solar location settings** and verify the latitude, longitude and IANA time zone. Saving those settings affects the location's solar calendar.
3. Choose **Sunset to sunrise**, enter the number of minutes before or after each solar event, and select the applicable start days. For example, −15 at sunset and +15 at sunrise starts 15 minutes before sunset and stops 15 minutes after the following sunrise.
4. Select **Preview seven days**. Check tonight's ON time, tomorrow's sunrise, the OFF time, operating duration and next event. Inspect the target and confirm **Apply schedule**. Previewing does not publish a program.
5. On the circuit, inspect **Current schedules** for the effective mode and source. Confirm delivery and the matching **STORED** generation in gateway diagnostics. Electrical measurements and independently fitted feedback establish field operation.

The portal calculates times with the bundled BSD-licensed SunCalc 1.9.0 library and the location's time zone. An operator correction overrides its computed date. A polar day or night without the required solar event produces no switching window. The date of the ON event selects the weekday for an overnight interval.

The safety and maintenance lock has first priority. A temporary manual override has priority over the active program. The most specific saved schedule wins in the order circuit, controller, division, location. A saved advanced circuit program remains effective until its circuit setting changes. **Use parent schedule** removes the setting at the selected level. With no policy, the circuit uses manual operation. Saving a new setting uses an edit revision to detect another user's intervening change.

At circuit level, select ON or OFF and choose 30 minutes, 60 minutes, until the next scheduled event or until cancelled. Confirm the override. The panel lists active overrides and their expiry. Expiry uses the effective inherited schedule. Without a switching event in the next week, select another duration. A confirmed manual handover holds the last accepted state. An older receiver can reject the handover schema, so check the matching receipt.

## Offline and power recovery

The gateway receives up to seven days of UTC intervals, site coordinates and time zone. Its nonvolatile schedule is generation-checked and checksum-protected. An uninterrupted receiver with trusted time follows stored intervals during internet or backend outages. The web service recalculates and publishes the calendar. This specific ESP32 build does not extrapolate beyond its approved horizon. At the end of a trusted program, the scheduled output requests OFF unless a valid manual hold takes priority. A maintenance lock requests OFF independently of the clock.

At reboot the released image leaves relay drive inhibited. A separately approved physical build initializes the verified pin inactive. An unknown clock holds timed transitions until synchronization. A physically independent battery-backed RTC has not been verified on the supplied board. Corrupt schedule storage inhibits the schedule worker. A failing current sensor must produce an unknown or degraded measurement. Its reading cannot confirm an ON or OFF result.

Queued windows use boot and sequence identifiers, CRC, atomic file replacement, and durable acquisition-time metadata. Lost receipts result in replaying the same batch. The receiver accepts identical retries once, rejects conflicting records and credits energy only for defensible time intervals. Unknown-time historical records retain diagnostic value without a reconstructed acquisition clock. The 128-window queue preserves older unacknowledged observations when full. Check **Pending windows**, dropped and invalid windows, the latest upload time and the stored program generation after reconnecting.

## Reporting cadence and estimated network use

The released default is a 400-value, 12-bit ADC window at 2 kHz every 30 seconds. Commission the updated backend and matching Firebase rules before opting into compact reports. In advanced gateway diagnostics, set a normal interval of 61–300 seconds on supported firmware. The ESP32 then acquires a window approximately every two seconds. It calculates offset, RMS, median cycle RMS, median absolute cycle deviation and clipping/instability flags locally. A sustained change in RMS beyond 20% and two ADC counts for three observations sends an additional summary. The configured interval supplies routine reports. Each captured queue entry retains its chosen wire format across retries and reboot.

A temporary 2–10 second diagnostic or calibration request restores raw samples. A receiver processes compact measurements for monitoring without accepting them as calibration evidence. Older receivers retain the original 5–60 second raw-window behavior. The isolated review simulator can use a reversible base64url encoding of the 400 values for raw diagnostic windows. Physical raw windows retain their sample array format. Physical and simulation measurement stores have separate provenance.

The compact mode has deliberately conservative energy coverage. A five-minute instantaneous current sample alone does not establish continuous consumption in the intervening minutes. Existing reports exclude unsupported gaps. A registered interval energy meter or an approved continuous local accumulator is needed before quoting complete billed energy at sparse cadence.

The reference run used the production SQLite ingestion, duplicate checks and indexed history reader with 100 distinct controller identities and ten CT circuits per controller. It committed 3,000 waveform batches containing 1.2 million ADC samples in 0.862 seconds on the local machine. Reading all 1,000 channel histories took 40 ms, replaying 1,000 identical frames took 15 ms and left 3,000 rows. An additional 1,000 local summaries committed in 251 ms. Peak process RSS was 69.2 MiB. Repeat with `node scripts/review/fleet-scale.mjs`. These are single-process fixture results. They do not measure 100 simultaneous physical modems, end-to-end web response, Firebase quotas or an operator's bill.

| Application payload from the fixture | JSON bytes per upload | Daily JSON payload for 1,000 circuits at five minutes |
| --- | ---: | ---: |
| Original 400-point physical waveform | 2,275 | 655.2 MB |
| Six-field device summary | 392 | 112.9 MB |
| Lossless simulator waveform | 1,090 | 313.9 MB |

Actual usage also includes command reads, authentication, acknowledgements, heartbeat messages, headers, TLS, reconnects and retries. The physical gateway's 15-second liveness bound supports its short command expiry. The isolated simulator uses 10-second heartbeats. Measure SIM operator counters, RTDB bytes and transaction rates during an approved field pilot to evaluate a longer heartbeat or push-based delivery. This benchmark leaves the existing A7670C/RTDB transport in place. An MQTT evaluation should compare persistent authenticated sessions, QoS 1 duplication, topic grants, retained desired state, stale-command rejection, reconnect costs and operational ownership against this verified baseline.

## Incident evidence

| Incident | Opening evidence |
| --- | --- |
| Weak cellular signal | Three distinct online modem heartbeats report at or below −105 dBm. An active alert remains inside the hysteresis band until measurements reach −99 dBm. |
| Auxiliary contact mismatch | Three distinct fresh heartbeats show a stable reported relay output and the opposite independent OPEN/CLOSED auxiliary contact. An absent contact, pending command or maintenance/calibration prevents this check. |
| Repeated switching | Four or more observed ON/OFF changes in ten minutes within known gateway boots, followed by confirmation on three distinct monitored samples. The interval deliberately excludes current or recently completed calibration cycles. |
| Daytime lighting | Stable calibrated CT observations detect load while the effective schedule expects OFF. The installation is at least 15 minutes after sunrise and 15 minutes before sunset. An active permitted daytime override changes the effective expectation. |

An incident and its recovery require three distinct observations spanning at least eight seconds. Counted evidence is tied to the corresponding heartbeat or acquisition ID. Missing optional instruments leave the associated check unavailable. Simulated auxiliary feedback is available on SIM010. The test fixture and acquisition store identify that evidence as synthetic.

## Validation and field boundaries

The checks use a temporary PostgreSQL cluster, loopback RTDB and Authentication emulators, actual registered and unauthorized test identities, host queue/schedule tests, and the ESP32 Arduino 3.3.12 toolchain. On the classic ESP32 target both the empty-credential release image and a dummy-credential build with modem code linked compiled successfully. CT-only and negative relay pin/polarity compile checks passed. Firmware binaries were not uploaded to hardware. The live demo contains ten virtual controllers and 38 independently measured simulation channels, additional shared/unassigned examples and a rolling 30-day simulated archive on initialized channels.

Before field actuation, separately verify the CT conditioning and range, ADC path, relay drive pin and polarity, inactive startup bias, electrical isolation, contactor ratings and feedback, installed lamp mapping, settings, authenticated device identity, calibrated reference instrument and equipment-specific authorization. No voltage sensor, physical auxiliary contact, externally backed RTC, signed update key or physical channel capacity can be inferred from a simulation or a successful build. Signed OTA remains a future board-provisioning feature.


The local operational smoke visited all 38 authenticated channel endpoints and verified online TEST/DISABLED telemetry, existing reference profiles and historical energy. A read-only query against the operating review store measured at least 30.010 days and 42,850 archived readings on every channel. Run `node scripts/review/smoke.mjs` and `node scripts/review/verify-fleet-archive.mjs` from the configured local review environment to repeat the checks. To exercise offline transitions, a receiver process restart, immutable retries and reconnection without modifying an operating circuit, run `node --test scripts/review/virtual-program.test.mjs`.

## Future signed firmware updates

Before enabling updates, record each board's verified module revision, partition layout, image size, enabled security features and tested recovery path. Assign release signing to an offline or managed signing identity and define who may approve deployments. An approved manifest should bind the image digest, signing identity, hardware variant, minimum compatible version and release version. The gateway should verify the image and target, retain the accepted version, reject incompatible or revoked releases, and record the outcome against its immutable controller ID.

In an isolated test cohort, exercise a partially downloaded image, power interruption, failed startup self-test, rollback and recovery with the relay inhibited. Use a separate application slot, preserve queue and configuration partitions, and require a successful boot self-test before rollout continues. The rollout ledger should distinguish authorization, download, verification, reboot, boot confirmation and rollback. Individual boards require a commissioned partition map and signing trust configuration before a field pilot. [Espressif ESP32 OTA guide](https://docs.espressif.com/projects/esp-idf/en/stable/esp32/api-reference/system/ota.html)

For an MQTT pilot, run the existing RTDB receiver and an isolated broker against the same synthetic replay. Record end-to-end receipt latency, reconnect recovery time, duplicates, radio data, server memory and per-device authorization across a 100-controller load. Keep one authoritative command path during switchover and use the existing command identity and expiry through either transport. [OASIS MQTT specifications](https://mqtt.org/mqtt-specification/)
