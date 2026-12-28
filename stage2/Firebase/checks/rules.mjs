import {databasePort} from './emulator-network.mjs';
import {initializeTestEnvironment,assertSucceeds,assertFails} from "@firebase/rules-unit-testing";
import {readFile} from "node:fs/promises";
import {get,set,ref,serverTimestamp} from "firebase/database";
const env=await initializeTestEnvironment({projectId:"demo-lumengrid-relay",database:{
  host:"127.0.0.1",port:databasePort,rules:await readFile(new URL("../database.rules.json",import.meta.url),"utf8")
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
  const capture={version:3,normalSeconds:30,effectiveSeconds:5,queued:2,dropped:1,invalidWindows:0};
  await assertSucceeds(write(device,"health",{...health(),capture}));
  await assertFails(write(device,"health",{...health(),capture:{...capture,queued:129}}));
  await assertFails(write(device,"health",{...health(),capture:{...capture,effectiveSeconds:1}}));
  const details={uptimeSeconds:100,firmwareVersion:'LumenGrid CT 2.1',hardwareVersion:'ESP32-WROOM-32UE',resetReason:'Power on',watchdogResets:0,signalDbm:-70};
  await assertSucceeds(write(device,"health",{...health(),capture,details}));
  await assertFails(write(device,"health",{...health(),details:{...details,signalDbm:10}}));
  await assertFails(write(device,"health",{...health(),details:{...details,unknown:true}}));
  const settings="stage2Capture/LG001/RLY1/CT1";
  await env.withSecurityRulesDisabled(c=>set(ref(c.database(),settings),{version:3,normalSeconds:30,diagnosticSeconds:5,expiresAt:0}));
  await assertSucceeds(get(ref(device,settings)));
  await assertFails(set(ref(device,settings),{normalSeconds:1}));
  await assertFails(set(ref(operator,settings),{normalSeconds:10}));
  await assertFails(get(ref(outsider,settings)));
  await assertFails(get(ref(guest,settings)));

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
  // A registered operator with an online LIVE gateway still needs private channel enrollment and a trusted command writer.
  const secondSession="00000002-a1b2c3d4-00000001";
  const lh={...health(),mode:"LIVE",output:"OFF",session:secondSession};
  const live={...msg("-ExampleRelayCmd0003",1,"OFF"),mode:"LIVE",session:secondSession};
  const scoped=env.authenticatedContext("operator-one",{lumengridRelayServer:true}).database();
  const enrollment="relayCommissioning/LG001/RLY1";
  await assertSucceeds(write(device,"health",lh));
  await assertFails(set(ref(operator,enrollment),{ctId:"CT1",manual:true}));
  await assertFails(write(scoped,"command",live));
  await env.withSecurityRulesDisabled(c=>set(ref(c.database(),enrollment),{ctId:"CT2",manual:true}));
  await assertFails(write(scoped,"command",live));
  await env.withSecurityRulesDisabled(c=>set(ref(c.database(),enrollment),{ctId:"CT1",manual:true}));
  await assertFails(write(operator,"command",live));
  await assertFails(write(device,"command",live));
  await assertSucceeds(write(scoped,"command",live));
  console.log("LIVE relay enrollment, exact CT, trusted command writer and TEST mode guards passed.");
  console.log("LG001 role, validation, duplicate, ownership and read checks passed in the RTDB emulator.");
} finally { await env.cleanup(); }
