import {databaseHost, databasePort} from './emulator-network.mjs';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {initializeTestEnvironment} from '@firebase/rules-unit-testing';
import {ref,set} from 'firebase/database';
import {firebaseTransport} from '../../Backend/transport.mjs';

const project='demo-lumengrid-scope',channel={device:'LG001',relay:'RLY1',ct:'CT1'};
if(process.env.FIREBASE_DATABASE_EMULATOR_HOST!==databaseHost) throw Error('Run inside the loopback emulator');
const requireAdmin=createRequire(new URL('../../Backend/package.json',import.meta.url));
const {deleteApp,getApp}=requireAdmin('firebase-admin/app');
const io=firebaseTransport({projectId:project,databaseURL:'https://'+project+'.firebaseio.com'});
const env=await initializeTestEnvironment({projectId:project,database:{host:'127.0.0.1',port:databasePort,rules:await readFile(new URL('../database.rules.json',import.meta.url),'utf8')}});
try{
  const health={mode:'TEST',session:'00000001-aabbccdd-00000002',output:'DISABLED',heartbeatMs:15000,commandTimeoutMs:20000,lastSeen:Date.now()};
  await env.clearDatabase();
  await env.withSecurityRulesDisabled(c=>set(ref(c.database()),{
    gatewayRegistry:{LG001:{writerUid:'test-device',enabled:true}},
    relayOperators:{LG001:{'test-operator':true}},
    relayStage1:{LG001:{RLY1:{health}}},
  }));
  await assert.rejects(io.issue(channel,'unassigned-uid',health,null,'OFF'),/permission.denied/i);
  const id=await io.issue(channel,'test-operator',health,null,'OFF');
  assert.match(id,/^[-a-zA-Z0-9_]{20}$/);
  assert.equal((await io.status(channel)).command.commandId,id);
  console.log('Rules reject the actual backend scoped command writer for an unassigned UID and accept the assigned operator.');
}finally{await deleteApp(getApp());await env.cleanup();}
