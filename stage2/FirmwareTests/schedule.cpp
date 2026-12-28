#include "../LumenGrid_Relay_Stage1/ScheduleWindow.h"
#include <cassert>
int main(){
 using namespace timeline; Plan p{};p.generation=9;p.start=1800000000;p.end=p.start+86400;p.count=2;
 p.spans[0]={p.start+100,p.start+280};p.spans[1]={p.start+400,p.start+720};p.checksum=checksum(p);
 assert(valid(p));assert(desired(p,p.start+102,false,0)==Hold);assert(desired(p,p.start+102,true,0)==On);
 assert(desired(p,p.start+290,true,0)==Off);assert(desired(p,p.start+410,true,0)==On);
 assert(desired(p,p.start+900,true,0)==Off);assert(desired(p,p.start+102,true,9)==Hold);
 assert(desired(p,p.end,true,0)==Off);assert(desired(p,p.start-1,true,0)==Hold);
 p.spans[1].from=p.start+200;p.checksum=checksum(p);assert(!valid(p));
 p.count=0;p.locked=1;p.checksum=checksum(p);assert(valid(p));
 assert(desired(p,p.start+102,false,9)==Off);
 p.locked=2;p.checksum=checksum(p);assert(valid(p));assert(desired(p,p.start+200,true,0)==Hold);
 ++p.generation;assert(!valid(p));return 0;
}
