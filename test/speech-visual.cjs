const {test}=require('node:test'),assert=require('node:assert/strict');
const {wavEnvelope,beginSpeechTurn,updateSpeechTurn,endSpeechTurn,speechVisualSnapshot,playWithSpeechVisual,stopSpeechVisual,onSpeechVisual}=require('../dist/device/speech-visual');
function wav(){const rate=16000,count=rate*.3,b=Buffer.alloc(44+count*2);b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*2,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(count*2,40);for(let i=rate*.1;i<rate*.2;i++)b.writeInt16LE(Math.sin(i*.17)*14000,44+i*2);return b;}
test('WAV energy follows real silence and tone at 20ms, rejecting unsupported data',()=>{const levels=wavEnvelope(wav());assert.equal(levels.length,15);assert(levels.slice(0,5).every(n=>n===0));assert(levels.slice(5,10).every(n=>n>.5));assert(levels.slice(10).every(n=>n===0));assert.equal(wavEnvelope(Buffer.from('not audio')),undefined);});
test('turn text is ephemeral, stale completion cannot clear a newer turn, playback events follow actual play promise',async()=>{
 const events=[];const unsub=onSpeechVisual(e=>events.push(e.phase));const first=beginSpeechTurn('Câu hỏi');updateSpeechTurn(first,'Câu trả lời');assert.equal(speechVisualSnapshot().turn.answer,'Câu trả lời');
 const next=beginSpeechTurn('Câu mới');endSpeechTurn(first);assert.equal(speechVisualSnapshot().turn.id,next);
 let finish;const playback=playWithSpeechVisual({buffer:wav(),duration:300},()=>new Promise(r=>finish=r),false);await new Promise(r=>setImmediate(r));assert(speechVisualSnapshot().playback.levels.length);assert.equal(speechVisualSnapshot().playback.browser,false);finish();await playback;assert.equal(speechVisualSnapshot().playback,null);assert(events.includes('start'));assert(events.includes('end'));
 stopSpeechVisual();assert.equal(speechVisualSnapshot().turn,null);unsub();
});
test('cancellation during envelope preparation cannot restart stale audio',async()=>{
 let played=false;const pending=playWithSpeechVisual({buffer:wav(),duration:300},async()=>{played=true;},false);
 stopSpeechVisual();await pending;assert.equal(played,false);assert.equal(speechVisualSnapshot().playback,null);
});
