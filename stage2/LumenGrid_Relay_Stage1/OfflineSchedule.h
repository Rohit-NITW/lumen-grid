#pragma once
#include "ScheduleWindow.h"
#include "RelayControl.h"
#include <Preferences.h>
#include <cJSON.h>
#include <esp_timer.h>
#include <cmath>
#include <cstring>
namespace offline {
static Preferences prefs;
static SemaphoreHandle_t mutex=nullptr;
static timeline::Plan plan;
static uint32_t held=0;
static int64_t trustedMs=0,trustedUptime=0;
static timeline::Action previous=timeline::Hold;
static bool storageReady=false;
#ifndef AUTOMATION_RELAY_COMMISSIONED
#define AUTOMATION_RELAY_COMMISSIONED 0
#endif
inline bool allowed(bool live){return live?(!RELAY_TEST_MODE&&AUTOMATION_RELAY_COMMISSIONED):RELAY_TEST_MODE;}
inline bool u32(const cJSON* n,uint32_t& value){
  if(!cJSON_IsNumber(n)||!std::isfinite(n->valuedouble)||std::floor(n->valuedouble)!=n->valuedouble||n->valuedouble<0||n->valuedouble>UINT32_MAX)return false;
  value=static_cast<uint32_t>(n->valuedouble);return true;
}
inline bool strIs(const cJSON* obj,const char* name,const char* val){
  const cJSON* n=cJSON_GetObjectItemCaseSensitive(obj,name);
  return cJSON_IsString(n)&&n->valuestring&&strcmp(n->valuestring,val)==0;
}
inline bool decode(const cJSON* o,timeline::Plan& p){
  if(!cJSON_IsObject(o)||!strIs(o,"deviceId",DEVICE_ID)||!strIs(o,"relayId",RELAY_ID))return false;
  uint32_t version=0;
  const auto get=[&](const char* k,uint32_t& v){return u32(cJSON_GetObjectItemCaseSensitive(o,k),v);};
  if(!get("schema",version)||(version!=1 && version!=2)||!get("generation",p.generation)||!get("start",p.start)||!get("end",p.end)||!get("count",p.count)||p.count>timeline::maxWindows)return false;
  const cJSON* lk=cJSON_GetObjectItemCaseSensitive(o,"locked");
  if(!cJSON_IsBool(lk))return false;
  if(version==2 && (cJSON_IsTrue(lk)||p.count))return false;
  p.locked=version==2 ? 2 : cJSON_IsTrue(lk);p.live=strIs(o,"mode","LIVE");
  if((!p.live&&!strIs(o,"mode","TEST"))||!allowed(p.live))return false;
  const cJSON* spans=cJSON_GetObjectItemCaseSensitive(o,"spans");
  if((p.count||spans)&&(!cJSON_IsArray(spans)||cJSON_GetArraySize(spans)!=(int)p.count))return false;
  for(uint32_t n=0;n<p.count;n++){
    const cJSON* item=cJSON_GetArrayItem(spans,n);
    if(!cJSON_IsArray(item)||cJSON_GetArraySize(item)!=2||!u32(cJSON_GetArrayItem(item,0),p.spans[n].from)||!u32(cJSON_GetArrayItem(item,1),p.spans[n].to))return false;
  }
  p.checksum=timeline::checksum(p);return timeline::valid(p);
}
inline void trust(int64_t ms){
 if(!mutex||ms<1700000000000LL)return;
 xSemaphoreTake(mutex,portMAX_DELAY);trustedMs=ms;trustedUptime=esp_timer_get_time()/1000;xSemaphoreGive(mutex);
}
inline void task(void*){
 for(;;){
  xSemaphoreTake(mutex,portMAX_DELAY);
  const uint32_t sec=trustedMs?(trustedMs+esp_timer_get_time()/1000-trustedUptime)/1000:0;
  const auto action=timeline::desired(plan,sec,trustedMs>0,held);
  if(storageReady&&allowed(plan.live)&&action!=previous&&action!=timeline::Hold){
   const char* result=relay::apply(action==timeline::On?"ON":"OFF");
   if(strcmp(result,"APPLIED")==0||strcmp(result,"TEST_RECEIVED")==0)previous=action;
  }
  xSemaphoreGive(mutex);vTaskDelay(pdMS_TO_TICKS(500));
 }
}
inline bool begin(){
  mutex=xSemaphoreCreateMutex();if(!mutex||!prefs.begin("lgSchedule",false))return false;
  if(prefs.isKey("plan")&&(prefs.getBytesLength("plan")!=sizeof(plan)||prefs.getBytes("plan",&plan,sizeof(plan))!=sizeof(plan)||!timeline::valid(plan)))return false;
  held=prefs.getUInt("hold",0);
  if(xTaskCreate(task,"LG schedule",4096,nullptr,1,nullptr)!=pdPASS)return false;
  xSemaphoreTake(mutex,portMAX_DELAY);storageReady=true;xSemaphoreGive(mutex);return true;
}
inline const char* manual(const char* state){
 if(!mutex||!storageReady)return "STORAGE_ERROR";
 xSemaphoreTake(mutex,portMAX_DELAY);
 const char* result;
 if((plan.locked==1 || (plan.generation && !allowed(plan.live))) && !strcmp(state,"ON"))result="INVALID";
 else if(plan.generation && held<plan.generation && prefs.putUInt("hold",plan.generation)!=sizeof(uint32_t))result="STORAGE_ERROR";
 else {held=plan.generation;previous=timeline::Hold;result=relay::apply(state);}
 xSemaphoreGive(mutex);return result;
}
// Preserve the location used to expand these UTC intervals. Calendar library and timezone changes stay on the service.
inline bool storeSite(const cJSON* site,uint32_t generation){
 if(!site)return true; // Older deliveries contain only UTC windows.
 const cJSON* zone=cJSON_GetObjectItemCaseSensitive(site,"timezone");
 const cJSON* lat=cJSON_GetObjectItemCaseSensitive(site,"latitude");
 const cJSON* lon=cJSON_GetObjectItemCaseSensitive(site,"longitude");
 if(!cJSON_IsString(zone)||!zone->valuestring||!*zone->valuestring||strlen(zone->valuestring)>64)return false;
 struct Site{uint32_t generation; int32_t latE6,lonE6; char timezone[65];} reference{};
 reference.generation=generation;reference.latE6=reference.lonE6=INT32_MIN;
 if(lat||lon){
  if(!cJSON_IsNumber(lat)||!cJSON_IsNumber(lon)||!std::isfinite(lat->valuedouble)||!std::isfinite(lon->valuedouble)||
    std::abs(lat->valuedouble)>90||std::abs(lon->valuedouble)>180)return false;
  reference.latE6=lround(lat->valuedouble*1000000);reference.lonE6=lround(lon->valuedouble*1000000);
 }
 strlcpy(reference.timezone,zone->valuestring,sizeof(reference.timezone));
 Site prior{};
 return (prefs.getBytesLength("site")==sizeof(prior)&&prefs.getBytes("site",&prior,sizeof(prior))==sizeof(prior)&&
   memcmp(&prior,&reference,sizeof(prior))==0)||prefs.putBytes("site",&reference,sizeof(reference))==sizeof(reference);
}
inline bool install(const timeline::Plan& incoming,const cJSON* site){
 xSemaphoreTake(mutex,portMAX_DELAY);
 const uint32_t now=trustedMs?(trustedMs+esp_timer_get_time()/1000-trustedUptime)/1000:0;
 bool ok=storageReady&&now>=incoming.start&&now<incoming.end&&incoming.generation>=plan.generation;
 if(ok)ok=storeSite(site,incoming.generation);
 if(ok && incoming.generation==plan.generation)ok=plan.checksum==incoming.checksum;
 else if(ok){ok=prefs.putBytes("plan",&incoming,sizeof(incoming))==sizeof(incoming);
  if(ok){plan=incoming;previous=timeline::Hold;}}
 xSemaphoreGive(mutex);return ok;
}
}
