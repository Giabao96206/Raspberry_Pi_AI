const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const Module=require('node:module');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const env={...process.env};
process.env.SYSTEM_INSPECTION_ENABLED='true';process.env.SYSTEM_CONTROL_ENABLED='true';process.env.WHISPLAY_WEB_ENABLED='false';
let capture,asr,button,commands=[],captures=[],events=[],active;
const originalLoad=Module._load;
Module._load=function(id,parent,main){
  if(parent?.filename.endsWith('/device/system-inspection.js')){
    if(id==='fs/promises')return {...fs,access:async()=>{}};
    if(id==='child_process')return {execFile:(file,args,options,callback)=>{commands.push({file,args});queueMicrotask(()=>callback(null,'',''));}};
  }
  if(parent?.filename.endsWith('/chat-flow/system-confirmation.js')){
    if(id==='../../device/display')return {display:value=>events.push(['display',value]),onButtonPressed:fn=>button=fn,onButtonReleased:()=>{},onButtonDoubleClick:()=>{}};
    if(id==='../../device/audio')return {recordFileFormat:'wav',recordAudio:(...args)=>{captures.push(args);capture=deferred();return capture.promise;},stopRecording:()=>capture?.reject(new Error('interrupted'))};
    if(id==='../../device/vietnamese-wakeword')return {waitForWakeMicrophone:async()=>{}};
    if(id==='./text-input')return {submitTextInput:(ctx,text)=>{ctx.asrText=text;ctx.answerId++;ctx.transitionTo('answer');}};
  }
  return originalLoad.call(this,id,parent,main);
};
const tools=require('../dist/config/system-tools');
const {runSystemConfirmation}=require('../dist/core/chat-flow/system-confirmation');
Module._load=originalLoad;
const auditDirectory=fs.mkdtemp(path.join(os.tmpdir(),'vira-system-flow-'));
after(async()=>{await fs.rm(await auditDirectory,{recursive:true,force:true});for(const key of Object.keys(process.env))if(!(key in env))delete process.env[key];Object.assign(process.env,env);});
async function context(){
  if(active?.currentFlowName==='system_confirmation')active.transitionTo('sleep');
  capture=undefined;asr=deferred();commands=[];captures=[];events=[];
  process.env.MEMORY_DIR=await auditDirectory;
  const ctx={answerId:7,currentFlowName:'answer',recordingsDir:'/tmp',answerDisplayText:'',playback:deferred(),
    streamResponser:{stop:()=>events.push(['stop']),getPlayEndPromise:()=>ctx.playback.promise},
    endWakeSession:()=>{},resetToolCallDisplay:()=>{},
    streamExternalReply:async text=>{ctx.playback=deferred();events.push(['say',text]);},
    recognizeAudio:()=>asr.promise,
    transitionTo(flow){if(flow!=='system_confirmation')this.cancelSystemConfirmation?.();this.currentFlowName=flow;events.push(['state',flow]);},
  };
  tools.withSystemTurn(()=>ctx.answerId===7&&['answer','system_confirmation'].includes(ctx.currentFlowName),request=>ctx.pendingSystemAction=request,
    ()=>tools.stageSystemAction({action:'reboot'}));
  ctx.currentFlowName='system_confirmation';active=ctx;return ctx;
}
async function waiting(ctx){
  runSystemConfirmation(ctx);await tick();
  assert.equal(captures.length,0,'do not record the spoken confirmation question');
  assert.equal(commands.length,0);assert.equal(ctx.handleSystemConfirmationReply,undefined);
  ctx.playback.resolve();await tick();assert.equal(captures.length,1);assert.equal(captures[0][3],true);
}
async function finishSpeech(ctx){ctx.playback.resolve();await tick();await tick();}
test('direct voice consent executes the exact proposal after prompt and acknowledgment playback',async()=>{
  const ctx=await context();await waiting(ctx);
  assert(events.some(event=>event[0]==='say'&&event[1].includes('khởi động lại Raspberry Pi')&&event[1].includes('Xác nhận thực hiện')));
  capture.resolve('recording');asr.resolve('Xác nhận thực hiện');await tick();
  assert.equal(commands.length,0,'wait for acknowledgment speech before reboot');
  await finishSpeech(ctx);
  assert.equal(commands.length,1);assert.deepEqual(commands[0].args,['-n','--','/usr/bin/systemctl','--no-ask-password','reboot']);
  // The audit append is asynchronous; wait until the final result speech starts.
  for(let i=0;i<20&&!events.some(event=>event[0]==='say'&&event[1].includes('đã nhận yêu cầu'));i++)await new Promise(resolve=>setTimeout(resolve,5));
  await finishSpeech(ctx);assert.equal(ctx.currentFlowName,'sleep');
});
test('typed confirmation follows the same path once; repeated replies cannot execute twice',async()=>{
  const ctx=await context();await waiting(ctx);const reply=ctx.handleSystemConfirmationReply;
  assert.equal(reply('Đồng ý thực hiện'),true);assert.equal(reply('Xác nhận thực hiện'),false);
  await tick();await finishSpeech(ctx);assert.equal(commands.length,1);
  ctx.transitionTo('sleep');
});
test('no, silence and recording failure cancel without any system command',async t=>{
  const no=await context();await waiting(no);no.handleSystemConfirmationReply('Không');await tick();await finishSpeech(no);
  assert.equal(no.currentFlowName,'sleep');assert.equal(commands.length,0);
  const failed=await context();await waiting(failed);capture.reject(new Error('mic unavailable'));await tick();await finishSpeech(failed);
  assert.equal(failed.currentFlowName,'sleep');assert.equal(commands.length,0);
  t.mock.timers.enable({apis:['setTimeout']});
  try{
    const silent=await context();await waiting(silent);t.mock.timers.tick(16_000);await tick();await finishSpeech(silent);
    assert.equal(silent.currentFlowName,'sleep');assert.equal(commands.length,0);
  }finally{t.mock.timers.reset();}
});
test('button, unrelated speech or typed replacement invalidate old consent and late ASR',async()=>{
  const interrupted=await context();await waiting(interrupted);const oldRequest=interrupted.pendingSystemAction;
  button();asr.resolve('Xác nhận thực hiện');await tick();assert.equal(interrupted.currentFlowName,'listening');assert.equal(commands.length,0);
  await tools.executeConfirmedSystemAction(oldRequest);assert.equal(commands.length,0);
  const unrelated=await context();await waiting(unrelated);capture.resolve('file');asr.resolve('Nhiệt độ CPU bao nhiêu');await tick();
  assert.equal(unrelated.currentFlowName,'answer');assert.equal(unrelated.asrText,'Nhiệt độ CPU bao nhiêu');assert.equal(commands.length,0);
  const acknowledged=await context();await waiting(acknowledged);acknowledged.handleSystemConfirmationReply('Xác nhận thực hiện');await tick();
  acknowledged.answerId++;acknowledged.transitionTo('answer');await finishSpeech(acknowledged);
  assert.equal(commands.length,0,'cancel during acknowledgment prevents the command');
});
test('ambiguous consent never approves; a canceled prompt cannot restart recording',async()=>{
  const ctx=await context();await waiting(ctx);assert.equal(ctx.handleSystemConfirmationReply('ok'),false);assert.equal(commands.length,0);
  ctx.transitionTo('sleep');
  const early=await context();runSystemConfirmation(early);await tick();early.answerId++;early.transitionTo('answer');
  await finishSpeech(early);assert.equal(captures.length,0);assert.equal(commands.length,0);
});
