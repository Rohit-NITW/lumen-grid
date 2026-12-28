#pragma once
#include "Config.h"
#include "WaveformQueue.h"

namespace acquisition {
constexpr unsigned periodUs=500;
// IO supplies actual ADC reads in firmware. Tests exercise the same timing,
// sample-count and relay-transition guards with a deterministic fixture.
template<class IO>
bool captureWindow(waveform::Frame& f, IO& io) {
  const int64_t start=io.microsNow();
  f.uptimeMs=start/1000;
  for(unsigned i=0;i<waveform::sampleCount;i++){
    const int64_t due=start+i*periodUs;
    while(io.microsNow()<due) io.waitBriefly();
    if(io.microsNow()-due>100)return false;
    f.values[i]=io.readAdc(CT_ADC_PIN);
    if(strcmp(f.output,io.relayOutput()))return false;
  }
  return true;
}
}
