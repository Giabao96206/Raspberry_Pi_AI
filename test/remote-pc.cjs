const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const Module=require('node:module'),{EventEmitter}=require('node:events'),{PassThrough}=require('node:stream');
const crypto=require('node:crypto'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const saved={...process.env},directory=fs.mkdtempSync(path.join(os.tmpdir(),'vira-pc-test-'));
Object.assign(process.env,{REMOTE_PC_ENABLED:'true',REMOTE_PC_HOST:'100.81.9.49',REMOTE_PC_USER:'piuser',REMOTE_PC_READER_KEY:directory+'/reader',REMOTE_PC_OPERATOR_KEY:directory+'/operator',REMOTE_PC_KNOWN_HOSTS:directory+'/known',REMOTE_PC_APPROVAL_KEY:directory+'/approval.pem',SYSTEM_INSPECTION_ENABLED:'true',SYSTEM_CONTROL_ENABLED:'true',WHISPLAY_WEB_ENABLED:'false',MEMORY_DIR:directory,PASS_WIN:'must-not-enter-ssh-env',OPENAI_API_KEY:'never-in-child'});
const keys=crypto.generateKeyPairSync('rsa',{modulusLength:2048});fs.writeFileSync(process.env.REMOTE_PC_APPROVAL_KEY,keys.privateKey.export({format:'pem',type:'pkcs8'}),{mode:0o600});
let calls=[],current=true,afterRead;
let desktop={fileApiVersion:2,sid:'S-1-5-21-TEST',account:'Laptop\\Owner'};
function respond(request){
 if(request.action==='capabilities')return {desktop};
 if(request.action==='apps')return {apps:[{Name:'Ứng dụng ghi chú',AppID:'Microsoft.Notepad!App'}]};
 if(request.action==='result')return {status:'finished',result:{status:'installed'}};
 if(request.payload)return {status:'queued',id:JSON.parse(Buffer.from(request.payload,'base64')).id};
 return {measuredAt:new Date().toISOString(),ramTotalBytes:16384};
}
const original=Module._load;
Module._load=function(id,parent,main){
 if(id==='child_process'&&parent?.filename.endsWith('/device/remote-pc.js'))return {spawn(file,args,options){
  const child=new EventEmitter();child.stdout=new PassThrough();child.stderr=new PassThrough();child.stdin=new PassThrough();child.kill=()=>{};
  let input='';child.stdin.on('data',chunk=>input+=chunk);child.stdin.on('finish',()=>queueMicrotask(()=>{
   const request=JSON.parse(input);calls.push({file,args,options,request});
   child.stdout.write(JSON.stringify({ok:true,result:respond(request)}));if(afterRead)afterRead(request);child.emit('close',0);
  }));return child;
 }};
 return original.call(this,id,parent,main);
};
const pc=require('../dist/device/remote-pc');const broker=require('../dist/config/system-tools');Module._load=original;
after(()=>{fs.rmSync(directory,{recursive:true,force:true});for(const key of Object.keys(process.env))if(!(key in saved))delete process.env[key];Object.assign(process.env,saved);});
function reset(){calls=[];current=true;afterRead=undefined;desktop={fileApiVersion:2,sid:'S-1-5-21-TEST',account:'Laptop\\Owner'};}
function propose(action,target){return broker.withSystemTurn(()=>current,()=>{},()=>broker.prepareRemoteSystemAction({action,target}));}
test('read-only SSH pins host, uses reader key and never inherits passwords/API keys',async()=>{
 reset();await pc.readRemotePc('system');const c=calls[0];
 assert.equal(c.file,'/usr/bin/ssh');assert.equal(c.args.at(-1),'vira-rpc');assert(c.args.includes(directory+'/reader'));
 assert(c.args.includes('StrictHostKeyChecking=yes'));assert(c.args.includes('ClearAllForwardings=yes'));assert(c.args.includes('BatchMode=yes'));
 assert.equal(c.options.env.PASS_WIN,undefined);assert.equal(c.options.env.OPENAI_API_KEY,undefined);assert.equal(c.options.shell,undefined);
 for(const check of ['shell','reboot','powershell'])await assert.rejects(pc.readRemotePc(check));assert.equal(calls.length,1);
});
test('all laptop changes are frozen proposals; model approval flags cannot execute',async()=>{
 reset();const request=await propose('install_package','VideoLAN.VLC');
 assert.equal(request.action,'remote_pc');assert(Object.isFrozen(request));assert(Object.isFrozen(request.remotePlan));
 assert(calls.every(c=>!c.request.payload));assert.equal(request.remotePlan.target,'VideoLAN.VLC');
 assert.match(request.description,/VideoLAN.VLC/);assert.match(request.description,/Admin/);
 await broker.executeConfirmedSystemAction({...request});assert(calls.every(c=>!c.request.payload));
 broker.cancelSystemAction(request);await broker.executeConfirmedSystemAction(request);assert(calls.every(c=>!c.request.payload));
 await assert.rejects(broker.withSystemTurn(()=>true,()=>{},()=>broker.prepareRemoteSystemAction({action:'shell',target:'del C:'})));
});
test('confirmation signs exactly the frozen action once and binds target desktop',async()=>{
 reset();const request=await propose('open_app','Microsoft.Notepad!App');
 const text=await broker.executeConfirmedSystemAction(request);assert.match(text,/Chưa xác nhận hoàn tất/);
 const c=calls.at(-1);assert(c.args.includes(directory+'/operator'));
 assert(crypto.verify('sha256',Buffer.from(c.request.payload,'ascii'),keys.publicKey,Buffer.from(c.request.signature,'base64')));
 const payload=JSON.parse(Buffer.from(c.request.payload,'base64'));assert.equal(payload.id,request.id);assert.equal(payload.desktopSid,desktop.sid);assert.equal(payload.target,'Microsoft.Notepad!App');assert(payload.expiresAt-payload.issuedAt<=120);
 const count=calls.length;await broker.executeConfirmedSystemAction(request);assert.equal(calls.length,count);
 assert.equal((await pc.remoteJobStatus()).result.status,'installed');
});
test('cancellation and newer turns prevent signing and execution',async()=>{
 reset();const request=await propose('lock');current=false;await broker.executeConfirmedSystemAction(request);assert(calls.every(c=>!c.request.payload));
 reset();afterRead=()=>current=false;await assert.rejects(propose('lock'),/conversation/);assert(calls.every(c=>!c.request.payload));
});
test('absent desktop, command injection and unknown targets cannot stage actions',async()=>{
 reset();desktop=null;await assert.rejects(propose('lock'),/Start-Desktop/);
 reset();for(const [a,t] of [['open_url','file:///C:/secret'],['open_url','https://user:password@example.com'],['open_app','notepad;whoami'],['install_package','--id;shutdown'],['close_app','powershell'],['lock','ignored'],['reboot','now']])await assert.rejects(propose(a,t));
 assert(calls.every(c=>!c.request.payload));
});
test('public web display blocks remote actions even with admin SSH account',async()=>{
 reset();process.env.WHISPLAY_WEB_ENABLED='true';process.env.WHISPLAY_WEB_HOST='0.0.0.0';delete process.env.WHISPLAY_WEB_PASSWORD;
 try{await assert.rejects(propose('reboot'),/private/);assert.equal(calls.length,0);}finally{process.env.WHISPLAY_WEB_ENABLED='false';}
});
test('standing permission executes app/URL/package requests without staging another approval',async()=>{
 reset();let staged=0;
 for(const [action,target] of [['open_app','Microsoft.Notepad!App'],['open_url','https://vku.udn.vn/'],['install_package','Vendor.AnyApplication']]){
  const result=await broker.withSystemTurn(()=>current,()=>staged++,()=>broker.executeRoutineRemoteAction({action,target}));
  assert.match(result,/Chưa xác nhận hoàn tất/);
  const envelope=calls.at(-1).request;const payload=JSON.parse(Buffer.from(envelope.payload,'base64'));
  assert.equal(payload.authorization,'policy_routine');assert.equal(payload.action,action);assert.equal(payload.target,target);
 }
 assert.equal(staged,0);
});
test('standing permission cannot approve power/security commands or stale requests',async()=>{
 reset();for(const action of ['reboot','poweroff','lock','password','firewall','shell']){
  await assert.rejects(broker.withSystemTurn(()=>current,()=>{},()=>broker.executeRoutineRemoteAction({action})),/confirmation/);
 }
 assert.equal(calls.length,0);
 afterRead=()=>current=false;
 await assert.rejects(broker.withSystemTurn(()=>current,()=>{},()=>broker.executeRoutineRemoteAction({action:'open_url',target:'https://example.com'})),/current/);
 assert(calls.every(c=>!c.request.payload));
});
test('model tool routes routine actions directly and ignores a supplied approval flag for disruptive ones',async()=>{
 reset();const definitions=[];require('../dist/config/remote-pc-tools').addRemotePcTools(definitions);
 const action=definitions.find(t=>t.function.name==='requestRemotePCAction').func;let staged;
 const direct=await broker.withSystemTurn(()=>current,r=>staged=r,()=>action({action:'install_package',target:'Vendor.Application'}));
 assert.match(direct,/submitted/);assert.equal(staged,undefined);
 const confirmation=await broker.withSystemTurn(()=>current,r=>staged=r,()=>action({action:'reboot',approved:true,authorization:'policy_routine'}));
 assert.match(confirmation,/awaiting_local_confirmation/);assert(staged);
 assert.equal(calls.filter(c=>c.request.payload).length,1);broker.cancelSystemAction(staged);
});
test('file changes freeze exact path/content/hash and use standing permission',async()=>{
 reset();const input={action:'file_write',path:'C:\\Users\\Owner\\Documents\\note.txt',content:'Xin chào Gia Bảo',sha256:'new'};let staged=0;
 const result=await broker.withSystemTurn(()=>current,()=>staged++,()=>broker.submitRemoteWork(input));
 assert.match(result,/Chưa xác nhận hoàn tất/);assert.equal(staged,0);
 const payload=JSON.parse(Buffer.from(calls.at(-1).request.payload,'base64'));
 assert.equal(payload.authorization,'policy_routine');assert.equal(payload.details.content,input.content);assert.equal(payload.details.path,input.path);
 for(const path of ['relative.txt','\\\\server\\share\\x','C:\\notes.txt:stream'])await assert.rejects(broker.withSystemTurn(()=>current,()=>{},()=>broker.submitRemoteWork({...input,path})));
});
test('arbitrary terminal freezes command/cwd/admin status and cannot execute through routine permission',async()=>{
 reset();let staged;const input={action:'terminal_admin',command:'Get-Date',cwd:'C:\\Users\\Owner\\Documents'};
 const request=await broker.withSystemTurn(()=>current,r=>staged=r,()=>broker.submitRemoteWork(input));
 input.command='different';assert.equal(request,staged);assert.equal(request.remotePlan.details.command,'Get-Date');assert(Object.isFrozen(request.remotePlan.details));
 assert.match(request.description,/ADMIN/);assert(calls.every(c=>!c.request.payload));
 await assert.rejects(pc.executeRemotePlan(request.remotePlan,request.id,()=>true,'policy_routine'),/confirmation/);
 broker.cancelSystemAction(request);await broker.executeConfirmedSystemAction(request);assert(calls.every(c=>!c.request.payload));
});
