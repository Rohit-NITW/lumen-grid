# Controller capability reporting

## The supplied LG001 image

Open the [single-file Arduino sketch](../stage2/LG001_Single_Relay_CT/LG001_Single_Relay_CT.ino) or the [modular project](../stage2/LumenGrid_Relay_Stage1/LumenGrid_Relay_Stage1.ino) for the ESP32-WROOM-32UE. Both default to `LG001/RLY1/CT1`. The single-file version leaves the Firebase hostname blank and prints local RMS readings in ADC counts at 115200 baud when credentials are empty. See the [setup instructions](../stage2/LG001_Single_Relay_CT/README.txt) for the board settings and calibration.

The supplied firmware starts in TEST mode. Its default physical-output flag is zero, its relay GPIO and polarity are both unassigned, and its relay driver reports `DISABLED`. A valid TEST command can receive `TEST_RECEIVED`. The conditioned current input in this board configuration is GPIO32 / ADC1_CH4. Installation-specific sensor verification belongs in the commissioning record.

The image **does not publish a hardware capability manifest**. Its one configured acquisition address establishes the software route used to upload samples. It provides no evidence of the carrier's total installed relay or sensor count. This release keeps the supplier's firmware and its output-inhibition assertions intact. Unknown board capacities can remain blank in Controllers.

| Data actually sent | Where to see it |
|---|---|
| Firebase Authentication sign-in. The image checks that the returned account ID equals its configured `EXPECTED_UID`. Credential placeholders in the supplied configuration are empty. | Device sign-in diagnostics. Registry enrollment is a separate administrative action. |
| Reported mode and output, boot/link session, heartbeat interval, command timeout and server-stamped last communication time. | The relay health record at `relayStage1/LG001/RLY1/health` and the portal's gateway diagnostics. |
| When supported by the deployed rules, a `capture` object reports the applied capture-setting version, reporting intervals, queue depth, dropped and invalid windows. The image can fall back to the original heartbeat shape. | Advanced gateway details. The capture-setting version describes acquisition settings. |
| Sample batch identity, device/relay/sensor keys, boot sequence, timing, output state, 12-bit ADC values and a 400-sample window at 2 kHz. | The existing `stage2Raw/LG001/RLY1/CT1` acquisition protocol and Advanced waveform view. |
| Mode- and session-matched command receipts. | The selected relay's command history. |

The updated image publishes its firmware version, board model, uptime, last reset reason, watchdog restart count and available A7670C signal strength in the optional heartbeat details. The GPIO map, relay polarity and physical relay count require board-specific verification. Read the build-time GPIO32 assignment in the source and verify it on the installed board. A heartbeat or software capability report cannot verify field wiring, relay polarity or onboard startup behavior.

## Published contract for other enrolled controllers

A controller with its own **verified board manifest** can advertise hardware channel keys without any change to the LG001 image. Send a complete JSON value to `/gatewayCapabilities/{deviceId}` using the Firebase client SDK while signed in as that controller's registered writer. An HTTPS Firebase RTDB REST client can instead write the same value with PUT to `/gatewayCapabilities/{deviceId}.json` using its current Firebase Authentication ID token. Use the project's established secure token handling. The device ID in the path must match the provisioned registry key exactly.

For example, a separate board named `YARD-NORTH` with two verified relay channels and one verified current input would publish the following object at `/gatewayCapabilities/YARD-NORTH`.

```json
{
  "hardwareModel": "Example yard controller, revision B",
  "relayKeys": ["LIGHT-A", "LIGHT-B"],
  "ctKeys": ["CURRENT-A"]
}
```

| Field | Contract |
|---|---|
| `hardwareModel` | A nonblank model or board revision string, up to 120 characters. |
| `relayKeys` | A dense JSON array of unique, stable physical relay identifiers. Each identifier contains 1–64 ASCII letters, digits, underscores or hyphens. The values are case-sensitive. |
| `ctKeys` | A dense JSON array of unique physical sensor identifiers in the same format. The number of sensors is independent of the number of relays. |

The Firebase Realtime Database represents arrays as indexed children. The rules validate numeric indices starting at zero for any list provided. The portal additionally requires both arrays to be present and rejects duplicate identifiers. Empty arrays are not retained as distinct values by RTDB. **If either hardware count is unknown, omit the entire capability report.** For a verified zero-channel category, use the technician's explicit count entry in Controllers with the board's verified record. Do not invent a placeholder physical key. Send another complete manifest only when its verified revision changes.

The manifest schema accepts only the three fields above. It has no field for commissioning, GPIO numbers, polarity, firmware build, current readings, relay-to-sensor assignments or commands. Debug information should continue to use the supported health and acquisition records.

## Identity, discovery and permissions

1. A trusted administrator provisions `/gatewayRegistry/{deviceId}` with `enabled: true` and the exact Firebase Authentication `writerUid` assigned to that board.
2. When the board writes its capability record, the database requires a signed-in identity, an enabled registry entry, and equality between `auth.uid` and that entry's `writerUid`. It rejects writes for another board, ordinary operator credentials, unknown fields and deletion by the board.
3. The backend checks enrollment, reads the report with its trusted service connection, and validates the model and key arrays. Accepted keys and their source appear in the equipment directory. A newly discovered controller may need an operator to assign its division before relay cards appear.
4. Firmware-defined keys remain stable when an operator changes display names. Newly discovered relays start without CT assignments. When reported capabilities conflict with existing mappings, the backend retains the mappings for review.
5. An authenticated staff account with controller-management permission can inspect `GET /api/equipment/probe?device_id=YARD-NORTH`. The JSON response includes registration state, reported capabilities if valid, observed online state and last communication time. A missing report stays unknown.
6. Provision each relay/sensor combination in the channel-specific Firebase rules before using its telemetry route. A per-device operator assignment, portal permissions, confirmed gateway mode, verified device commissioning and the applicable exact-channel allowlists control switching separately. Automatic switching requires independent approval. Advertising hardware never activates a relay.

## Checking an integration

Use a local Firebase emulator and an enrolled test identity. Check the accepted manifest in Controllers, confirm the reported hardware model and keys, and confirm the new relays have no assigned sensor. The repository's generated-channel rules test covers the correct writer, foreign writer, ordinary operator, malformed keys, and an attempted extra commissioning field. The backend equipment tests cover enrollment, nonsequential keys, separate division assignment and preservation of physical identities. These checks require no physical switching.

The relevant implementation files are `stage2/Firebase/database.rules.json`, `stage2/Firebase/channel_rules.py`, `stage2/Firebase/checks/generated-channel.mjs`, `backend/src/services/controller-directory.js`, and `stage2/Backend/transport.mjs`. For the supplied board, inspect `stage2/LumenGrid_Relay_Stage1/Config.h`, `RelayControl.h` and `Gateway.cpp`.


## Local acquisition, scheduling and connectivity

This sketch supports one verified CT input per image. Deployments may set `LUMENGRID_DEVICE_ID`, `LUMENGRID_RELAY_ID` and `LUMENGRID_CT_ID` for a separately enrolled receiver. The released defaults are LG001/RLY1/CT1. Identity configuration does not establish additional ADCs or relay output wiring on this carrier.

Uploading the matching Firebase rules and backend precedes enabling compact reports. Configure 5–60 seconds for original ADC windows or 61–300 seconds for compact local measurements on updated gateways. See [fleet operations and verification](FLEET_AUTOMATION.md) for the diagnostic burst, offline schedule horizon, field commissioning limits and capacity measurements.
