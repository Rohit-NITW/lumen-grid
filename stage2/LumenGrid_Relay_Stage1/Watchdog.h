#pragma once
#include <Arduino.h>
#include <esp_attr.h>
#include <esp_system.h>
#include <esp_task_wdt.h>
#include <esp_timer.h>

// The LG001 deadline supervisor adapted to the single active Stage 1 worker.
// A healthy failed attempt is progress. The timer never feeds a stalled worker.
namespace wd {
constexpr uint32_t magic = 0x4c475231;
struct Trace { uint32_t signature, stage, expired; };
RTC_NOINIT_ATTR static volatile Trace trace;
enum Phase { Startup, Network, Time, TLS, Authentication, Database, Relay, Idle };
static const char *const names[] = {"startup","cellular","clock","TLS","sign-in","database","relay","idle/retry"};
static portMUX_TYPE lock = portMUX_INITIALIZER_UNLOCKED;
static int64_t deadline = 0, sampleDeadline = 0;
inline void sampleProgress() {
  portENTER_CRITICAL(&lock);
  const int64_t now=esp_timer_get_time();
  if(sampleDeadline && now>=sampleDeadline)trace.expired=1;
  sampleDeadline=now+60000000LL;
  portEXIT_CRITICAL(&lock);
}
static esp_timer_handle_t timer = nullptr;
static esp_task_wdt_user_handle_t late = nullptr;
static int64_t fallback = 0;
inline void progress(Phase stage) {
  portENTER_CRITICAL(&lock);
  int64_t now = esp_timer_get_time();
  if ((deadline && now >= deadline) || (sampleDeadline && now >= sampleDeadline)) trace.expired = 1;
  if (!trace.expired) { trace.stage = stage; deadline = now + 120000000LL; }
  portEXIT_CRITICAL(&lock);
}
static void poll(void *) {
  portENTER_CRITICAL(&lock);
  const int64_t now = esp_timer_get_time();
  if ((deadline && now >= deadline) || (sampleDeadline && now >= sampleDeadline)) trace.expired = 1;
  bool expired = trace.expired;
  portEXIT_CRITICAL(&lock);
  if (!expired) return;
  if (!late) {
    if (esp_task_wdt_add_user("LumenGrid relay gateway overdue", &late) != ESP_OK) esp_restart();
    fallback = now + (2LL * CONFIG_ESP_TASK_WDT_TIMEOUT_S + 2) * 1000000LL;
  }
  if (now >= fallback) esp_restart();
}
inline bool begin(bool gatewayEnabled) {
  const auto reason = esp_reset_reason();
  Serial.printf("[BOOT] Reset reason %d%s\n", int(reason), reason == ESP_RST_BROWNOUT ? " (brownout)" : "");
  if (reason != ESP_RST_POWERON && reason != ESP_RST_BROWNOUT && trace.signature == magic && trace.stage <= Idle)
    Serial.printf("[WDT] Previous stage %s, deadline exceeded %s\n", names[trace.stage], trace.expired ? "yes" : "no");
  trace.signature = magic; trace.stage = Startup; trace.expired = 0;
  auto status = esp_task_wdt_status(nullptr);
  if (status == ESP_ERR_INVALID_STATE) {
    esp_task_wdt_config_t cfg{};
    cfg.timeout_ms = CONFIG_ESP_TASK_WDT_TIMEOUT_S * 1000;
#if CONFIG_ESP_TASK_WDT_CHECK_IDLE_TASK_CPU0
    cfg.idle_core_mask |= 1;
#endif
#if CONFIG_ESP_TASK_WDT_CHECK_IDLE_TASK_CPU1
    cfg.idle_core_mask |= 2;
#endif
    cfg.trigger_panic = true;
    if (esp_task_wdt_init(&cfg) != ESP_OK) return false;
  } else if (status != ESP_OK && status != ESP_ERR_NOT_FOUND) return false;
  esp_timer_create_args_t args{};
  args.callback = poll; args.dispatch_method = ESP_TIMER_TASK; args.name = "LG1 relay deadline";
  if (esp_timer_create(&args, &timer) != ESP_OK) return false;
  if (gatewayEnabled) progress(Startup);
  return esp_timer_start_periodic(timer, 250000) == ESP_OK;
}
}
