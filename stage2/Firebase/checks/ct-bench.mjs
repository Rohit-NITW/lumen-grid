import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';

// External load switching is simulated by changing only the ADC amplitude.
// The gateway continues reporting TEST/DISABLED through the complete calibration.
export async function verifyCtBench({root,headers,rtdb,token,frame,waitFor}){
  const relay='relayStage1/LG001/RLY1', channel='LG001/RLY1/CT1';
  const bootId='aaaaaaaa-bbbbbbbb', session=bootId+'-00000001';
  const post=(action,body)=>fetch(root+'/'+action,{method:'POST',headers,body:JSON.stringify(body)});
  async function health(){
    const response=await rtdb(relay+'/health',token,'PUT',{session,mode:'TEST',output:'DISABLED',heartbeatMs:15000,
      commandTimeoutMs:20000,lastSeen:{'.sv':'timestamp'}});
    assert.equal(response.status,200);
  }
  async function noCommand(){
    const response=await rtdb(relay+'/command',token);
    assert.equal(response.status,200); assert.equal(await response.json(),null);
  }
  await health();
  assert.equal((await post('start',{mode:'guided'})).status,409);
  const start=await post('start',{mode:'observed',reference:null,confirmBench:true});
  assert.equal(start.status,204);
  const acceptedWindows=[];
  for(let i=0;i<6;i++){
    const state=i%2?'ON':'OFF';
    await health();
    const response=await post('collect',{observedState:state,confirmObserved:true});
    assert.equal(response.status,204);
    await delay(5200); // Actual configured backend stabilization interval.
    const batch={...frame,sequence:i+1,batchId:bootId+'-'+(i+1).toString(16).padStart(8,'0'),bootId,timestamp:Date.now(),timeKnown:true,
      uptimeMs:42000+Date.now()-frame.timestamp,output:'DISABLED',samples:Array.from({length:400},(_,n)=>Math.round(2050+(state==='ON'?21:1)*Math.sin(2*Math.PI*n/40)))};
    assert.equal((await rtdb('stage2Raw/'+channel,token,'PUT',batch)).status,200);
    await waitFor(async()=> (await (await rtdb('stage2Ack/'+channel,token)).json())?.batchId===batch.batchId,'TEST bench frame commit');
    acceptedWindows.push({state,batchId:batch.batchId,capturedAt:batch.timestamp});
    await noCommand();
  }
  const result=await (await fetch(root,{headers})).json();
  assert.equal(result.session.status,'complete');assert.equal(result.gateway.output,'DISABLED');
  assert.equal(result.profile.referenceAmps,null);assert.equal(result.profile.source,'operator-observed');
  assert.deepEqual(result.profile.observations.map(({state,batchId,capturedAt})=>({state,batchId,capturedAt})),acceptedWindows);
  assert.equal(result.rows[0].amps,null);
  console.log('Externally labelled TEST/DISABLED bench persisted six matching states, waveform IDs and capture timestamps with no relay command written.');
}
