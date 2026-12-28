LumenGrid | LG001 | Relay 1 (RLY1) | Current transformer 1 (CT1)

From stage2/ open LG001_Single_Relay_CT/LG001_Single_Relay_CT.ino in Arduino IDE.
Select ESP32 Dev Module (esp32:esp32:esp32). The build was checked with
Espressif Arduino ESP32 core 3.3.12 for the ESP32-WROOM-32UE.

The sketch starts in TEST mode. It reads the existing conditioned CT1
input on GPIO32. Physical relay switching is disabled. The carrier's relay
GPIO and active polarity are unverified, so both are set to -1. Keep the
physical mode and bench verification flags at 0 until the output mapping,
inactive boot state and bench operation have been verified for this board.

Local operation
  Leave the device credentials blank. The modem stays offline.
  At 115200 baud, look for "Operating Mode: TEST" and "Boot output DISABLED".
  The single-file version prints filtered RMS in ADC counts, offset, clipping
  and stability flags. Use the LumenGrid calibration workflow for amperes.
  Each capture uses 400 samples at a target rate of 2 kHz, normally once
  every 30 seconds. The LittleFS queue stores up to 128 pending captures.
  When full, further captures still print locally but are dropped from the
  queue. Pending data can upload after provisioning.

Optional website connection
  The modem settings are for the A7670C with ESP32 RX16, TX17, 115200 baud
  and the Airtel APN airtelgprs.com. Use a private copy for provisioning.
  Enter DB_HOST (Firebase Realtime Database hostname only), EMAIL, PASSWORD,
  EXPECTED_UID and API_KEY in the configuration section. Use the LG001
  device account assigned in gatewayRegistry/LG001/writerUid. Keep operator
  credentials separate. Do not share a copy containing credentials.
  Valid TEST commands can return TEST_RECEIVED. This confirms receipt only.
  The GPIO remains disabled.

Alternative project
  LumenGrid_Relay_Stage1/LumenGrid_Relay_Stage1.ino is the existing modular
  sketch. Keep its .h and .cpp files beside it. Its settings are in Config.h.
  It retains the project database hostname and has blank device credentials.
  The standalone sketch combines these sources, clears the database hostname
  and adds local Serial RMS reporting. Open only one sketch at a time.
