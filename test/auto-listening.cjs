const {test} = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const originalLoad = Module._load;
const noop = () => {};
const defaults = {
  '../utils/index': {getCurrentTimeTag: () => ''},
  './../utils/index': {getCurrentTimeTag: () => ''},
  '../device/display': {display: noop, onTextInput: noop},
  '../cloud-api/server': {}, '../cloud-api/llm': {}, '../utils': {},
  './StreamResponsor': {StreamResponser: class {}}, '../utils/dir': {},
  'dotenv': {config: noop}, '../device/wakeword': {}, '../device/im-bridge': {},
  './chat-flow/stateMachine': {FlowStateMachine: class {
    constructor(ctx) { this.ctx=ctx; }
    transitionTo(state) { this.ctx.currentFlowName=state; }
  }},
  './chat-flow/states': {flowStates:{}}, './chat-flow/text-input': {},
  './chat-flow/camera-mode': {resetCameraModeControl:noop},
  '../device/vietnamese-wakeword': {waitForWakeMicrophone:async()=>{}},
  '../cloud-api/gmail-notifications': {startGmailNotifications:()=>()=>{}},
  '../device/robot-navigation': {robotNavigationService:{stopActiveMotion:noop}},
  '../device/audio': {}, '../device/music-player': {isMusicPlaying: () => false,stopMusicPlayback:noop,pauseMusicForConversation:noop,hasPausedMusic:()=>false,talkOverMusic:noop},
  '../config/reminders': {startReminders:noop},
};
Module._load = function(id,parent,main) {
  if (parent?.filename.endsWith('/core/ChatFlow.js') && id in defaults) return defaults[id];
  return originalLoad.call(this,id,parent,main);
};
const ChatFlow=require('../dist/core/ChatFlow').default;
Module._load=originalLoad;
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
test('automatic listening rearms after idle, preserves manual/active flows and needs no wake phrase',async t=>{
  const oldAuto=process.env.AUTO_LISTENING, oldWake=process.env.WAKE_WORD_ENABLED;
  process.env.AUTO_LISTENING='true'; process.env.WAKE_WORD_ENABLED='false';
  const chat=new ChatFlow();
  t.after(()=>{
    chat.transitionTo('answer');
    clearInterval(chat.deviceTaskTimer); chat.stopDeviceFeatures();
    for(const [key,value] of Object.entries({AUTO_LISTENING:oldAuto,WAKE_WORD_ENABLED:oldWake})) {
      if(value===undefined)delete process.env[key];else process.env[key]=value;
    }
  });
  await wait(1100); assert.equal(chat.currentFlowName,'wake_listening');
  chat.transitionTo('sleep'); await wait(1100);
  assert.equal(chat.currentFlowName,'wake_listening','silence/empty ASR must rearm');
  chat.transitionTo('sleep'); chat.transitionTo('listening'); await wait(1100);
  assert.equal(chat.currentFlowName,'listening','button recording must retain microphone');
  for(const state of ['answer','music','camera']) {
    chat.transitionTo('sleep'); chat.transitionTo(state); await wait(1100);
    assert.equal(chat.currentFlowName,state);
  }
  chat.transitionTo('image'); await wait(1100);
  assert.equal(chat.currentFlowName,'wake_listening','image reply must also resume automatic listening');
  process.env.AUTO_LISTENING='false';
  let chimeDone;
  defaults['../device/audio'].playWakeupChime=()=>new Promise(resolve=>chimeDone=resolve);
  chat.transitionTo('sleep');chat.startWakeSession();
  await wait(0);
  assert.equal(chat.currentFlowName,'sleep','question capture must wait for the chime');
  chimeDone();await wait(0);assert.equal(chat.currentFlowName,'wake_listening');
  chat.transitionTo('sleep');chat.startWakeSession();await wait(0);
  chat.transitionTo('listening');chat.answerId++;
  chimeDone();await wait(0);assert.equal(chat.currentFlowName,'listening','late chime must not override button input');
});

test('only a button or fresh wake event stops motion; VAD rearming preserves an accepted sequence',async t=>{
  const saved={AUTO_LISTENING:process.env.AUTO_LISTENING,WAKE_WORD_ENABLED:process.env.WAKE_WORD_ENABLED};
  process.env.AUTO_LISTENING='false';process.env.WAKE_WORD_ENABLED='false';
  const robot=defaults['../device/robot-navigation'].robotNavigationService;
  const oldStop=robot.stopActiveMotion,oldChime=defaults['../device/audio'].playWakeupChime;
  let stops=0;robot.stopActiveMotion=()=>stops++;
  defaults['../device/audio'].playWakeupChime=async()=>{};
  const chat=new ChatFlow();
  t.after(()=>{clearInterval(chat.deviceTaskTimer);chat.stopDeviceFeatures();robot.stopActiveMotion=oldStop;
    defaults['../device/audio'].playWakeupChime=oldChime;
    for(const[key,value]of Object.entries(saved)){if(value===undefined)delete process.env[key];else process.env[key]=value;}});
  process.env.WAKE_WORD_ENABLED='true';
  chat.transitionTo('answer');chat.transitionTo('wake_listening');chat.transitionTo('wake_listening');
  assert.equal(stops,0,'automatic continuation and silence retries must not cancel wheel movement');
  chat.transitionTo('listening');assert.equal(stops,1);
  chat.transitionTo('sleep');chat.startWakeSession();await wait(0);assert.equal(stops,2);
});

test('registered camera preview keeps idle/wake conversation and closes without returning after another reply',async t=>{
  const saved={AUTO_LISTENING:process.env.AUTO_LISTENING,WAKE_WORD_ENABLED:process.env.WAKE_WORD_ENABLED};
  process.env.AUTO_LISTENING='false';process.env.WAKE_WORD_ENABLED='false';
  const updates=[];const previousDisplay=defaults['../device/display'].display;
  defaults['../device/display'].display=value=>updates.push(value);
  const {deviceTasks}=require('../dist/config/device-features');
  const chat=new ChatFlow({enableCamera:true});
  t.after(()=>{clearInterval(chat.deviceTaskTimer);chat.stopDeviceFeatures();defaults['../device/display'].display=previousDisplay;
    for(const [key,value]of Object.entries(saved)){if(value===undefined)delete process.env[key];else process.env[key]=value;}});
  await deviceTasks.feature('camera_open');assert.equal(chat.currentFlowName,'sleep');assert(updates.some(value=>value.camera_mode===true));
  chat.transitionTo('answer');updates.length=0;chat.transitionTo('sleep');assert(updates.some(value=>value.camera_mode===true));
  await deviceTasks.feature('camera_close');updates.length=0;chat.transitionTo('answer');chat.transitionTo('sleep');assert(!updates.some(value=>value.camera_mode===true));
  chat.transitionTo('camera');await deviceTasks.feature('camera_open');assert.equal(chat.currentFlowName,'sleep','feature preview leaves legacy capture state so wake/listening remain available');
  chat.transitionTo('music');chat.enterMusicAfterAnswer=true;await deviceTasks.feature('music_stop');assert.equal(chat.currentFlowName,'sleep');assert.equal(chat.enterMusicAfterAnswer,false);
});

test('conversation transitions pause music and return to it after answering; explicit stop cancels return',t=>{
 const music=defaults['../device/music-player'],saved={...music},oldAuto=process.env.AUTO_LISTENING;
 let playing=false,paused=false,pauses=0;process.env.AUTO_LISTENING='false';
 Object.assign(music,{isMusicPlaying:()=>playing,hasPausedMusic:()=>paused,pauseMusicForConversation:()=>{pauses++;if(playing){playing=false;paused=true;}},stopMusicPlayback:()=>{playing=false;paused=false;}});
 const chat=new ChatFlow();
 try{
  chat.currentFlowName='music';playing=true;chat.transitionTo('listening');assert.equal(paused,true);assert.equal(pauses,1);
  chat.transitionTo('answer');chat.transitionTo('sleep');assert.equal(chat.currentFlowName,'music');
  music.stopMusicPlayback();chat.transitionTo('sleep');assert.equal(chat.currentFlowName,'sleep');
 }finally{clearInterval(chat.deviceTaskTimer);chat.stopDeviceFeatures();Object.assign(music,saved);if(oldAuto===undefined)delete process.env.AUTO_LISTENING;else process.env.AUTO_LISTENING=oldAuto;}
});
