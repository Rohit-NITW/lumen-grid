import {databasePort} from './emulator-network.mjs';
// Run only with the isolated demo project started by npm run check.
import {assertFails, assertSucceeds, initializeTestEnvironment} from '@firebase/rules-unit-testing';
import {readFile} from 'node:fs/promises';
import {get, ref, set, update} from 'firebase/database';

const env = await initializeTestEnvironment({
  projectId: 'demo-lumengrid-waveforms',
  database: {host: '127.0.0.1', port: databasePort,
    rules: await readFile(new URL('../database.rules.json', import.meta.url), 'utf8')},
});
const device = env.authenticatedContext('gateway-a').database();
const other = env.authenticatedContext('gateway-b').database();
const operator = env.authenticatedContext('operator').database();
const guest = env.unauthenticatedContext().database();
const channel = 'LG001/RLY1/CT1';
const raw = 'stage2Raw/' + channel, ack = 'stage2Ack/' + channel;
const bootId = '00000001-aabbccdd';
const frame = {deviceId:'LG001',relayId:'RLY1',ctId:'CT1',bootId,
  sequence:1,batchId:bootId+'-00000001',uptimeMs:19000,timeKnown:true,
  timestamp:Date.now()-10*86400000,output:'OFF',sampleRateHz:2000,sampleCount:400,
  adcBits:12,samples:Array.from({length:400},(_,i)=>1998+i%4)};
const trustedWrite = (path,value) => env.withSecurityRulesDisabled(c => set(ref(c.database(),path),value));
try {
  await env.clearDatabase();
  await trustedWrite('gatewayRegistry',{
    LG001:{writerUid:'gateway-a',enabled:true},
    LG002:{writerUid:'gateway-b',enabled:true},
  });
  await trustedWrite('relayOperators/LG001/operator',true);
  await assertSucceeds(set(ref(device,raw),frame));
  await assertSucceeds(set(ref(device,raw),frame)); // Same batch resent after a lost response.
  for (const client of [operator,guest,other]) {
    await assertFails(set(ref(client,raw),frame));
    await assertFails(get(ref(client,ack)));
  }
  for (const client of [device,operator,guest,other]) await assertFails(set(ref(client,ack),{batchId:frame.batchId,receivedAt:Date.now()}));
  await assertFails(update(ref(device,raw),{timestamp:frame.timestamp+1}));
  await assertFails(update(ref(device,raw),{output:'ON'}));
  await assertFails(update(ref(operator,raw),{output:'ON'}));
  await assertFails(update(ref(device,raw),{'samples/200':1000}));
  await assertFails(update(ref(device,raw),{'samples/200':null}));
  await assertFails(set(ref(device,raw),null));
  await assertFails(get(ref(device,raw)));
  const next = {...frame,batchId:bootId+'-00000002',sequence:2,timeKnown:false,timestamp:0};
  await assertFails(set(ref(device,raw),next)); // Cannot replace before backend confirmation.
  await trustedWrite(ack,{batchId:frame.batchId,receivedAt:Date.now()});
  await assertSucceeds(get(ref(device,ack)));
  for (const invalid of [
    {...next, relayId:'RLY2'}, {...next, adcBits:11}, {...next, sampleCount:12},
    {...next, timeKnown:true}, {...next, timestamp:Date.now()},
    {...next, timeKnown:true, timestamp:Date.now()+86400000},
    {...next,sequence:0},{...next,output:'maybe'},{...next,samples:[...next.samples,0]},
    {...next,samples:next.samples.map((n,i)=>i===240?4096:n)},
    {...next,samples:next.samples.map((n,i)=>i===240?null:n)},
  ]) await assertFails(set(ref(device,raw),invalid));
  await assertSucceeds(set(ref(device,raw),next));
  await assertFails(set(ref(device,'stage2Raw/LG002/RLY1/CT1'),{...next,deviceId:'LG002'}));
  await assertFails(set(ref(device,'stage2Raw/LG001/RLY2/CT1'),{...next,relayId:'RLY2'}));
  await trustedWrite('gatewayRegistry/LG001/enabled',false);
  await assertFails(set(ref(device,raw),next));
  await assertFails(get(ref(device,ack)));
  console.log('Stage 2 registry, raw schema, whole-frame retries, protected acknowledgements and offline timestamp cases passed.');
  await trustedWrite("gatewayRegistry/LG001/enabled",true);
  await trustedWrite(raw,null);
  const {samples,...meta}=frame;
  const summary={...meta,signal:{offset:2048,rms:25.3,filteredRms:25.22,cycleMad:0.04,clipped:false,unstable:false}};
  await assertSucceeds(set(ref(device,raw),summary));
  await assertSucceeds(set(ref(device,raw),summary));
  await assertFails(set(ref(device,raw),{...summary,signal:{...summary.signal,rms:1}}));
  await assertFails(set(ref(device,raw),{...summary,samples}));
  await assertFails(set(ref(device,raw),{...summary,signal:{...summary.signal,rms:-1}}));
  await assertFails(set(ref(device,raw),frame));
  console.log("Physical summary schema, authenticated replay and raw/summary exclusivity passed.");
} finally {await env.cleanup();}
