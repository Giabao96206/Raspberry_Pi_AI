const {test,after}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'full-memory-'));
process.env.MEMORY_ENABLED='true';process.env.MEMORY_AUTO_SAVE='true';process.env.MEMORY_ARCHIVE_DIR=directory;process.env.WHISPLAY_WEB_ENABLED='true';process.env.WHISPLAY_WEB_HOST='127.0.0.1';
fs.writeFileSync(path.join(directory,'archive.json'),JSON.stringify({initialized:true}));
fs.writeFileSync(path.join(directory,'memory.sqlite3'),'');
after(()=>fs.rmSync(directory,{recursive:true,force:true}));
const {archiveRequest,trackArchiveTurn}=require('../dist/memory/archive');
const {analyzeArchiveJob}=require('../dist/memory/analysis');
test('stream/completion persist full content; private turns are purged before recall',async()=>{
 let active=true;const user='Tôi thích trà. '+'Hội thoại đầy đủ '.repeat(1500),answer='Trả lời chi tiết '.repeat(1600);
 const turn=trackArchiveTurn(user,()=>active,false);turn.append(answer);await turn.finish();
 const found=(await archiveRequest({search:true,query:'tra'})).history[0];assert(found);
 let offset=0,fullUser='',fullAnswer='';do{const part=await archiveRequest({action:'turn',id:found.id,offset});fullUser+=part.user;fullAnswer+=part.assistant;offset=part.next_offset;}while(offset!==null);
 assert.equal(fullUser,user);assert.equal(fullAnswer,answer);
 const before=(await archiveRequest({action:'stats'})).turns;
 const privateTurn=trackArchiveTurn('Đọc thư giúp tôi',()=>true,false);privateTurn.append('Dữ liệu thư riêng');privateTurn.private();await privateTurn.finish();
 assert.equal((await archiveRequest({action:'stats'})).turns,before);
 assert.deepEqual((await archiveRequest({search:true,query:'riêng'})).history,[]);
});
test('automatic summary uses source text and saved revision, no real model requests',async()=>{
 let called=false;
 assert(await analyzeArchiveJob(archiveRequest,async payload=>{called=true;assert(payload.turns.length);return {summary:'Người dùng thích trà.',facts:[{key:'preference:tea',content:'Thích trà',kind:'preference',source_turn:payload.turns[0].id,evidence:'Tôi thích trà.',confidence:.99}]};}));assert(called);
 const facts=(await archiveRequest({action:'facts'})).facts;assert(facts.some(f=>f.content==='Thích trà'));
 const list=await archiveRequest({action:'conversations'});assert(list.conversations.some(c=>c.summary_kind==='ai'));
});
test('management endpoints read full text, edit, delete, reject public access and cross-origin changes',async()=>{
 const Koa=require('koa'),Router=require('@koa/router'),parser=require('koa-bodyparser');const {registerMemoryRoutes}=require('../dist/memory/routes');
 const app=new Koa(),router=new Router();app.use(parser());registerMemoryRoutes(router);app.use(router.routes());const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+server.address().port+'/api/memory/';
 try{
  let r=await fetch(base+'status');assert.equal(r.status,200);
  const facts=await (await fetch(base+'facts')).json();const id=facts.facts[0].id;
  r=await fetch(base+'facts/'+id,{method:'POST',headers:{'Content-Type':'application/json',Origin:'http://foreign.invalid'},body:JSON.stringify({content:'Không thích trà'})});assert.equal(r.status,403);
  r=await fetch(base+'facts/'+id,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({content:'Thích cà phê hơn trà'})});assert.equal(r.status,200);
  const timeline=await fetch(base+'chat');assert.equal(timeline.status,200);assert.equal(timeline.headers.get('cache-control'),'no-store');assert((await timeline.json()).turns.length);
  const list=await (await fetch(base+'conversations')).json(),cid=list.conversations[0].id;
  r=await fetch(base+'conversations/'+cid);assert((await r.json()).turns.length);
  r=await fetch(base+'conversations/'+cid,{method:'DELETE'});assert.equal(r.status,200);
  assert.equal((await archiveRequest({action:'stats'})).turns,0);
  process.env.WHISPLAY_WEB_HOST='0.0.0.0';delete process.env.WHISPLAY_WEB_PASSWORD;
  assert.equal((await fetch(base+'status')).status,403);
 }finally{process.env.WHISPLAY_WEB_HOST='127.0.0.1';await new Promise(r=>server.close(r));}
});
