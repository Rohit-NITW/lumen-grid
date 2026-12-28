import {databaseHost, authHost} from './emulator-network.mjs';
// Starts the real Node service with a temporary SQLite file and local Firebase emulators.
import assert from 'node:assert/strict';
import {verifyCtBench} from './ct-bench.mjs';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {createServer} from 'node:net';
import {fileURLToPath} from 'node:url';

export async function verifyBackend({gateway, operator, rtdb}) {
  const project='demo-lumengrid-relay';
  const temp=await mkdtemp(join(tmpdir(),'lg-stage2-emulator-'));
  const listener=createServer().listen(0,'127.0.0.1');
  await once(listener,'listening');
  const port=listener.address().port;
  await new Promise(resolve=>listener.close(resolve));
  const url='http://127.0.0.1:'+port, root=url+'/api/LG001/RLY1/CT1';
  const proc=spawn(process.execPath,['--input-type=module','-e',"import {startStandalone} from './server.mjs';startStandalone({emulatedRelayTest:true});"],{
    cwd:fileURLToPath(new URL('../../Backend/',import.meta.url)),stdio:'inherit',
    env:{...process.env,PORT:String(port),GCLOUD_PROJECT:project,GOOGLE_CLOUD_PROJECT:project,
      FIREBASE_DATABASE_URL:'https://'+project+'.firebaseio.com',FIREBASE_DATABASE_EMULATOR_HOST:databaseHost,
      FIREBASE_AUTH_EMULATOR_HOST:authHost,STORE_PATH:join(temp,'test.sqlite'),
      CHANNELS_JSON:JSON.stringify([{device:'LG001',relay:'RLY1',ct:'CT1',ratedWatts:30,tariff:8,automaticCommissioned:true}])},
  });
  async function waitFor(check,description) {
    for(let i=0;i<80;i++){
      if(proc.exitCode!==null)throw Error('Backend exited '+proc.exitCode);
      if(await check())return;
      await delay(250);
    }
    throw Error('Timed out: '+description);
  }
  const headers={Authorization:'Bearer '+operator.idToken,'content-type':'application/json'};
  try{
    await waitFor(async()=>{try{return (await fetch(url+'/api/health')).ok;}catch{return false;}},'backend startup');
    assert.equal((await fetch(root)).status,401);
    assert.equal((await fetch(root,{headers:{Authorization:'Bearer '+gateway.idToken}})).status,403);
    const overview=await fetch(root,{headers});assert.equal(overview.status,200);
    assert.equal((await overview.json()).gateway.mode,'TEST');
    assert.equal((await fetch(root+'/start',{method:'POST',headers,body:'{"mode":"automatic","confirmAutomatic":true}'})).status,409);
    const commandAfterTestGuard=await rtdb('relayStage1/LG001/RLY1/command',gateway.idToken);
    assert.equal(commandAfterTestGuard.status,200);
    assert.equal(await commandAfterTestGuard.json(),null);
    const bootId='abcdef01-abcdef02', batchId=bootId+'-00000001', channel='LG001/RLY1/CT1';
    const frame={deviceId:'LG001',relayId:'RLY1',ctId:'CT1',timestamp:Date.now(),timeKnown:true,uptimeMs:42000,
      sequence:1,bootId,batchId,output:'DISABLED',sampleCount:400,sampleRateHz:2000,adcBits:12,
      samples:Array.from({length:400},(_,i)=>Math.round(2000+17*Math.sin(2*Math.PI*i/40)))};
    const upload=()=>rtdb('stage2Raw/'+channel,gateway.idToken,'PUT',frame);
    assert.equal((await upload()).status,200);
    await waitFor(async()=>{
      const ack=await rtdb('stage2Ack/'+channel,gateway.idToken);
      return ack.ok && (await ack.json())?.batchId===batchId;
    },'acknowledgement after SQLite commit');
    assert.equal((await upload()).status,200);
    await delay(5500);
    const history=await fetch(root+'/history',{headers});
    const {rows}=await history.json();
    assert.equal(rows.length,1);
    assert.equal(rows[0].id,batchId); assert.ok(rows[0].rms>11 && rows[0].rms<13);
    const csv=await fetch(root+'/history.csv',{headers});
    assert.ok((await csv.text()).includes(batchId));
    console.log('Real backend, SQLite, Firebase Auth/RTDB, waveform upload, durable acknowledgement, retry, TEST calibration guard, history and CSV passed.');
    await verifyCtBench({root,headers,rtdb,token:gateway.idToken,frame,waitFor});
    // Synthetic LIVE heartbeat is confined to this loopback-only demo namespace.
    const relay='relayStage1/LG001/RLY1',session=bootId+'-00000001';
    const heartbeat=async output=>{
      const r=await rtdb(relay+'/health',gateway.idToken,'PUT',{session,mode:'LIVE',output,heartbeatMs:15000,commandTimeoutMs:20000,lastSeen:{'.sv':'timestamp'}});
      assert.equal(r.status,200);
    };
    await heartbeat('OFF');
    const start=await fetch(root+'/start',{method:'POST',headers,body:JSON.stringify({mode:'automatic',confirmAutomatic:true,reference:0.15})});
    assert.equal(start.status,204);
    const report=async()=> (await fetch(root,{headers})).json();
    for(let i=0;i<6;i++) {
      const state=i%2?'ON':'OFF';
      let cmd;
      await waitFor(async()=>{
        cmd=await (await rtdb(relay+'/command',gateway.idToken)).json();
        const s=(await report()).session;if(s.status==='failed')throw Error(s.message);
        return cmd?.sequence===i+1;
      },'automatic calibration command '+(i+1));
      assert.equal(cmd.state,state);
      const receipt={commandId:cmd.commandId,session,mode:'LIVE',sequence:cmd.sequence,requestedState:state,appliedState:state,
        result:'APPLIED',processedAt:Date.now(),acknowledgedAt:{'.sv':'timestamp'}};
      assert.equal((await rtdb(relay+'/acknowledgements/LIVE/'+cmd.commandId,gateway.idToken,'PUT',receipt)).status,200);
      await heartbeat(state);
      await waitFor(async()=>{const s=(await report()).session;return s.armed && Date.now()>s.armed;},'post-ack stabilization');
      const batch={...frame,sequence:i+2,batchId:bootId+'-'+(i+2).toString(16).padStart(8,'0'),timestamp:Date.now(),
        uptimeMs:42000+Date.now()-frame.timestamp,output:state,samples:Array.from({length:400},(_,n)=>Math.round(2000+(state==='ON'?18:1)*Math.sin(2*Math.PI*n/40)))};
      assert.equal((await rtdb('stage2Raw/'+channel,gateway.idToken,'PUT',batch)).status,200);
      await waitFor(async()=>(await (await rtdb('stage2Ack/'+channel,gateway.idToken)).json())?.batchId===batch.batchId,'calibration frame commit');
    }
    const calibrated=await report();
    assert.equal(calibrated.session.status,'complete'); assert.equal(calibrated.profile.referenceAmps,0.15);
    console.log('Six scoped relay commands, six Firebase receipts, timed captures, three OFF/ON cycles and persisted low-current calibration passed in virtual hardware.');
  }finally{
    if(proc.exitCode===null && proc.signalCode===null){const done=once(proc,'exit');proc.kill('SIGTERM');await done;}
    await rm(temp,{recursive:true,force:true});
  }
}
