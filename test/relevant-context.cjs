process.env.MEMORY_ARCHIVE_DIR='';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {relevantToolNames,toolCategory,toolInCategory,toolCategories}=require('../dist/config/relevant-tools');
const {recentRequestContext}=require('../dist/cloud-api/request-context');
const tool=name=>({type:'function',function:{name,description:'test',parameters:{}}});
const tools=['readGmail','prepareGmailDraft','handArcade','travelMap','web_search','readWebsite','searchConversationArchive','runRobotMotion','writeRemoteFile','thirdPartyPlugin','endConversation'].map(tool);
test('plain conversation sends no unrelated tools; Vietnamese intents and short follow-ups route relevant families',()=>{
 assert.deepEqual([...relevantToolNames(tools,'Chào bạn')],['endConversation']);
 for(const [query,name] of [['Đọc Gmail','readGmail'],['Soạn email','prepareGmailDraft'],['Chơi trò chơi bằng tay','handArcade'],['Tìm đường đi xe máy','travelMap'],['Tin mới hôm nay','web_search'],['Nhớ dự án hôm trước không','searchConversationArchive'],['Robot tiến 2 giây','runRobotMotion'],['Mở file trên laptop','writeRemoteFile']])assert(relevantToolNames(tools,query).has(name),query);
 assert(relevantToolNames(tools,'Gửi nó đi','Soạn email').has('prepareGmailDraft'));
 assert(!relevantToolNames(tools,'Mình muốn chơi game bằng tay hôm nay','Soạn email').has('prepareGmailDraft'));
 assert.equal(toolCategory('thirdPartyPlugin'),'extensions');
 for(const t of tools)assert(toolCategories.includes(toolCategory(t.function.name)),'Every tool remains discoverable');
});
test('request window preserves complete calls/results and current input without modifying full history',()=>{
 const messages=[{role:'system',content:'rules'}];for(let i=0;i<10;i++)messages.push({role:'user',content:'question '+i},{role:'assistant',content:'answer '+i,tool_calls:[{id:'c'+i}]},{role:'tool',content:'full result '+i,tool_call_id:'c'+i},{role:'assistant',content:'done '+i});
 const original=JSON.stringify(messages),small=recentRequestContext(messages,2,10000);
 assert.equal(small.filter(m=>m.role==='user').length,2);assert(!JSON.stringify(small).includes('question 7'));assert(JSON.stringify(small).includes('full result 9'));assert.equal(JSON.stringify(messages),original);
 const large=[...messages,{role:'user',content:'latest'.repeat(10000)}];assert.equal(recentRequestContext(large,4,100)[1].content,large.at(-1).content,'Never silently truncate the active request');
 assert.deepEqual(recentRequestContext(messages,4,1).filter(m=>m.role==='tool').map(m=>m.tool_call_id),['c9']);
});

test('camera preview requests load executable device controls without unrelated families',()=>{
 const candidates=['describeImage','getDeviceFeatures','controlDeviceFeature','createDeviceTask','readGmail','runRobotMotion'].map(tool);
 for(const query of ['Mở camera lên','Bật camera cho tôi','Tắt camera','Đóng camera']){
  const names=relevantToolNames(candidates,query);
  assert(names.has('getDeviceFeatures'),query); assert(names.has('controlDeviceFeature'),query);
  assert(!names.has('readGmail'));assert(!names.has('runRobotMotion'));assert(!names.has('createDeviceTask'));
 }
 assert(toolInCategory('controlDeviceFeature','camera'),'Deferred camera discovery also loads preview control');
});
