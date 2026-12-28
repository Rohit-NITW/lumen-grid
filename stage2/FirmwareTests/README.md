# Firmware validation

## Repeat the checks

Use Arduino CLI with Espressif's board index installed. Install the exact platform version and compile the classic WROOM-32 target from the project root.

```sh
arduino-cli core install esp32:esp32@3.3.12 --additional-urls https://espressif.github.io/arduino-esp32/package_esp32_index.json
arduino-cli compile --fqbn esp32:esp32:esp32 LumenGrid_Relay_Stage1
c++ -std=c++17 -Wall -Wextra -Werror FirmwareTests/queue.cpp -o /tmp/lg-fifo-test
/tmp/lg-fifo-test "$(mktemp -d)/queue"
sh FirmwareTests/check-inhibited.sh
```

The host test executes the firmware's actual file queue against a temporary filesystem. It exercises committed and interrupted writes, queue reconstruction, acknowledgement loss, duplicate append, stale acknowledgement, restart ordering, overflow and record corruption. Real flash endurance, abrupt power loss on LittleFS, modem timing, TLS negotiation, RTC accuracy and ADC behavior require device tests.

## Deployment settings

This release monitors the confirmed LG001 conditioned CT output on GPIO32 (ADC1_CH4) of the ESP32-WROOM-32. Config.h selects LUMENGRID_PHYSICAL=0, LUMENGRID_RELAY_BENCH_VERIFIED=0, RELAY_PIN=-1 and RELAY_ACTIVE_LOW=-1. Keep these released defaults during CT-only testing. No relay GPIO is configured or driven at boot, on reconnect or when a command arrives. The Stage 1 gateway protocol calls this relay mode TEST. Its acknowledgement TEST_RECEIVED means the gateway parsed the request. Every raw frame still comes from the real ADC and reports output DISABLED independently of the lamp's observed state.

With the supplied empty Firebase credentials, startup supervises local capture and retains completed frames in the bounded queue. Enter the assigned LG001 device credentials in a private Config.h to enable the modem worker and authenticated uploads. The modem remains the A7670C with ESP32 UART RX GPIO16, TX GPIO17, and Airtel APN. A later LIVE configuration requires independently established relay wiring, polarity and safe operation.


## Queue and clock behavior

The firmware records 400 original 12-bit samples over 200 ms, approximately once every 30 seconds. It writes a checksum-protected file for each completed window before transmitting it. Interrupted temporary writes are ignored on restart. It uses LittleFS on the spiffs partition. On a blank partition it initializes the filesystem. A populated incompatible partition stops acquisition and relay service at startup. Back up flash and NVS before changing partitions.

128 unacknowledged records provide about 64 minutes of buffering at this cadence. After capacity or storage exhaustion, acquisition continues and drops new windows, preserving the pending records. Jitter above 100 µs or a relay output change during acquisition invalidates that window. A damaged head record is retained and reported for service. A confirmed application-level database receipt frees a record. The gateway retries the same immutable payload and batch ID following a radio outage, lost response or reboot. The receipt queue for relay commands retains its separate NVS journal.

A frame captured before the first valid clock has timestamp zero, timeKnown false, capture uptime and a persistent boot identifier. Such a frame can be delivered for diagnostics. The receiver must exclude unknown-time frames from calibration and time-based energy calculations. No upload timestamp substitutes for capture time.

## Physical acceptance

With relay drive inhibited, verify that powering up, power cycling, disconnecting the modem and issuing TEST-only ON/OFF requests cause no switching. After connecting to the backend, confirm an advancing waveform acquisition timestamp and physical ADC variation. A qualified technician can establish externally switched OFF and ON conditions on the supervised bench. Confirm reference current using an independently rated instrument. Capture three observed OFF/ON cycles following the website procedure. A simulated relay acknowledgement is never evidence that the lamp changed state.

Interrupt cellular service for several windows. Restore service and compare persistent batch IDs and original timestamps across a power cycle. Confirm one server history record per ID before and after acknowledgement loss. Test queue exhaustion with an isolated test device. Record instrument values, time, waveform quality and response for each bench case. Keep relay output inhibited pending a separate relay hardware commissioning procedure.
