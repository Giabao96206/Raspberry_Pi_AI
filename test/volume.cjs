const {test}=require('node:test'),assert=require('node:assert/strict'),Module=require('node:module');
let calls=[],current=14,registered;
const original=Module._load;
Module._load=function(id,parent,main){
 if(parent?.filename.endsWith('/utils/volume.js')){
  if(id==='child_process')return {execFileSync:(command,args,options)=>{calls.push({command,args,options});assert.equal(command,'pactl');if(args[0]==='set-sink-volume')current=Number(args[2].slice(0,-1));return `Volume: front-left: 9175 / ${current}% / -51 dB, front-right: 9175 / ${current}% / -51 dB`;}};
  if(id==='fs')return {readFileSync:()=>''};
 }
 if(parent?.filename.endsWith('/plugin/builtin/llm-tools.js')&&id==='../registry')return {pluginRegistry:{register:plugin=>registered=plugin}};
 return original.call(this,id,parent,main);
};
const {getSinkVolume,setSinkVolume}=require('../dist/utils/volume');const {registerLLMToolsPlugins}=require('../dist/plugin/builtin/llm-tools');Module._load=original;
registerLLMToolsPlugins();const tools=new Map(registered.activate({env:{}}).getTools().map(t=>[t.function.name,t.func]));
test('exact default-sink percentages match pactl, never a Speaker/amixer shell command',async()=>{
 calls=[];assert.equal(getSinkVolume(),14);assert.equal(setSinkVolume(14),14);assert.deepEqual(calls.find(c=>c.args[0]==='set-sink-volume').args,['set-sink-volume','@DEFAULT_SINK@','14%']);
 assert.match(await tools.get('setVolume')({percent:14}),/14%/);assert.equal(current,14);assert(calls.every(c=>c.options.timeout===3000));
 for(const v of [-1,101,NaN,Infinity,'14;reboot',undefined]){const n=calls.length;assert.throws(()=>setSinkVolume(v));assert.equal(calls.length,n)}
});
test('relative changes honor explicit amounts, defaults and clamping rather than treating absolute 14 as +10',async()=>{
 current=14;assert.match(await tools.get('increaseVolume')({amount:3}),/17%/);assert.equal(current,17);
 await tools.get('decreaseVolume')({amount:100});assert.equal(current,0);
 await tools.get('increaseVolume')({});assert.equal(current,10);
 await tools.get('setVolume')({percent:14});assert.equal(current,14);
 await assert.rejects(tools.get('increaseVolume')({amount:'3'}));
});
