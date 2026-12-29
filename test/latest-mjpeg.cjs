const {test}=require('node:test'),assert=require('node:assert/strict');
const {setTimeout:delay}=require('node:timers/promises');
require('ts-node/register');
const {latestMjpeg}=require('../src/device/latest-mjpeg');
const frame=text=>Buffer.from(`--vira-frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${Buffer.byteLength(text)}\r\n\r\n${text}\r\n`);
test('slow consumer skips old complete frames and cancels the upstream',async()=>{
 let producer,cancelled=false;
 const output=latestMjpeg(new ReadableStream({start(c){producer=c},cancel(){cancelled=true}}));
 producer.enqueue(frame('first'));await delay(20);
 const iterator=output[Symbol.asyncIterator]();assert.match((await iterator.next()).value.toString(),/first/);
 // Hold the browser while upstream continues producing many frames.
 for(let i=0;i<100;i++)producer.enqueue(frame(`image-${i}`));
 await delay(30);
 assert(output.readableLength<200,'At most one JPEG buffered at the readable boundary');
 let seen='';for(let i=0;i<2&&!seen.includes('image-99');i++)seen=(await iterator.next()).value.toString();
 assert.match(seen,/image-99/);
 await iterator.return();await delay(10);assert(cancelled);
});
test('split headers and bodies parse correctly; invalid and truncated frames fail',async()=>{
 const packet=frame('jpeg-data');
 const good=latestMjpeg(new ReadableStream({start(c){for(const byte of packet)c.enqueue(Uint8Array.of(byte));c.close()}}));
 let bytes=[];for await(const chunk of good)bytes.push(chunk);assert.deepEqual(Buffer.concat(bytes),packet);
 for(const bad of ['bad'.repeat(1000),'--vira-frame\r\nContent-Length: 999999999\r\n\r\n','--vira-frame\r\nContent-Length: 4\r\n\r\nx']){
  const output=latestMjpeg(new ReadableStream({start(c){c.enqueue(Buffer.from(bad));c.close()}}));
  await assert.rejects(async()=>{for await(const chunk of output){}},/MJPEG/);
 }
});
