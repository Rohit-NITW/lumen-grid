#pragma once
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
