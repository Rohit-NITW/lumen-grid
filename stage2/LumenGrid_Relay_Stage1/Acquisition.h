#pragma once
#include "Config.h"
#include "RelayControl.h"
#include "Watchdog.h"
#include "CaptureWindow.h"
#include "SignalSummary.h"
#include <LittleFS.h>
#include <Preferences.h>
#include <atomic>
#include <esp_partition.h>
#include <sys/stat.h>
#include <sys/time.h>

namespace acquisition {
static waveform::Queue queue("/lgfs/waveforms");
static SemaphoreHandle_t mutex=nullptr;
static uint32_t boot,salt;
struct BoardCapture {
  int64_t microsNow() const { return esp_timer_get_time(); }
  void waitBriefly() const { delayMicroseconds(4); }
  uint16_t readAdc(int pin) const { return analogRead(pin); }
  const char *relayOutput() const { return relay::output(); }
};
// The ADC waveform remains 400 readings at 2 kHz. Only the spacing between windows changes.
static std::atomic<uint32_t> normalSeconds{30}, diagnosticSeconds{5}, pendingCount{0}, dropped{0}, rejected{0};
static std::atomic<uint32_t> burstEndTick{0};
static Preferences settings;
static bool writableSettings=false;
inline uint32_t captureSeconds() {
  const uint32_t until=burstEndTick.load();
  if(until && int32_t(until-millis())>0)return diagnosticSeconds.load();
  uint32_t expired=until;
  if(expired)burstEndTick.compare_exchange_strong(expired,0);
  return normalSeconds.load();
}
inline bool configure(int64_t normal,int64_t burst,int64_t expires,int64_t serverNow) {
  if(normal<5 || normal>300 || burst<2 || burst>10 || expires<0 || !writableSettings)return false;
  const int64_t left=expires-serverNow;
  if(left>600000)return false;
  if(normalSeconds.load()!=normal){
    if(settings.putUInt("normal",uint32_t(normal))!=sizeof(uint32_t))return false;
    normalSeconds.store(uint32_t(normal));
  }
  diagnosticSeconds.store(uint32_t(burst));
  burstEndTick.store(left>0 ? millis()+uint32_t(left) : 0);
  return true;
}

// Initialize a fresh storage partition only if all its bytes are erased.
inline bool mountQueue() {
  if (!LittleFS.begin(false,"/lgfs")) {
    const auto *p=esp_partition_find_first(ESP_PARTITION_TYPE_DATA,ESP_PARTITION_SUBTYPE_DATA_SPIFFS,"spiffs");
    if(!p)return false;
    uint8_t buf[256];
    for(size_t off=0;off<p->size;off+=sizeof(buf)){
      if(esp_partition_read(p,off,buf,sizeof(buf))!=ESP_OK)return false;
      for(uint8_t b:buf)if(b!=0xff)return false;
    }
    if(!LittleFS.begin(true,"/lgfs"))return false;
  }
  return LittleFS.exists("/waveforms")||LittleFS.mkdir("/waveforms");
}
inline void task(void*) {
  uint32_t sequence=0, lastReport=0, changedWindows=0;
  double reportedRms=0;
  bool wasCompact=false;

  for(;;){
    wd::sampleProgress(); waveform::Frame f{};f.boot=boot;f.salt=salt;
    if(++sequence==0)esp_restart();f.sequence=sequence;
    strlcpy(f.output,relay::output(),sizeof(f.output));
    timeval tv{};gettimeofday(&tv,nullptr);
    f.timestamp=tv.tv_sec>=1700000000?int64_t(tv.tv_sec)*1000+tv.tv_usec/1000:0;
    BoardCapture board;
    const uint32_t cadence=captureSeconds();
    const bool compact=cadence>60;
    if(captureWindow(f,board)){
      const auto stats=summarize(f);
      const double change=stats.filteredRms-reportedRms;
      static int direction=0;
      const int trend=change>0 ? 1 : -1;
      if(compact && !stats.unstable && !stats.clipped && std::abs(change)>std::max(2.0,reportedRms*0.2)) {
        changedWindows=(trend==direction ? changedWindows+1 : 1);
        direction=trend;
      } else changedWindows=0;
      const bool report=!compact || !wasCompact || !lastReport || millis()-lastReport>=cadence*1000u || changedWindows>=3;
      if(report) {
      f.reportFormat=compact ? 0x53 : 0;
      xSemaphoreTake(mutex,portMAX_DELAY);
      const bool ok=queue.append(f);
      if(ok)pendingCount.fetch_add(1);else dropped.fetch_add(1);
      xSemaphoreGive(mutex);
      if(ok){reportedRms=stats.filteredRms;lastReport=millis();changedWindows=0;}
      if(!ok)Serial.println("[CT] Queue full or storage unavailable; new window dropped");
      }
    } else { changedWindows=0;rejected.fetch_add(1); Serial.println("[CT] Timing or relay transition invalidated window"); }
    wasCompact=compact;
    const uint32_t last=millis();
    while(millis()-last<(compact ? 2u : captureSeconds())*1000u){
      wd::sampleProgress();
      vTaskDelay(pdMS_TO_TICKS(250));
    }
  }
}
inline bool begin(uint32_t bootNumber,uint32_t bootSalt) {
  if(CT_ADC_PIN<0)return true;
  if(!mountQueue())return false;
  const int count=queue.size();
  if(count<0)return false;
  pendingCount.store(uint32_t(count));
  writableSettings=settings.begin("lgctcapture",false);
  const uint32_t normal=writableSettings?settings.getUInt("normal",30):30;
  normalSeconds.store(normal>=5 && normal<=300 ? normal : 30);
  boot=bootNumber;salt=bootSalt; mutex=xSemaphoreCreateMutex();
  if(!mutex)return false;
  analogReadResolution(12);analogSetPinAttenuation(CT_ADC_PIN,ADC_11db);
  wd::sampleProgress();
  return xTaskCreatePinnedToCore(task,"CT capture",6144,nullptr,2,nullptr,1)==pdPASS;
}
inline int peek(waveform::Frame& f){
  if(!mutex)return 0;
  xSemaphoreTake(mutex,portMAX_DELAY);int result=queue.peek(f);xSemaphoreGive(mutex);return result;
}
inline bool acknowledge(const waveform::Frame& f,const char *id){
  xSemaphoreTake(mutex,portMAX_DELAY);bool ok=queue.acknowledge(f,id);if(ok)pendingCount.fetch_sub(1);xSemaphoreGive(mutex);return ok;
}
}
