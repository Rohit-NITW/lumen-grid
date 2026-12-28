# Register and manage a controller

Open **Controllers → Add controller**. Enter the address printed on the controller, choose its location and division, and enter a name. Use **Display ID** for the label operators should see, for example LG001. Record verified relay and current sensor counts or leave them blank until hardware information is available. The directory lists online status only after it receives a heartbeat.

## Enrollment and labels

1. An installer provisions a dedicated Firebase Authentication device account. The gateway retains its credentials. The website needs only the public account identifier.
2. A controller already commissioned in the gateway registry can be bound by opening its card and choosing **Bind device**. The server checks the registered writer and its authentication account.
3. For a newly provisioned account, the trusted administrator assigns the Firebase custom claim `lumenGridHardwareId` equal to the exact physical hardware address during provisioning, preserving any other required claims. Enter that account’s UID in **Bind device**. The backend verifies the claim and the account status before creating its registry entry. For binding by a location administrator, the trusted provisioner also sets the numeric claim `lumenGridLocationId` to that site’s database ID. Super administrators can bind a verified gateway centrally.
4. **Edit controller** changes the displayed ID, name, division, model and supported configuration. The hardware address stays fixed for published telemetry, calibration, automation and authentication. The directory rejects collisions between active, disabled and archived hardware addresses and display IDs.
5. On moving a controller, check its destination. The controller’s relay assignments and connected lights move with it. The location administrator works within their assigned site.

## Relays, contactors and connected lights

Open the controller and choose **Edit** on the relay. Select its installed current sensor and record its contactor label, lamp type, rated watts per light, supply voltage and optional power factor. Enter the supply voltage for the lighting load. A contactor coil can have a different voltage rating. Supply voltage and power factor are configured values with a saved change time. A reference voltage measured during calibration belongs to that calibration.

Use **View bulbs** or **Add bulb** to specify the actual inventory quantity and individual wattages. The circuit total sums active bulb records. Relay-level nominal wattage serves as a configuration reference. The directory labels varying member wattages and flags relevant changes for calibration review.

## Disable, archive, restore or replace

- **Disable controller** stops new website control and calibration requests. For a bound unit, the server synchronizes the saved registry change. Existing offline programmes can continue to their saved expiry. Check the schedule before changing a controller’s service status.
- **Retry connection** retries a pending registry change. Requests remain blocked while the registry update is pending. Automatic synchronization retries when the gateway service reconnects.
- **Enable controller** restores eligibility for approved requests. Hardware commissioning, mode and operator permissions still apply.
- **Archive controller** removes an inactive unit from the working list. Move active lights and clear sensor or schedule assignments first. Open **Archived controllers → Restore** to recover an archived unit. It returns disabled for review.
- **Replace controller** uses a separate registered, bound spare with matching relays and sensor assignments and no prior circuit use. Pause old schedules and wait for any cached active programme to expire. Confirm the replacement to transfer active bulb memberships. The old hardware retains its calibration, channel history and audit trail. Both controllers are disabled for review. Re-enable the replacement under approved commissioning conditions, calibrate each affected circuit and confirm the schedule. Per-bulb meter credentials, when used, require separate provisioning.

## Health and physical evidence

Open **Controller health** for last communication, last successfully stored observation, firmware, hardware and per-channel sensor, calibration and schedule information. A technician can expand **Advanced Details** to see reported uptime, queued uploads, cellular signal, restart reason and watchdog count. The display shows **Not reported** where evidence is unavailable. Firmware and hardware information originate from the device when reported. The configured hardware model is shown separately from the reported hardware version.

In a circuit’s advanced relay details, requested state, reported relay output, auxiliary contact position, sensed electrical load and confirmed operating state each have a separate source. A controller acknowledgement cannot establish that the lights are drawing current. Commission live channels against the installed equipment before relying on physical feedback.
