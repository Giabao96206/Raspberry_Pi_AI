const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');
const Module = require('node:module');
const binary = path.resolve('data/rnnoise/whisplay-rnnoise');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'rnnoise-test-'));
let realtime = false;
let input;
const children = [];
const originalLoad = Module._load;
Module._load = function(id, parent, main) {
  if (id === 'child_process') return {...cp, spawn(command, args, options) {
    if (command === 'sox' && args.includes('alsa')) {
      // Substitute only microphone capture; run the real filter and encoder.
      if (realtime) {
        command = process.execPath;
        args = ['-e', `const fs=require('fs');const b=fs.readFileSync(${JSON.stringify(input)});let i=0;setInterval(()=>{process.stdout.write(b.subarray(i,i+960));i=(i+960)%b.length},10)`];
      } else args = ['-q', '-t', 'raw', '-r', '48000', '-c', '1', '-b', '16', '-e', 'signed-integer', input,
        '-t', 'raw', '-'];
    }
    const child = cp.spawn(command, args, options);
    children.push(child);
    return child;
  }};
  return originalLoad.call(this,id,parent,main);
};
const {startDenoisedRecording, cancelDenoisedRecordings, denoiserBinary} = require('../dist/device/denoised-recording');
Module._load = originalLoad;
const wait = ms => new Promise(resolve => setTimeout(resolve,ms));

test('native RNNoise and recording lifecycle', {timeout:15000}, async t => {
  t.after(() => fs.rmSync(directory,{recursive:true,force:true}));
  assert(fs.existsSync(binary), 'Build RNNoise with bash scripts/build-rnnoise.sh first');
  input = path.join(directory,'input.raw');
  const pcm = Buffer.alloc((48000 + 123)*2);
  for(let i=0;i<pcm.length/2;i++) pcm.writeInt16LE(Math.round(3000*Math.sin(i*0.06)),i*2);
  fs.writeFileSync(input,pcm);
  await t.test('partial frames are flushed with exact sample count and bounded PCM', () => {
    const result = cp.spawnSync(binary,[],{input:pcm});
    assert.equal(result.status,0);
    assert.equal(result.stdout.length,pcm.length);
    assert.notDeepEqual(result.stdout,pcm);
    const empty=cp.spawnSync(binary,[],{input:Buffer.alloc(0)});
    assert.equal(empty.status,0); assert.equal(empty.stdout.length,0);
  });
  await t.test('produces valid 16 kHz mono WAV through actual pipeline', async () => {
    const output=path.join(directory,'out.wav');
    assert.equal(await startDenoisedRecording(binary,{device:'test',format:'wav',output}).result,output);
    const probe=cp.spawnSync('soxi',['-r',output],{encoding:'utf8'});
    assert.equal(probe.stdout.trim(),'16000');
    assert.equal(cp.spawnSync('soxi',['-c',output],{encoding:'utf8'}).stdout.trim(),'1');
    assert(Number(cp.spawnSync('soxi',['-D',output],{encoding:'utf8'}).stdout)>0.9);
  });
  await t.test('speech pause ends automatic recording and cleans upstream pipes', async () => {
    const speech = fs.readFileSync(input);
    const segmented = path.join(directory,'segmented.raw');
    fs.writeFileSync(segmented,Buffer.concat([speech,Buffer.alloc(48000*2*3)]));
    const saved=input; input=segmented;
    try {
      await startDenoisedRecording(binary,{device:'test',format:'wav',
        output:path.join(directory,'segment.wav'),voiceLevel:0.01,duration:4}).result;
    } finally {input=saved;}
  });
  await t.test('manual release drains and finalizes WAV', async () => {
    realtime=true;
    const output=path.join(directory,'manual.wav');
    const recording=startDenoisedRecording(binary,{device:'test',format:'wav',output});
    await wait(350); recording.stop();
    assert.equal(await recording.result,output);
    assert.equal(cp.spawnSync('soxi',[output]).status,0);
  });
  await t.test('duration limit ends recording without a speech pause', async () => {
    const recording=startDenoisedRecording(binary,{device:'test',format:'mp3',output:path.join(directory,'timer.mp3'),duration:0.35});
    await recording.result;
  });
  await t.test('cancellation rejects and cleans up capture, filter and encoder', async () => {
    const recording=startDenoisedRecording(binary,{device:'test',format:'wav',output:path.join(directory,'cancel.wav')});
    const rejected=assert.rejects(recording.result,/cancelled/);
    await wait(100);
    assert(cancelDenoisedRecordings());
    await rejected;
    await wait(150);
    assert(!cancelDenoisedRecordings());
  });
  await t.test('missing executable rejects rather than hanging', async () => {
    await assert.rejects(startDenoisedRecording('/missing-rnnoise',{
      device:'test',format:'wav',output:path.join(directory,'missing.wav'),
    }).result,/ENOENT/);
  });
  await t.test('opt-out and missing binary preserve the legacy path', () => {
    const oldEnabled=process.env.AUDIO_DENOISE_ENABLED, oldBinary=process.env.RNNOISE_BINARY;
    try {
      process.env.AUDIO_DENOISE_ENABLED='false'; assert.equal(denoiserBinary(),undefined);
      process.env.AUDIO_DENOISE_ENABLED='true'; process.env.RNNOISE_BINARY='/missing-rnnoise';
      assert.equal(denoiserBinary(),undefined);
      process.env.RNNOISE_BINARY=binary; assert.equal(denoiserBinary(),binary);
    } finally {
      for(const [key,value] of Object.entries({AUDIO_DENOISE_ENABLED:oldEnabled,RNNOISE_BINARY:oldBinary})) {
        if(value===undefined) delete process.env[key]; else process.env[key]=value;
      }
    }
  });
  await wait(150);
  assert(children.every(child=>child.exitCode!==null || child.signalCode!==null),'no recording children remain');
});
