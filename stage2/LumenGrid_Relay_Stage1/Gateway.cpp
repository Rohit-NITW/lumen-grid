#include "Gateway.h"
#include "OfflineSchedule.h"
#include "Acquisition.h"
#include "Cellular.h"
#include "RelayControl.h"
#include "Watchdog.h"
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
