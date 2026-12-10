// Run after npm run build: node test/vietnamese-wakeword.cjs
const assert = require('node:assert/strict');
const {EventEmitter} = require('node:events');
const {PassThrough} = require('node:stream');
const fs = require('node:fs');
const Module = require('node:module');
const originalLoad = Module._load;
let capture;
let finishRecognition;
let temporaryWav;
Module._load = function (id, parent, main) {
  if (id === 'child_process') return {spawn: () => {
    capture = new EventEmitter();
    capture.stdout = new PassThrough();
    capture.stderr = new PassThrough();
    capture.kill = () => { process.nextTick(() => capture.emit('close', 0)); return true; };
    return capture;
  }};
  if (id === '../cloud-api/local/sherpa-onnx-asr') return {
    createSherpaOnnxRecognizer: () => (file) => {
      temporaryWav = file;
      const wav = fs.readFileSync(file);
      assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
      assert.equal(wav.readUInt32LE(24), 16000);
      assert.equal(wav.readUInt32LE(40), wav.length - 44);
      return new Promise(resolve => { finishRecognition = resolve; });
    },
  };
  return originalLoad.call(this, id, parent, main);
};
const {VietnameseWakeWordListener, matchesWakePhrase, waitForWakeMicrophone} =
  require('../dist/device/vietnamese-wakeword');
Module._load = originalLoad;
const tick = () => new Promise(resolve => setImmediate(resolve));
function utterance() {
  const voice = Buffer.alloc(3200);
  for (let i = 0; i < voice.length; i += 2) voice.writeInt16LE(6000, i);
  capture.stdout.write(Buffer.concat([
    Buffer.alloc(3200 * 3), voice, voice, voice, voice, Buffer.alloc(3200 * 6),
  ]));
}
(async () => {
  const phrases = ['alo vira', 'a lô vi ra'];
  for (const text of ['Alo VIRA!', 'A LÔ VI RA', 'này alo vira']) assert(matchesWakePhrase(text, phrases));
  for (const text of ['', 'alo viral', 'tôi mua robot', 'vira', 'alo']) assert(!matchesWakePhrase(text, phrases));
  const listener = new VietnameseWakeWordListener();
  let wakes = 0;
  listener.on('wake', () => wakes++);
  listener.setListening(true);
  utterance();
  finishRecognition('Alo VIRA');
  await tick();
  assert.equal(wakes, 1);
  assert(!fs.existsSync(temporaryWav));
  utterance();
  listener.setListening(false);
  await waitForWakeMicrophone();
  finishRecognition('Alo VIRA');
  await tick();
  assert.equal(wakes, 1, 'late ASR must not interrupt a manual interaction');
  assert(!fs.existsSync(temporaryWav));
  console.log('PASS: matching, PCM segmentation/WAV, wake event, microphone release, stale result and cleanup');
})().catch(error => { console.error(error); process.exitCode = 1; });
