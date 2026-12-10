const {test}=require('node:test');
const assert=require('node:assert/strict');
const Module=require('node:module');
const originalLoad=Module._load;
let speechCallback,captures=[],recognizeResolve,files=[];
const fs=require('node:fs');
function makeCapture(){
 let release;const released=new Promise(resolve=>release=resolve);
 const capture={released,cancel(){setImmediate(release);},stop(){setImmediate(release);}};
 captures.push(capture);return capture;
}
Module._load=function(id,parent,main){
 if(parent?.filename.endsWith('/device/vietnamese-wakeword.js')){
  if(id==='./denoised-recording')return {denoiserBinary:()=>'/rnnoise',waitForDenoisedMicrophone:async()=>{}};
  if(id==='./sherpa-vad')return {sherpaVadEnabled:()=>true,waitForVadMicrophone:async()=>{},startVadCapture(options){
   assert.equal(options.denoiser,'/rnnoise');speechCallback=options.onSpeech;return makeCapture();
  }};
  if(id==='../cloud-api/local/sherpa-onnx-asr')return {createSherpaOnnxRecognizer:()=>file=>{
   files.push(file);assert(fs.readFileSync(file).toString('ascii',0,4)==='RIFF');return new Promise(resolve=>recognizeResolve=resolve);
  }};
 }
 return originalLoad.call(this,id,parent,main);
};
const {VietnameseWakeWordListener,matchesWakePhrase,waitForWakeMicrophone}=require('../dist/device/vietnamese-wakeword');
Module._load=originalLoad;
const tick=()=>new Promise(resolve=>setImmediate(resolve));
test('Alo VIRA requires the complete phrase and stale detections cannot wake a manual session',async()=>{
 const old=process.env.WAKE_WORD_VI_PHRASES;
 process.env.WAKE_WORD_VI_PHRASES='Alo VIRA,a lô vi ra';
 const listener=new VietnameseWakeWordListener();let wakes=0;
 listener.on('wake',()=>{wakes++;listener.setListening(false);});
 listener.setListening(true);await tick();
 speechCallback(Buffer.alloc(16000));recognizeResolve('Bạn khỏe không');await tick();assert.equal(wakes,0);
 speechCallback(Buffer.alloc(16000));recognizeResolve('A lô vi ra!');await tick();assert.equal(wakes,1);
 await waitForWakeMicrophone();
 listener.setListening(true);await tick();
 speechCallback(Buffer.alloc(16000));listener.setListening(false);await waitForWakeMicrophone();
 recognizeResolve('Alo VIRA');await tick();assert.equal(wakes,1);
 for(const text of ['alo viral','vira','alo','a lô vi rạng'])assert(!matchesWakePhrase(text,['Alo VIRA','a lô vi ra']));
 assert(files.every(file=>!fs.existsSync(file)),'temporary wake WAVs must be deleted');
 if(old===undefined)delete process.env.WAKE_WORD_VI_PHRASES;else process.env.WAKE_WORD_VI_PHRASES=old;
});
