const {test,after}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'memory-finalize-'));
process.env.MEMORY_ENABLED='true';process.env.MEMORY_AUTO_SAVE='true';process.env.MEMORY_ARCHIVE_DIR=directory;
fs.writeFileSync(path.join(directory,'archive.json'),JSON.stringify({initialized:true}));fs.writeFileSync(path.join(directory,'memory.sqlite3'),'');
after(()=>fs.rmSync(directory,{recursive:true,force:true}));
const {archiveRequest,trackArchiveTurn,flushArchiveTurns}=require('../dist/memory/archive');
const {ArchiveAnalysisCoordinator,analyzeArchiveJob}=require('../dist/memory/analysis');
test('shutdown flushes partial answer and analyzes the latest conversation, not old backlog',async()=>{
 await archiveRequest({action:'save',conversation_id:'old',at:'2010-01-01T00:00:00+00:00',user:'Old backlog',assistant:'Old answer'});
 let called=0;const coordinator=new ArchiveAnalysisCoordinator(()=>true,archiveRequest,async data=>{called++;assert(data.turns.some(t=>t.user==='Mình thường bảo trì robot vào tối thứ Bảy.'));return {summary:'Có thói quen bảo trì robot tối thứ Bảy.',facts:[{key:'habit:robot-maintenance',kind:'habit',content:'Thường bảo trì robot tối thứ Bảy',source_turn:data.turns[0].id,evidence:'Mình thường bảo trì robot vào tối thứ Bảy.',confidence:.99}]};});
 const turn=trackArchiveTurn('Mình thường bảo trì robot vào tối thứ Bảy.',()=>true,false);turn.append('Đã ghi nhận');
 await coordinator.shutdown(new AbortController().signal);assert.equal(called,1);
 const found=(await archiveRequest({search:true,query:'bao tri robot'})).history[0];assert.equal(found.status,'interrupted');assert.equal(found.assistant,'Đã ghi nhận');
 assert((await archiveRequest({})).facts.some(f=>f.key==='habit:robot-maintenance'));
 assert((await archiveRequest({action:'analysis_job',conversation_id:'old'})).conversation);
});
test('invalid API output stays pending; repeated finalization does not relearn old facts',async()=>{
 const turn=trackArchiveTurn('Tôi thích màu xanh.',()=>true,false);await turn.finish();
 await assert.rejects(analyzeArchiveJob(archiveRequest,async()=>({}),{}),/Invalid memory analysis/);
 assert((await archiveRequest({action:'analysis_job'})).turns.length);
});
test('aborted shutdown never commits model output and leaves work for restart',async()=>{
 const controller=new AbortController();const coordinator=new ArchiveAnalysisCoordinator(()=>true,archiveRequest,async()=>{controller.abort();return {summary:'Should not persist',facts:[]};});
 const turn=trackArchiveTurn('Tôi hay đọc sách buổi tối.',()=>true,false);await turn.finish();
 await coordinator.shutdown(controller.signal);
 assert((await archiveRequest({action:'analysis_job'})).turns.length);
 assert(!(await archiveRequest({action:'conversations'})).conversations.some(c=>c.summary==='Should not persist'));
});
test('graceful shutdown coordinator awaits tasks once even when called twice',async()=>{
 const {registerShutdownTask,runShutdownTasks}=require('../dist/core/shutdown');let release,calls=0;
 registerShutdownTask(async()=>{calls++;await new Promise(r=>release=r);});const first=runShutdownTasks(),second=runShutdownTasks();assert.equal(first,second);
 await new Promise(r=>setImmediate(r));assert.equal(calls,1);release();await first;
});
test('idle consolidation waits until conversation activity has stopped',async t=>{
 t.mock.timers.enable({apis:['setInterval','Date']});let idle=false,calls=0,done=false;
 const request=async r=>r.action==='analysis_job'?(done?{}:{conversation:{id:'idle',revision:1,analyzed_count:0,summary:''},turns:[{id:'t',user:'Tôi thích sách',assistant:'Vâng',speaker:'owner'}],facts:[]}):(done=true,{ok:true});
 const coordinator=new ArchiveAnalysisCoordinator(()=>idle,request,async()=>{calls++;return {summary:'Thích sách',facts:[]};});
 try{coordinator.start();t.mock.timers.tick(30000);await new Promise(r=>setImmediate(r));assert.equal(calls,0);idle=true;t.mock.timers.tick(11000);await new Promise(r=>setImmediate(r));assert.equal(calls,1);}
 finally{coordinator.stop();t.mock.timers.reset();}
});
