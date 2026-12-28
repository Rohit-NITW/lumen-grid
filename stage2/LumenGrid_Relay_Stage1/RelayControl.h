#pragma once
#include "Config.h"
#include <driver/gpio.h>
#include <cstring>

namespace relay {
constexpr const char *mode() { return RELAY_TEST_MODE ? "TEST" : "LIVE"; }
inline int electricalLevel(bool on) { return int(on) ^ int(RELAY_ACTIVE_LOW == 1); }
inline bool begin() {
#if RELAY_TEST_MODE
  return true;
#else
  const auto pin = static_cast<gpio_num_t>(RELAY_PIN);
  // Preload the inactive output latch while the pad is still an input.
  return gpio_set_level(pin, electricalLevel(false)) == ESP_OK &&
         gpio_set_direction(pin, GPIO_MODE_INPUT_OUTPUT) == ESP_OK &&
         gpio_get_level(pin) == electricalLevel(false);
#endif
}
inline const char *output() {
#if RELAY_TEST_MODE
  return "DISABLED";
#else
  return gpio_get_level(static_cast<gpio_num_t>(RELAY_PIN)) == electricalLevel(true) ? "ON" : "OFF";
#endif
}
inline const char *apply(const char *state) {
  if(!state || (strcmp(state,"ON") && strcmp(state,"OFF")))return "INVALID";
#if RELAY_TEST_MODE
  (void)state;
  return "TEST_RECEIVED";
#else
  const bool on = strcmp(state, "ON") == 0;
  if (strcmp(output(), state) != 0 &&
      gpio_set_level(static_cast<gpio_num_t>(RELAY_PIN), electricalLevel(on)) != ESP_OK) return "OUTPUT_ERROR";
  return strcmp(output(), state) == 0 ? "APPLIED" : "OUTPUT_ERROR";
#endif
}
}
