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
  '../device/vietnamese-wakeword': {waitForWakeMicrophone:async()=>{}},
  '../device/audio': {}, '../device/music-player': {isMusicPlaying: () => false,stopMusicPlayback:noop},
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
