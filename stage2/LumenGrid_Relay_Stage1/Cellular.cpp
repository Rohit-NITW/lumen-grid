#include "Cellular.h"
#include "Config.h"
#include "TrustRoots.h"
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
