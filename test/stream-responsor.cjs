const assert = require('node:assert/strict');
const {test} = require('node:test');
const {splitTTSChunks} = require('../dist/core/tts-chunks');

let plays = [];
let stops = 0;
const audioPath = require.resolve('../dist/device/audio');
require.cache[audioPath] = {id:audioPath,filename:audioPath,loaded:true,exports:{
  playAudioData(result) {
    return new Promise(resolve => plays.push({result,resolve}));
  },
  stopPlaying() {stops++;for(const play of plays) play.resolve();},
}};
const utilsPath = require.resolve('../dist/utils');
require.cache[utilsPath] = {id:utilsPath,filename:utilsPath,loaded:true,exports:{
  purifyTextForTTS: text => text.trim(),
}};
const {StreamResponser} = require('../dist/core/StreamResponsor');
const tick = () => new Promise(resolve => setImmediate(resolve));
const reply = 'Đây là phần thứ nhất, mình chào bạn và chuẩn bị nói chuyện. Đây là phần thứ hai, mình đang tạo trước âm thanh kế tiếp. Đây là phần thứ ba, cuộc trò chuyện đã hoàn thành rồi.';
const audio = text => ({buffer:Buffer.from(text),duration:1000});

function setup(t, retries = '0') {
  const previousTarget = process.env.TTS_CHUNK_TARGET_CHARS;
  const previousRetries = process.env.TTS_EMPTY_RETRY_COUNT;
  process.env.TTS_CHUNK_TARGET_CHARS = '60';
  process.env.TTS_EMPTY_RETRY_COUNT = retries;
  plays=[];stops=0;
  const requests=[];
  const callbacks=[];
  const responder = new StreamResponser((text,signal)=>new Promise((resolve,reject)=>{
    requests.push({text,signal,resolve,reject});
  }),undefined,undefined,payload=>callbacks.push(payload));
  t.after(()=>{
    responder.stop();
    for(const [key,value] of [['TTS_CHUNK_TARGET_CHARS',previousTarget],['TTS_EMPTY_RETRY_COUNT',previousRetries]]) {
      if(value===undefined)delete process.env[key];else process.env[key]=value;
    }
  });
  return {responder,requests,callbacks};
}

test('splits into up to three natural parts without dropping text or splitting words', () => {
  assert.deepEqual(splitTTSChunks('Chào bạn!',60),[{text:'Chào bạn!',charEnd:9}]);
  for(const text of [reply,reply.slice(0,110).trim(),Array(90).fill('tiếngViệt').join(' '),'X'.repeat(600)]) {
    const parts=splitTTSChunks(text,60);
    assert.ok(parts.length>=1&&parts.length<=3);
    assert.equal(parts.map(p=>p.text).join(' '),text);
    assert.equal(parts.at(-1).charEnd,text.length);
    for(const part of parts.slice(0,-1)) assert.equal(text[part.charEnd],' ');
  }
  assert.equal(splitTTSChunks(reply,60).length,3);
  assert.equal(splitTTSChunks(reply.slice(0,110),60).length,2);
  assert.deepEqual(splitTTSChunks(''),[]);
});

test('prefetches one part while playing, preserves order, and waits for final playback', async t => {
  const {responder,requests,callbacks}=setup(t);
  responder.partial(reply);responder.endPartial();
  let finished=0;
  const end1=responder.getPlayEndPromise().then(()=>finished++);
  const end2=responder.getPlayEndPromise().then(()=>finished++);
  assert.equal(requests.length,1);
  requests[0].resolve(audio('one'));await tick();
  assert.equal(plays.length,1);
  assert.equal(requests.length,2,'next synthesis starts during first playback');
  requests[1].resolve(audio('two'));await tick();
  assert.equal(plays.length,1,'prefetched audio waits for current playback');
  assert.equal(requests.length,2,'no unbounded synthesis queue');
  plays[0].resolve();await tick();
  assert.equal(plays.length,2);assert.equal(requests.length,3);
  requests[2].resolve(audio('three'));await tick();
  plays[1].resolve();await tick();
  assert.equal(plays.length,3);assert.equal(finished,0);
  plays[2].resolve();await Promise.all([end1,end2]);
  assert.equal(finished,2);
  assert.deepEqual(plays.map(p=>p.result.buffer.toString()),['one','two','three']);
  assert.deepEqual(callbacks.map(c=>c.sentenceIndex),[0,1,2]);
  assert.equal(callbacks.at(-1).charEnd,reply.length);
  assert.ok(callbacks.every((c,i)=>i===0||c.charEnd>callbacks[i-1].charEnd));
});

test('interruption aborts prefetch and never plays stale results over a new reply', async t => {
  const {responder,requests}=setup(t);
  responder.partial(reply);responder.endPartial();
  requests[0].resolve(audio('old one'));await tick();
  const oldEnd=responder.getPlayEndPromise();
  responder.stop();await oldEnd;
  assert.equal(requests[1].signal.aborted,true);
  responder.partial('Câu mới.');responder.endPartial();
  requests[1].resolve(audio('stale two'));
  requests[2].resolve(audio('new reply'));await tick();
  assert.equal(stops,1);
  assert.deepEqual(plays.map(p=>p.result.buffer.toString()),['old one','new reply']);
  const end=responder.getPlayEndPromise();plays.at(-1).resolve();await end;
  assert.equal(requests.length,3,'third old chunk is never requested');
});

test('stopping during first synthesis cancels before any playback or prefetch', async t => {
  const {responder,requests,callbacks}=setup(t);
  responder.partial(reply);responder.endPartial();
  responder.stop();requests[0].resolve(audio('stale'));await tick();
  assert.equal(requests[0].signal.aborted,true);
  assert.equal(requests.length,1);assert.equal(plays.length,0);assert.equal(callbacks.length,0);
});

test('replacing a reply stops its playback and cancels its queued audio', async t => {
  const {responder,requests}=setup(t);
  responder.partial(reply);responder.endPartial();
  requests[0].resolve(audio('old'));await tick();
  const oldEnd=responder.getPlayEndPromise();
  responder.partial('Câu thay thế.');responder.endPartial();await oldEnd;
  assert.equal(stops,1);assert.equal(requests[1].signal.aborted,true);
  requests[1].resolve(audio('stale'));
  requests[2].resolve(audio('replacement'));await tick();
  assert.deepEqual(plays.map(p=>p.result.buffer.toString()),['old','replacement']);
  const end=responder.getPlayEndPromise();plays.at(-1).resolve();await end;
});

test('a rejected prefetched request is handled even after interruption', async t => {
  const {responder,requests}=setup(t);
  responder.partial(reply);responder.endPartial();
  requests[0].resolve(audio('one'));await tick();
  responder.stop();requests[1].reject(new Error('network cancelled'));await tick();
  assert.equal(plays.length,1);
});

test('failed audio parts do not deadlock the playback queue', async t => {
  const {responder,requests}=setup(t);
  responder.partial(reply);responder.endPartial();
  const end=responder.getPlayEndPromise();
  requests[0].resolve({duration:0});await tick();
  requests[1].reject(new Error('network failure'));await tick();
  requests[2].resolve(audio('last'));await tick();
  assert.equal(plays.length,1);plays[0].resolve();await end;
});

test('short replies still use one synthesis request', async t => {
  const {responder,requests}=setup(t);
  responder.partial('Xin chào!');responder.endPartial();
  requests[0].resolve(audio('short'));await tick();
  assert.equal(requests.length,1);
  const end=responder.getPlayEndPromise();plays[0].resolve();await end;
});

test('HTTP receives raw number symbols but display text and scroll offsets remain original',async t=>{
  const previous=process.env.TTS_SERVER;process.env.TTS_SERVER='http';
  t.after(()=>{if(previous===undefined)delete process.env.TTS_SERVER;else process.env.TTS_SERVER=previous;});
  const {responder,requests,callbacks}=setup(t);
  const text='Giảm 15%, giá 125.000₫.';
  responder.partial(text);responder.endPartial();
  assert.equal(requests[0].text,text,'symbols reach the HTTP normalizer before cleanup');
  requests[0].resolve(audio('spoken words'));await tick();
  assert.equal(callbacks[0].sentence,text);assert.equal(callbacks[0].charEnd,text.length);
  const end=responder.getPlayEndPromise();plays[0].resolve();await end;
});

test('stop suppresses retries after an empty response', async t => {
  const {responder,requests}=setup(t,'1');
  responder.partial('Xin chào!');responder.endPartial();
  requests[0].resolve({duration:0});await tick();responder.stop();
  await new Promise(resolve=>setTimeout(resolve,350));
  assert.equal(requests.length,1);
});
