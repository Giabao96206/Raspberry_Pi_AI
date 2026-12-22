process.env.MEMORY_ARCHIVE_DIR='';process.env.MEMORY_ENABLED='false';process.env.OPENAI_USE_STREAM='false';process.env.CONTEXT_AUTO_COMPACT_ENABLED='false';process.env.CLEAN_DATA_FOLDER_ON_START='false';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
test('an initially deferred plugin loads within the same turn and executes only after being offered',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'discovery-')),requests=[];let executed=0;
 const stub=(p,exports)=>require.cache[require.resolve(p)]={exports};
 stub('../dist/utils/dir',{memoryDir:dir,chatHistoryDir:dir});stub('../dist/utils/image',{hasPendingCapturedImgForChat:()=>false});
 const custom={type:'function',function:{name:'customPluginAction',description:'Test plugin',parameters:{type:'object',properties:{}}},func:async()=>{executed++;return '[success] done'}};
 stub('../dist/config/llm-tools',{llmTools:[custom],llmFuncMap:{customPluginAction:custom.func}});
 stub('../dist/cloud-api/openai/openai',{openaiLLMModel:'gpt-5',openai:{chat:{completions:{async create(input){requests.push(input);const name=requests.length===1?'discoverBotTools':requests.length===2?'customPluginAction':null;return {choices:[{message:name?{content:'',tool_calls:[{id:'call'+requests.length,type:'function',function:{name,arguments:name==='discoverBotTools'?'{"category":"extensions"}':'{}'}}]}:{content:'Đã xong.'}}]}}}}}});
 const provider=require('../dist/cloud-api/openai/openai-llm').default;
 try{await provider.chatWithLLMStream([{role:'user',content:'Thực hiện tác vụ plugin nhé'}],()=>{},()=>{});
 assert.deepEqual(requests[0].tools.map(t=>t.function.name),['discoverBotTools']);assert(requests[1].tools.some(t=>t.function.name==='customPluginAction'));assert.equal(executed,1);assert.equal(requests.length,3);
 assert(requests[1].messages.some(m=>m.role==='tool'&&m.tool_call_id==='call1'));
 }finally{fs.rmSync(dir,{recursive:true,force:true})}
});
