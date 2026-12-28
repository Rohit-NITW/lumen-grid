# Stage 2 firmware verification

## Current hardware-identification release, 28 December 2026

The final image uses one fixed device/relay/CT descriptor. Commands, raw ADC, acknowledgements, capture settings and program receipts derive their paths and payload identifiers from LG001/RLY1/CT1. Arduino CLI 1.4.1 compiled both final sketches for esp32:esp32:esp32 with Espressif Arduino Core 3.3.12.

| Build | Flash bytes | Global RAM bytes | Relay configuration |
|---|---:|---:|---|
| Shipped config, no credentials | 331,692 | 23,724 | Inhibited, unassigned pin/polarity, bench verification disabled |
| Compile-only fixture with nonfunctional test credentials to retain the modem code | 533,170 | 26,600 | Same inhibition |

Host tests passed for 400 original ADC values and late-window rejection, repeated boot and command receipt without any relay GPIO API, explicit invalid-state refusal, durable FIFO recovery, duplicate/acknowledgement handling and program-window logic. Both the host compiler and a separate Core 3.3.12 build with LUMENGRID_PHYSICAL=1 rejected enabling physical drive. Their three assertions identified missing bench approval, unknown trigger polarity and unknown relay GPIO. These are compiler and host results. Physical load operation, startup signal levels, calibrated 30 W accuracy and cellular recovery still require the supervised [hardware acceptance procedure](../Documentation/HARDWARE_ACCEPTANCE.md).

## Earlier platform release run

The combined schedule receiver and capture-settings build passed on ESP32-WROOM-32 with Arduino Core 3.3.12. The shipped empty-credential configuration used 331,744 bytes of flash and 23,724 bytes of global RAM. A compile-only fixture with dummy credentials and exactly the same inhibited relay configuration used 532,442 bytes of flash and 26,600 bytes of global RAM. Both builds retained the confirmed GPIO32 CT input.

The durable FIFO test, missing-pin and polarity build guards, inhibited-boot and TEST command tests, and 400-sample acquisition test passed again against this revision. The new offline window test covered schedule integrity, terminal expiry, missing restart time, override priority, maintenance suppression and non-replay. Physical switching and field operation require hardware verification. See [Automation and offline testing](../../docs/AUTOMATION.md).

## Prior firmware milestone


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
