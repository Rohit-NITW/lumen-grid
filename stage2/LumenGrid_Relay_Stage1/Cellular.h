#pragma once
#include <Arduino.h>
namespace cell {
void begin();
bool network();
int signalDbm();
void resetPacketSession();
bool syncClock();
bool connectTLS(const char *hostname);
void disconnect();
// A negative return is a transport/framing failure. A positive return is the HTTP status.
int request(const char *method, const String &target, const String &payload, String &body);
bool connected();
}
