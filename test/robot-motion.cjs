const {test}=require('node:test'),assert=require('node:assert/strict'),Module=require('node:module'),{EventEmitter}=require('node:events'),{PassThrough}=require('node:stream');
const {validateMotionPlan}=require('../dist/device/robot-motion');let child,writes=[];
const original=Module._load;Module._load=function(id,parent,main){if(id==='child_process'&&parent?.filename.endsWith('/device/robot-navigation.js'))return {spawn(){child=new EventEmitter();child.stdout=new PassThrough();child.stderr=new PassThrough();child.stdin={write:line=>writes.push(JSON.parse(line)),end(){}};child.kill=()=>{};return child}};return original.call(this,id,parent,main)};
const {RobotNavigationService}=require('../dist/device/robot-navigation');Module._load=original;
const tick=()=>new Promise(r=>setImmediate(r));
test('arbitrary valid step parameters are preserved; malformed commands cannot initialize hardware',async()=>{
 const plan=validateMotionPlan([{action:'forward',seconds:5},{action:'right',degrees:73}],2);assert.equal(plan.steps[1].degrees,73);assert.equal(plan.repeat,2);
 for(const steps of [[{action:'forward',seconds:NaN}],[{action:'shell',seconds:1}],[{action:'forward',seconds:1,degrees:90}],[{action:'wait',seconds:100}]])assert.throws(()=>validateMotionPlan(steps));
 const service=new RobotNavigationService();assert.throws(()=>service.runMotionPlan([{action:'shell'}],1,()=>true));assert.equal(child,undefined);
});
test('startup readiness/current-turn gate precede motion; direct interruption sends stop instead',async()=>{
 writes=[];const service=new RobotNavigationService();let current=true;
 const request=service.runMotionPlan([{action:'forward',seconds:5},{action:'right'}],1,()=>current);
 current=false;child.stdout.write('{"event":"ready"}\n');await assert.rejects(request,/current/);assert.equal(writes.length,0);
 current=true;const started=service.runMotionPlan([{action:'forward',seconds:5},{action:'right'}],1,()=>current);await tick();const command=writes.at(-1);assert.equal(command.command,'motion_sequence');assert.equal(command.payload.steps[0].seconds,5);
 child.stdout.write(JSON.stringify({id:command.id,ok:true,result:{accepted:true,status:{mode:'motion_sequence'}}})+'\n');await started;
 service.stopActiveMotion();await tick();const stop=writes.at(-1);assert.equal(stop.command,'stop');child.stdout.write(JSON.stringify({id:stop.id,ok:true,result:{mode:'idle'}})+'\n');await tick();service.close();
});
