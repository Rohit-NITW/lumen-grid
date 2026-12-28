#include "../LumenGrid_Relay_Stage1/RelayControl.h"
#include "../LumenGrid_Relay_Stage1/CaptureWindow.h"
#include <cassert>
#include <initializer_list>
#include <cstdio>
#include <cstring>
static_assert(CT_ADC_PIN == 32, "LG001 conditioned input is ADC1_CH4");
static_assert(RELAY_PIN == -1 && RELAY_ACTIVE_LOW == -1, "Keep pending mappings unset");
static_assert(RELAY_TEST_MODE, "CT-only release must inhibit relay hardware");
static_assert(MODEM_RX == 16 && MODEM_TX == 17, "Use confirmed modem UART pins");
struct AdcFixture {
  int count=0;
  int64_t now=1000000;
  bool late=false;
  int64_t microsNow() const {return now;}
  void waitBriefly() {now+=4;}
  uint16_t readAdc(int pin) {
    assert(pin==32); ++count;
    now+=late?1000:10;
    return uint16_t(1800+count);
  }
  const char *relayOutput() const {return relay::output();}
};
int main() {
  assert(std::strcmp(relay::apply(nullptr),"INVALID")==0);
  assert(std::strcmp(relay::apply("TOGGLE"),"INVALID")==0);
  waveform::Frame frame{}; std::strcpy(frame.output,relay::output());
  AdcFixture io;
  assert(acquisition::captureWindow(frame,io));
  assert(frame.uptimeMs==1000 && io.count==400);
  for(unsigned i=0;i<400;i++) assert(frame.values[i]==1801+i);
  io.late=true;
  assert(!acquisition::captureWindow(frame,io));
  std::puts("PASS: CT-only acquisition requests 400 unmodified ADC readings on GPIO32 despite inhibited output, rejects a late sample");
  for (unsigned boot=0; boot<3; boot++) {
    assert(relay::begin());
    assert(std::strcmp(relay::mode(),"TEST")==0);
    for (auto command : {"OFF","ON","ON","OFF"}) {
      assert(std::strcmp(relay::apply(command),"TEST_RECEIVED")==0);
      assert(std::strcmp(relay::output(),"DISABLED")==0);
    }
  }
  std::puts("PASS: repeated boot and ON/OFF while inhibited, TEST_RECEIVED only, no relay GPIO API available");
}
