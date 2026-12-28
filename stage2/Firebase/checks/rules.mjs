import {initializeTestEnvironment,assertSucceeds,assertFails} from "@firebase/rules-unit-testing";
import {readFile} from "node:fs/promises";
import {get,set,ref,serverTimestamp} from "firebase/database";
const env=await initializeTestEnvironment({projectId:"demo-lumengrid-relay",database:{
  host:"127.0.0.1",port:9000,rules:await readFile(new URL("../database.rules.json",import.meta.url),"utf8")
}});
const device=env.authenticatedContext("board-lg001").database();
const operator=env.authenticatedContext("operator-one").database();
const outsider=env.authenticatedContext("unassigned-user").database();
const guest=env.unauthenticatedContext().database();
const base="relayStage1/LG001/RLY1", session="00000001-a1b2c3d4-00000001";
const write=(db,path,value)=>set(ref(db,base+"/"+path),value);
const a="-ExampleRelayCmd0001", b="-ExampleRelayCmd0002";
const msg=(id,sequence,state)=>({commandId:id,deviceId:"LG001",relay:"RLY1",session,mode:"TEST",state,sequence,
  issuedAt:serverTimestamp(),expiresAt:Date.now()+16000});
const health=()=>({session,mode:"TEST",output:"DISABLED",lastSeen:serverTimestamp(),commandTimeoutMs:20000,heartbeatMs:15000});
try {
  await env.clearDatabase();
  await env.withSecurityRulesDisabled(async c=>set(ref(c.database()),{
    gatewayRegistry:{LG001:{enabled:true,writerUid:"board-lg001"}},relayOperators:{LG001:{"operator-one":true}}}));
  await assertSucceeds(write(device,"health",health()));
  await assertFails(write(device,"health",{...health(),output:"ON"}));
  await assertFails(write(operator,"health",health()));
  await assertFails(get(ref(guest,base+"/health")));
  await assertFails(set(ref(operator,"relayOperators/LG001/someone"),true));
  await assertFails(set(ref(outsider,"gatewayRegistry/LG001/writerUid"),"unassigned-user"));
  await assertFails(write(device,"command",msg(a,1,"ON")));
  await assertFails(write(outsider,"command",msg(a,1,"ON")));
  await assertFails(write(operator,"command",{...msg(a,1,"ON"),mode:"LIVE"}));
  await assertFails(write(operator,"command",{...msg(a,1,"ON"),deviceId:"LG002"}));
  await assertFails(write(operator,"command",{...msg(a,1,"ON"),expiresAt:Date.now()-1000}));
  await assertFails(write(operator,"command",{...msg(a,1,"ON"),extra:1}));
  await assertSucceeds(write(operator,"command",msg(a,1,"ON")));
  await assertFails(write(operator,"command",msg(b,2,"OFF")));
  await assertFails(write(operator,"command",null));
  const receipt={commandId:a,sequence:1,session,mode:"TEST",requestedState:"ON",appliedState:"DISABLED",
    result:"TEST_RECEIVED",processedAt:Date.now(),acknowledgedAt:serverTimestamp()};
  await assertFails(write(operator,"acknowledgements/TEST/"+a,receipt));
  await assertFails(write(device,"acknowledgements/TEST/"+a,{...receipt,result:"APPLIED",appliedState:"ON"}));
  await assertFails(write(device,"acknowledgements/LIVE/"+a,receipt));
  await assertSucceeds(write(device,"acknowledgements/TEST/"+a,receipt));
  await assertSucceeds(write(device,"acknowledgements/TEST/"+a,receipt));
  await assertFails(write(device,"acknowledgements/TEST/"+a,{...receipt,requestedState:"OFF"}));
  await assertSucceeds(write(operator,"command",msg(b,2,"OFF")));
  await assertSucceeds(write(operator,"websiteTest",{commandId:a,deviceId:"LG001",relay:"RLY1",mode:"WEB_ONLY",state:"OFF",issuedAt:serverTimestamp()}));
  await assertFails(set(ref(operator,"relayStage1/LG002/RLY1/command"),msg(a,1,"ON")));
  await assertSucceeds(get(ref(operator,base+"/acknowledgements/TEST/"+a)));
  console.log("LG001 role, validation, duplicate, ownership and read checks passed in the RTDB emulator.");
} finally { await env.cleanup(); }
