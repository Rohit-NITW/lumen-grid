# LumenGrid LG001 | Remote relay commissioning
One gateway, one relay, one LED bulb. Use this guide in order. Begin with a real website-to-Firebase write on your Windows laptop. Add the ESP32 in TEST mode next. Enable the physical output only after the board's relay and power connections have been identified. Each test below names the evidence to record.

## Part 1 · Your existing firmware

| Supplied file | What it actually does | Stage 1 decision |
|---|---|---|
| LumenGrid.ino | Forwards Arduino setup and loop to the gateway. | Separate sketch and task for relay service. |
| Config.h | Selects LG001, real CT mode, Airtel APN, regional database host, device email/password, web API key, expected UID, calibration timings and five-minute monitoring heartbeat. | Reuse the project, device identity and APN. Copy private values locally. |
| Gateway.cpp | Opens UART2 at 115200, ESP32 RX16/TX17. Checks SIM, CEREG, APN, packet attach and NETOPEN. Uses manual A7670 socket receive, modem NTP, ESP32-side mbedTLS, GTS roots, hostname verification, Firebase email/password sign-in and an expected-UID check. | Retains this cellular transport and trust model. Reuses the token and database socket across polls. No Wi-Fi. |
| Gateway.cpp storage / upload | Queues up to 128 new events in flash for the real LG001 namespace; writes history to devices/LG001/readings/p03-…, confirmed snapshots to readings/live, and health/calibration snapshots to latest. | Relay data goes into a new top-level branch. The new sketch opens only its own NVS namespace. |
| Monitor.h | Owns the CT task, filtering, six calibration windows, profiles, ON/OFF detection and live snapshots. | No sampling or calibration runs in Stage 1. Original profiles can be used again with the original sketch. |
| Calibration.h | Fits OFF/ON thresholds, validates separation and estimates current relative to measured amperes. | Reserved for later CT integration. |
| Watchdog.h | Uses an ESP timer to supervise gateway and CT progress, RTC diagnostic history and the native task watchdog with a restart fallback. | Same supervision principle for one gateway worker; no CT task to supervise. |
| START_HERE.md / WATCHDOG_TEST.md | Document existing board settings, calibration, queue checks, LG001 registry expectations and watchdog testing. They describe acceptance procedures, rather than measurements on this relay. | Keep the working archive, settings, registry and data backup. Use the new test sequence below for the relay. |

The original database locations come from its actual PUT requests. Its setup notes identify `gatewayRegistry/LG001/writerUid` and Boolean `enabled`. The live rules and role assignments have to be checked in your console. The original Stage 1 guide describes a separate small supply assembly in the enclosure. The complete supply circuit and its approval require independent documentation.

## Part 2 · Which hardware is known

| Established | Still needed for physical operation |
|---|---|
| The owner reports “4G IoT Gateway V2.0, Made in India”, ESP32-WROOM-32UE, SIMCom A7670C, Omron G2RL-14 (5 V DC; 12 A / 250 V AC1 marking) and EL817/PC817-family markings. | Exact revision schematic or signed net trace, load suitability and isolated bench observations. See [identification evidence](../../docs/HARDWARE_IDENTIFICATION.md). |
| The original sketch uses ESP32 RX16, TX17 and CT ADC32. Its host target is ESP32 Dev Module. The project identifies ESP32-WROOM-32 and A7670C-LNNV. | RLY1 driver input net → ESP32 module pad / GPIO, driver type and polarity, bias during reset, coil supply and return, function of any RLY1 LED. |
| The earlier hardware guide describes headers carrying markings including 5V, 4V, GND and BAT. Close-ups show the populated side. | Whether these are inputs or outputs for this assembly, USB VBUS routing, modem VBAT regulator capacity, power selection, PWRKEY wiring, backfeed prevention and low-voltage-only option. |
| The earlier hardware guide describes wires attached near the populated relay, a second unpopulated outline, and a separate power assembly. | Actual isolated contact terminals, COM/NO/NC where present, external wiring, protective devices and enclosure certification. |

**How to resolve it.** Request the manufacturer's schematic for this revision. If needed, have the board technician provide clear perpendicular photos of both faces with power disconnected and safe access, close-ups of relay printing, the driver transistor/optocoupler and resistor/diode markings, USB power switch/jumpers, regulator markings and terminal labels. Cover the modem IMEI/QR before sharing. A pin label such as GPIO25 or GPIO26 on a breakout does not establish a connection to RLY1.

With every power source, USB, battery, load and mains connection removed and stored energy verified discharged by the technician, trace the low-voltage driver input resistor back to the documented ESP32 pad using a continuity/resistance meter. Series resistors may show resistance rather than continuity. Identify the transistor or optocoupler and trace its coil supply/return and bias resistor. Infer the truth table from that circuit and its datasheet, then confirm OFF/ON using only the documented GPIO on a verified isolated low-voltage bench. A meter beep alone cannot establish active polarity. If the input is on an I/O expander, this direct-GPIO LIVE driver needs adaptation for that actual device.

**Can USB power the modem?** The photos and supplied code cannot establish this. First obtain the documented USB-only arrangement, any isolation jumper instructions and modem rail test points. For a known low-voltage-only bench, a technician can check VBAT at an identified point during network registration/transmit, and verify rail margin with a scope. SIMCom's family guide gives **3.4–4.2 V at the module, typical 3.8 V, and transients up to 2 A**; these are module requirements. A 5 V USB input is never a direction to apply 5 V to module VBAT. A COM port or power LED proves little about the modem rail. AT response proves UART/modem life, registration and a successful verified Firebase exchange prove more. Repeated AT timeouts, dropped registration, modem boot loops, or an ESP32 brownout/reset during transmit call for checking the supply under load.

If USB powers only the ESP32, use the manufacturer's approved isolated low-voltage board input and supported current capacity. When a separate supply is needed for serial testing, use only the board maker's approved USB data/power isolation arrangement with defined grounds and backfeed protection, or use a documented isolated programming interface. Without a verified arrangement do the website-only test first. Keep mains, bulb, CT and exposed power supply out of the USB test. A short data cable can help with voltage drop after the power design is confirmed.

## Part 3 · How a command reaches the relay

![Website, Firebase, gateway and independent physical evidence](flow.svg)

The browser signs in as its operator. A click writes one expiring command. The A7670C opens a TCP socket to Firebase. The ESP32 verifies the TLS certificate and hostname and reads commands using HTTPS REST. The device decides whether to apply the output. It sends its own acknowledgement to Firebase. The browser watches the exact acknowledgement for the current command. A click, a database write, a device receipt, a pad readback, a contact change and a lit lamp are six different observations.

The 1.8-second default poll reads only the command ID, then the complete object on change. This fits the existing request/response modem code and shares a keep-alive TLS connection. The device caches the ID token until near expiry and re-signs with the existing credential mechanism. LTE signal, modem latency, timing of a heartbeat and reconnects affect response. Measure the 1–3 second target on your network. The default cadence can approach 48,000 ID polls a day if the network keeps up. HTTPS headers and tokens consume data even for a small reply. Increase the interval if the SIM budget takes priority.

## Part 4 · Arduino project files

Open `LumenGrid_Relay_Stage1/LumenGrid_Relay_Stage1.ino` after extraction. Each adjacent header and source file is complete. `Config.h` holds the settings, `Cellular.h/.cpp` owns the UART/TCP/TLS/HTTP transport, `Gateway.h/.cpp` owns login, presence, validation, durable receipts and retries, `RelayControl.h` owns the pad, `TrustRoots.h` contains the original two public CA roots and `Watchdog.h` supervises the gateway. `SOURCE_FILES.html` in the full kit lets you copy any source file in full.

A new boot first selects the inactive pad state in LIVE. In TEST, the relay module makes zero relay pin calls. The device starts a fresh persistent boot number and a new session for each database connection. The signed-in device publishes that session. An old command for a different session or mode cannot execute. Reconnecting while powered keeps the last GPIO output. A real restart initializes OFF. The native task watchdog is used if the gateway stops making progress for 120 seconds, with a timed restart fallback. Normal unsuccessful bounded cellular attempts count as progress. After repeated transport failures it also reopens the packet data session without changing the relay output.

Before applying a validated command, the firmware commits a receipt intent in the new NVS namespace. Loss of power between that commit and the durable outcome yields an INTERRUPTED/UNKNOWN receipt. It never reapplies that previous command. A durably recorded receipt retries under the same ID until received by Firebase, including after restart. A lost response does not toggle the output. No queue stores future ON commands. An initial flash storage failure prevents actuation. Each online session tracks a sequence high-water mark and validates server timestamps, session, mode, relay and ID before processing.

## Part 5 · Website source

Use the separate **Website** package as your reference implementation. Start with `Website/WEBSITE_INTEGRATION.md` or its PDF. The files in `Website/public` are the complete website. The guide explains which page, scripts, indicators and controls to carry into your future dashboard, and how to deploy a separate Hosting site for mobile access. No pre-existing website is required.

## Part 6 · Database schema and access

The complete policy for the Stage 1 branches and an example JSON tree are in **Firebase**. Open `database-structure.example.json` to see the entire layout. Do not import these example IDs and timestamps. The root for operations is **`relayStage1/LG001/RLY1`**. Actual command and acknowledgement examples can also be seen in the console during the bench tests.

| Record | Fields and meanings |
|---|---|
| gatewayRegistry/LG001 | Existing `writerUid` is the device's Auth UID. `enabled` is a Boolean that permits the registered device to operate. Verify both. |
| relayOperators/LG001/operator UID | Boolean true grants that human operator access to LG001. |
| health | `session` identifies this boot and connection. Its first two hex groups identify the boot, the third group the connection within it. `mode` is TEST/LIVE. `output` is DISABLED or last sampled GPIO ON/OFF. `heartbeatMs` and `commandTimeoutMs` publish the configured limits. `lastSeen` is Firebase server time in milliseconds. |
| command | `deviceId` LG001, `relay` RLY1, `state` ON/OFF, `mode` and `session` target one specific gateway session. `commandId` is a fresh push key. `sequence` starts at 1 for that session. `issuedAt` is stamped by Firebase. `expiresAt` is the absolute latest acceptable action time. |
| acknowledgements / mode / ID | `commandId`, `session`, `mode` and `sequence` identify the command. `requestedState` is the requested ON/OFF. `appliedState` is GPIO readback, DISABLED in TEST, or UNKNOWN on an interrupted action. `result` describes what happened. `processedAt` is device processing time estimated from a verified heartbeat. `acknowledgedAt` is Firebase delivery time and can advance on an identical retry. |
| websiteTest | `deviceId`, `relay`, `commandId`, `state`, server `issuedAt` and fixed `mode: WEB_ONLY`. Allows a website write test when the gateway is absent. |

The gateway sets its UTC clock from modem NTP for verifying TLS. For actuation it anchors time to the server-stamped reply to its own authenticated heartbeat and advances that sample with a monotonic clock. Its expiry check includes request travel time and oscillator margin. An excessively slow heartbeat or stale session forces a new connection and new session. A browser uses Firebase's server time offset to calculate a deadline at click time. Rules reject commands after that deadline. Only matching TEST receipts can report TEST_RECEIVED. Only a matching LIVE receipt can report APPLIED.

## Part 7 · Tools and settings

| Tool or library | Selection |
|---|---|
| Arduino IDE | Arduino IDE 2.x on Windows. Install **esp32 by Espressif Systems 3.3.12**. This release is based on ESP-IDF 5.5.5. |
| Sketch dependencies | Arduino core / HardwareSerial, Preferences, FreeRTOS, GPIO, timer, native TWDT, mbedTLS and IDF cJSON supplied with the selected core bundle. No external Firebase, modem or ArduinoJson library is required by this sketch. |
| USB serial | CP2102 is marked on the PCB. If Windows cannot enumerate it, confirm the fitted bridge, then use the matching manufacturer's USB driver and a data cable. |
| Website | Current browser with ES modules, Firebase JavaScript 11.10.0 (pinned CDN). Python 3 to serve locally. Node.js 22 and Firebase CLI for optional hosting. |
| Optional rule checks | Node.js 22, Java 21, and the exact npm package pins in Firebase/package.json. No live service credentials are needed for those checks. |

## Part 8 · Prepare the bench and project

**Step 1 · Back up first.** On Windows right-click the old working sketch folder → **Copy**, paste into a dated backup folder, save the original ZIP, and capture the existing Arduino **Tools** settings. In the original monitor, save the output of `CAL SHOW` and confirm any pending event queue has drained if possible. Calibration coefficients and queue records live in ESP32 NVS. A printout is a reference, not a flash backup. To make a read-only full flash image on a verified low-voltage setup, close Serial Monitor and, with esptool v5 installed, use `py -m esptool --chip esp32 --port COM7 read-flash 0 ALL LG001-before.bin`. Replace COM7 with your actual port and store the binary privately. For protected flash follow your organization's supported backup process. Keep the partition layout identical and **Erase All Flash Before Sketch Upload → Disabled**. Upload changes the running application. Stage 1 uses `lg1relay1` and does not open the old `r_LG001` calibration/queue namespace. Back up Firebase Data and Rules as in Part 6 and ADMIN_SETUP.

**Step 2 · Extract and open.** Right-click the full project ZIP → **Extract All** → choose a working folder under Documents. In Arduino IDE choose **File → Open**, browse into `LumenGrid_Relay_Stage1`, then open the matching .ino file. The other eight source tabs should be beside it. To build manually, choose **File → New Sketch**, save as `LumenGrid_Relay_Stage1`, then use the tab menu **New Tab**, type each exact .h/.cpp filename and paste its entire contents from the source viewer. Save all. Keep the Website and Firebase folders outside the sketch folder.

**Step 3 · Install the board package.** In **File → Preferences → Additional boards manager URLs** add the Espressif stable package URL below if absent. Open **Tools → Board → Boards Manager**, search **esp32**, select **esp32 by Espressif Systems** and choose **3.3.12 → Install**. Open **Tools → Manage Libraries** only to inspect other installed libraries. This sketch requires no additional installation there. Select **ESP32 Dev Module** in the classic ESP32 board family. A target containing C3 or S3 builds a different chip image.

```text
https://espressif.github.io/arduino-esp32/package_esp32_index.json
```

**Step 4 · Fill Config.h.** Open the tab in the new sketch. Copy the few private values from your original Config.h on your own computer. A blank credential lets the program compile but makes it stop before opening control. Use the following table.

| Setting | Purpose / supplied value | Where to verify or what to change |
|---|---|---|
| DEVICE_ID | This firmware serves LG001 only. | Keep LG001; compare the original Config.h. |
| DB_HOST | Regional RTDB hostname for lumengrid-562ca. | Compare Data tab and original DB_HOST. Host only in firmware, HTTPS URL in website. |
| EMAIL / PASSWORD | Dedicated device login; both blank in the kit. | Copy the LG001 values locally. Keep the operator account separate. |
| EXPECTED_UID | Exact device UID; initially blank. | Match original config, Authentication → Users and gatewayRegistry/LG001/writerUid. |
| API_KEY | Auth API project's web key; initially blank. | Copy from the original Config.h or the same Firebase project settings. |
| APN | airtelgprs.com | Keep for this Airtel SIM if it matches the working installation. |
| MODEM_RX / MODEM_TX | 16 / 17 from the ESP32 perspective. | Use the verified original mapping. ESP32 RX receives from modem TX. |
| MODEM_BAUD | 115200 | Keep the original UART2 speed. USB Serial Monitor also runs at 115200. |
| RELAY_TEST_MODE | true | Leave true for all communication tests. Set false only for verified LIVE bench operation. |
| RELAY_PIN | -1 means unknown | Replace only with the verified ESP32 GPIO driving RLY1. The sketch rejects unsuitable/reserved pins in LIVE. |
| RELAY_ACTIVE_LOW | -1 unknown, 0 active HIGH, 1 active LOW | Only enter the technician-verified input truth table. |
| COMMAND_POLL_INTERVAL | 1800 ms, range 500–10000 | Controls command-ID checks. Longer intervals use less data. |
| HEARTBEAT_INTERVAL | 15000 ms, range 5000–60000 | Browser and rules use three heartbeat intervals for offline detection. |
| COMMAND_TIMEOUT | 20000 ms, range 8000–60000 | Actuation deadline. Must exceed the poll interval. Browser learns it from health. |

**Step 5 · Set up Firebase.** Follow `Firebase/ADMIN_SETUP.md` in order. Use a separate website operator UID. The only new manual data leaf is the operator allowlist entry if the LG001 registry already exists. An old root `.write` grant can bypass narrower child protections. Check the resulting rules in a demo emulator or Rules Playground before publication. Do not replace the live rule tree with the example from the ZIP. Keep the existing rules copy ready for rollback.

**Step 6 · Build and open your website.** Follow steps 1 and 2 in the separate website guide. Paste the public web configuration into `Website/public/firebase-config.js`, then start the Python server inside `Website`. Browse to localhost:8000. When you see **Operator sign-in**, sign in and expect **Offline** until the first gateway heartbeat. On your future dashboard reuse the supplied protocol, paths and success conditions. Mobile deployment steps are in the website guide.

## Part 9 · Test the website by itself

**Step 7 · Prove a write before powering the PCB.** Keep the board disconnected. Open two browser tabs, the website and **Firebase → Realtime Database → Data**. Sign in as the assigned operator. Tick **Website-only write test**. In Data, open `relayStage1/LG001/RLY1/websiteTest`. A first installation has no node until the first accepted write.

| Action | Website | What actually changes in Firebase |
|---|---|---|
| Click Turn ON | Sending, then ON stored. | websiteTest gains deviceId LG001, relay RLY1, mode WEB_ONLY, state ON, a fresh 20-character commandId and numeric issuedAt. |
| Click Turn OFF | Sending, then OFF stored. | Same path now has state OFF, a different ID and a new time. Compare both values. |
| Look at command and acknowledgements | No ESP32 receipt claimed. | Neither path changes during this test. |

Untick the website-only checkbox before the next test. If denied, check the signed-in human UID, Boolean allowlist, registry and actual database URL. If no ESP32 is online, the normal relay buttons should be disabled.

## Part 10 · USB and Firebase-to-ESP32 communication

**Step 8 · Connect only the verified low-voltage bench.** With all power removed, insert the active Airtel SIM using the correct orientation and fit the intended LTE antenna to its identified RF connector. Keep the lamp, CT input and AC supply disconnected. Commission USB power only as described in Part 2. For TEST, the relay coil does not require power. Connect the Windows laptop using a USB-C **data** cable to the Type-C programming connector. The photos do not establish which front-panel LED will light from USB. A working serial link and real modem responses are the checks to use. Do not energize the small AC supply with the laptop attached.

**Step 9 · Verify and upload.** In Arduino IDE choose the board picker or **Tools → Board → esp32 → ESP32 Dev Module**. In Device Manager → **Ports (COM & LPT)**, note the COM port that appears when you plug the USB cable in. Select it under **Tools → Port**. Match flash size, mode, frequency and partition scheme to the working project; its notes describe 4 MB/DIO/40 MHz as historical candidates only. Keep flash erase disabled. A conservative first upload speed is 115200; the original project also used 921600 on reliable cables. Click **✓ Verify**. Success shows compilation and flash/RAM usage. Then click the right-arrow **Upload**. A successful session identifies classic ESP32, writes flash, verifies it and resets the board. Wording varies by esptool version. If stuck at Connecting, use only the documented BOOT button while Connecting and release when writing begins. If no confirmed button or auto-reset arrangement is present, use the board maker's procedure. Never guess jumper pads. Close other serial programs if the port is busy.

**Step 10 · Read the real boot log.** Open **Tools → Serial Monitor**, choose **115200**. Newline is fine; this sketch needs no typed command. If the boot has already passed, use the identified EN/RESET button once on the isolated low-voltage bench. The banner appears almost immediately. SIM registration can take tens of seconds or several minutes. Cloud operations each have a timeout. Backoff begins at 1 second and grows to 60 seconds on repeated failures. This example illustrates one successful TEST run; your reset number, ID and timings will differ.

```text
LUMENGRID - STAGE 1
REMOTE RELAY CONTROL
Device ID: LG001
Operating Mode: TEST
[RELAY] Boot output DISABLED
[BOOT] Reset reason 1
[WDT] Gateway supervision started
[MODEM] Checking UART, SIM and registration
[MODEM] SIM ready
[NETWORK] Registered
[NETWORK] Packet data session open
[TLS] Certificate verified for identitytoolkit.googleapis.com
[FIREBASE] Device authentication and UID check passed
[TLS] Certificate verified for lumengrid-562ca-default-rtdb.asia-southeast1.firebasedatabase.app
[FIREBASE] Command monitoring started; session 00000001-a1b2c3d4-00000001
[SYSTEM] Waiting for website commands
```

A packet session means the modem has opened cellular data. Successful verified Firebase TLS/HTTP exchanges establish end-to-end reachability. Sign-in verifies the returned UID. Command monitoring begins after a permitted command-ID read and a server-confirmed heartbeat. In Firebase, health.lastSeen should advance about every 15 seconds at the defaults. Use this as your gate to Step 11.

## Part 11 · Prove the return acknowledgement

**Step 11 · Keep three views open.** Arrange the website, Firebase Data, and Arduino Serial Monitor side by side. Verify **Online · TEST · Disabled in TEST**. Untick the website-only checkbox. Click ON once. Record the command ID. After its acknowledgement, click OFF once and record the new ID.

| Observation | ON test | OFF test |
|---|---|---|
| Browser on click | Sending ON, then Waiting for device acknowledgement. | Sending OFF, then Waiting for device acknowledgement. |
| Firebase command | state ON, mode TEST, current session, ID A, sequence 1 on a fresh session, issuedAt and expiresAt in ms. | state OFF, ID B, same session, sequence 2 if there was no reconnection. |
| Actual device Serial Monitor | `[COMMAND] LG001 TEST RLY1 ON, ID …` then `[TEST MODE] Physical relay disabled` and `[COMMAND] TEST_RECEIVED; GPIO output DISABLED`. | The same sequence includes RLY1 OFF and ID B. |
| Firebase receipt | `acknowledgements/TEST/A`: requestedState ON, result TEST_RECEIVED, appliedState DISABLED. Serial confirms upload only after HTTP 204. | `acknowledgements/TEST/B`: requestedState OFF with its own sequence and timestamp. |
| Browser after receipt | ON command received by ESP32. Physical relay disabled. | OFF command received by ESP32. Physical relay disabled. |

Replace A and B with the actual 20-character IDs. A server-confirmed command proves the web write. A matching serial line proves the actual ESP32 read it. An acknowledgement at its exact leaf proves the return write. The matching card message proves the website read it. Keep both IDs and timestamps as your bench evidence. Never advance on a manually inserted acknowledgement.

## Part 12 · Verify RLY1 with an isolated low-voltage load

**Step 12 · Commission the physical output.** First obtain the Part 2 schematic, verified GPIO and polarity, driver bias and coil rating. Have the technician verify the relay contacts are dry and isolated from mains and the other power board, including any soldered links visible in the enclosure. If those guarantees are missing, keep communication TEST mode active.

1. With the assembly fully de-energized, use its schematic and the relay's exact part datasheet to identify the driver's inactive state, coil power and COM/NO/NC if fitted. A normally-open contact arrangement can keep the test load off when the coil is off. Electrically isolate the contact test circuit from all original mains wiring.
2. Have the technician use a separate, fused low-voltage battery/SELV indicator circuit across the verified dry switching contacts. A current-limited test lamp/indicator suitable for that supply provides a visible contact result. The relay coil is powered only by its specified board driver and verified low-voltage coil rail.
3. In the new Config.h enter the confirmed RELAY_PIN and RELAY_ACTIVE_LOW, set RELAY_TEST_MODE false, save, Verify and Upload on the approved programming arrangement. A compile-time rejection of a pin or polarity needs investigation. Do not substitute another guessed pin.
4. On this low-voltage-only bench, power-cycle, reset and enter the bootloader while observing the indicator. It must stay off throughout startup, upload and reset. The inactive latch is preloaded when application code starts. Before that, an external pull-up for an active-low input or pull-down for an active-high input, appropriate driver/enable circuitry and a suitable non-pulsing pin may be needed. A schematic review must account for any inverting stage, strapping pin, boot ROM activity, transistor bias and board-level flyback suppression. Verify the actual reset waveform/indicator on this board. If it energizes during boot, correct the hardware before a lamp test.
5. Wait for a new session and **LIVE · OFF** on the website. Click ON, wait for the matching LIVE/APPLIED and GPIO ON, then observe a possible click and the independent low-voltage contact indicator turning on. Repeat OFF. A verified coil indicator might follow the driver; its circuit is still unverified in the photos. Hearing a click is supplementary. The separate indicator establishes whether the contacts actually switch.
6. Keep this low-voltage test arrangement for the interruption and failure checks. If the relay works in reverse, disable the setup, recheck the drive truth table and whether the test uses NO or NC. If operating causes resets, inspect the supply dip and flyback/ground layout before trying again.

## Part 13 · Verify independent operation

**Step 13 · Remove the laptop.** After a successful upload and safe low-voltage relay test, turn the bench supply off, remove USB-C completely and leave the load on the isolated indicator. Use the board manufacturer's approved independent low-voltage supply arrangement if available. Operate the unit from that supply. On your phone open the hosted HTTPS test page and sign in. A new session with a new boot prefix, LIVE mode, fresh lastSeen and initial OFF proves the flashed application booted by itself. Verify ON and OFF with new command IDs. No IDE, Serial Monitor or reset button should be needed.

Disconnecting USB also disconnects the serial log. The browser's new boot prefix, advancing heartbeat and matching acknowledgements give evidence of continued operation. An unchanged boot prefix with a new final session group normally indicates a database reconnect. If the only independent supply is the enclosure's mains supply, defer this standalone run until Part 14's electrician verification. A lit PCB power LED alone is insufficient.

## Part 14 · Electrician handoff for the final bulb

**Step 14 · Provide the following brief to a qualified electrician.** The final application is a single 230 V AC, 50 Hz LED bulb under remote control. All mains installation, isolation, proving dead and inspection belong to the electrician. The proposed functional arrangement is shown below. It is not a board pinout. Keep the laptop disconnected from a mains-powered installation.

![Conceptual supply, relay-contact isolation and lamp protection](power.svg)

| Give the electrician | Ask them to verify and record |
|---|---|
| Board revision, both-side schematic, supply and relay part numbers, project supply rating and exact LED driver model | Identify incoming phase, neutral and protective earth; identify each actual terminal and any PCB/soldered links. Wire colors alone are insufficient. |
| Manufacturer supply information and both USB/board power drawings | Suitability for 230 V/50 Hz, mains-to-SELV isolation, creepage/clearance, earthing or double insulation as applicable, and separation from signal leads. |
| Lamp running current, driver inrush peak/duration and switching frequency | Relay's certified AC contact voltage, continuous load and specific LED/capacitive inrush capacity. If suitability is unproven or exceeded, specify a suitably rated contactor/lighting interface including compatibility of its control coil and driver. |
| Planned fail-off operation | Verified NO path if appropriate, rated contact arrangement, OFF on boot/reset, physical isolation switch for maintenance and protection against unintended remote energization. |
| Installation site and enclosure | Correct cable rating, strain relief, terminal covers, enclosure/IP suitability, insulation, protective bonding, overcurrent protection and applicable residual-current protection. Supply the completed test/inspection record and operating instructions. |

**Terms used in the drawing.** Phase (line) is the energized supply conductor. Neutral is the normal current return. Protective earth bonds exposed conductive parts where required and is never used for load return or switched as a control. A fuse or MCB interrupts specified overcurrents; residual-current protection serves a different purpose where applicable. An isolated power supply provides the approved low-voltage control rail. The ESP32 drives a transistor/driver, which supplies the relay **coil**. **COM** is the common contact. **NO** is open to COM when the coil is de-energized. **NC**, if present, is closed to COM when de-energized. Contact labels and board routing require positive identification.

After handover, check the enclosure is closed, external controls/isolator are labeled, wiring entries are secured, USB is disconnected, and the electrician has cleared the installation for use. Verify behavior externally from the normal operating position. Do not open the energized enclosure, probe terminals or perform live rewiring. Use the electrician's isolation procedure if a lamp remains on unexpectedly. Consult the applicable Indian CEA safety regulations and the equipment manufacturer's installation requirements.

## Part 15 · Complete the website-to-bulb test

**Step 15 · Observe one full physical cycle.** With electrician clearance and the enclosure closed, use the approved external power arrangement. Wait for automatic registration. On your phone open the website, sign in, leave website-only test unticked and confirm Online, LIVE, a fresh session and initial OFF. Click ON once. Watch Sending → Waiting → matching GPIO ON acknowledgement. Separately observe the actual bulb. Write that observation beside the ID. Click OFF only after the result settles. Check the new matching GPIO OFF acknowledgement and observe that the bulb goes dark. Repeat several cycles with the interval approved for the lamp/relay. Record the response delays. Stage 1 passes the physical objective only when the two independent observations agree for both directions.

**Step 16 · Exercise failure and recovery on the isolated low-voltage load.**

| Condition and safe bench action | Expected observation |
|---|---|
| Suspend the test SIM's data using carrier controls, or use an approved low-signal test arrangement while keeping the board powered. Leave the antenna in place. | GPIO holds the last state, without chatter. After three missed heartbeat intervals the browser shows Offline. A brief interruption can remain undetected within the heartbeat window. |
| Restore service. Temporarily disable and restore the device's relay grant in an emulator or isolated test project to model Firebase failure. | Bounded retry and a new connection session. A denied request is an error. With permission and connectivity restored, a fresh click succeeds. |
| Disconnect the laptop browser's internet, then refresh the page. | Website disconnected. Normal actuation disabled. Reconnect/sign in to reconstruct the last command/receipt; refresh creates no command. |
| Press ON repeatedly, or click from two assigned browsers while a command is pending. | Buttons disable. Server accepts only the correct next sequence; competing writes are denied while an unexpired command is outstanding. |
| Check duplicate, expired and wrong-mode/session commands using the supplied demo emulator cases and the bench. | Re-reading the last command causes no extra output change. Invalid writes are denied. A command expiring before actuation can yield EXPIRED. A previous TEST command never actuates LIVE. |
| Disable only acknowledgement writes in a **disposable test database** after a valid command. Restore them and compare the ID. | Output changes at most once. RTC/NVS or in-memory pending receipt retries under its original ID. Browser may time out, then show the matching late evidence. |
| On the low-voltage bench, reset the ESP32 or power-cycle it with the last stored command ON. Restore the supply. | Initial OFF, fresh boot/session, no replay. A new current-session ON/OFF pair works. On abrupt interruption the old receipt may report INTERRUPTED/UNKNOWN. |
| Test a long offline interval, then try normal website buttons. | Normal controls disabled after heartbeat timeout. Website-only test can still prove cloud connectivity. An undetected short outage may accept a current-session command within its deadline. Expired or old-session commands cannot operate on recovery. |

If the browser closes or a new command supersedes one whose acknowledgement arrives late, inspect the old ID's acknowledgement leaf in the console. Loss of a heartbeat is a communications observation. It cannot establish the physical lamp state.

## Part 16 · Troubleshooting

| Problem | Possible reason | What to check | How to correct it | Expected result |
|---|---|---|---|---|
| 1. Verify fails | Wrong board core or missing file | First red error, selected core and sketch tabs | Install esp32 3.3.12 and reopen the matching .ino with all eight companion files | Compiler prints flash and RAM usage |
| 2. No COM port | Cable, port or USB bridge driver | Device Manager before/after connection | Use a known data cable, working port and driver for the fitted CP2102 bridge | One serial port appears |
| 3. Upload fails | Busy port, boot mode or wrong chip | Chip name, port and Connecting message | Select classic ESP32, close other serial programs, try 115200 and documented BOOT procedure | Flash write and verification complete |
| 4. Serial Monitor blank | Wrong port, baud or missed banner | USB data cable, COM, 115200 | Open monitor then reset once using confirmed EN on the isolated bench | LG001 banner appears |
| 5. ESP32 keeps restarting | Supply dip, watchdog or application fault | BOOT reason, WDT previous stage, timing of reset | Verify power stability; inspect last failing stage and rules before changing hardware | Uptime and boot prefix stay stable |
| 6. SIM not ready | SIM absent, PIN locked or poor contact | Power off and check orientation, account and PIN policy | Seat correctly and use a data-enabled SIM configured for unattended operation | SIM ready |
| 7. No modem AT response | Modem rail or PWRKEY absent, incorrect UART | USB power path, fitted regulator, maker power sequence and RX16/TX17 | Use verified low-voltage power and documented modem enable; match original baud | AT works and SIM can be queried |
| 8. No 4G registration | Poor coverage, SIM plan or LTE antenna | Correct LTE connector, location, active carrier service | Fit the correct antenna with power off; test known service and allow registration time | NETWORK Registered |
| 9. Packet data fails | Incorrect APN, exhausted data or carrier issue | Airtel APN, subscription, CGATT/NETOPEN stage | Use original working APN, restore SIM data and let it retry | Packet data session opens |
| 10. TLS fails | Incorrect UTC, hostname, CA trust or poor radio | NTP time, regional host and certificate flags | Correct network time, host and official CA chain; keep peer and hostname verification active | Verified TLS for both hosts |
| 11. Auth fails | Wrong device account, key, provider or UID | Auth users, Email/Password provider, project and local config | Use project-matched device settings, check disabled account and expected UID | Device authentication and UID check passed |
| 12. HTTP 401 or 403 | Expired token, disabled registry, missing grant or field validation | Printed path, device UID, registry, operator UID and affected record | 401 clears the token for sign-in; repair the specific role/rule or invalid payload. 403 retains the token with backoff | Command read, health and receipt writes succeed |
| 13. Website button does not write | Web settings, sign-in, access, offline or disabled control | Page message, browser network, checkbox and target database | Use an assigned operator and WEB_ONLY to isolate the write; fix URL/rules or wait for a heartbeat | Exact intended path gets a numeric server timestamp |
| 14. Firebase changes, device silent | Only websiteTest changed, wrong device/session or original CT sketch running | Banner, base path, mode and latest health | Upload the separate relay TEST sketch; clear website-only checkbox and send a fresh command | Serial prints matching ID |
| 15. Received but no receipt | Ack rules denied or LTE lost | Receipt path, HTTP status and current user role | Restore device-only grant/network; leave pending journal intact | Same ID receives one logical receipt |
| 16. Website misses acknowledgement | Wrong listener or stale cached state | Case, mode, ID, session, sequence and read permissions | Listen to the exact receipt leaf, allow assigned operator read and refresh | Matching response and time appear |
| 17. No relay click | TEST mode, missing coil rail or unverified driver | LIVE mode, GPIO readback, verified coil rating and power | Commission the driver/rail on the isolated bench; use confirmed GPIO | Contact indicator changes |
| 18. Relay action reversed | Inverted drive or use of NC | Truth table and verified COM/NO/NC | Correct the verified polarity or have technician correct the low-voltage contact selection | ON activates and OFF releases |
| 19. Indicator glows but no click | Indicator circuit or coil power differs | Relay datasheet, coil rail and driver current on isolated bench | Repair the verified driver or coil supply; identify the indicator circuit | Independent contact test passes |
| 20. Click but bulb stays dark | Contacts, downstream supply or lamp fault | Separate GPIO acknowledgement from contact test and lamp observation | Use low-voltage contact test first; electrician isolates and checks the installed circuit | Contact and lamp tests agree |
| 21. Bulb stays on after OFF | Welded contacts, NC path or parallel feed | Observe externally; use approved isolation, involve electrician | Have electrician assess contacts, inrush ratings and wiring while isolated | Bulb turns off on a fresh OFF command |
| 22. Reset when relay activates | Supply dip, ground disturbance or inadequate suppression | Reset reason and low-voltage coil/logic supply waveforms | Technician corrects supply capacity, grounding or documented flyback path | Switching does not change boot prefix |
| 23. Repeated switching | Repeated user commands, resets or unstable driver | Command IDs, session/boot prefixes, supply and contacts | Remove repeat/toggle logic; correct reset or driver fault on the bench | One accepted state command causes at most one intended change |
| 24. Works on USB only | Independent supply or startup sequence inadequate | New boot prefix and lastSeen without USB, approved rail/PWRKEY | Repair independent supply or verified power-up sequence | Standalone heartbeat and fresh acknowledgements |
| 25. Falsely online | Using a permanent flag or cached browser data | LastSeen age, heartbeatMs and browser connection | Use server-adjusted clock and three heartbeat intervals; indicate browser disconnection | Offline after threshold |
| 26. Relay pulses at boot | Floating input, ROM/strap behavior or driver default | Observe isolated indicator or driver waveform across reset/upload | Add verified inactive bias or hardware inhibit, or redesign the documented signal path | No pulse over power cycles, resets or flashing |
| 27. Old ON operates after boot | Wrong firmware or client reused stale command | Mode, session, boot prefix, ID and sequence | Use the matching Stage 1 pair and rule gate; re-run reboot with a stored ON on the bench | Output stays OFF until a fresh click |
| 28. High latency | LTE signal, TLS reconnect, polling or repeated retry | Compare issuedAt and acknowledgedAt across ten commands and watch session changes | Improve link and supply, restore keep-alive, select a poll interval within limits | Measured round-trip improves |
| 29. Excess mobile data | Aggressive polling or repeated handshakes | SIM usage, poll setting and repeated TLS logs | Increase poll interval, fix reconnect cause and keep token/session caching | Lower measured carrier data use |
| 30. Receipt looks stale | Earlier ID, session or delayed upload | Match all five fields, compare processedAt and acknowledgedAt | Display only the selected matching receipt; read current health for last GPIO | Earlier receipt cannot change current display |
| 31. DNS/TCP open fails | Host typo, blocked DNS or cellular route | DB_HOST against Data tab, APN and data service | Use the regional hostname, restore DNS/data and allow bounded reconnect | Verified TLS opens |
| 32. Invalid JSON or timeout | Incomplete HTTP response, permissions or bad record | Failed operation/path and rules; inspect record in Console | Restore connectivity/schema; send a fresh valid command after reconnection | Response parses and the session stays online |
| 33. NVS failure or interrupted receipt | Storage fault, corrupted record or power loss around actuation | NVS log, reset reason and receipt result | Keep outputs isolated, preserve flash and original calibration; inspect journal on the bench. Recommission after recovery | No stale replay; a fresh command is required |

## Part 17 · Final acceptance record

Record the observed value or command ID and mark PASS or FAIL only after carrying out the test. Print the table or fill its Markdown copy. Board revision __________   Date __________   Operator __________.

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

## Part 18 · Downloads, verification and project boundaries

The full ZIP contains the Arduino sketch, Website, Firebase rules and setup, source viewer, original-format documentation, diagrams and this guide. The separate website ZIP contains the runnable website, its integration guide and administrator files needed for a new site. All device credential values are blank in the delivered firmware. Enter them locally using your original working configuration.

Local verification covers source structure, TEST mode, both LIVE polarities using test doubles, stale-session and expired-command rejection, duplicate protection, failed acknowledgement retry and configuration guardrails. The shipped website JavaScript also ran with a local DOM and Firebase test doubles covering ON/OFF writes, conditional controls, receipt matching, timeouts, denial, refresh, offline state and sign-out. The exact ESP32 target toolchain, a live Firebase project session and your PCB were unavailable for this build. The local role checks evaluate rule expressions outside Firebase; the included official emulator checks must also be run against the candidate policy. Hardware TLS, boot/power behavior, cellular data volume/latency, GPIO polarity, actual contacts and the lamp need the physical tests in Parts 9–17.

For later Stage 2 integration, keep the CT task and calibration profile ownership separate from the modem worker and publish measured lamp feedback as a different field. This stage implements a single output and reports GPIO evidence only.

**Technical references**

- [Espressif Arduino ESP32 3.3.12 release and underlying IDF version](https://github.com/espressif/arduino-esp32/releases/tag/3.3.12) · [Arduino boards installation](https://docs.espressif.com/projects/arduino-esp32/en/latest/installing.html) · [esptool read-flash](https://docs.espressif.com/projects/esptool/en/latest/esp32/esptool/basic-commands.html).
- [Espressif ESP32 hardware schematic guidance](https://docs.espressif.com/projects/esp-hardware-design-guidelines/en/latest/esp32/schematic-checklist.html) · [ESP-IDF watchdog API](https://docs.espressif.com/projects/esp-idf/en/v5.5.5/esp32/api-reference/system/wdts.html).
- [SIMCom A7672X/A7670X Series Hardware Design V1.03, supply section 3.1](https://datasheet.lcsc.com/lcsc/2410301132_SIMCom-Wireless-Solutions-A7670C-LNNV_C21264492.pdf). Verify the exact fitted module revision and board schematic before powering.
- [Firebase REST authentication](https://firebase.google.com/docs/reference/rest/auth) · [REST writes](https://firebase.google.com/docs/database/rest/save-data) · [REST reads](https://firebase.google.com/docs/database/rest/retrieve-data) · [server time and connection state](https://firebase.google.com/docs/database/web/offline-capabilities).
- [Firebase role/validation conditions](https://firebase.google.com/docs/database/security/rules-conditions) · [cascading grants](https://firebase.google.com/docs/database/security/core-syntax) · [emulator setup](https://firebase.google.com/docs/rules/emulator-setup) · [Hosting targets](https://firebase.google.com/docs/hosting/multisites).
- [India Central Electricity Authority electrical safety regulations](https://www.cea.nic.in/regulations-subcategory/319e134b-14e8-4629-9ef8-ff1c5c4e86bd?lang=en) · [HSE safe isolation and proving dead, HSG85](https://www.hse.gov.uk/pubns/priced/hsg85.pdf) · [Schneider Electric LED Lighting Technical Guide](https://download.se.com/files?p_Doc_Ref=CA909008EN) · [Omron relay technical guide](https://components.omron.com/us-en/system/files/2026-05/ds_related_pdf/K337-E1.pdf).
