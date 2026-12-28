# Stage 2 firmware verification

The source was compiled for esp32:esp32:esp32 with ESP32 Arduino Core 3.3.12, the matching ESP32 SDK libraries and Xtensa GCC package 2601. The core, SDK and compiler archives were verified against their SHA-256 digests in the Espressif package index. The Arduino installation in the user's normal Boards Manager was kept intact.

| Test | Result |
|---|---|
| Released GPIO32 image, relay inhibited, Firebase credentials empty | Compiled and linked. 329548 bytes of flash and 22684 bytes of static RAM. Supervised local acquisition can run before credential entry. |
| GPIO32 image, same inhibited relay settings with compile-only credential placeholders | Compiled and linked. 525030 bytes of flash and 25488 bytes of static RAM. Includes modem authentication and telemetry code. |
| CT-only host capture and relay guard | Passed. Requested 400 ADC values on pin 32 and preserved the injected samples exactly. Timing-overrun fixture was rejected. Three simulated starts and ON/OFF requests issued zero relay GPIO operations. |
| Negative LIVE build guard | Passed. Enabling physical relay mode with unknown pin and polarity correctly failed both static checks. |
| Filesystem FIFO host test with C++17 warnings-as-errors | Passed. Covered retain-on-disconnect, matching application acknowledgement, retry identity, truncated temporary record, simulated reopen, bounded storage, FIFO drain and corrupt-record refusal. |
| Actual board power loss, physical ADC response, A7670C service and watchdog resets | Awaiting hardware verification. |

Each CT-only build used CT_ADC_PIN=32, RELAY_PIN=-1, RELAY_ACTIVE_LOW=-1 and LUMENGRID_PHYSICAL=0. No relay pin or polarity was assigned. No image was flashed. The host test uses an injected ADC source and compiles against a GPIO header providing no relay functions. Actual sensed-current accuracy requires measurements on LG001.

Toolchain used for both configurations: Arduino CLI 1.4.1 (e39419312), target esp32:esp32:esp32, classic dual-core ESP32, and xtensa-esp-elf-g++ 14.2.0 (Espressif crosstool-NG esp-14.2.0_20260121). Default partition table included two application slots and a 0x160000-byte spiffs partition. The source package contains no filled-in credentials and no flashable physical fixture.

Original archive comparison: Cellular.cpp, Cellular.h, TrustRoots.h and RelayControl.h were byte-for-byte identical. Per-frame ACK lookup and upload use separate scheduler turns. Heartbeats and committed command receipts retain priority. A telemetry-only HTTP error backs off up to 60 seconds without discarding the queue or forcing a relay reconnect. Connection loss uses the existing network recovery path.
