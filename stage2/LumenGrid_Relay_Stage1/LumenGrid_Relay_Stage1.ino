#include <Arduino.h>
#include "Gateway.h"
void setup() { gatewayBegin(); }
void loop() { delay(50); } // The gateway task owns the modem and the relay.
