import {databaseHost, databasePort, authHost} from './emulator-network.mjs';
// Exercise the actual email/password and RTDB REST protocol using loopback emulators.
import assert from 'node:assert/strict';
import {verifyBackend} from './web-backend.mjs';
import {initializeTestEnvironment} from '@firebase/rules-unit-testing';
import {ref,set} from 'firebase/database';
const project='demo-lumengrid-relay';
const env=await initializeTestEnvironment({projectId:project,database:{host:'127.0.0.1',port:databasePort}});
const authBase='http://'+authHost+'/identitytoolkit.googleapis.com/v1/accounts:';
async function identity(method,email,password) {
  return fetch(authBase+method+'?key=emulator-only',{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email,password,returnSecureToken:true}),
  });
}
async function signIn(label) {
  const email=label+'@example.invalid';
  const password=crypto.randomUUID();
  assert.equal((await identity('signUp',email,password)).status,200);
  assert.equal((await identity('signInWithPassword',email,password+'incorrect')).status,400);
  const response=await identity('signInWithPassword',email,password);
  assert.equal(response.status,200);
  return response.json();
}
function rtdb(path,token,method='GET',payload) {
  const url=new URL('http://'+databaseHost+'/'+path+'.json');
  url.searchParams.set('ns',project);
  if(token)url.searchParams.set('auth',token);
  return fetch(url,{method,body:payload===undefined?undefined:JSON.stringify(payload)});
}
try {
  await env.clearDatabase();
  const gateway=await signIn('gateway'), operator=await signIn('operator');
  await env.withSecurityRulesDisabled(c=>set(ref(c.database()),{
    gatewayRegistry:{LG001:{enabled:true,writerUid:gateway.localId}},
    relayOperators:{LG001:{[operator.localId]:true}},
    relayCommissioning:{LG001:{RLY1:{ctId:"CT1",manual:true,automatic:true}}},
  }));
  const health='relayStage1/LG001/RLY1/health';
  const body={session:'00000001-00000002-00000003',mode:'TEST',output:'DISABLED',heartbeatMs:15000,commandTimeoutMs:20000,lastSeen:{'.sv':'timestamp'}};
  assert.equal((await rtdb(health,gateway.idToken,'PUT',body)).status,200);
  assert.equal((await rtdb(health,operator.idToken)).status,200);
  assert.equal((await rtdb(health,operator.idToken,'PUT',body)).status,401);
  assert.equal((await rtdb(health,null)).status,401);
  await verifyBackend({gateway,operator,rtdb});
  console.log('Auth emulator Email/Password sign-in, invalid password, gateway UID, operator scope and unauthenticated REST cases passed.');
} finally {await env.cleanup();}
