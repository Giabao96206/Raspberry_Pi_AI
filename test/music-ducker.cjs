const {test}=require('node:test'),assert=require('node:assert/strict');
const {MusicDucker}=require('../dist/device/music-ducker');
const inputs=()=>[{index:5,properties:{'application.process.id':'101'},volume:{left:{value:65536},right:{value:32768}}},{index:6,properties:{'application.process.id':'202'},volume:{mono:{value:65536}}}];
test('only the music PID stream changes; capture mute and speech duck never compound or change TTS/master',async()=>{
 const calls=[];const duck=new MusicDucker(async args=>{calls.push(args);return JSON.stringify(inputs())});
 assert.equal(await duck.set(101,0,()=>true),true);assert.equal(await duck.set(101,25,()=>true),true);assert.equal(await duck.restore(()=>true),true);
 const changes=calls.filter(a=>a[0]==='set-sink-input-volume');assert.deepEqual(changes,[['set-sink-input-volume','5','0','0'],['set-sink-input-volume','5','16384','8192'],['set-sink-input-volume','5','65536','32768']]);
 assert(calls.every(a=>!a.includes('@DEFAULT_SINK@')));
});
test('missing PID, reused stream ID and stale async commands never change unrelated audio',async()=>{
 let streams=inputs(),calls=[];const duck=new MusicDucker(async args=>{calls.push(args);return JSON.stringify(streams)});
 assert.equal(await duck.set(999,25,()=>true),false);await duck.set(101,25,()=>true);
 streams[0].properties['application.process.id']='303';const before=calls.filter(c=>c[0]==='set-sink-input-volume').length;assert.equal(await duck.restore(()=>true),false);assert.equal(calls.filter(c=>c[0]==='set-sink-input-volume').length,before);
 let resolve,current=true;const delayed=new MusicDucker(args=>{if(args[0]==='-f')return new Promise(r=>resolve=r);throw Error('must not set')});
 const pending=delayed.set(101,25,()=>current);await Promise.resolve();current=false;resolve(JSON.stringify(inputs()));assert.equal(await pending,false);
});
test('stopping while ducked restores the original app volume before Pulse remembers it',async()=>{
 const calls=[];const runner=async args=>JSON.stringify(inputs());const duck=new MusicDucker(runner,args=>{calls.push(args);return JSON.stringify(inputs())});
 await duck.set(101,60,()=>true);duck.restoreBeforeStop(999);assert.equal(calls.length,0);duck.restoreBeforeStop(101);
 assert.deepEqual(calls.at(-1),['set-sink-input-volume','5','65536','32768']);assert.equal(await duck.restore(()=>true),true);
});
