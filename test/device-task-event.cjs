const {test}=require('node:test');const assert=require('node:assert/strict');const Module=require('module');
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
let capture,asr,button,events=[],decisions=[],recordings=0,valid=true;
const load=Module._load;
Module._load=function(id,parent,main){if(parent?.filename.endsWith('/chat-flow/device-task-event.js')){
 if(id==='../../config/device-features')return {deviceTasks:{eventCurrent:()=>valid,review:(event,stop)=>{decisions.push({event,stop});valid=false;}}};
 if(id==='../../device/display')return {display:value=>events.push(['display',value]),onButtonPressed:fn=>button=fn,onButtonReleased:()=>{},onButtonDoubleClick:()=>{}};
 if(id==='../../device/audio')return {recordFileFormat:'wav',recordAudio:()=>{recordings++;capture=deferred();return capture.promise;},stopRecording:()=>capture?.reject(Error('stopped'))};
 if(id==='../../device/vietnamese-wakeword')return {waitForWakeMicrophone:async()=>{}};
 if(id==='./text-input')return {submitTextInput:(ctx,text)=>{ctx.asrText=text;ctx.answerId++;ctx.transitionTo('answer');}};
 }return load.call(this,id,parent,main);};
const {runDeviceTaskEvent,taskReviewChoice}=require('../dist/core/chat-flow/device-task-event');Module._load=load;
function context(type='review'){
 capture=undefined;asr=deferred();events=[];decisions=[];recordings=0;valid=true;
 const ctx={currentFlowName:'device_task_event',answerId:3,recordingsDir:'/tmp',answerDisplayText:'',
  pendingDeviceTaskEvent:{id:'event',taskId:'only-this-task',revision:0,type,title:'Theo dõi cửa',source:'distance_cm',unit:'cm',value:24,at:Date.now(),quietSeconds:120},
  playback:deferred(),streamResponser:{stop:()=>{},getPlayEndPromise:()=>ctx.playback.promise},
  streamExternalReply:async text=>{ctx.playback=deferred();events.push(['say',text]);},
  endWakeSession:()=>{},resetToolCallDisplay:()=>{},recognizeAudio:()=>asr.promise,
  transitionTo(flow){if(flow!=='device_task_event')this.cancelDeviceTaskEvent?.();this.currentFlowName=flow;}
 };return ctx;
}
async function waiting(ctx){runDeviceTaskEvent(ctx);await tick();assert.equal(recordings,0);ctx.playback.resolve();await tick();assert.equal(recordings,1);}
async function finish(ctx){ctx.playback.resolve();await tick();}
test('quiet review speaks first, then captures direct consent and stops only its own task',async()=>{
 const ctx=context();await waiting(ctx);assert(events.find(v=>v[0]==='say')[1].includes('120 giây'));
 capture.resolve('recording');asr.resolve('Tắt đi');await tick();assert.equal(decisions.length,1);assert.equal(decisions[0].event.taskId,'only-this-task');assert.equal(decisions[0].stop,true);
 await finish(ctx);assert.equal(ctx.currentFlowName,'sleep');
});
test('continue resumes without starting an LLM conversation; duplicate replies are ignored',async()=>{
 const ctx=context();await waiting(ctx);const reply=ctx.handleDeviceTaskReply;assert.equal(reply('Tiếp tục'),true);assert.equal(reply('Tắt đi'),false);
 await tick();assert.equal(decisions.length,1);assert.equal(decisions[0].stop,false);await finish(ctx);assert.equal(ctx.asrText,undefined);
});
test('silence stops, button/new speech cancels review and late ASR cannot affect another task',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});try{const ctx=context();await waiting(ctx);t.mock.timers.tick(16000);await tick();await finish(ctx);assert.equal(decisions[0].stop,true);}finally{t.mock.timers.reset();}
 const next=context();await waiting(next);button();asr.resolve('Tiếp tục');await tick();assert.equal(next.currentFlowName,'listening');assert.equal(decisions.length,1);assert.equal(decisions[0].stop,true);
 const unrelated=context();await waiting(unrelated);capture.resolve('file');asr.resolve('Nhiệt độ hiện tại bao nhiêu');await tick();assert.equal(unrelated.currentFlowName,'answer');assert.equal(unrelated.asrText,'Nhiệt độ hiện tại bao nhiêu');
});
test('alerts/errors do not open a mic or turn failed measurements into absent-object claims',async()=>{
 for(const type of ['match','error','expired']){const ctx=context(type);runDeviceTaskEvent(ctx);await tick();assert.equal(recordings,0);await finish(ctx);assert.equal(ctx.currentFlowName,'sleep');if(type==='error')assert(events.some(v=>v[0]==='say'&&v[1].includes('không đọc được dữ liệu hợp lệ')));}
});
test('interruption before the question ends prevents microphone restart; review phrases are exact',async()=>{
 const ctx=context();runDeviceTaskEvent(ctx);await tick();ctx.answerId++;ctx.transitionTo('answer');await finish(ctx);assert.equal(recordings,0);assert.equal(decisions[0].stop,true);
 assert.equal(taskReviewChoice('Đừng tắt.'),'continue');assert.equal(taskReviewChoice('không, tắt đi'),'other');assert.equal(taskReviewChoice('Nếu tôi nói tắt đi thì sao'),'other');
});
