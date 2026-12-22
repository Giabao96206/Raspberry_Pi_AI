const {test}=require('node:test');const assert=require('node:assert/strict');const Module=require('node:module');
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const tick=()=>new Promise(resolve=>setImmediate(resolve));
let senderLabel,senderRead,metadataReads=[],capture,asr,read,button,privateWeb=true,captureCalls=[],bodyReads=[],events=[],chime,playback,resolveIntent,questions;
const load=Module._load;
Module._load=function(id,parent,main){
 if(parent?.filename.endsWith('/chat-flow/gmail-notification.js')){
  if(id==='../../device/display')return {display:value=>events.push(['display',value]),onButtonPressed:fn=>button=fn,onButtonReleased:()=>{},onButtonDoubleClick:()=>{}};
  if(id==='../../device/audio')return {recordFileFormat:'wav',playWakeupChime:()=>chime.promise,
   recordAudio:(...args)=>{captureCalls.push(args);capture=deferred();return capture.promise;},
   stopRecording:()=>{if(capture)capture.reject(new Error('cancelled'));}};
  if(id==='../../device/vietnamese-wakeword')return {waitForWakeMicrophone:async()=>{}};
  if(id==='../../cloud-api/gmail-read')return {readGmailSender:(id,signal)=>{metadataReads.push({id,signal});return senderRead?senderRead.promise:Promise.resolve(senderLabel);},readGmailMessage:(id,body,signal)=>{bodyReads.push({id,body,signal});read=deferred();return read.promise;}};
  if(id==='../../cloud-api/gmail-notifications')return {gmailConsent:text=> /^(?:có|đọc đi)$/i.test(text)?'accept':/^không$/i.test(text)?'decline':'other'};
  if(id==='../../cloud-api/gmail-notification-answer')return {
   interpretGmailNoticeReply:(...args)=>resolveIntent(...args),
   answerGmailNoticeQuestion:async(request,mail,includeBody,previous)=>{
    questions.push({request,mail,includeBody,previous});return 'Câu trả lời dựa trên thư vừa báo.';
   },
  };
  if(id==='../../device/web-auth')return {webDisplayIsPrivate:()=>privateWeb};
  if(id==='./text-input')return {submitTextInput:(ctx,text)=>{ctx.asrText=text;ctx.transitionTo('answer');}};
 }
 return load.call(this,id,parent,main);
};
const {runGmailNotification,resumeGmailNotification}=require('../dist/core/chat-flow/gmail-notification');
Module._load=load;
function context(){
 senderLabel='Facebook';senderRead=undefined;metadataReads=[];capture=undefined;read=undefined;captureCalls=[];bodyReads=[];events=[];asr=deferred();chime=deferred();playback=deferred();privateWeb=true;
 questions=[];resolveIntent=async()=> 'unrelated';
 return {currentFlowName:'gmail_notification',answerId:5,pendingGmailMessageId:'announced-id',recordingsDir:'/tmp',answerDisplayText:'',
  streamResponser:{stop:()=>events.push(['stop']),getPlayEndPromise:()=>playback.promise},
  endWakeSession(){this.wakeSessionActive=false;},resetToolCallDisplay:()=>{},
  async streamExternalReply(text){this.answerDisplayText=text;events.push(['say',text]);},
  recognizeAudio:()=>asr.promise,
  transitionTo(flow){if(flow!=='gmail_notification')this.cancelGmailNotification?.();this.currentFlowName=flow;events.push(['state',flow]);},
 };
}
async function waiting(ctx){runGmailNotification(ctx);await tick();assert.equal(captureCalls.length,0);
 chime.resolve();await tick();assert.equal(captureCalls.length,0,'wait for all TTS playback before mic');
 playback.resolve();await tick();assert.equal(captureCalls.length,1);assert.equal(captureCalls[0][3],true,'use local mic without wake phrase');}
test('announces, waits for playback, listens, and reads the exact notified ID only after yes',async()=>{
 const ctx=context();await waiting(ctx);assert.equal(bodyReads.length,0);
 assert.equal(metadataReads[0].id,'announced-id');
 assert(events.some(x=>x[0]==='say'&&x[1]==='Bạn có thư mới từ Facebook. Bạn muốn mình đọc hay tóm tắt?'));
 capture.resolve('file');asr.resolve('Có');await tick();assert.equal(bodyReads.length,1);
 assert.equal(bodyReads[0].id,'announced-id');assert.equal(bodyReads[0].body,true);
 read.resolve({from:'teacher@example.com',subject:'Lịch học',text:'MAIL-BODY-MARKER'});await tick();
 assert(events.some(x=>x[0]==='say'&&x[1].includes('MAIL-BODY-MARKER')));
 assert.equal(ctx.currentFlowName,'sleep');assert.equal(ctx.asrText,undefined,'mail is never routed through chat/memory');
 assert.equal(ctx.answerDisplayText,'','clear mail from idle display after reading');
});
test('no and timeout never fetch bodies and return to waiting for a wake phrase',async t=>{
 const ctx=context();await waiting(ctx);capture.resolve('file');asr.resolve('Không');await tick();
 assert.equal(bodyReads.length,0);assert.equal(ctx.currentFlowName,'sleep');
 t.mock.timers.enable({apis:['setTimeout']});t.after(()=>t.mock.timers.reset());
 const timeout=context();await waiting(timeout);t.mock.timers.tick(11000);await tick();
 assert.equal(timeout.currentFlowName,'sleep');assert.equal(bodyReads.length,0);
});
test('typed yes uses the same pending notice and cannot trigger a second read',async()=>{
 const ctx=context();await waiting(ctx);
 assert.equal(ctx.handleGmailNotificationReply('có'),true);await tick();assert.equal(bodyReads.length,1);
 assert.equal(ctx.handleGmailNotificationReply,undefined);
 read.resolve({from:'sender',subject:'subject',text:'body'});await tick();assert.equal(ctx.currentFlowName,'sleep');
});
test('button or unrelated text interrupts; delayed ASR or email cannot replace the new task',async()=>{
 const ctx=context();await waiting(ctx);button();asr.resolve('Có');await tick();
 assert.equal(ctx.currentFlowName,'listening');assert.equal(bodyReads.length,0);
 const reading=context();await waiting(reading);reading.handleGmailNotificationReply('có');await tick();
 assert.equal(bodyReads.length,1);reading.transitionTo('answer');
 assert(bodyReads[0].signal.aborted);
 read.resolve({from:'private',subject:'secret',text:'STALE-BODY'});await tick();
 assert.equal(reading.currentFlowName,'answer');assert(!events.some(x=>x[0]==='say'&&x[1].includes('STALE-BODY')));
 const unrelated=context();await waiting(unrelated);capture.resolve('file');asr.resolve('Hôm nay trời đẹp');await tick();
 assert.equal(unrelated.currentFlowName,'answer');assert.equal(unrelated.asrText,'Hôm nay trời đẹp');assert.equal(bodyReads.length,0);
});
test('unprotected web prevents announcement and reading',async()=>{
 const ctx=context();privateWeb=false;runGmailNotification(ctx);await tick();
 assert.equal(ctx.currentFlowName,'sleep');assert.equal(captureCalls.length,0);assert.equal(bodyReads.length,0);
});


test('raw sender address and missing From produce clear notices without reading the email body',async()=>{
 for(const label of ['someone@gmail.com','OpenAI','']){
  const ctx=context();senderLabel=label;await waiting(ctx);
  const notice=events.find(x=>x[0]==='say')[1];
  assert.equal(notice,label?`Bạn có thư mới từ ${label}. Bạn muốn mình đọc hay tóm tắt?`:'Bạn có email mới. Bạn muốn mình đọc hay tóm tắt?');
  assert.equal(bodyReads.length,0);ctx.transitionTo('sleep');await tick();
 }
});
test('a late From header cannot announce over a newer conversation',async()=>{
 const ctx=context();senderRead=deferred();runGmailNotification(ctx);await tick();assert.equal(metadataReads.length,1);
 ctx.transitionTo('answer');assert(metadataReads[0].signal.aborted);senderRead.resolve('STALE-SENDER');chime.resolve();playback.resolve();await tick();
 assert(!events.some(x=>x[0]==='say'));assert.equal(captureCalls.length,0);
});
test('sender metadata failure falls back to the generic consent prompt',async()=>{
 const ctx=context();senderRead=deferred();runGmailNotification(ctx);await tick();senderRead.reject(new Error('metadata timeout'));
 chime.resolve();playback.resolve();await tick();
 assert(events.some(x=>x[0]==='say'&&x[1]==='Bạn có email mới. Bạn muốn mình đọc hay tóm tắt?'));
 assert.equal(captureCalls.length,1);assert.equal(bodyReads.length,0);ctx.transitionTo('sleep');await tick();
});

test('typed summary during the announcement answers about the exact email without reading it aloud',async()=>{
 const ctx=context();resolveIntent=async(request,sender)=>{
  assert.equal(request,'tóm tắt đi');assert.equal(sender,'Facebook');return 'answer';
 };
 runGmailNotification(ctx);await tick();chime.resolve();await tick();
 assert.equal(captureCalls.length,0);
 assert.equal(ctx.handleGmailNotificationReply('tóm tắt đi'),true);await tick();
 assert.equal(bodyReads[0].id,'announced-id');assert.equal(bodyReads[0].body,true);
 read.resolve({from:'sender',subject:'subject',text:'PRIVATE-BODY'});playback.resolve();await tick();
 assert.equal(questions[0].mail.text,'PRIVATE-BODY');
 assert(events.some(x=>x[0]==='say'&&x[1]==='Câu trả lời dựa trên thư vừa báo.'));
 assert(!events.some(x=>x[0]==='say'&&x[1].includes('PRIVATE-BODY')));
 assert.equal(captureCalls.length,0);assert.equal(ctx.currentFlowName,'sleep');assert.equal(ctx.asrText,undefined);
});

test('a button interrupt and a later open question preserve the notice and recent mail context',async()=>{
 const ctx=context();await waiting(ctx);button();await tick();
 ctx.asrText='Vậy hạn cuối là bao giờ?';
 resolveIntent=async()=> 'answer';
 assert.equal(resumeGmailNotification(ctx),true);runGmailNotification(ctx);await tick();
 assert.equal(bodyReads[0].id,'announced-id');
 read.resolve({text:'Hạn cuối là thứ Sáu.'});await tick();
 assert.equal(ctx.currentFlowName,'sleep');
 ctx.asrText='Còn ai gửi vậy?';
 resolveIntent=async(request,_,previousRequest)=>{
  assert.equal(previousRequest,'Vậy hạn cuối là bao giờ?');return 'headers';
 };
 assert.equal(resumeGmailNotification(ctx),true);runGmailNotification(ctx);await tick();
 assert.equal(bodyReads[1].id,'announced-id');assert.equal(bodyReads[1].body,false);
 read.resolve({from:'sender',text:'snippet'});await tick();
 assert.equal(questions[1].includeBody,false);
 assert.equal(questions[1].previous.request,'Vậy hạn cuối là bao giờ?');
 assert.equal(ctx.currentFlowName,'sleep');
});

test('a stale intent result after interruption cannot open the old mail',async()=>{
 const ctx=context();await waiting(ctx);const intent=deferred();resolveIntent=()=>intent.promise;
 ctx.handleGmailNotificationReply('Tóm tắt giúp tôi');await tick();
 ctx.transitionTo('listening');intent.resolve('answer');await tick();
 assert.equal(bodyReads.length,0);
 ctx.gmailNotificationContext.expiresAt=Date.now()-1;
 assert.equal(resumeGmailNotification(ctx),false);
});
