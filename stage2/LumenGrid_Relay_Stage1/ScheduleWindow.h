#pragma once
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
