// LumenGrid single-channel firmware for LG001 / RLY1 / CT1.
// ESP32-WROOM-32UE, Arduino ESP32 core 3.3.12, SIMCOM A7670C.
// Config is below. TEST mode samples GPIO32 and inhibits the physical relay.
// Blank credentials keep captures local. The serial monitor uses 115200 baud.
// A local RMS reading is in ADC counts. The website applies calibration in amps.
#include <Arduino.h>

// -------------------- Config.h --------------------
#include <stdint.h>
#ifdef ARDUINO_ARCH_ESP32
#include <sdkconfig.h>
#if !defined(CONFIG_IDF_TARGET_ESP32)
#error "Select ESP32 Dev Module for this classic ESP32-WROOM-32 gateway."
#endif
#endif

// LG001 CT-only release. LUMENGRID_PHYSICAL controls relay drive only.
// Owner reports ESP32-WROOM-32UE on the 4G IoT Gateway V2.0 carrier. ESP32 UART2 RX16/TX17 -> A7670C.
// Legacy specification reserves GPIO4 for possible modem control; its PCB wiring is unverified.
// The relay GPIO and polarity are pending physical verification.
#ifndef LUMENGRID_PHYSICAL
#define LUMENGRID_PHYSICAL 0
#endif
#ifndef LUMENGRID_RELAY_BENCH_VERIFIED
#define LUMENGRID_RELAY_BENCH_VERIFIED 0
#endif
static_assert(LUMENGRID_PHYSICAL == 0 || LUMENGRID_PHYSICAL == 1, "Choose CT-only or verified physical mode");
static_assert(!LUMENGRID_PHYSICAL || LUMENGRID_RELAY_BENCH_VERIFIED == 1, "LIVE needs a verified direct relay GPIO, polarity, inactive bias and bench approval");
#define RELAY_TEST_MODE (!LUMENGRID_PHYSICAL)
constexpr int CT_ADC_PIN = 32; // LG001 conditioned CT output, ADC1_CH4.
constexpr int RELAY_PIN = -1;        // Keep -1 until the board net is traced.
constexpr int RELAY_ACTIVE_LOW = -1; // Unknown=-1, active HIGH=0, active LOW=1.

// The single channel selected for this firmware image and its Firebase identity.
#ifndef LUMENGRID_DEVICE_ID
#define LUMENGRID_DEVICE_ID "LG001"
#endif
#ifndef LUMENGRID_RELAY_ID
#define LUMENGRID_RELAY_ID "RLY1"
#endif
#ifndef LUMENGRID_CT_ID
#define LUMENGRID_CT_ID "CT1"
#endif
constexpr char DEVICE_ID[] = LUMENGRID_DEVICE_ID;
constexpr char RELAY_ID[] = LUMENGRID_RELAY_ID;
constexpr char CT_ID[] = LUMENGRID_CT_ID;
constexpr bool keyCharacter(char c) {
  return (c>='A'&&c<='Z') || (c>='a'&&c<='z') || (c>='0'&&c<='9') || c=='_' || c=='-';
}
template<unsigned N> constexpr bool validChannelKey(const char (&key)[N]){
  if(N<2||N>65)return false;
  for(unsigned i=0;i<N-1;i++)if(!keyCharacter(key[i]))return false;
  return true;
}
static_assert(validChannelKey(DEVICE_ID) && validChannelKey(RELAY_ID) && validChannelKey(CT_ID),
  "Provision a 1..64 character controller, relay and CT identity using letters, digits, - or _");
constexpr char DB_HOST[] = ""; // Firebase RTDB hostname only, from the chosen project.
constexpr char EMAIL[] = "";        // LG001 device account, entered locally.
constexpr char PASSWORD[] = "";
constexpr char EXPECTED_UID[] = ""; // Compare Authentication UID and gatewayRegistry/LG001/writerUid.
constexpr char API_KEY[] = "";
constexpr char APN[] = "airtelgprs.com";

constexpr int MODEM_RX = 16; // ESP32 RX, connected to modem TX.
constexpr int MODEM_TX = 17; // ESP32 TX, connected to modem RX.
constexpr uint32_t MODEM_BAUD = 115200;
constexpr uint32_t COMMAND_POLL_INTERVAL = 1800; // milliseconds, start to start
constexpr uint32_t HEARTBEAT_INTERVAL = 15000;
constexpr uint32_t COMMAND_TIMEOUT = 20000;

static_assert(COMMAND_POLL_INTERVAL >= 500 && COMMAND_POLL_INTERVAL <= 10000, "Poll range: 500..10000 ms");
static_assert(HEARTBEAT_INTERVAL >= 5000 && HEARTBEAT_INTERVAL <= 60000, "Heartbeat range: 5000..60000 ms");
static_assert(COMMAND_TIMEOUT >= 8000 && COMMAND_TIMEOUT <= 60000 && COMMAND_TIMEOUT > COMMAND_POLL_INTERVAL, "Check command TTL and polling interval");
static_assert(RELAY_TEST_MODE || (RELAY_ACTIVE_LOW == 0 || RELAY_ACTIVE_LOW == 1), "LIVE requires verified trigger polarity");
static_assert(RELAY_TEST_MODE || ((RELAY_PIN >= 0 && RELAY_PIN <= 19) || (RELAY_PIN >= 21 && RELAY_PIN <= 23) || (RELAY_PIN >= 25 && RELAY_PIN <= 27) || RELAY_PIN == 33), "LIVE needs a valid WROOM-32 output. GPIO32 is reserved for CT.");
static_assert(RELAY_TEST_MODE || (RELAY_PIN != 4 && RELAY_PIN != MODEM_RX && RELAY_PIN != MODEM_TX && RELAY_PIN != 1 && RELAY_PIN != 3 && !(RELAY_PIN >= 6 && RELAY_PIN <= 11)), "Relay pin conflicts with modem, programming UART or flash");

static_assert(CT_ADC_PIN==-1 || ((CT_ADC_PIN>=32 && CT_ADC_PIN<=39) && CT_ADC_PIN!=RELAY_PIN),"Select a verified, distinct ADC1 pin");
static_assert(!LUMENGRID_PHYSICAL || CT_ADC_PIN>=0,"Physical Stage 2 requires a verified CT input");

// -------------------- RelayControl.h --------------------
#include <driver/gpio.h>
#include <cstring>

namespace relay {
constexpr const char *mode() { return RELAY_TEST_MODE ? "TEST" : "LIVE"; }
inline int electricalLevel(bool on) { return int(on) ^ int(RELAY_ACTIVE_LOW == 1); }
inline bool begin() {
#if RELAY_TEST_MODE
  return true;
#else
  const auto pin = static_cast<gpio_num_t>(RELAY_PIN);
  // Preload the inactive output latch while the pad is still an input.
  return gpio_set_level(pin, electricalLevel(false)) == ESP_OK &&
         gpio_set_direction(pin, GPIO_MODE_INPUT_OUTPUT) == ESP_OK &&
         gpio_get_level(pin) == electricalLevel(false);
#endif
}
inline const char *output() {
#if RELAY_TEST_MODE
  return "DISABLED";
#else
  return gpio_get_level(static_cast<gpio_num_t>(RELAY_PIN)) == electricalLevel(true) ? "ON" : "OFF";
#endif
}
inline const char *apply(const char *state) {
  if(!state || (strcmp(state,"ON") && strcmp(state,"OFF")))return "INVALID";
#if RELAY_TEST_MODE
  (void)state;
  return "TEST_RECEIVED";
#else
  const bool on = strcmp(state, "ON") == 0;
  if (strcmp(output(), state) != 0 &&
      gpio_set_level(static_cast<gpio_num_t>(RELAY_PIN), electricalLevel(on)) != ESP_OK) return "OUTPUT_ERROR";
  return strcmp(output(), state) == 0 ? "APPLIED" : "OUTPUT_ERROR";
#endif
}
}

// -------------------- Watchdog.h --------------------
#include <esp_attr.h>
#include <esp_system.h>
#include <esp_task_wdt.h>
#include <esp_timer.h>

// The LG001 deadline supervisor adapted to the single active Stage 1 worker.
// A healthy failed attempt is progress. The timer never feeds a stalled worker.
namespace wd {
constexpr uint32_t magic = 0x4c475231;
struct Trace { uint32_t signature, stage, expired; };
RTC_NOINIT_ATTR static volatile Trace trace;
enum Phase { Startup, Network, Time, TLS, Authentication, Database, Relay, Idle };
static const char *const names[] = {"startup","cellular","clock","TLS","sign-in","database","relay","idle/retry"};
static portMUX_TYPE lock = portMUX_INITIALIZER_UNLOCKED;
static int64_t deadline = 0, sampleDeadline = 0;
inline void sampleProgress() {
  portENTER_CRITICAL(&lock);
  const int64_t now=esp_timer_get_time();
  if(sampleDeadline && now>=sampleDeadline)trace.expired=1;
  sampleDeadline=now+60000000LL;
  portEXIT_CRITICAL(&lock);
}
static esp_timer_handle_t timer = nullptr;
static esp_task_wdt_user_handle_t late = nullptr;
static int64_t fallback = 0;
inline void progress(Phase stage) {
  portENTER_CRITICAL(&lock);
  int64_t now = esp_timer_get_time();
  if ((deadline && now >= deadline) || (sampleDeadline && now >= sampleDeadline)) trace.expired = 1;
  if (!trace.expired) { trace.stage = stage; deadline = now + 120000000LL; }
  portEXIT_CRITICAL(&lock);
}
static void poll(void *) {
  portENTER_CRITICAL(&lock);
  const int64_t now = esp_timer_get_time();
  if ((deadline && now >= deadline) || (sampleDeadline && now >= sampleDeadline)) trace.expired = 1;
  bool expired = trace.expired;
  portEXIT_CRITICAL(&lock);
  if (!expired) return;
  if (!late) {
    if (esp_task_wdt_add_user("LumenGrid relay gateway overdue", &late) != ESP_OK) esp_restart();
    fallback = now + (2LL * CONFIG_ESP_TASK_WDT_TIMEOUT_S + 2) * 1000000LL;
  }
  if (now >= fallback) esp_restart();
}
inline bool begin(bool gatewayEnabled) {
  const auto reason = esp_reset_reason();
  Serial.printf("[BOOT] Reset reason %d%s\n", int(reason), reason == ESP_RST_BROWNOUT ? " (brownout)" : "");
  if (reason != ESP_RST_POWERON && reason != ESP_RST_BROWNOUT && trace.signature == magic && trace.stage <= Idle)
    Serial.printf("[WDT] Previous stage %s, deadline exceeded %s\n", names[trace.stage], trace.expired ? "yes" : "no");
  trace.signature = magic; trace.stage = Startup; trace.expired = 0;
  auto status = esp_task_wdt_status(nullptr);
  if (status == ESP_ERR_INVALID_STATE) {
    esp_task_wdt_config_t cfg{};
    cfg.timeout_ms = CONFIG_ESP_TASK_WDT_TIMEOUT_S * 1000;
#if CONFIG_ESP_TASK_WDT_CHECK_IDLE_TASK_CPU0
    cfg.idle_core_mask |= 1;
#endif
#if CONFIG_ESP_TASK_WDT_CHECK_IDLE_TASK_CPU1
    cfg.idle_core_mask |= 2;
#endif
    cfg.trigger_panic = true;
    if (esp_task_wdt_init(&cfg) != ESP_OK) return false;
  } else if (status != ESP_OK && status != ESP_ERR_NOT_FOUND) return false;
  esp_timer_create_args_t args{};
  args.callback = poll; args.dispatch_method = ESP_TIMER_TASK; args.name = "LG1 relay deadline";
  if (esp_timer_create(&args, &timer) != ESP_OK) return false;
  if (gatewayEnabled) progress(Startup);
  return esp_timer_start_periodic(timer, 250000) == ESP_OK;
}
}

// -------------------- WaveformQueue.h --------------------
#include <cstdint>
#include <cstddef>
#include <cstring>
#include <cstdio>
#include <dirent.h>
#include <unistd.h>

// POSIX VFS backed by ESP32 LittleFS. Call under one mutex in the firmware.
// The committed name contains a monotonic boot counter and per-boot sequence.
namespace waveform {
constexpr unsigned sampleCount=400, capacity=128;
struct Frame {
  uint32_t boot, salt, sequence;
  int64_t uptimeMs, timestamp;
  char output[9]; // DISABLED plus the terminating zero
  uint8_t reportFormat; // Occupies the original output buffer’s unused final byte.
  uint16_t values[sampleCount];
  uint32_t crc;
};
inline uint32_t checksum(const Frame& f) {
  uint32_t crc=~0u;
  const auto *bytes=reinterpret_cast<const unsigned char*>(&f);
  for(size_t i=0;i<offsetof(Frame,crc);i++){
    crc^=bytes[i];for(int j=0;j<8;j++)crc=(crc>>1)^((0u-(crc&1u))&0xedb88320u);
  }
  return ~crc;
}
inline void key(const Frame& f,char (&s)[27]){
  snprintf(s,sizeof(s),"%08x-%08x-%08x",unsigned(f.boot),unsigned(f.salt),unsigned(f.sequence));
}
inline bool validName(const char *s) {
  if(strlen(s)!=26)return false;
  for(unsigned i=0;i<26;i++) {
    if(i==8||i==17){if(s[i]!='-')return false;}
    else if(!(s[i]>='0'&&s[i]<='9')&&!(s[i]>='a'&&s[i]<='f'))return false;
  }
  return true;
}
class Queue {
  const char *dir;
  void path(char (&dest)[128],const char *name) const {snprintf(dest,sizeof(dest),"%s/%s",dir,name);}
  int scan(char (&first)[27]) const {
    DIR *d=opendir(dir); if(!d)return -1;
    first[0]=0;int n=0;
    while(auto *e=readdir(d))if(validName(e->d_name)){
      n++;if(!first[0]||strcmp(e->d_name,first)<0)memcpy(first,e->d_name,27);
    }
    closedir(d);return n;
  }
public:
  explicit Queue(const char *directory):dir(directory){}
  int size() const { char first[27]; return scan(first); }
  bool append(Frame& f) {
    char oldest[27],name[27],tmp[128],final[128];
    int n=scan(oldest);if(n<0||n>=int(capacity))return false;
    key(f,name);path(tmp,"pending.tmp");path(final,name);
    if(access(final,F_OK)==0)return false;
    FILE *fp=fopen(tmp,"wb");if(!fp)return false;
    f.crc=checksum(f);
    bool ok=fwrite(&f,sizeof(f),1,fp)==1 && fflush(fp)==0 && fsync(fileno(fp))==0;
    if(fclose(fp)!=0)ok=false;
    return ok && rename(tmp,final)==0;
  }
  // A damaged record is retained for inspection, never transmitted as valid.
  int peek(Frame& f) const {
    char name[27],p[128],actual[27];int n=scan(name);if(n<=0)return n;
    path(p,name);FILE *fp=fopen(p,"rb");if(!fp)return -1;
    const bool ok=fread(&f,sizeof(f),1,fp)==1 && fgetc(fp)==EOF;fclose(fp);
    key(f,actual);
    return ok && f.crc==checksum(f) && strcmp(actual,name)==0?1:-1;
  }
  bool acknowledge(const Frame& head,const char *ack) {
    char id[27],p[128];key(head,id);if(strcmp(id,ack))return false;
    path(p,id);return unlink(p)==0;
  }
};
}

// -------------------- CaptureWindow.h --------------------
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

// -------------------- SignalSummary.h --------------------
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

// -------------------- Acquisition.h --------------------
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
      if (!*EMAIL || !*PASSWORD || !*EXPECTED_UID || !*API_KEY || !*DB_HOST) {
        Serial.printf("[CT] %s/%s/%s | RMS %.2f ADC counts | offset %.2f | clipped %s | unstable %s | relay %s\n",
                      DEVICE_ID, RELAY_ID, CT_ID, stats.filteredRms, stats.offset,
                      stats.clipped ? "yes" : "no", stats.unstable ? "yes" : "no", f.output);
      }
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

// -------------------- ScheduleWindow.h --------------------
#include <stdint.h>
#include <stddef.h>

namespace timeline {
constexpr uint32_t maxWindows=120, versionTag=0x4c475332u;
struct Span {uint32_t from,to;};
struct Plan {
  uint32_t tag=versionTag,generation=0,start=0,end=0,count=0,locked=0,live=0;
  Span spans[maxWindows]{};
  uint32_t checksum=0;
};
inline uint32_t checksum(const Plan& p){
  const uint8_t* bytes=reinterpret_cast<const uint8_t*>(&p);
  uint32_t crc=~0u;
  for(size_t i=0;i<offsetof(Plan,checksum);i++){
    crc^=bytes[i];for(int b=0;b<8;b++)crc=(crc>>1)^(0xedb88320u&(0u-(crc&1u)));
  }
  return ~crc;
}
inline bool valid(const Plan& p){
  if(p.tag!=versionTag||!p.generation||p.start<1700000000u||p.end<=p.start||
    p.end-p.start>8*86400u||p.count>maxWindows||p.locked>2||p.live>1||
    (p.locked&&p.count)||p.checksum!=checksum(p))return false;
  uint32_t last=p.start;
  for(uint32_t n=0;n<p.count;n++){const auto& s=p.spans[n];if(s.from<last||s.to<=s.from||s.to>p.end)return false;last=s.to;}
  return true;
}
enum Action {Hold,Off,On};
inline Action desired(const Plan& p,uint32_t now,bool clockValid,uint32_t heldGeneration){
  if(!p.generation)return Hold;
  if(p.locked==1)return Off;
  if(p.locked==2)return Hold;
  if(!clockValid||now<p.start)return Hold;
  if(heldGeneration>=p.generation)return Hold;
  if(now>=p.end)return Off;
  for(uint32_t n=0;n<p.count;n++)if(now>=p.spans[n].from&&now<p.spans[n].to)return On;
  return Off;
}
}

// -------------------- OfflineSchedule.h --------------------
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

// -------------------- Cellular.h --------------------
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

// -------------------- TrustRoots.h --------------------
// The same two public GTS trust anchors used by the supplied LG001 gateway.
constexpr char TRUST_ROOTS[] = R"PEM(-----BEGIN CERTIFICATE-----
MIIFVzCCAz+gAwIBAgINAgPlk28xsBNJiGuiFzANBgkqhkiG9w0BAQwFADBHMQsw
CQYDVQQGEwJVUzEiMCAGA1UEChMZR29vZ2xlIFRydXN0IFNlcnZpY2VzIExMQzEU
MBIGA1UEAxMLR1RTIFJvb3QgUjEwHhcNMTYwNjIyMDAwMDAwWhcNMzYwNjIyMDAw
MDAwWjBHMQswCQYDVQQGEwJVUzEiMCAGA1UEChMZR29vZ2xlIFRydXN0IFNlcnZp
Y2VzIExMQzEUMBIGA1UEAxMLR1RTIFJvb3QgUjEwggIiMA0GCSqGSIb3DQEBAQUA
A4ICDwAwggIKAoICAQC2EQKLHuOhd5s73L+UPreVp0A8of2C+X0yBoJx9vaMf/vo
27xqLpeXo4xL+Sv2sfnOhB2x+cWX3u+58qPpvBKJXqeqUqv4IyfLpLGcY9vXmX7w
Cl7raKb0xlpHDU0QM+NOsROjyBhsS+z8CZDfnWQpJSMHobTSPS5g4M/SCYe7zUjw
TcLCeoiKu7rPWRnWr4+wB7CeMfGCwcDfLqZtbBkOtdh+JhpFAz2weaSUKK0Pfybl
qAj+lug8aJRT7oM6iCsVlgmy4HqMLnXWnOunVmSPlk9orj2XwoSPwLxAwAtcvfaH
szVsrBhQf4TgTM2S0yDpM7xSma8ytSmzJSq0SPly4cpk9+aCEI3oncKKiPo4Zor8
Y/kB+Xj9e1x3+naH+uzfsQ55lVe0vSbv1gHR6xYKu44LtcXFilWr06zqkUspzBmk
MiVOKvFlRNACzqrOSbTqn3yDsEB750Orp2yjj32JgfpMpf/VjsPOS+C12LOORc92
wO1AK/1TD7Cn1TsNsYqiA94xrcx36m97PtbfkSIS5r762DL8EGMUUXLeXdYWk70p
aDPvOmbsB4om3xPXV2V4J95eSRQAogB/mqghtqmxlbCluQ0WEdrHbEg8QOB+DVrN
VjzRlwW5y0vtOUucxD/SVRNuJLDWcfr0wbrM7Rv1/oFB2ACYPTrIrnqYNxgFlQID
AQABo0IwQDAOBgNVHQ8BAf8EBAMCAYYwDwYDVR0TAQH/BAUwAwEB/zAdBgNVHQ4E
FgQU5K8rJnEaK0gnhS9SZizv8IkTcT4wDQYJKoZIhvcNAQEMBQADggIBAJ+qQibb
C5u+/x6Wki4+omVKapi6Ist9wTrYggoGxval3sBOh2Z5ofmmWJyq+bXmYOfg6LEe
QkEzCzc9zolwFcq1JKjPa7XSQCGYzyI0zzvFIoTgxQ6KfF2I5DUkzps+GlQebtuy
h6f88/qBVRRiClmpIgUxPoLW7ttXNLwzldMXG+gnoot7TiYaelpkttGsN/H9oPM4
7HLwEXWdyzRSjeZ2axfG34arJ45JK3VmgRAhpuo+9K4l/3wV3s6MJT/KYnAK9y8J
ZgfIPxz88NtFMN9iiMG1D53Dn0reWVlHxYciNuaCp+0KueIHoI17eko8cdLiA6Ef
MgfdG+RCzgwARWGAtQsgWSl4vflVy2PFPEz0tv/bal8xa5meLMFrUKTX5hgUvYU/
Z6tGn6D/Qqc6f1zLXbBwHSs09dR2CQzreExZBfMzQsNhFRAbd03OIozUhfJFfbdT
6u9AWpQKXCBfTkBdYiJ23//OYb2MI3jSNwLgjt7RETeJ9r/tSQdirpLsQBqvFAnZ
0E6yove+7u7Y/9waLd64NnHi/Hm3lCXRSHNboTXns5lndcEZOitHTtNCjv0xyBZm
2tIMPNuzjsmhDYAPexZ3FL//2wmUspO8IFgV6dtxQ/PeEMMA3KgqlbbC1j+Qa3bb
bP6MvPJwNQzcmRk13NfIRmPVNnGuV/u3gm3c
-----END CERTIFICATE-----
-----BEGIN CERTIFICATE-----
MIICCTCCAY6gAwIBAgINAgPlwGjvYxqccpBQUjAKBggqhkjOPQQDAzBHMQswCQYD
VQQGEwJVUzEiMCAGA1UEChMZR29vZ2xlIFRydXN0IFNlcnZpY2VzIExMQzEUMBIG
A1UEAxMLR1RTIFJvb3QgUjQwHhcNMTYwNjIyMDAwMDAwWhcNMzYwNjIyMDAwMDAw
WjBHMQswCQYDVQQGEwJVUzEiMCAGA1UEChMZR29vZ2xlIFRydXN0IFNlcnZpY2Vz
IExMQzEUMBIGA1UEAxMLR1RTIFJvb3QgUjQwdjAQBgcqhkjOPQIBBgUrgQQAIgNi
AATzdHOnaItgrkO4NcWBMHtLSZ37wWHO5t5GvWvVYRg1rkDdc/eJkTBa6zzuhXyi
QHY7qca4R9gq55KRanPpsXI5nymfopjTX15YhmUPoYRlBtHci8nHc8iMai/lxKvR
HYqjQjBAMA4GA1UdDwEB/wQEAwIBhjAPBgNVHRMBAf8EBTADAQH/MB0GA1UdDgQW
BBSATNbrdP9JNqPV2Py1PsVq8JQdjDAKBggqhkjOPQQDAwNpADBmAjEA6ED/g94D
9J+uHXqnLrmvT/aDHQ4thQEd0dlq7A/Cr8deVl5c1RxYIigL9zC2L7F8AjEA8GE8
p/SgguMh1YQdc4acLa/KNJvxn7kjNuK8YAOdgLOaVsjh4rsUecrNIdSUtUlD
-----END CERTIFICATE-----
)PEM";

// -------------------- Cellular.cpp --------------------
#include <esp_timer.h>
#include <mbedtls/ssl.h>
#include <mbedtls/entropy.h>
#include <mbedtls/ctr_drbg.h>
#include <mbedtls/x509_crt.h>
#include <sys/time.h>
#include <time.h>
#include <cstdlib>
#include <cstring>
#include <cctype>

namespace {
HardwareSerial modem(2);
mbedtls_ssl_context ssl;
mbedtls_ssl_config conf;
mbedtls_x509_crt ca;
mbedtls_entropy_context entropy;
mbedtls_ctr_drbg_context rng;
bool contexts = false, session = false, peerClosed = false;
const char *host = "";
int64_t deadline = 0;
int64_t ms() { return esp_timer_get_time() / 1000; }
int64_t until(int duration) { const int64_t t = ms() + duration; return deadline && deadline < t ? deadline : t; }
void sendAT(const String &s) { modem.println(s); }
bool errorLine(const String &s) { return s == "ERROR" || s.startsWith("+CME ERROR"); }
String lineUntil(int64_t end) {
  String line;
  while (ms() < end) {
    if (!modem.available()) { delay(1); continue; }
    int c = modem.read();
    if (c == '\n') {
      line.trim();
      if (line.length()) {
        if (line.startsWith("+IPCLOSE: 0,")) peerClosed = true;
        return line;
      }
    } else if (c != '\r' && c >= 0 && line.length() < 512) line += (char)c;
  }
  return "";
}
bool waitLine(const char *wanted, int64_t end) {
  while (ms() < end) {
    String line = lineUntil(end);
    if (line == wanted) return true;
    if (errorLine(line)) return false;
  }
  return false;
}
bool at(const String &command, int timeout = 4000) {
  sendAT(command);
  return waitLine("OK", until(timeout));
}
String query(const char *command, const char *prefix, int timeout = 6000) {
  sendAT(command);
  String answer;
  int64_t end = until(timeout);
  while (ms() < end) {
    String s = lineUntil(end);
    if (s == "OK") return answer;
    if (errorLine(s)) break;
    if (s.startsWith(prefix)) answer = s;
  }
  return "";
}
int socketState() {
  sendAT("AT+CIPOPEN?");
  int state = -1;
  const auto end = until(5500);
  while (ms() < end) {
    String s = lineUntil(end);
    if (s == "+CIPOPEN: 0") state = 0;
    else if (s.startsWith("+CIPOPEN: 0,")) state = 1;
    if (s == "OK") return state;
    if (errorLine(s)) break;
  }
  return -1;
}
bool cleanSocket() {
  int state = socketState();
  if (state == 0) return true;
  if (state < 0) return false;
  sendAT("AT+CIPCLOSE=0");
  auto end = until(10000);
  bool status = false, final = false;
  while (ms() < end && !(status && final)) {
    String s = lineUntil(end);
    if (s.startsWith("+CIPCLOSE: 0,") || s.startsWith("+IPCLOSE: 0,")) status = true;
    if (s == "OK" || errorLine(s)) final = true;
  }
  return socketState() == 0;
}
int tx(void *, const unsigned char *buf, size_t count) {
  size_t len = count > 1024 ? 1024 : count;
  if (ms() >= deadline) return MBEDTLS_ERR_SSL_TIMEOUT;
  sendAT("AT+CIPSEND=0," + String((unsigned)len));
  const auto promptEnd = until(7000);
  bool prompt = false;
  while (ms() < promptEnd) {
    if (!modem.available()) { delay(1); continue; }
    if (modem.read() == '>') { prompt = true; break; }
  }
  if (!prompt || modem.write(buf, len) != len) return MBEDTLS_ERR_SSL_INTERNAL_ERROR;
  modem.flush();
  const auto end = until(12000);
  while (ms() < end) {
    String s = lineUntil(end);
    int id = -1, a = -1, b = -1;
    int fields = sscanf(s.c_str(), "+CIPSEND: %d,%d,%d", &id, &a, &b);
    if (fields >= 2 && id == 0)
      return a == (int)len && (fields == 2 || b == (int)len) ? (int)len : MBEDTLS_ERR_SSL_INTERNAL_ERROR;
    if (errorLine(s)) break;
  }
  return MBEDTLS_ERR_SSL_INTERNAL_ERROR;
}
int rx(void *, unsigned char *buf, size_t count) {
  int len = (int)(count > 1024 ? 1024 : count);
  while (ms() < deadline) {
    sendAT("AT+CIPRXGET=2,0," + String(len));
    int n = -1;
    bool noData = false;
    const auto end = until(4500);
    while (ms() < end) {
      String s = lineUntil(end);
      int mode, link, read, left;
      if (sscanf(s.c_str(), "+CIPRXGET: %d,%d,%d,%d", &mode, &link, &read, &left) == 4 && mode == 2 && link == 0) { n = read; break; }
      if (s.indexOf("No data") >= 0) noData = true;
      if (errorLine(s)) { if (noData) break; return MBEDTLS_ERR_SSL_INTERNAL_ERROR; }
    }
    if (n < 0 && noData) { if (peerClosed) return 0; delay(75); continue; }
    if (n < 0 || n > len) return MBEDTLS_ERR_SSL_INTERNAL_ERROR;
    int got = 0;
    const auto dataEnd = until(6000);
    while (got < n && ms() < dataEnd) {
      if (modem.available()) buf[got++] = (unsigned char)modem.read(); else delay(1);
    }
    if (got != n || !waitLine("OK", until(3500))) return MBEDTLS_ERR_SSL_INTERNAL_ERROR;
    if (n) return n;
    if (peerClosed) return 0;
    delay(75);
  }
  return MBEDTLS_ERR_SSL_TIMEOUT;
}

struct Reader {
  unsigned char buf[1024];
  int pos = 0, size = 0;
  int byte() {
    if (ms() >= deadline) return -1;
    if (pos == size) {
      size = mbedtls_ssl_read(&ssl, buf, sizeof(buf)); pos = 0;
      if (size <= 0) return -1;
    }
    return buf[pos++];
  }
  bool line(String &s) {
    s = "";
    while (s.length() < 4096) {
      int c = byte(); if (c < 0) return false;
      if (c == '\n') { if (s.endsWith("\r")) s.remove(s.length()-1); return true; }
      if (!s.concat((char)c)) return false;
    }
    return false;
  }
  bool take(String &body, size_t count) {
    if (count > 12288 - body.length()) return false;
    while (count--) { int c = byte(); if (c < 0 || !body.concat((char)c)) return false; }
    return true;
  }
};
int readHttp(String &body) {
  Reader rd;
  String s;
  int status = 0;
  if (!rd.line(s) || sscanf(s.c_str(), "HTTP/%*s %d", &status) != 1) return -1;
  long length = -1;
  bool chunked = false, closes = false;
  for (int i = 0; ; i++) {
    if (i >= 64 || !rd.line(s)) return -1;
    if (!s.length()) break;
    s.toLowerCase();
    if (s.startsWith("content-length:")) {
      String value = s.substring(15); value.trim(); char *end = nullptr;
      length = strtol(value.c_str(), &end, 10);
      if (!value.length() || *end || length < 0 || length > 12288) return -1;
    }
    if (s.startsWith("transfer-encoding:") && s.indexOf("chunked") >= 0) chunked = true;
    if (s.startsWith("connection:") && s.indexOf("close") >= 0) closes = true;
  }
  if (status != 204 && status != 304) {
    if (chunked) {
      while (true) {
        if (!rd.line(s)) return -1;
        char *end = nullptr; const unsigned long n = strtoul(s.c_str(), &end, 16);
        if (end == s.c_str() || (*end && *end != ';') || n > 12288) return -1;
        if (n == 0) {
          for (int i = 0; ; i++) { if (i == 32 || !rd.line(s)) return -1; if (!s.length()) break; }
          break;
        }
        if (!rd.take(body, n) || !rd.line(s) || s.length()) return -1;
      }
    } else if (length < 0 || !rd.take(body, (size_t)length)) return -1;
  }
  if (closes) session = false;
  return status;
}
}

namespace cell {
void begin() { modem.setRxBufferSize(8192); modem.begin(MODEM_BAUD, SERIAL_8N1, MODEM_RX, MODEM_TX); }
bool network() {
  deadline = ms() + 90000;
  Serial.println("[MODEM] Checking UART, SIM and registration");
  if (!at("AT") || !at("ATE0")) { Serial.println("[MODEM] No AT response"); return false; }
  if (query("AT+CFUN?", "+CFUN:") != "+CFUN: 1" && !at("AT+CFUN=1", 15000)) return false;
  if (query("AT+CPIN?", "+CPIN:") != "+CPIN: READY") { Serial.println("[MODEM] SIM not ready"); return false; }
  Serial.println("[MODEM] SIM ready");
  String reg = query("AT+CEREG?", "+CEREG:");
  int mode, state;
  if (sscanf(reg.c_str(), "+CEREG: %d,%d", &mode, &state) != 2 || (state != 1 && state != 5)) { Serial.println("[NETWORK] Waiting for registration"); return false; }
  Serial.println("[NETWORK] Registered");
  if (!at(String("AT+CGDCONT=1,\"IP\",\"") + APN + "\"") || !at("AT+CGATT=1", 20000)) return false;
  String opened = query("AT+NETOPEN?", "+NETOPEN:");
  if (opened != "+NETOPEN: 1") {
    if (opened != "+NETOPEN: 0") return false;
    sendAT("AT+NETOPEN");
    if (!waitLine("+NETOPEN: 0", until(40000))) return false;
  }
  if (!at("AT+CIPRXGET=1")) return false;
  Serial.println("[NETWORK] Packet data session open");
  return true;
}
int signalDbm() {
  // Serial transactions run exclusively on the gateway task. A missing/unknown CSQ is not a measured signal.
  static uint32_t lastRead=0;
  static int cached=0;
  const uint32_t tick=millis();
  if (lastRead && tick-lastRead < 60000) return cached;
  lastRead=tick;
  deadline=ms()+1800;
  const String response=query("AT+CSQ", "+CSQ:", 1500);
  int value=-1;
  cached=sscanf(response.c_str(),"+CSQ: %d",&value)==1 && value>=0 && value<=31 ? -113+2*value : 0;
  return cached;
}
void resetPacketSession() {
  deadline = ms() + 22000;
  disconnect();
  String opened = query("AT+NETOPEN?", "+NETOPEN:");
  if (opened == "+NETOPEN: 1") {
    sendAT("AT+NETCLOSE");
    waitLine("+NETCLOSE: 0", until(15000));
  }
}
bool syncClock() {
  deadline = ms() + 65000;
  if (!at("AT+CNTP=\"time.google.com\",0")) return false;
  sendAT("AT+CNTP");
  if (!waitLine("+CNTP: 0", until(50000))) return false;
  String s = query("AT+CCLK?", "+CCLK:");
  int y,m,d,h,mi,se,z; char sign;
  if (sscanf(s.c_str(), "+CCLK: \"%d/%d/%d,%d:%d:%d%c%d", &y,&m,&d,&h,&mi,&se,&sign,&z) != 8 ||
      y < 24 || y > 94 || m < 1 || m > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || se > 60 ||
      (sign != '+' && sign != '-') || z < 0 || z > 56) return false;
  setenv("TZ", "UTC0", 1); tzset(); struct tm t{};
  t.tm_year = y + 100; t.tm_mon = m-1; t.tm_mday=d; t.tm_hour=h; t.tm_min=mi; t.tm_sec=se;
  timeval tv{}; tv.tv_sec = mktime(&t) - (sign == '-' ? -1 : 1) * z * 900;
  return settimeofday(&tv, nullptr) == 0;
}
bool connected() { return session; }
void disconnect() {
  session = false;
  if (!contexts) return;
  mbedtls_ssl_free(&ssl); mbedtls_ssl_config_free(&conf); mbedtls_x509_crt_free(&ca);
  mbedtls_ctr_drbg_free(&rng); mbedtls_entropy_free(&entropy); contexts = false;
  // Next connection confirms and cleans socket 0 before reuse.
}
bool connectTLS(const char *hostname) {
  disconnect(); deadline = ms() + 85000;
  if (!cleanSocket()) { Serial.println("[NETWORK] Socket 0 cleanup failed"); return false; }
  host = hostname; peerClosed = false;
  sendAT(String("AT+CIPOPEN=0,\"TCP\",\"") + host + "\",443");
  if (!waitLine("+CIPOPEN: 0,0", until(30000))) { Serial.println("[NETWORK] DNS/TCP open failed"); return false; }
  mbedtls_ssl_init(&ssl); mbedtls_ssl_config_init(&conf); mbedtls_x509_crt_init(&ca);
  mbedtls_entropy_init(&entropy); mbedtls_ctr_drbg_init(&rng); contexts = true;
  const unsigned char app[] = "LumenGrid";
  int r = mbedtls_ctr_drbg_seed(&rng, mbedtls_entropy_func, &entropy, app, sizeof(app)-1);
  if (!r) r = mbedtls_x509_crt_parse(&ca, (const unsigned char*)TRUST_ROOTS, sizeof(TRUST_ROOTS));
  if (!r) r = mbedtls_ssl_config_defaults(&conf, MBEDTLS_SSL_IS_CLIENT, MBEDTLS_SSL_TRANSPORT_STREAM, MBEDTLS_SSL_PRESET_DEFAULT);
  if (!r) {
    mbedtls_ssl_conf_authmode(&conf, MBEDTLS_SSL_VERIFY_REQUIRED);
    mbedtls_ssl_conf_ca_chain(&conf, &ca, nullptr);
    mbedtls_ssl_conf_rng(&conf, mbedtls_ctr_drbg_random, &rng);
    r = mbedtls_ssl_setup(&ssl, &conf);
  }
  if (!r) r = mbedtls_ssl_set_hostname(&ssl, host);
  if (!r) { mbedtls_ssl_set_bio(&ssl, nullptr, tx, rx, nullptr); r = mbedtls_ssl_handshake(&ssl); }
  if (r || mbedtls_ssl_get_verify_result(&ssl) != 0) {
    Serial.printf("[TLS] Handshake failed (%d), certificate flags %lu\n", r, (unsigned long)mbedtls_ssl_get_verify_result(&ssl));
    disconnect(); return false;
  }
  session = true; Serial.printf("[TLS] Certificate verified for %s\n", host); return true;
}
int request(const char *method, const String &target, const String &payload, String &body) {
  body = ""; if (!session) return -1;
  deadline = ms() + 24000;
  String headers = String(method) + " " + target + " HTTP/1.1\r\nHost: " + host +
    "\r\nAccept: application/json\r\nAccept-Encoding: identity\r\nConnection: keep-alive\r\n";
  if (payload.length()) headers += "Content-Type: application/json\r\nContent-Length: " + String(payload.length()) + "\r\n";
  headers += "\r\n";
  const String *parts[] = {&headers,&payload};
  for (const String *part : parts) {
    size_t off = 0;
    while (off < part->length() && ms() < deadline) {
      int n = mbedtls_ssl_write(&ssl,(const unsigned char*)part->c_str()+off,part->length()-off);
      if (n <= 0) { session = false; return -1; } off += n;
    }
    if (off != part->length()) { session = false; return -1; }
  }
  int status = readHttp(body);
  if (status < 0 || peerClosed) session = false;
  return status;
}
}

// -------------------- Gateway.h --------------------
void gatewayBegin();

// -------------------- Gateway.cpp --------------------
#include <Preferences.h>
#include <esp_system.h>
#include <cJSON.h>
#include <esp_timer.h>
#include <esp_system.h>
#include <cmath>
#include <cstring>
#include <cstdlib>
#include <cctype>

namespace {
int64_t nowMs() { return esp_timer_get_time()/1000; }
struct Json {
  cJSON *p;
  explicit Json(const String &s) : p(cJSON_ParseWithOpts(s.c_str(), nullptr, 1)) {}
  ~Json() { cJSON_Delete(p); }
  Json(const Json&) = delete;
  const cJSON *item(const char *key) const { return cJSON_GetObjectItemCaseSensitive(p, key); }
  const char *str(const char *key) const {
    const cJSON *v = item(key);
    return cJSON_IsString(v) && v->valuestring ? v->valuestring : "";
  }
  int64_t integer(const char *key) const {
    const cJSON *v = item(key);
    if (!cJSON_IsNumber(v) || !std::isfinite(v->valuedouble) || v->valuedouble < 0 ||
        v->valuedouble > 9007199254740991.0 || std::floor(v->valuedouble) != v->valuedouble) return -1;
    return (int64_t)v->valuedouble;
  }
};
String quote(const char *s) {
  String out = "\"";
  for (; *s; s++) {
    unsigned char c = (unsigned char)*s;
    if (c=='"' || c=='\\') { out += '\\'; out += (char)c; }
    else if (c < 32) { char b[7]; snprintf(b,sizeof(b),"\\u%04x",c); out += b; }
    else out += (char)c;
  }
  return out + '"';
}
bool equal(const char *a,const char *b) { return strcmp(a,b)==0; }
bool stateOK(const char *s) { return equal(s,"ON") || equal(s,"OFF"); }
bool keyOK(const char *s) {
  if (strlen(s)!=20) return false;
  for (; *s; s++) if (!isalnum((unsigned char)*s) && *s!='-' && *s!='_') return false;
  return true;
}
bool sessionOK(const char *s) {
  if (strlen(s)!=26) return false;
  for (int i=0;i<26;i++) {
    if (i==8 || i==17) { if (s[i]!='-') return false; }
    else if (!isdigit((unsigned char)s[i]) && !(s[i]>='a' && s[i]<='f')) return false;
  }
  return true;
}
template<size_t N> void copyTo(char (&dst)[N],const char *src) { snprintf(dst,N,"%s",src); }
Preferences journal;
constexpr uint32_t recordMagic = 0x524c5931;
struct Receipt {
  uint32_t magic, sequence;
  int64_t processedAt;
  char id[21], session[27], mode[5], state[4], output[9], result[16];
};
Receipt pending{};
bool pendingSaved = false;
uint32_t bootNumber=0, bootSalt=0, linkNumber=0, highSequence=0;
char sessionId[27] = {};
String token, lastKey;
bool transportFault = false;
int64_t tokenUntil=0, lastSignIn=-100000, clockSyncAt=-100000000, sampleSent=0, serverSample=0, firstSeen=0, nextHeartbeat=0, nextPoll=0;
const char *stamp = "{\".sv\":\"timestamp\"}";
String relayPath() { return String("/") + DEVICE_ID + "/" + RELAY_ID; }
String ctPath() { return relayPath() + "/" + CT_ID; }
bool validReceipt(const Receipt &r) {
  if (r.magic!=recordMagic || r.sequence==0 || r.processedAt<=0 ||
      r.id[20] || r.session[26] || r.mode[4] || r.state[3] || r.output[8] || r.result[15]) return false;
  return keyOK(r.id) && sessionOK(r.session) && stateOK(r.state) &&
    (equal(r.mode,"TEST") || equal(r.mode,"LIVE")) &&
    (stateOK(r.output) || equal(r.output,"DISABLED") || equal(r.output,"UNKNOWN")) &&
    (equal(r.result,"INTERRUPTED") || equal(r.result,"APPLIED") || equal(r.result,"TEST_RECEIVED") ||
     equal(r.result,"OUTPUT_ERROR") || equal(r.result,"EXPIRED") || equal(r.result,"INVALID") || equal(r.result,"STORAGE_ERROR"));
}
bool startJournal() {
  if (!journal.begin("lg1relay1",false)) return false;
  uint32_t previous=journal.getUInt("boots",0);
  if (previous==UINT32_MAX || (journal.isKey("boots") && previous==0)) return false;
  bootNumber=previous+1;
  if (journal.putUInt("boots",bootNumber)!=sizeof(bootNumber) || journal.getUInt("boots",0)!=bootNumber) return false;
  bootSalt=esp_random();
  if (journal.isKey("receipt")) {
    if (journal.getBytesLength("receipt")!=sizeof(pending) || journal.getBytes("receipt",&pending,sizeof(pending))!=sizeof(pending) || !validReceipt(pending)) return false;
    pendingSaved=true;
  }
  return true;
}
bool saveReceipt() {
  return journal.putBytes("receipt",&pending,sizeof(pending))==sizeof(pending);
}
int db(const char *method,const String &path,const String &payload,String &body,bool silent=false) {
  wd::progress(wd::Database);
  String target = String("/relayStage1")+relayPath()+"/"+path+".json?auth="+token;
  if (silent) target += "&print=silent";
  int status = cell::request(method,target,payload,body);
  if (status<0) transportFault=true;
  if (status!=200 && status!=204) {
    Serial.printf("[FIREBASE] %s %s failed, HTTP %d\n",method,path.c_str(),status);
    if (status==401) { token=""; tokenUntil=0; }
    if (status==403) Serial.println("[FIREBASE] Check the assigned UID, enabled flag and rules");
  }
  return status;
}
bool signIn() {
  if (token.length() && nowMs()<tokenUntil) return true;
  if (nowMs()-lastSignIn<30000) { Serial.println("[FIREBASE] Sign-in cooldown"); return false; }
  lastSignIn=nowMs();
  wd::progress(wd::TLS);
  if (!cell::connectTLS("identitytoolkit.googleapis.com")) { clockSyncAt=-100000000; transportFault=true; return false; }
  wd::progress(wd::Authentication);
  String body, payload=String("{\"email\":")+quote(EMAIL)+",\"password\":"+quote(PASSWORD)+",\"returnSecureToken\":true}";
  int status=cell::request("POST",String("/v1/accounts:signInWithPassword?key=")+API_KEY,payload,body);
  if (status<0) transportFault=true;
  if (status!=200) { Serial.printf("[FIREBASE] Sign-in failed, HTTP %d\n",status); return false; }
  Json j(body);
  if (!equal(j.str("localId"),EXPECTED_UID)) { Serial.println("[FIREBASE] Device UID mismatch"); return false; }
  const char *duration=j.str("expiresIn"); char *end=nullptr;
  long sec=strtol(duration,&end,10);
  if (!*duration || *end || sec<180 || sec>86400 || !*j.str("idToken")) return false;
  token=j.str("idToken"); if (!token.length()) return false;
  tokenUntil=lastSignIn+(sec-120)*1000LL;
  Serial.println("[FIREBASE] Device authentication and UID check passed");
  return true;
}
bool sessionStale() { return serverSample && nowMs()-sampleSent >= 3LL*HEARTBEAT_INTERVAL; }
int64_t upperNow() {
  int64_t elapsed=nowMs()-sampleSent;
  // The server generated lastSeen between send and response. Allow a small oscillator margin.
  return serverSample+elapsed+elapsed/1000+50;
}
unsigned long appliedCaptureVersion=0;
bool extendedHealth=true;
int64_t nextCapturePoll=0;
bool pollCaptureSettings() {
  nextCapturePoll=nowMs()+30000;
  String reply;
  wd::progress(wd::Database);
  const String url=String("/stage2Capture")+ctPath()+".json?auth="+token;
  const int code=cell::request("GET",url,"",reply);
  if(code<0){transportFault=true;return false;}
  if(code!=200 || reply=="null")return true;
  Json request(reply);
  const int64_t version=request.integer("version");
  if(version<=0 || version>2147483647 || sessionStale())return true;
  if(acquisition::configure(request.integer("normalSeconds"),request.integer("diagnosticSeconds"),
      request.integer("expiresAt"),upperNow()))appliedCaptureVersion=unsigned(version);
  return true;
}
uint32_t watchdogResets=0;
const char* resetReason(){
  switch(esp_reset_reason()){
    case ESP_RST_POWERON:return "Power on";
    case ESP_RST_SW:return "Software restart";
    case ESP_RST_INT_WDT:case ESP_RST_TASK_WDT:case ESP_RST_WDT:return "Watchdog";
    case ESP_RST_BROWNOUT:return "Brownout";
    case ESP_RST_PANIC:return "Panic";
    case ESP_RST_DEEPSLEEP:return "Deep sleep";
    default:return "Other / unknown";
  }
}
bool heartbeat(bool first) {
  if (!first && sessionStale()) return false;
  const int64_t sent=nowMs();
  String payload=String("{\"session\":")+quote(sessionId)+",\"mode\":"+quote(relay::mode())+
    ",\"output\":"+quote(relay::output())+",\"heartbeatMs\":"+String(HEARTBEAT_INTERVAL)+
    ",\"commandTimeoutMs\":"+String(COMMAND_TIMEOUT)+",\"lastSeen\":"+stamp+"}";
  if(acquisition::mutex && extendedHealth){
    payload.remove(payload.length()-1);
    payload+=String(",\"capture\":{\"version\":")+String(appliedCaptureVersion)+
      ",\"normalSeconds\":"+String(acquisition::normalSeconds.load())+
      ",\"effectiveSeconds\":"+String(acquisition::captureSeconds())+
      ",\"queued\":"+String(acquisition::pendingCount.load())+
      ",\"dropped\":"+String(acquisition::dropped.load())+
      ",\"invalidWindows\":"+String(acquisition::rejected.load())+"}}";
  }
  if(extendedHealth){
    payload.remove(payload.length()-1);
    payload+=String(",\"details\":{\"uptimeSeconds\":")+String(static_cast<unsigned long>(nowMs()/1000))+
      ",\"firmwareVersion\":\"LumenGrid CT 2.1\",\"hardwareVersion\":\"ESP32-WROOM-32UE\",\"resetReason\":"+quote(resetReason())+
      ",\"watchdogResets\":"+String(watchdogResets);
    const int dbm=cell::signalDbm();
    if(dbm<0)payload+=String(",\"signalDbm\":")+String(dbm);
    payload+="}}";
  }
  String body;
  const int healthCode=db("PUT","health",payload,body);
  if(healthCode!=200){
    if(extendedHealth && (healthCode==400 || healthCode==401 || healthCode==403)){
      extendedHealth=false; // Keep compatibility with deployed Stage 1 health schemas.
      Serial.println("[CT] Retrying standard heartbeat without optional diagnostic fields");
    }
    return false;
  }
  Json j(body);
  int64_t t=j.integer("lastSeen");
  if (t<1700000000000LL || !equal(j.str("session"),sessionId) || nowMs()-sent>=HEARTBEAT_INTERVAL ||
      (!first && (sessionStale() || t<serverSample))) { Serial.println("[TIME] Unusable heartbeat time; opening a fresh session"); return false; }
  offline::trust(t);
  sampleSent=sent; serverSample=t; if (first) firstSeen=t;
  nextHeartbeat=sent+HEARTBEAT_INTERVAL;
  return true;
}
bool openService() {
  wd::progress(wd::Network);
  if (!cell::network()) { transportFault=true; return false; }
  if (nowMs()-clockSyncAt>=12LL*60*60*1000) {
    wd::progress(wd::Time);
    if (!cell::syncClock()) { Serial.println("[TIME] Modem NTP/clock failed"); return false; }
    clockSyncAt=nowMs();
  }
  if (!signIn()) return false;
  wd::progress(wd::TLS);
  if (!cell::connectTLS(DB_HOST)) { transportFault=true; clockSyncAt=-100000000; return false; }
  if (++linkNumber==0) { esp_restart(); return false; }
  snprintf(sessionId,sizeof(sessionId),"%08lx-%08lx-%08lx",(unsigned long)bootNumber,(unsigned long)bootSalt,(unsigned long)linkNumber);
  lastKey=""; highSequence=0; serverSample=0; nextPoll=0;
  String probe;
  if (db("GET","command/commandId","",probe)!=200 || !heartbeat(true)) return false;
  Serial.printf("[FIREBASE] Command monitoring started; session %s\n",sessionId);
  Serial.println("[SYSTEM] Waiting for website commands");
  return true;
}
bool deliverReceipt() {
  String path=String("acknowledgements/")+pending.mode+"/"+pending.id;
  String payload=String("{\"commandId\":")+quote(pending.id)+",\"session\":"+quote(pending.session)+
    ",\"sequence\":"+String(pending.sequence)+",\"requestedState\":"+quote(pending.state)+
    ",\"appliedState\":"+quote(pending.output)+",\"mode\":"+quote(pending.mode)+
    ",\"result\":"+quote(pending.result)+",\"processedAt\":"+String((long long)pending.processedAt)+
    ",\"acknowledgedAt\":"+stamp+"}";
  String body;
  if (db("PUT",path,payload,body,true)!=204) return false;
  if (pendingSaved && !journal.remove("receipt")) { Serial.println("[NVS] Acknowledged, but receipt cleanup failed; retrying the same ID"); return false; }
  Serial.printf("[FIREBASE] Acknowledgement uploaded: %s %s %s\n",pending.id,pending.state,pending.result);
  pending={}; pendingSaved=false; nextHeartbeat=0;
  return true;
}
bool pollCommand() {
  String body;
  if (db("GET","command/commandId","",body)!=200) return false;
  if (body=="null") return true;
  Json key(body);
  if (!cJSON_IsString(key.p) || !keyOK(key.p->valuestring)) { Serial.println("[COMMAND] Invalid command ID JSON"); return false; }
  if (lastKey==key.p->valuestring) return true;
  if (db("GET","command","",body)!=200) return false;
  if (body=="null") return true;
  Json j(body);
  if (!cJSON_IsObject(j.p)) { Serial.println("[COMMAND] Invalid command JSON"); return false; }
  const char *id=j.str("commandId"), *state=j.str("state"), *target=j.str("session");
  if (!keyOK(id)) return false;
  if (sessionStale()) return false;
  if (!equal(j.str("deviceId"),DEVICE_ID) || !equal(j.str("relay"),RELAY_ID) ||
      !equal(j.str("mode"),relay::mode()) || !equal(target,sessionId)) {
    lastKey=id; Serial.println("[COMMAND] Ignored another target, mode or session"); return true;
  }
  int64_t seq=j.integer("sequence"), issued=j.integer("issuedAt"), expires=j.integer("expiresAt");
  if (seq<=0 || seq>2147483647LL || !stateOK(state)) { lastKey=id; Serial.println("[COMMAND] Invalid sequence or state"); return true; }
  if ((uint32_t)seq<=highSequence) { lastKey=id; return true; }
  Serial.printf("[COMMAND] %s %s %s %s, ID %s\n",DEVICE_ID,relay::mode(),RELAY_ID,state,id);
  wd::progress(wd::Relay);
  highSequence=(uint32_t)seq; lastKey=id;
  pending={}; pending.magic=recordMagic; pending.sequence=highSequence;
  copyTo(pending.id,id); copyTo(pending.mode,relay::mode()); copyTo(pending.state,state); copyTo(pending.session,target);
  copyTo(pending.output,"UNKNOWN"); copyTo(pending.result,"INTERRUPTED");
  pending.processedAt=serverSample+(nowMs()-sampleSent); // Approximate device-side processing time.
  const bool valid=issued>=firstSeen && issued<=upperNow() && expires>issued && expires-issued<=COMMAND_TIMEOUT;
  // A reboot in the electrical action window leaves an honest UNKNOWN receipt, never a replay.
  pendingSaved=saveReceipt();
  const char *result="STORAGE_ERROR";
  if (pendingSaved) {
    if (!valid) result="INVALID";
    else if (sessionStale() || upperNow()>=expires) result="EXPIRED";
    else result=offline::manual(state);
  }
  copyTo(pending.result,result); copyTo(pending.output,relay::output());
  // Without an outcome commit, retain the durable INTERRUPTED record and report that
  // same conservative result to the server, so a retry after reboot stays idempotent.
  if (pendingSaved && !saveReceipt()) { copyTo(pending.result,"INTERRUPTED"); copyTo(pending.output,"UNKNOWN"); }
  if (equal(pending.result,"TEST_RECEIVED")) Serial.println("[TEST MODE] Physical relay disabled");
  Serial.printf("[COMMAND] %s; GPIO output %s\n",pending.result,pending.output);
  return true;
}
int64_t nextFramePoll=0;
String frameToSend;
uint32_t frameBackoff=4000;

// A Stage 2 authorization or schema error delays telemetry only. A broken TLS
// transport still needs the same network recovery as the relay service.
bool deferWaveform(int status) {
  frameToSend="";
  nextFramePoll=nowMs()+frameBackoff;
  frameBackoff=frameBackoff>=30000?60000:2*frameBackoff;
  Serial.printf("[CT] Waveform delivery deferred, HTTP %d\n",status);
  if(status<0)transportFault=true;
  return status>=0;
}

bool uploadWaveform() {
  waveform::Frame f{};
  nextFramePoll=nowMs()+4000;
  const int queued=acquisition::peek(f);
  if(queued<0)Serial.println("[CT] Queue integrity or storage error");
  if(queued<=0)return true;

  char id[27];
  waveform::key(f,id);
  const String channel=ctPath()+".json";
  String reply;
  wd::progress(wd::Database);
  if(frameToSend!=id) {
    int status=cell::request("GET",String("/stage2Ack")+channel+"?auth="+token,"",reply);
    if(status!=200)return deferWaveform(status);
    Json ack(reply);
    if(equal(ack.str("batchId"),id) && ack.integer("receivedAt")>0) {
      if(acquisition::acknowledge(f,id)) {
        nextFramePoll=nowMs()+100;
        frameBackoff=4000;
      } else Serial.println("[CT] Receipt matches but local cleanup failed; retaining frame");
    } else {
      // Return to the worker before sending, so a due heartbeat or command
      // poll can run between these two potentially slow cellular transfers.
      frameToSend=id;
      nextFramePoll=nowMs();
    }
    return true;
  }

  const String bootId=String(id).substring(0,17);
  String body="{\"deviceId\":"+quote(DEVICE_ID)+",\"relayId\":"+quote(RELAY_ID)+",\"ctId\":"+quote(CT_ID)+",\"batchId\":"+quote(id)+",\"bootId\":"+quote(bootId.c_str())+
    ",\"sequence\":"+String(f.sequence)+",\"uptimeMs\":"+String((long long)f.uptimeMs)+",\"timeKnown\":"+(f.timestamp?"true":"false")+
    ",\"timestamp\":"+String((long long)f.timestamp)+",\"output\":"+quote(f.output)+",\"sampleRateHz\":2000,\"sampleCount\":400,\"adcBits\":12";
  if(f.reportFormat==0x53) {
    const auto stats=acquisition::summarize(f);
    body+=String(",\"signal\":{\"offset\":")+String(stats.offset,5)+",\"rms\":"+String(stats.rms,5)+
      ",\"filteredRms\":"+String(stats.filteredRms,5)+",\"cycleMad\":"+String(stats.cycleMad,5)+
      ",\"clipped\":"+(stats.clipped?"true":"false")+",\"unstable\":"+(stats.unstable?"true":"false")+"}}";
  } else {
    body+=",\"samples\":[";
    for(unsigned i=0;i<waveform::sampleCount;i++){if(i)body+=',';body+=String(f.values[i]);}
    body+="]}";
  }
  int status=cell::request("PUT",String("/stage2Raw")+channel+"?print=silent&auth="+token,body,reply);
  frameToSend="";
  if(status!=204 && status!=200)return deferWaveform(status);
  frameBackoff=4000;
  nextFramePoll=nowMs()+4000;
  return true;
}
int64_t nextProgramPoll=0;
uint32_t receipted=0, loadedGeneration=0;
enum class SchedulePoll { Version, Payload, Receipt };
SchedulePoll schedulePoll=SchedulePoll::Version;
bool pollProgram(){
  if (!offline::storageReady) { nextProgramPoll=nowMs()+60000; return true; }
  // One cellular exchange per worker turn allows relay commands and heartbeats between phases.
  const String suffix=relayPath();
  String body;
  nextProgramPoll=nowMs()+20000;
  wd::progress(wd::Database);
  int http;
  if(schedulePoll==SchedulePoll::Version){
    http=cell::request("GET",String("/automationPrograms")+suffix+"/generation.json?auth="+token,"",body);
    if(http==200 && body!="null"){
      Json j(body);uint32_t g=0;
      if(offline::u32(j.p,g)&&g&&g!=receipted){schedulePoll=SchedulePoll::Payload;nextProgramPoll=nowMs()+100;}
    }
  }else if(schedulePoll==SchedulePoll::Payload){
    http=cell::request("GET",String("/automationPrograms")+suffix+".json?auth="+token,"",body);
    schedulePoll=SchedulePoll::Version;
    if(http==200){
      Json j(body);timeline::Plan candidate{};
      if(offline::decode(j.p,candidate)&&offline::install(candidate,j.item("site"))){
        loadedGeneration=candidate.generation;schedulePoll=SchedulePoll::Receipt;nextProgramPoll=nowMs()+100;
      }
    }
  }else{
    String receipt=String("{\"generation\":")+String(loadedGeneration)+",\"deviceId\":"+quote(DEVICE_ID)+",\"relayId\":"+quote(RELAY_ID)+",\"mode\":"+quote(relay::mode())+",\"result\":\"STORED\",\"receivedAt\":"+stamp+"}";
    http=cell::request("PUT",String("/automationReceipts")+suffix+".json?auth="+token,receipt,body);
    schedulePoll=SchedulePoll::Version;
    if(http==200||http==204)receipted=loadedGeneration;
  }
  if(http<0){transportFault=true;return false;}
  return true;
}
void worker(void*) {
  unsigned backoff=1000, transportFailures=0;
  bool online=false, commandServed=false;
  for (;;) {
    bool ok=true; transportFault=false;
    if (!online) { ok=openService(); online=ok; }
    else if (!cell::connected() || nowMs()>=tokenUntil || sessionStale()) ok=false;
    else if (pending.magic) { ok=deliverReceipt(); }
    else if (nowMs()>=nextHeartbeat) ok=heartbeat(false);
    else if(acquisition::mutex && nowMs()>=nextCapturePoll && commandServed){commandServed=false;ok=pollCaptureSettings();}
    else if(nowMs()>=nextProgramPoll && commandServed){commandServed=false;ok=pollProgram();}
    else if (nowMs()>=nextPoll && (!commandServed || nowMs()<nextFramePoll || !acquisition::mutex)) {
      commandServed=true;
      nextPoll=nowMs()+COMMAND_POLL_INTERVAL; ok=pollCommand();
      if (ok) { backoff=1000; transportFailures=0; }
    } else if(acquisition::mutex && nowMs()>=nextFramePoll) { commandServed=false;ok=uploadWaveform(); } else { wd::progress(wd::Idle); delay(30); continue; }
    wd::progress(wd::Idle);
    if (!ok) {
      online=false; cell::disconnect();
      if (transportFault && ++transportFailures>=3) {
        wd::progress(wd::Network);
        Serial.println("[NETWORK] Reopening the cellular data session after transport failures");
        cell::resetPacketSession(); transportFailures=0;
        wd::progress(wd::Idle);
      }
      Serial.printf("[RETRY] Next attempt in %u ms\n",backoff);
      delay(backoff); backoff=backoff>=30000 ? 60000 : backoff*2;
    }
  }
}
}
void gatewayBegin() {
  bool relayReady=relay::begin(); // First application action, including watchdog reboot.
  Serial.begin(115200);
  Serial.printf("\nLUMENGRID - STAGE 2\nSINGLE-CHANNEL CT MONITOR\nDevice ID: %s\nOperating Mode: %s\n",DEVICE_ID,relay::mode());
  if (!relayReady) { Serial.println("[RELAY] Failed to set inactive output; control stopped"); return; }
  Serial.printf("[RELAY] Boot output %s\n",relay::output());
  const bool canUpload = *EMAIL && *PASSWORD && *EXPECTED_UID && *API_KEY && *DB_HOST;
  if (!startJournal()) { Serial.println("[NVS] Relay journal unavailable; control stopped"); return; }

  if (!offline::begin()) Serial.println("[SCHEDULE] Control inhibited. CT acquisition can continue.");
  if (!wd::begin(canUpload)) { Serial.println("[WDT] Setup failed; control stopped"); return; }
  {Preferences counters;
   if(counters.begin("lgHealth",false)){
     watchdogResets=counters.getUInt("wd",0);
     if(strcmp(resetReason(),"Watchdog")==0 && watchdogResets<UINT32_MAX)counters.putUInt("wd",++watchdogResets);
     counters.end();
   }}
  if(!acquisition::begin(bootNumber,bootSalt)){Serial.println("[CT] Persistent acquisition unavailable; relay service stopped"); return;}
  Serial.printf("[CT] ADC1 GPIO%d acquisition enabled. Reported relay output: %s\n",CT_ADC_PIN,relay::output());
  if (!canUpload) {
    Serial.println("[CONFIG] Recording locally. Enter Firebase credentials to enable upload.");
    return;
  }
  cell::begin();
  Serial.println("[WDT] Gateway supervision started");
  if (xTaskCreate(worker,"LG1 relay",16384,nullptr,1,nullptr)!=pdPASS) {
    Serial.println("[ESP32] Gateway task allocation failed; restarting"); delay(2000); esp_restart();
  }
}

// -------------------- LumenGrid_Relay_Stage1.ino --------------------
void setup() { gatewayBegin(); }
void loop() { delay(50); } // The gateway task owns the modem and the relay.
