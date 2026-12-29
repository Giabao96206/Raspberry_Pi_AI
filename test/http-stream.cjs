const {test}=require('node:test'),assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');const {PassThrough}=require('node:stream');
require('ts-node/register');const {setHttpStream}=require('../src/device/http-stream');
function setup(){const reported=[],res=new EventEmitter(),stream=new PassThrough();let cancelled=false;const ctx={res,req:{socket:{setNoDelay(){}}},onerror(e){reported.push(e)}};setHttpStream(ctx,stream,()=>{cancelled=true});return {ctx,res,stream,reported,cancelled:()=>cancelled};}
test('expected disconnects cancel work quietly but unrelated errors remain visible',()=>{
 const x=setup();x.res.emit('close');assert(x.cancelled());assert(x.stream.destroyed);
 x.ctx.onerror(Object.assign(new Error('closed'),{code:'ERR_STREAM_PREMATURE_CLOSE'}));assert.equal(x.reported.length,0);
 x.ctx.onerror(new Error('real problem'));assert.equal(x.reported.length,1);
});
test('upstream failure remains visible even if it subsequently closes the response',()=>{
 const x=setup(),error=Object.assign(new Error('source truncated'),{code:'ERR_STREAM_PREMATURE_CLOSE'});
 x.stream.emit('error',error);x.res.emit('close');x.ctx.onerror(error);assert.deepEqual(x.reported,[error]);
});
