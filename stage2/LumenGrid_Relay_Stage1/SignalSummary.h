#pragma once
#include "WaveformQueue.h"
#include <algorithm>
#include <cmath>

namespace acquisition {
struct SignalSummary {
  double offset, rms, filteredRms, cycleMad;
  bool clipped, unstable;
};
inline double median10(double (&v)[10]) {
  std::sort(v,v+10);
  return (v[4]+v[5])*0.5;
}
// Ten 50 Hz cycles at 2 kHz. Keep the frontend and service in ADC-count units until calibrated.
inline SignalSummary summarize(const waveform::Frame& frame) {
  SignalSummary s{};
  for (const auto value:frame.values) {
    s.offset+=value;
    if (value<=1 || value>=4094) s.clipped=true;
  }
  s.offset/=waveform::sampleCount;
  double cycles[10]{};
  for (unsigned i=0;i<waveform::sampleCount;i++) {
    const double value=frame.values[i]-s.offset;
    s.rms+=value*value;
    cycles[i/40]+=value*value;
  }
  s.rms=std::sqrt(s.rms/waveform::sampleCount);
  for(auto &cycle:cycles) cycle=std::sqrt(cycle/40);
  s.filteredRms=median10(cycles);
  for(auto &cycle:cycles) cycle=std::abs(cycle-s.filteredRms);
  s.cycleMad=median10(cycles);
  s.unstable=s.cycleMad>std::max(1.0,s.filteredRms*0.2) || std::abs(s.rms-s.filteredRms)>std::max(2.0,s.filteredRms*0.25);
  return s;
}
}
