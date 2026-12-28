#include "../LumenGrid_Relay_Stage1/SignalSummary.h"
#include <cassert>
#include <cmath>
#include <iostream>
int main(){
  waveform::Frame f{};
  for (unsigned i=0;i<waveform::sampleCount;i++) f.values[i]=i%2?2070:2030;
  const auto clean=acquisition::summarize(f);
  assert(clean.offset==2050 && clean.rms==20 && clean.filteredRms==20 && clean.cycleMad==0);
  assert(!clean.clipped && !clean.unstable);
  f.values[0]=4095;
  const auto damaged=acquisition::summarize(f);
  assert(damaged.clipped && damaged.unstable);
  std::cout<<"PASS: local 400-point offset, RMS, robust cycle RMS, clipping and instability checks\n";
}
