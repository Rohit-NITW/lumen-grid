#include <cstddef>
#include "../LumenGrid_Relay_Stage1/WaveformQueue.h"
#include <cassert>
#include <filesystem>
#include <string>
#include <iostream>

int main(int argc,char**argv){
  assert(argc==2);
  namespace fs=std::filesystem;
  const char *directory=argv[1];
  assert(fs::create_directory(directory));
  waveform::Frame f{};
  f.boot=1;f.salt=23;f.sequence=1;
  f.timestamp=1790000000000LL;
  strcpy(f.output,"ON");
  {
    waveform::Queue q(directory);assert(q.append(f));assert(!q.append(f));
    f.sequence=2;assert(q.append(f));
  }
  // Uncommitted write interrupted by reboot. Visible committed records survive.
  std::string tmp=std::string(directory)+"/pending.tmp";
  FILE *file=fopen(tmp.c_str(),"wb");assert(file);fputc(1,file);fclose(file);
  waveform::Queue q(directory);waveform::Frame head{};assert(q.peek(head)==1&&head.sequence==1);
  char id[27];waveform::key(head,id);
  assert(!q.acknowledge(head,"previous-batch"));
  waveform::Frame retry{};assert(q.peek(retry)==1 && !memcmp(&head,&retry,sizeof(head)));
  assert(q.acknowledge(head,id));
  assert(q.peek(head)==1 && head.sequence==2);
  f.boot=2;f.sequence=1;assert(q.append(f));
  assert(q.peek(head)==1 && head.boot==1);
  waveform::key(head,id);assert(q.acknowledge(head,id));
  for(unsigned i=2;i<=waveform::capacity;i++){f.sequence=i;assert(q.append(f));}
  f.sequence++;assert(!q.append(f));
  for(unsigned i=1;i<=waveform::capacity;i++){
    assert(q.peek(head)==1 && head.sequence==i && head.boot==2);
    waveform::key(head,id);assert(q.acknowledge(head,id));
  }
  assert(q.peek(head)==0);
  assert(q.append(f));waveform::key(f,id);
  auto corrupt=std::string(directory)+"/"+id;
  file=fopen(corrupt.c_str(),"r+b");assert(file);fputc(0,file);fclose(file);
  assert(q.peek(head)==-1);
  std::cout<<"PASS: durable FIFO, retry identity, duplicate write, mismatched/lost acknowledgement, partial file, restart, overflow, drain, corruption detection\n";
}
