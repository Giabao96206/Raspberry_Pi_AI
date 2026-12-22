// Never let fixture turns touch the owner's USB archive, even when .env enables it.
process.env.MEMORY_ARCHIVE_DIR='';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
let active,recordResult,recordReject,asrResolve,chimeDone,updates=[],stops=[];
function stub(id,exports) {
  const file=require.resolve(id);
  require.cache[file]={id:file,filename:file,loaded:true,exports};
}
const noop=()=>{};
const display={display:value=>updates.push(value),getCurrentStatus:()=>({text:''}),isButtonDown:()=>true,
  onButtonPressed:noop,onButtonReleased:noop,onButtonDoubleClick:noop,onCameraCapture:noop,onTextInput:noop};
stub('../dist/device/display',display);
stub('../dist/device/audio',{
  stopRecording:()=>{stops.push(`record:${active.answerId}`);},
  recordAudioManually:()=>({result:recordResult,stop:noop}),recordFileFormat:'wav',
  playWakeupChime:()=>new Promise(resolve=>{chimeDone=resolve;}),
});
stub('../dist/device/music-player',{stopMusicPlayback:()=>stops.push('music'),pauseMusicForConversation:()=>stops.push('music'),hasPausedMusic:()=>false});
stub('../dist/core/chat-flow/camera-mode',{resetCameraModeControl:()=>stops.push('camera')});
stub('../dist/cloud-api/server',{});
stub('../dist/cloud-api/llm',{isImMode:false});
stub('../dist/core/Knowledge',{});stub('../dist/cloud-api/knowledge',{});
stub('../dist/utils/dir',{cameraDir:'/tmp',memoryDir:'/tmp'});stub('../dist/utils/image',{});
stub('../dist/cloud-api/whisplay-im/whisplay-im',{});
stub('../dist/utils',{DEFAULT_EMOJI:'🙂'});stub('../dist/config/local-memory',{});
const {submitTextInput}=require('../dist/core/chat-flow/text-input');
const {flowStates}=require('../dist/core/chat-flow/states');

function context(flow) {
  updates=[];stops=[];
  active={currentFlowName:flow,answerId:10,asrText:'old',recordingsDir:'/tmp',
    streamResponser:{stop:()=>stops.push('speech')},wakeSessionActive:true,
    endWakeSession(){this.wakeSessionActive=false;this.endAfterAnswer=false;},
    transitionTo(flow){this.currentFlowName=flow;this.transitions.push(flow);},
    recognizeAudio:()=>new Promise(resolve=>{asrResolve=resolve;}),
    transitions:[],enterMusicAfterAnswer:true,musicDisplayText:'old song',isFromWakeListening:true,
    pendingApprovalRequest:null};
  return active;
}

test('typed questions replace speech, music and other active flows',()=>{
  for(const flow of ['sleep','answer','music','external_answer','camera','wake_listening','listening','asr']) {
    const ctx=context(flow);submitTextInput(ctx,'  Câu hỏi mới  ');
    assert.equal(ctx.answerId,11);assert.equal(ctx.asrText,'Câu hỏi mới');
    assert.equal(ctx.currentFlowName,'answer');assert.equal(ctx.wakeSessionActive,false);
    assert.equal(ctx.enterMusicAfterAnswer,false);
    assert.deepEqual(stops,['speech','music','record:11','camera']);
    assert.equal(updates.at(-1).text_input_enabled,true);
  }
});

test('empty input does not interrupt anything',()=>{
  const ctx=context('music');submitTextInput(ctx,' ');
  assert.equal(ctx.answerId,10);assert.deepEqual(stops,[]);assert.equal(ctx.currentFlowName,'music');
});

test('typed mail follow-ups reach the notification flow during speech and after it ends',()=>{
  const speaking=context('gmail_notification');
  const replies=[];
  speaking.handleGmailNotificationReply=text=>{replies.push(text);return true;};
  submitTextInput(speaking,'tóm tắt đi');
  assert.deepEqual(replies,['tóm tắt đi']);
  assert.equal(speaking.currentFlowName,'gmail_notification');
  assert.deepEqual(stops,[]);

  const idle=context('sleep');
  idle.gmailNotificationContext={messageId:'announced-id',expiresAt:Date.now()+120000};
  const original=process.env.WHISPLAY_WEB_ENABLED;
  process.env.WHISPLAY_WEB_ENABLED='false';
  try {
    submitTextInput(idle,'Có hẹn ngày nào không?');
    flowStates.answer(idle);
    assert.deepEqual(idle.transitions,['answer','gmail_notification']);
    assert.equal(idle.pendingGmailNotificationReply,'Có hẹn ngày nào không?');
    assert.equal(idle.gmailNotificationContext.messageId,'announced-id');
  } finally {
    if(original===undefined) delete process.env.WHISPLAY_WEB_ENABLED;
    else process.env.WHISPLAY_WEB_ENABLED=original;
  }
});

test('a direct typed system confirmation is consumed before interrupting the current flow',()=>{
  const ctx=context('system_confirmation');const replies=[];
  ctx.handleSystemConfirmationReply=text=>{replies.push(text);return text==='Xác nhận thực hiện';};
  submitTextInput(ctx,'Xác nhận thực hiện');assert.deepEqual(replies,['Xác nhận thực hiện']);
  assert.equal(ctx.answerId,10);assert.equal(ctx.currentFlowName,'system_confirmation');assert.deepEqual(stops,[]);
  submitTextInput(ctx,'Nhiệt độ CPU bao nhiêu');assert.equal(ctx.answerId,11);assert.equal(ctx.currentFlowName,'answer');
});

test('a model proposal finishes the answer and enters local confirmation without executing',async()=>{
  const saved={...process.env};process.env.SYSTEM_INSPECTION_ENABLED='true';process.env.SYSTEM_CONTROL_ENABLED='true';process.env.WHISPLAY_WEB_ENABLED='false';
  const {stageSystemAction,cancelSystemAction}=require('../dist/config/system-tools');
  const server=require('../dist/cloud-api/server');
  const memory=require('../dist/config/local-memory');
  const images=require('../dist/utils/image');
  const oldServer={...server},oldMemory={...memory},oldImages={...images};
  let ctx;
  try{
    Object.assign(memory,{prepareMemoryPrompt:async()=>'',withMemoryTurn:(_text,_isCurrent,run)=>run(),autoSaveExchange:()=>{}});
    Object.assign(images,{clearPendingCapturedImgForChat:()=>{},getLatestDisplayImg:()=>''});
    server.chatWithLLMStream=async(_prompt,_partial,end)=>{stageSystemAction({action:'reboot'});end();};
    ctx=context('answer');Object.assign(ctx,{knowledgePrompts:[],resetToolCallDisplay:()=>{},updateAnswerDisplayText:()=>{},
      streamResponser:{partial:()=>{},endPartial:()=>{},getPlayEndPromise:()=>Promise.resolve(),stop:()=>{}}});
    flowStates.answer(ctx);await tick();await tick();
    assert.equal(ctx.currentFlowName,'system_confirmation');assert.equal(ctx.pendingSystemAction.action,'reboot');
    assert.equal(ctx.enterMusicAfterAnswer,false);
  }finally{
    cancelSystemAction(ctx?.pendingSystemAction);
    for(const [object,old]of [[server,oldServer],[memory,oldMemory],[images,oldImages]]){for(const key of Object.keys(object))delete object[key];Object.assign(object,old);}
    for(const key of Object.keys(process.env))if(!(key in saved))delete process.env[key];Object.assign(process.env,saved);
  }
});

test('late manual recording success or failure cannot replace the typed question',async()=>{
  for(const fail of [false,true]) {
    const ctx=context('listening');let resolve;
    recordResult=new Promise((ok,bad)=>{resolve=ok;recordReject=bad;});
    flowStates.listening(ctx);submitTextInput(ctx,'Tin nhắn mới');
    if(fail)recordReject(new Error('recording stopped'));else resolve();
    await tick();assert.deepEqual(ctx.transitions,['answer']);assert.equal(ctx.asrText,'Tin nhắn mới');
  }
});

test('late ASR result cannot overwrite a newer typed question',async()=>{
  const ctx=context('asr');flowStates.asr(ctx);
  submitTextInput(ctx,'Tin nhắn mới');asrResolve('ghi âm cũ');await tick();
  assert.deepEqual(ctx.transitions,['answer']);assert.equal(ctx.asrText,'Tin nhắn mới');
});

test('typing cancels pending approval and its old timer cannot overwrite the new reply',async()=>{
  const ctx=context('approval');const responses=[];
  ctx.pendingApprovalRequest={title:'Confirm',text:'test',timeoutMs:15,respond:value=>responses.push(value)};
  flowStates.approval(ctx);submitTextInput(ctx,'Tin nhắn mới');
  const count=updates.length;await new Promise(resolve=>setTimeout(resolve,30));
  assert.deepEqual(responses,[false]);assert.equal(updates.length,count);
  assert.equal(ctx.currentFlowName,'answer');
});

test('a due reminder shows its text immediately and a newer question can interrupt before speech',async()=>{
  const ctx=context('external_answer');
  ctx.pendingExternalReply='Đến giờ rồi bạn ơi. Học Toán.';
  ctx.pendingExternalEmoji='⏰';
  ctx.pendingExternalChime=true;
  ctx.resetToolCallDisplay=noop;
  ctx.streamExternalReply=async()=>assert.fail('An interrupted reminder must not start speech');
  flowStates.external_answer(ctx);
  assert.equal(updates.at(-1).text,'Đến giờ rồi bạn ơi. Học Toán.');
  submitTextInput(ctx,'Câu hỏi mới');
  chimeDone();
  await tick();
  assert.deepEqual(ctx.transitions,['answer']);
});


test('VAD no-speech windows skip recognition and keep an active wake session listening',async()=>{
  const old=process.env.SHERPA_VAD_ENABLED;
  process.env.SHERPA_VAD_ENABLED='true';
  try {
    const ctx=context('wake_listening');
    ctx.wakeRecordMaxSec=8;
    ctx.shouldContinueWakeSession=()=>true;
    const audio=require('../dist/device/audio');
    audio.recordAudio=async()=>{throw Object.assign(new Error('No speech'),{code:'NO_SPEECH'});};
    flowStates.wake_listening(ctx);await tick();
    assert.deepEqual(ctx.transitions,['wake_listening']);
    assert.equal(ctx.wakeSessionActive,true);
    ctx.transitions=[];ctx.shouldContinueWakeSession=()=>false;
    flowStates.wake_listening(ctx);await tick();
    assert.deepEqual(ctx.transitions,['sleep']);assert.equal(ctx.wakeSessionActive,false);
  } finally {
    if(old===undefined)delete process.env.SHERPA_VAD_ENABLED;else process.env.SHERPA_VAD_ENABLED=old;
  }
});

test('rejected Gmail tool attempts retain ordinary archive turns; successful private results opt out',async()=>{
 const server=require('../dist/cloud-api/server'),memory=require('../dist/config/local-memory'),images=require('../dist/utils/image'),archive=require('../dist/memory/archive');
 const saved=[server,memory,images,archive].map(object=>[object,{...object}]);
 try{
  Object.assign(memory,{prepareMemoryPrompt:async()=>'',withMemoryTurn:(_text,_current,run)=>run(),autoSaveExchange:()=>{}});
  Object.assign(images,{clearPendingCapturedImgForChat:noop,getLatestDisplayImg:()=>''});
  for(const result of [undefined,'[error] Chưa có yêu cầu đọc thư','[success]','[response]']){
   let privateCalls=0,finished=0;
   Object.assign(archive,{archiveEnabled:()=>true,trackArchiveTurn:()=>({id:'test',append:noop,private:()=>privateCalls++,finish:async()=>{finished++;}})});
   server.chatWithLLMStream=async(_prompt,partial,end,_thinking,onTool)=>{onTool('readGmail');if(result!==undefined)onTool('readGmail',result);partial('Đã nhận nội dung trò chuyện.');end();};
   const ctx=context('answer');Object.assign(ctx,{knowledgePrompts:[],resetToolCallDisplay:noop,updateAnswerDisplayText:noop,appendToolCallDisplay:noop,finishToolCallDisplay:noop,
     streamResponser:{partial:noop,endPartial:noop,getPlayEndPromise:()=>Promise.resolve(),stop:noop}});
   flowStates.answer(ctx);await tick();await tick();
   assert.equal(privateCalls,result?.startsWith('[success]')||result?.startsWith('[response]')?1:0);assert.equal(finished,1);
  }
 }finally{for(const [object,old] of saved){for(const key of Object.keys(object))delete object[key];Object.assign(object,old);}}
});
