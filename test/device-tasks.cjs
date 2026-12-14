const {test}=require('node:test');const assert=require('node:assert/strict');
const {DeviceTaskEngine}=require('../dist/core/device-tasks');
function fixture(){let now=10000,value=80,reads=0,releases=0,fail=false,at;
 const engine=new DeviceTaskEngine(()=>now);
 engine.registerSource({name:'range',unit:'cm',description:'test range',minimumPollSeconds:.5,
  read:async()=>{reads++;if(fail)throw Error('sensor unavailable');return {value,at:at??now};},release:()=>releases++});
 const spec={source:'range',operator:'lt',threshold:30,title:'Watch',quietSeconds:5,maxSeconds:60,pollSeconds:.5};
 return {engine,spec,setValue:n=>value=n,setFailure:n=>fail=n,setAt:n=>at=n,
  advance:async(ms=500)=>{now+=ms;await engine.tick();},reads:()=>reads,releases:()=>releases};
}
test('conditions use arbitrary parameters, three fresh samples and one-shot release',async()=>{
 const f=fixture();const task=await f.engine.create({...f.spec,threshold:47});f.setValue(46);
 await f.advance();await f.advance();assert.equal(f.engine.nextEvent(),undefined);
 await f.advance();const event=f.engine.nextEvent();assert.equal(event.type,'match');assert.equal(event.value,46);
 assert.equal(f.engine.list()[0].state,'completed');assert(f.releases()>0);
 await f.advance();assert.equal(f.engine.nextEvent(),undefined);assert.equal(event.taskId,task.id);
});
test('multiple source types/operators compose with registered actions, without hardcoded utterances',async()=>{
 const f=fixture();let calls=0;f.engine.registerFeature({name:'safe_feature',description:'test',run:async()=>{calls++;return 'applied';}});
 await f.engine.create({...f.spec,operator:'gte',threshold:70,onMatch:'safe_feature'});
 for(let i=0;i<3;i++)await f.advance();assert.equal(calls,1);assert.equal(f.engine.nextEvent().actionResult,'applied');
 await assert.rejects(f.engine.create({...f.spec,onMatch:'reboot'}),/đăng ký/);
 await assert.rejects(f.engine.create({...f.spec,source:'arbitrary_python'}),/hợp lệ/);
});
test('repeated crossings need hysteresis; remaining near the threshold does not spam',async()=>{
 const f=fixture();await f.engine.create({...f.spec,repeat:true,quietSeconds:30});f.setValue(29);
 for(let i=0;i<3;i++)await f.advance();assert.equal(f.engine.nextEvent().type,'match');
 for(let i=0;i<3;i++)await f.advance();assert.equal(f.engine.nextEvent(),undefined);
 f.setValue(30.1);await f.advance();f.setValue(29);for(let i=0;i<3;i++)await f.advance();assert.equal(f.engine.nextEvent(),undefined);
 f.setValue(40);await f.advance();f.setValue(20);for(let i=0;i<3;i++)await f.advance();assert.equal(f.engine.nextEvent().type,'match');
});
test('quiet timeout pauses, asks locally, can resume, and maximum duration remains fixed',async()=>{
 const f=fixture();const task=await f.engine.create({...f.spec,maxSeconds:10});await f.advance(5000);
 const review=f.engine.nextEvent();assert.equal(review.type,'review');assert.equal(f.engine.list()[0].state,'review');
 const count=f.reads();await f.advance(500);assert.equal(f.reads(),count,'paused task does not sample');
 f.engine.review(review,false);assert.equal(f.engine.list()[0].state,'running');
 await f.advance(5000);assert.equal(f.engine.nextEvent().type,'expired');assert.equal(f.engine.list()[0].expiresAt,20000);
 assert.equal(task.id,f.engine.list()[0].id);
});
test('quiet stop policy and sensor failure are different events',async()=>{
 const f=fixture();await f.engine.create({...f.spec,onTimeout:'stop'});await f.advance(5000);assert.equal(f.engine.nextEvent().type,'expired');
 const g=fixture();g.setFailure(true);await assert.rejects(g.engine.create(g.spec));assert.equal(g.engine.list().length,0);
 g.setFailure(false);await g.engine.create(g.spec);g.setFailure(true);for(let i=0;i<3;i++)await g.advance();
 assert.equal(g.engine.nextEvent().type,'error');assert.equal(g.engine.list()[0].state,'failed');
});
test('stale/duplicate samples never satisfy a condition and cannot be interpreted as no object',async()=>{
 const f=fixture();f.setValue(10);await f.engine.create(f.spec);f.setAt(10000);
 await f.advance();for(let i=0;i<3;i++)await f.advance();assert.equal(f.engine.nextEvent().type,'error');
 const g=fixture();g.setAt(1);await assert.rejects(g.engine.create(g.spec),/phép đo/);
});
test('stop invalidates queued events and late async results; concurrent ticks never overlap',async()=>{
 const f=fixture();const task=await f.engine.create(f.spec);f.setValue(20);for(let i=0;i<3;i++)await f.advance();
 f.engine.stop(task.id);assert.equal(f.engine.nextEvent(),undefined);
 let resolve,reads=0;const engine=new DeviceTaskEngine(()=>10000);
 engine.registerSource({name:'slow',unit:'x',description:'slow',minimumPollSeconds:.5,read:()=>{reads++;return reads===1?Promise.resolve({value:10,at:10000}):new Promise(r=>resolve=r);}});
 const t=await engine.create({...f.spec,source:'slow'});const tick=engine.tick();await engine.tick();assert.equal(reads,2);
 engine.stop(t.id);resolve({value:1,at:10000});await tick;assert.equal(engine.nextEvent(),undefined);
});
test('canceled creation cannot leave a worker/task running, and limits are enforced',async()=>{
 const f=fixture();await assert.rejects(f.engine.create(f.spec,()=>false),/thay thế/);assert.equal(f.engine.list().length,0);assert(f.releases()>0);
 for(const bad of [{pollSeconds:.1},{maxSeconds:Infinity},{quietSeconds:0},{onTimeout:'exec'},{repeat:'yes'}])await assert.rejects(f.engine.create({...f.spec,...bad}));
 for(let i=0;i<8;i++)await f.engine.create({...f.spec,title:'Task '+i});await assert.rejects(f.engine.create(f.spec),/8 tác vụ/);
 f.engine.close();assert(f.engine.list().every(t=>t.state==='stopped'));
});
test('stop-all also clears undelivered notifications from already-completed tasks',async()=>{
 const f=fixture();await f.engine.create(f.spec);f.setValue(10);for(let i=0;i<3;i++)await f.advance();
 assert.equal(f.engine.list()[0].state,'completed');f.engine.stop('all');assert.equal(f.engine.nextEvent(),undefined);
});
test('a slow network source does not block another sensor or overlap itself',async()=>{
 let now=10000,resolve,reads=0;const engine=new DeviceTaskEngine(()=>now);
 engine.registerSource({name:'slow',unit:'x',description:'network',minimumPollSeconds:.5,read:()=>++reads===1?Promise.resolve({value:0,at:now}):new Promise(r=>resolve=r)});
 engine.registerSource({name:'fast',unit:'cm',description:'range',minimumPollSeconds:.5,read:async()=>({value:10,at:now})});
 const spec={operator:'lt',threshold:30,title:'test',quietSeconds:30,maxSeconds:60,pollSeconds:.5};
 await engine.create({...spec,source:'slow'});await engine.create({...spec,source:'fast'});
 const pending=engine.tick();await new Promise(r=>setImmediate(r));
 now+=500;await engine.tick();now+=500;await engine.tick();
 assert.equal(engine.nextEvent().source,'fast');assert.equal(reads,2);
 resolve({value:0,at:now});await pending;engine.close();
});
test('task-relative timer sources keep independent start times and support delayed features',async()=>{
 let now=10000;const engine=new DeviceTaskEngine(()=>now);
 engine.registerSource({name:'timer',unit:'seconds',description:'elapsed',minimumPollSeconds:.5,perTask:true,confirmSamples:1,
  read:async startedAt=>({value:(now-startedAt)/1000,at:now})});
 const spec={source:'timer',operator:'gte',threshold:3,title:'Delayed action',quietSeconds:10,maxSeconds:30,pollSeconds:.5};
 const first=await engine.create(spec);now+=1000;const second=await engine.create(spec);
 now+=2000;await engine.tick();assert.equal(engine.nextEvent().taskId,first.id);assert.equal(engine.nextEvent(),undefined);
 now+=1000;await engine.tick();assert.equal(engine.nextEvent().taskId,second.id);
});
