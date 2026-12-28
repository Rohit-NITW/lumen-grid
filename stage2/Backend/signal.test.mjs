import test from 'node:test';
import assert from 'node:assert/strict';
import {calibrate,waveform,classify} from './signal.mjs';
const samples=Array.from({length:400},(_,i)=>Math.round(2000+200*Math.sin(i*Math.PI/20)+40*Math.sin(3*i*Math.PI/20)));
const batch={samples,sampleRateHz:2000,adcBits:12,sampleCount:400};
test('DC offset and 50 Hz waveform including third harmonic',()=>{
 const s=waveform(batch);assert.equal(s.offset,2000);assert.ok(Math.abs(s.rms-Math.hypot(200,40)/Math.sqrt(2))<0.5);
});
test('Incomplete, clipped and invalid ADC windows',()=>{
 assert.throws(()=>waveform({...batch,sampleCount:399})); assert.throws(()=>waveform({...batch,adcBits:8}));
 assert.equal(waveform({...batch,samples:[0,...samples.slice(1)]}).clipped,true);
});
test('three cycles, hysteresis, reference conversion and quality rejection',()=>{
 const p=calibrate([3,3,4],[99,100,101],5);
 assert.equal(classify({rms:100},p).amps,5);
 assert.equal(classify({rms:55},p,'OFF').state,'OFF');
 assert.equal(classify({rms:80},p).state,'ON');
 assert.equal(classify({rms:100,clipped:true},p).amps,null);
 assert.equal(classify({rms:100},calibrate([1,2,1],[90,89,90])).amps,null);
 assert.throws(()=>calibrate([10,20,30],[25,40,30],1));
});
