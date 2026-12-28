# LG001 acceptance record

Board revision __________   Date __________   Operator __________

| No. | Test description | Expected result | Actual result | PASS / FAIL | Corrective action |
|---|---|---|---|---|---|
| 1 | Compile sketch | IDE Verify reports success | ________ | _____  | Check core, board and all tabs. |
| 2 | Upload sketch | Flash verified on the correct COM port | ________ | _____  | Close monitor; retry low upload speed. |
| 3 | ESP32 startup | LG001 banner, correct mode and WDT started | ________ | _____  | Check credentials, NVS and reset reason. |
| 4 | Initialize modem | UART responds and SIM ready | ________ | _____  | Check low-voltage modem rail and SIM. |
| 5 | Establish internet | Registration, packet session and verified connection | ________ | _____  | Check APN, antenna and data plan. |
| 6 | Authenticate | Returned UID matches; health and command read succeed | ________ | _____  | Verify device credentials, UID and rules. |
| 7 | Website-only ON write | websiteTest has ON, a new ID and timestamp | ________ | _____  | Check operator role and web settings. |
| 8 | Website-only OFF write | websiteTest has OFF and another ID | ________ | _____  | Check actual DB instance and permissions. |
| 9 | Receive real ON | Serial shows actual ON and same command ID | ________ | _____  | Check mode/session and clear write-test checkbox. |
| 10 | Receive real OFF | Serial shows actual OFF and different ID | ________ | _____  | Wait for prior receipt; send fresh OFF. |
| 11 | Send acknowledgement | Correct mode/ID leaf written by device | ________ | _____  | Check cellular link and ack rules. |
| 12 | Display acknowledgement | UI matches five fields and same response time | ________ | _____  | Check exact listener and current session. |
| 13 | TEST physical isolation | Output DISABLED; no relay pin action or contact operation | ________ | _____  | Isolate hardware; confirm TEST build and boot bias. |
| 14 | LIVE energizes | LIVE/APPLIED ON, GPIO ON and contact test changes | ________ | _____  | Verify GPIO, polarity and coil rail. |
| 15 | LIVE releases | LIVE/APPLIED OFF, GPIO OFF and contacts release | ________ | _____  | Check NO/NC, polarity and relay. |
| 16 | Isolated contact test | Independent low-voltage indicator follows ON/OFF | ________ | _____  | Verify dry contact path and test supply. |
| 17 | Independent operation | New session and control without laptop/USB | ________ | _____  | Verify approved supply and automatic startup. |
| 18 | Presence indication | Fresh heartbeat online; stale heartbeat offline | ________ | _____  | Use timestamp age and browser connection. |
| 19 | Bulb ON | After sign-off, observed bulb illuminates on matching ON | ________ | _____  | Electrician checks isolated lamp circuit. |
| 20 | Bulb OFF | Observed bulb dark after matching OFF | ________ | _____  | Isolate by approved means; electrician checks contacts. |
| 21 | Reconnect after outage | State holds while powered; fresh commands work after reconnect | ________ | _____  | Check retry logs, SIM and auth. |
| 22 | Power restoration | Starts OFF and publishes new boot/session | ________ | _____  | Verify hardware inactive bias and OFF startup. |
| 23 | No stale command replay | Old ON stays unexecuted after reset/mode change | ________ | _____  | Check session binding and relay project version. |
| 24 | Preserve existing data and firmware | Old code backup, original RTDB records/rules and NVS profiles retained | ________ | _____  | Compare backups; restore original sketch on same layout to inspect CAL SHOW. |
