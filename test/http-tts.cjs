const assert = require('node:assert/strict');
const http = require('node:http');
const {test} = require('node:test');
const {createHttpTTS} = require('../dist/cloud-api/http/http-tts');

function makeWav({format = 1, junk = false, unknownSize = false} = {}) {
  const fmt = Buffer.alloc(24);
  fmt.write('fmt ');
  fmt.writeUInt32LE(16, 4);
  fmt.writeUInt16LE(format, 8);
  fmt.writeUInt16LE(1, 10);
  fmt.writeUInt32LE(16000, 12);
  const bytes = format === 3 ? 4 : 2;
  fmt.writeUInt32LE(16000 * bytes, 16);
  fmt.writeUInt16LE(bytes, 20);
  fmt.writeUInt16LE(bytes * 8, 22);
  const data = Buffer.alloc(8 + 1600 * bytes);
  data.write('data');
  data.writeUInt32LE(unknownSize ? 0xffffffff : 1600 * bytes, 4);
  const chunks = [fmt, data];
  if (junk) chunks.unshift(Buffer.from([74,85,78,75,3,0,0,0,1,2,3,0]));
  const body = Buffer.concat(chunks);
  const header = Buffer.alloc(12);
  header.write('RIFF');
  header.writeUInt32LE(unknownSize ? 0xffffffff : body.length + 4, 4);
  header.write('WAVE', 8);
  return Buffer.concat([header, body]);
}

test('HTTP TTS contract and WAV validation', async t => {
  const wav = makeWav({junk: true});
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    requests.push({url:req.url, method:req.method, headers:req.headers, body:Buffer.concat(chunks).toString()});
    if (req.url === '/error') {res.writeHead(502);res.end('<html>Bad gateway</html>');return;}
    if (req.url === '/html') {res.setHeader('Content-Type','audio/wav');res.end('<html>not audio</html>');return;}
    if (req.url === '/empty') {res.end();return;}
    if (req.url === '/truncated') {res.end(wav.subarray(0, wav.length-10));return;}
    if (req.url === '/slow') {
      res.write(wav.subarray(0, 44));
      setTimeout(() => res.end(wav.subarray(44)), 1500).unref();
      return;
    }
    res.setHeader('Content-Type', 'application/octet-stream');
    res.end(req.url === '/float' ? makeWav({format:3}) :
      req.url === '/stream-size' ? makeWav({unknownSize:true}) : wav);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => {server.closeAllConnections();server.close(resolve);}));
  const base = `http://127.0.0.1:${server.address().port}`;
  await t.test('posts only text to the exact URL and returns a WAV buffer with milliseconds', async () => {
    const result = await createHttpTTS({TTS_LINK:`${base}/custom/tts?voice=hoang_nam`})(' Xin chào! ');
    assert.deepEqual(result.buffer,wav);
    assert.equal(result.duration,100);
    assert.equal(requests[0].url,'/custom/tts?voice=hoang_nam');
    assert.equal(requests[0].method,'POST');
    assert.equal(requests[0].headers['content-type'],'application/json');
    assert.deepEqual(JSON.parse(requests[0].body),{text:'Xin chào!'});
  });
  await t.test('supports float WAV and streaming unknown-length headers', async () => {
    for (const endpoint of ['/float','/stream-size']) {
      assert.equal((await createHttpTTS({TTS_LINK:base+endpoint})('test')).duration,100);
    }
  });
  await t.test('expands Vietnamese quantities before cleaning speech text, with opt-out', async () => {
    await createHttpTTS({TTS_LINK:base})('Giá 125.000₫, giảm 15%, lúc 18:45.');
    assert.equal(JSON.parse(requests.at(-1).body).text,
      'Giá một trăm hai mươi lăm nghìn đồng, giảm mười lăm phần trăm, lúc mười tám giờ bốn mươi lăm phút.');
    await createHttpTTS({TTS_LINK:base,TTS_NORMALIZE_VI_NUMBERS:'false'})('Có 125 người.');
    assert.equal(JSON.parse(requests.at(-1).body).text,'Có 125 người.');
  });
  await t.test('pronounces the address in a Vietnamese email preview', async () => {
    await createHttpTTS({TTS_LINK:base})('Người nhận: an.nguyen+lop@example.com.');
    assert.equal(JSON.parse(requests.at(-1).body).text,
      'Người nhận: an chấm nguyen cộng lop a còng example chấm com.');
  });
  await t.test('rejects gateway errors, HTML, empty and truncated audio', async () => {
    for (const endpoint of ['/error','/html','/empty','/truncated']) {
      assert.deepEqual(await createHttpTTS({TTS_LINK:base+endpoint})('test'),{duration:0});
    }
  });
  await t.test('timeout covers the audio body after headers arrive', async () => {
    assert.deepEqual(await createHttpTTS({TTS_LINK:base+'/slow',TTS_REQUEST_TIMEOUT_MS:'1000'})('test'),{duration:0});
  });
  await t.test('interruption aborts an active body read and pre-aborted requests do no work', async () => {
    const controller = new AbortController();
    const result = createHttpTTS({TTS_LINK:base+'/slow'})('test',controller.signal);
    setTimeout(()=>controller.abort(),80);
    assert.deepEqual(await result,{duration:0});
    const count=requests.length;
    assert.deepEqual(await createHttpTTS({TTS_LINK:base+'/slow'})('test',controller.signal),{duration:0});
    assert.equal(requests.length,count);
  });
  await t.test('empty text, missing URL and invalid URL do not call the server', async () => {
    const count=requests.length;
    assert.deepEqual(await createHttpTTS({TTS_LINK:base})(' '),{duration:0});
    assert.deepEqual(await createHttpTTS({})('test'),{duration:0});
    assert.deepEqual(await createHttpTTS({TTS_LINK:'file:///tmp/audio'})('test'),{duration:0});
    assert.equal(requests.length,count);
  });
});
