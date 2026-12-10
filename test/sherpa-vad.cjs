const {test}=require('node:test');
const assert=require('node:assert/strict');
const cp=require('node:child_process');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const Module=require('node:module');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'sherpa-vad-test-'));
const python=path.resolve('data/venv-sherpa/bin/python');
const model=path.resolve('data/models/silero-vad/silero_vad.onnx');
const binary=path.resolve('data/rnnoise/whisplay-rnnoise');
const sample=path.resolve('data/models/sherpa-onnx-zipformer-vi-30M-int8-2026-02-09/test_wavs/1.wav');
let fixture, live=false;
const children=[];
const originalLoad=Module._load;
Module._load=function(id,parent,main){
 if(id==='child_process')return {...cp,spawn(command,args,options){
  if(command==='sox'&&args.includes('alsa')){
   if(live){command=process.execPath;args=['-e',`setInterval(()=>process.stdout.write(Buffer.alloc(960)),10)`];}
   else {const rate=args[args.indexOf('-r')+1];args=['-q',fixture,'-t','raw','-r',rate,'-c','1','-b','16','-e','signed-integer','-'];}
  }
  const child=cp.spawn(command,args,options);children.push(child);return child;
 }};
 return originalLoad.call(this,id,parent,main);
};
const {startVadCapture,recordVadSpeech,cancelVadRecordings,waitForVadMicrophone}=require('../dist/device/sherpa-vad');
Module._load=originalLoad;
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function convertRaw(input){const r=cp.spawnSync('sox',[input,'-t','raw','-r','16000','-c','1','-b','16','-e','signed-integer','-']);assert.equal(r.status,0);return r.stdout;}
test('Silero VAD with real Vietnamese speech and RNNoise pipeline',{timeout:30000},async t=>{
 process.env.SHERPA_VAD_MODEL=model;process.env.SHERPA_VAD_PYTHON=python;
 t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 const pcm=convertRaw(sample);
 // Use published model test audio, never microphone or personal recordings.
 const raw=Buffer.concat([Buffer.alloc(16000*2),pcm,Buffer.alloc(16000*2*2)]);
 const rawPath=path.join(directory,'fixture.raw');fs.writeFileSync(rawPath,raw);
 fixture=path.join(directory,'fixture.wav');
 assert.equal(cp.spawnSync('sox',['-t','raw','-r','16000','-c','1','-b','16','-e','signed-integer',rawPath,fixture]).status,0);
 await t.test('silence produces no segments; speech is bounded and flushed',()=>{
  for(const [input,expectSpeech] of [[Buffer.alloc(16000*2*2),false],[raw,true]]){
   const r=cp.spawnSync(python,['python/sherpa_vad_worker.py','--model',model],{input,timeout:10000,maxBuffer:2e6});
   assert.equal(r.status,0,r.stderr?.toString());
   const events=r.stdout.toString().trim().split('\n').map(JSON.parse);
   assert.equal(events[0].event,'ready');
   const segments=events.filter(x=>x.event==='speech');
   assert.equal(segments.length>0,expectSpeech);
   for(const s of segments){const size=Buffer.from(s.pcm,'base64').length;assert(size>3200&&size<raw.length);assert.equal(size%2,0);}
  }
 });
 await t.test('wake capture receives denoised speech and releases every process',async()=>{
  const segments=[];let failure;
  const capture=startVadCapture({device:'fixture',denoiser:binary,onSpeech:p=>segments.push(p),onError:e=>failure=e});
  await capture.released;
  assert.ifError(failure);assert(segments.length>0);
 });
 await t.test('automatic recording saves the first VAD segment as 16 kHz WAV',async()=>{
  const output=path.join(directory,'question.wav');
  assert.equal(await recordVadSpeech({device:'fixture',denoiser:binary,format:'wav',output,duration:10}),output);
  assert.equal(cp.spawnSync('soxi',['-r',output],{encoding:'utf8'}).stdout.trim(),'16000');
  const duration=Number(cp.spawnSync('soxi',['-D',output],{encoding:'utf8'}).stdout);
  assert(duration>0.3&&duration<raw.length/32000);
 });
 await t.test('idle timeout returns NO_SPEECH without sending silence to ASR',async()=>{
  live=true;
  await assert.rejects(recordVadSpeech({device:'fixture',denoiser:binary,format:'wav',output:path.join(directory,'empty.wav'),duration:0.4}),e=>e.code==='NO_SPEECH');
  await waitForVadMicrophone();
 });
 await t.test('button/text interruption cancels, waits for microphone release, and cannot save stale speech',async()=>{
  const output=path.join(directory,'cancel.wav');
  const result=recordVadSpeech({device:'fixture',denoiser:binary,format:'wav',output,duration:10});
  const rejected=assert.rejects(result,/cancelled/);await wait(100);cancelVadRecordings();
  await rejected;await waitForVadMicrophone();assert(!fs.existsSync(output));
 });
 await wait(100);
 assert(children.every(c=>c.exitCode!==null||c.signalCode!==null),'pipeline children must all close');
});
