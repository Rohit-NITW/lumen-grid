#pragma once
#include <stdint.h>
#ifdef ARDUINO_ARCH_ESP32
#include <sdkconfig.h>
#if !defined(CONFIG_IDF_TARGET_ESP32)
#error "Select ESP32 Dev Module for this classic ESP32-WROOM-32 gateway."
#endif
#endif

// LG001 CT-only release. LUMENGRID_PHYSICAL controls relay drive only.
// Owner reports ESP32-WROOM-32UE on the 4G IoT Gateway V2.0 carrier. ESP32 UART2 RX16/TX17 -> A7670C.
// Legacy specification reserves GPIO4 for possible modem control; its PCB wiring is unverified.
// The relay GPIO and polarity are pending physical verification.
#ifndef LUMENGRID_PHYSICAL
#define LUMENGRID_PHYSICAL 0
#endif
#ifndef LUMENGRID_RELAY_BENCH_VERIFIED
#define LUMENGRID_RELAY_BENCH_VERIFIED 0
#endif
static_assert(LUMENGRID_PHYSICAL == 0 || LUMENGRID_PHYSICAL == 1, "Choose CT-only or verified physical mode");
static_assert(!LUMENGRID_PHYSICAL || LUMENGRID_RELAY_BENCH_VERIFIED == 1, "LIVE needs a verified direct relay GPIO, polarity, inactive bias and bench approval");
#define RELAY_TEST_MODE (!LUMENGRID_PHYSICAL)
constexpr int CT_ADC_PIN = 32; // LG001 conditioned CT output, ADC1_CH4.
constexpr int RELAY_PIN = -1;        // Keep -1 until the board net is traced.
constexpr int RELAY_ACTIVE_LOW = -1; // Unknown=-1, active HIGH=0, active LOW=1.

// The single channel selected for this firmware image and its Firebase identity.
constexpr char DEVICE_ID[] = "LG001";
constexpr char RELAY_ID[] = "RLY1";
constexpr char CT_ID[] = "CT1";
constexpr bool sameChannelId(const char* a, const char* b) {
  return *a == *b && (*a == '\0' || sameChannelId(a+1,b+1));
}
static_assert(sameChannelId(DEVICE_ID,"LG001") && sameChannelId(RELAY_ID,"RLY1") &&
              sameChannelId(CT_ID,"CT1"), "This single-channel image is assigned to LG001/RLY1/CT1");
constexpr char DB_HOST[] = "lumengrid-562ca-default-rtdb.asia-southeast1.firebasedatabase.app";
constexpr char EMAIL[] = "";        // LG001 device account, entered locally.
constexpr char PASSWORD[] = "";
constexpr char EXPECTED_UID[] = ""; // Compare Authentication UID and gatewayRegistry/LG001/writerUid.
constexpr char API_KEY[] = "";
constexpr char APN[] = "airtelgprs.com";

constexpr int MODEM_RX = 16; // ESP32 RX, connected to modem TX.
constexpr int MODEM_TX = 17; // ESP32 TX, connected to modem RX.
constexpr uint32_t MODEM_BAUD = 115200;
constexpr uint32_t COMMAND_POLL_INTERVAL = 1800; // milliseconds, start to start
constexpr uint32_t HEARTBEAT_INTERVAL = 15000;
constexpr uint32_t COMMAND_TIMEOUT = 20000;

static_assert(COMMAND_POLL_INTERVAL >= 500 && COMMAND_POLL_INTERVAL <= 10000, "Poll range: 500..10000 ms");
static_assert(HEARTBEAT_INTERVAL >= 5000 && HEARTBEAT_INTERVAL <= 60000, "Heartbeat range: 5000..60000 ms");
static_assert(COMMAND_TIMEOUT >= 8000 && COMMAND_TIMEOUT <= 60000 && COMMAND_TIMEOUT > COMMAND_POLL_INTERVAL, "Check command TTL and polling interval");
static_assert(RELAY_TEST_MODE || (RELAY_ACTIVE_LOW == 0 || RELAY_ACTIVE_LOW == 1), "LIVE requires verified trigger polarity");
static_assert(RELAY_TEST_MODE || ((RELAY_PIN >= 0 && RELAY_PIN <= 19) || (RELAY_PIN >= 21 && RELAY_PIN <= 23) || (RELAY_PIN >= 25 && RELAY_PIN <= 27) || RELAY_PIN == 33), "LIVE needs a valid WROOM-32 output. GPIO32 is reserved for CT.");
static_assert(RELAY_TEST_MODE || (RELAY_PIN != 4 && RELAY_PIN != MODEM_RX && RELAY_PIN != MODEM_TX && RELAY_PIN != 1 && RELAY_PIN != 3 && !(RELAY_PIN >= 6 && RELAY_PIN <= 11)), "Relay pin conflicts with modem, programming UART or flash");

static_assert(CT_ADC_PIN==-1 || ((CT_ADC_PIN>=32 && CT_ADC_PIN<=39) && CT_ADC_PIN!=RELAY_PIN),"Select a verified, distinct ADC1 pin");
static_assert(!LUMENGRID_PHYSICAL || CT_ADC_PIN>=0,"Physical Stage 2 requires a verified CT input");
