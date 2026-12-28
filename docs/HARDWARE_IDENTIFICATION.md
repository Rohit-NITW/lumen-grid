# LG001 hardware identification and commissioning status

**Disposition — CT-only operation, relay inhibited.** The owner identified the board as **4G IoT Gateway V2.0, Made in India** and reported an **ESP32-WROOM-32UE**, **SIMCom A7670C**, an **Omron G2RL-14, 5 V DC** relay marked **12 A / 250 V AC1**, and visible **EL817/PC817-type** markings. The relay control net, its active level and its reset behavior remain open. No GPIO was probed or driven during this investigation.

## Evidence

| Item | What the evidence establishes | What remains open |
|---|---|---|
| Gateway PCB | The revision and origin are owner-transcribed markings. The Stage 1 guide also describes a board marked “4G IOT Gateway V2.0”. | Original manufacturer/SKU and a matching schematic or netlist. The exact board revision could not be matched to a published manufacturer drawing. |
| ESP32 module | The UE is the external-antenna module in Espressif’s classic ESP32-WROOM-32E/32UE family. | The module datasheet describes its pads. Only the carrier-board design identifies the outgoing relay-control net. [Espressif module datasheet](https://documentation.espressif.com/esp32-wroom-32e_esp32-wroom-32ue_datasheet_en.pdf) |
| Cellular module | SIMCom documents the A7670 series as an LTE Cat 1 modem family. Existing LG001 code uses the Airtel APN, ESP32 RX16/TX17 and verified TLS. The Stage 1 guide mentions A7670C-LNNV. | Integrated Stage 2 reconnection and TLS must be witnessed on this modem in the field. [SIMCom A7670 series](https://cn.simcom.com/product/A7670X.html) |
| Populated relay | The owner reports G2RL-14 / 5 V DC and 12 A / 250 V AC1. Omron’s G2RL ordering table includes a 5 V coil option and identifies the contact form of the relay part. | Board terminals, populated drive circuit, supply, LED driver inrush and actual permissible load. Coil voltage, contact rating and ESP32 logic voltage refer to different parts of the circuit. [Omron G2RL datasheet](https://components.omron.com/us-en/datasheet_pdf/J117-E1.pdf) [Omron relay application precautions](https://components.omron.com/eu-en/ds_related_pdf/K337-E1.pdf) |
| Optocoupler markings | The EL817 and PC817 families use an LED and a phototransistor. | Exact installed part, device designator, which channel it serves, driver inversion and reset bias. Nearby input circuitry can use the same component family. [Everlight EL817](https://www.everlight.com/wp-content/plugins/ItemRelationship/product_files/pdf/EL817-G.pdf) [Sharp PC817](https://global.sharp/products/device/lineup/data/pdf/datasheet/PC817XxNSZ1B_e.pdf) |
| CT | Existing LG001 records identify GPIO32 / ADC1_CH4 as the previously working conditioned CT input. | CT model, burden/conditioning, safe ADC range, in-situ noise and error against a reference instrument at 30 W. |

A Graylogix catalogue entry uses similar ESP32/A7670C terminology and labels its SKU **V3**. Identical component families can occur on different boards. This entry provides no verified V2.0 relay mapping for LG001. [Graylogix V3 catalogue entry](https://www.graylogix.in/product/esp32-4g-industrial-iot-gateway-with-rs485-relays)

## Local material inspected

The original `LumenGrid_Relay_Stage1.zip` contains a relay driver and an explicit configuration of `RELAY_PIN=-1` and `RELAY_ACTIVE_LOW=-1`. The Wi-Fi check, two FullStack packages, two gateway share packages and the Stage 1 website archive contained no verified relay pin assignment. The standalone Stage 1 hardware guide refers to earlier photographs. Its two embedded illustrations are system and power-block diagrams. The website guide contains no board photograph. No original PCB photograph with a supplied filename was available to inspect. The current component markings above are therefore owner-reported.

## Evidence needed for a future hardware release

1. Obtain the manufacturer's revision-matched relay-control schematic, official pin map or original board design files. Confirm the board revision and RLY1 component designator. If available, supply clear board-face and solder-side pictures taken while safely de-energized and disconnected by the responsible technician.
2. Have the technician document the entire **RLY1 control path**, including the actual controller output or expander interface, the optocoupler/driver reference designators, static active level at that interface and inactive bias. The shipped driver supports a direct GPIO; an I/O expander requires its own validated driver.
3. Record independently observed contact behavior during cold power-up, reset, watchdog restart, LTE reconnect and communication failure using the isolated, approved low-voltage acceptance setup. The responsible installer must identify actual external terminals and verify the intended LED load/inrush suitability.
4. Record the installed CT transfer details, reference instrument, measured true-RMS current, six accepted captures and error at the intended operating point. A component marking or an earlier 0.13 A example cannot establish the actual reference current.
5. File the signed observations in the single-channel commissioning sheet. Stage commissioning starts with supervised manual operation. Automatic calibration and stored program operation each require separate approval. [Single-channel acceptance sheet](../stage2/Documentation/HARDWARE_ACCEPTANCE.md)

## Enforcement in the supplied software

- Firmware is built with `LUMENGRID_PHYSICAL=0`, `LUMENGRID_RELAY_BENCH_VERIFIED=0`, unknown pin and polarity, and the schedule actuation flag off. TEST application paths return an inhibited output and have no relay GPIO write instructions. GPIO32 acquisition is independent.
- In the deployment, `STAGE2_LIVE_COMMISSIONED=false` and all physical channel lists are empty. A future release must have the global approval and the exact authorized device/relay/CT triplet. Automatic calibration additionally requires its own exact triplet. The schedule writer additionally requires the approved device/relay pair, an exact private enrollment and a fresh matching LIVE-mode heartbeat. Review, demo and emulator environments cannot enable physical permission.
- The current Firebase rule accepts a LIVE relay command only with the existing operator, mode, expiry, session and sequence checks, a server-issued scoped identity and an Administrator-maintained `relayCommissioning/{device}/{relay}` record. The record must match the CT ID and have an affirmative manual approval. The server verifies the independent `automatic` approval per automatic command. The schedule service checks the independent `schedule` approval. The package contains no enabled enrollment. The ordinary browser and gateway identities cannot grant themselves these privileges.
- Commissioning settings govern future commands. Previously stored schedules can remain on a controller during disconnection. Document actual contact position and use the site's physical isolation procedure before maintenance or decommissioning.
