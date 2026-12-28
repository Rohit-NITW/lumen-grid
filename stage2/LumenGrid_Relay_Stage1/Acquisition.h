#pragma once
#include "Config.h"
#include "RelayControl.h"
#include "Watchdog.h"
#include "CaptureWindow.h"
#include <LittleFS.h>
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
constexpr uint32_t intervalMs=30000;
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
  uint32_t sequence=0;
  for(;;){
    wd::sampleProgress(); waveform::Frame f{};f.boot=boot;f.salt=salt;
    if(++sequence==0)esp_restart();f.sequence=sequence;
    strlcpy(f.output,relay::output(),sizeof(f.output));
    timeval tv{};gettimeofday(&tv,nullptr);
    f.timestamp=tv.tv_sec>=1700000000?int64_t(tv.tv_sec)*1000+tv.tv_usec/1000:0;
    BoardCapture board;
    if(captureWindow(f,board)){
      xSemaphoreTake(mutex,portMAX_DELAY);
      const bool ok=queue.append(f);
      xSemaphoreGive(mutex);
      if(!ok)Serial.println("[CT] Queue full or storage unavailable; new window dropped");
    } else Serial.println("[CT] Timing or relay transition invalidated window");
    vTaskDelay(pdMS_TO_TICKS(intervalMs));
  }
}
inline bool begin(uint32_t bootNumber,uint32_t bootSalt) {
  if(CT_ADC_PIN<0)return true;
  if(!mountQueue())return false;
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
  xSemaphoreTake(mutex,portMAX_DELAY);bool ok=queue.acknowledge(f,id);xSemaphoreGive(mutex);return ok;
}
}
