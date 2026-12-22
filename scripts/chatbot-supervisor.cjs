#!/usr/bin/env node
// Trusted launcher only. Generated feature code cannot access this process.
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const {spawn} = require('node:child_process');
const validationChildren=new Set();

async function filesIn(directory, extensions) {
  const result=[];
  try {
    for(const entry of await fs.readdir(directory,{withFileTypes:true})) {
      const file=path.join(directory,entry.name);
      if(entry.isDirectory() && !entry.name.startsWith('.') && entry.name!=='__pycache__') result.push(...await filesIn(file,extensions));
      else if(entry.isFile() && extensions.has(path.extname(file))) result.push(file);
    }
  } catch(error) { if(error.code!=='ENOENT')throw error; }
  return result;
}
async function fingerprint(root) {
  const files=[];
  for(const [directory,extensions] of [['src',['.ts']],['python',['.py']],['web',['.js','.css','.html']],['scripts',['.js','.cjs']]])
    files.push(...await filesIn(path.join(root,directory),new Set(extensions)));
  files.push(...['package.json','tsconfig.json',path.join(process.env.GENERATED_FEATURES_DIR || 'data/features','reload.json')].map(file=>path.resolve(root,file)));
  const hash=crypto.createHash('sha256');
  for(const file of files.sort()) {
    try { const stat=await fs.stat(file); hash.update(file+'\0'+stat.size+'\0'+stat.mtimeMs+'\n'); }
    catch(error) { if(error.code!=='ENOENT')throw error; }
  }
  return hash.digest('hex');
}
function command(file,args,root) {
  return new Promise((resolve,reject)=>{
    const child=spawn(file,args,{cwd:root,stdio:['ignore','pipe','pipe'],env:{...process.env}});
    validationChildren.add(child);
    let output='';
    const append=chunk=>{output=(output+chunk.toString()).slice(-4000);};
    child.stdout.on('data',append);child.stderr.on('data',append);
    const timer=setTimeout(()=>{child.kill('SIGKILL');reject(new Error('Build/validation timed out.'));},120000);
    child.once('error',error=>{validationChildren.delete(child);clearTimeout(timer);reject(error);});
    child.once('exit',code=>{validationChildren.delete(child);clearTimeout(timer);code===0?resolve():reject(new Error(output||`Validation exit ${code}`));});
  });
}
async function buildCandidate(root) {
  const candidate=path.join(root,'.vira-dist-candidate-'+crypto.randomUUID());
  try {
    await command(process.execPath,[path.join(root,'node_modules/typescript/bin/tsc'),'--outDir',candidate],root);
    await command(process.execPath,[path.join(root,'scripts/verify-build-output.js'),candidate],root);
    const scripts=await filesIn(path.join(root,'scripts'),new Set(['.js','.cjs']));
    for(const script of scripts)await command(process.execPath,['--check',script],root);
    const python=await filesIn(path.join(root,'python'),new Set(['.py']));
    await command('python3',['-c','import sys; from pathlib import Path; [compile(Path(p).read_bytes(), p, "exec") for p in sys.argv[1:]]',...python],root);
    return candidate;
  } catch(error) { await fs.rm(candidate,{recursive:true,force:true});throw error; }
}

/** Independent state machine so tests never need the real bot/hardware. */
class ReloadCoordinator {
  constructor(hooks) { this.hooks=hooks;this.observed='';this.pending=null;this.building=false;this.closing=false;this.needsBuild=false; }
  async changed(version) {
    if(this.closing || (this.observed===version&&!this.needsBuild))return;
    this.observed=version;
    this.needsBuild=true;
    const stale=this.pending;this.pending=null;
    if(stale)await this.hooks.discard(stale);
    if(this.building)return;
    this.building=true;
    try {
      while(!this.closing) {
        const expected=this.observed;
        this.needsBuild=false;
        let candidate;
        try {candidate=await this.hooks.build();}
        catch(error) {this.hooks.log('Code chưa qua kiểm tra; giữ bot hiện tại: '+error.message);if(expected!==this.observed)continue;break;}
        if(this.closing || expected!==this.observed) {await this.hooks.discard(candidate);if(this.closing)break;continue;}
        if(this.pending)await this.hooks.discard(this.pending);
        this.pending=candidate;break;
      }
    } finally {this.building=false;}
    await this.idle();
  }
  async idle() {
    if(this.closing || this.building || !this.pending || this.hooks.busy())return;
    const candidate=this.pending;this.pending=null;this.building=true;
    try {await this.hooks.reload(candidate);}
    catch(error) {this.hooks.log('Nạp lại thất bại: '+error.message);}
    finally {this.building=false;}
    if(this.needsBuild)await this.changed(this.observed);
  }
}

async function main() {
  const root=path.resolve(__dirname,'..');
  require('dotenv').config({path:path.join(root,'.env')});
  await command(process.execPath,[path.join(root,'scripts/check-chatbot-port.js')],root);
  const lock=path.join(root,'.vira-supervisor.lock');
  let lockHandle;
  try {lockHandle=await fs.open(lock,'wx',0o600);}
  catch(error) {
    if(error.code!=='EEXIST')throw error;
    const pid=Number(await fs.readFile(lock,'utf8'));
    if(!Number.isInteger(pid)||pid<2)throw new Error('Supervisor lock không hợp lệ; kiểm tra phiên đang chạy.');
    try {process.kill(pid,0);throw new Error('Một supervisor chatbot khác đang chạy.');}
    catch(probe) {if(probe.code!=='ESRCH')throw probe;}
    await fs.unlink(lock);lockHandle=await fs.open(lock,'wx',0o600);
  }
  await lockHandle.writeFile(String(process.pid));await lockHandle.close();
  const log=message=>console.log('[Vira Reload] '+message);
  let child=null,busy=true,ready=false,stopping=false,reloading=false,watching=false,lastHeartbeat=0;
  let rollbackAvailable=false,rollbackTimer,startupTimer;
  const dist=path.join(root,'dist'),previous=path.join(root,'.vira-dist-last-good');
  const remove=file=>fs.rm(file,{recursive:true,force:true});
  async function reapGroup(current) {
    if(process.platform==='win32')return;
    try{process.kill(-current.pid,'SIGTERM');}catch{return;}
    await new Promise(resolve=>setTimeout(resolve,100));
    try{process.kill(-current.pid,'SIGKILL');}catch{}
  }
  async function stopChild() {
    clearTimeout(startupTimer);
    const current=child;if(!current)return;
    child=null;
    await new Promise(resolve=>{
      if(current.exitCode!==null||current.signalCode!==null){resolve();return;}
      const timer=setTimeout(()=>{
        try{process.kill(-current.pid,'SIGKILL');}catch{}
        try{current.kill('SIGKILL');}catch{}
      }, process.env.MEMORY_ARCHIVE_DIR && process.env.MEMORY_AUTO_SUMMARY !== 'false'
        ? Math.max(5000,Math.min(90000,Number(process.env.MEMORY_SHUTDOWN_TIMEOUT_MS)||45000))+5000 : 8000);
      current.once('exit',()=>{clearTimeout(timer);resolve();});
      current.kill('SIGINT');
    });
    await reapGroup(current);
  }
  function startChild() {
    ready=false;busy=true;lastHeartbeat=Date.now();
    const current=spawn(process.execPath,[path.join(dist,'index.js')],{
      cwd:root,stdio:['inherit','inherit','inherit','ipc'],detached:process.platform!=='win32',env:{...process.env,VIRA_SUPERVISED:'true'},
    });
    child=current;
    startupTimer=setTimeout(()=>{
      if(child!==current||ready||stopping)return;
      log('Bot chưa báo sẵn sàng; dừng phiên lỗi trước khi khôi phục.');
      current.kill('SIGINT');
      const force=setTimeout(()=>{if(child===current){try{process.kill(-current.pid,'SIGKILL');}catch{}current.kill('SIGKILL');}},8000);
      force.unref();
    },45000);
    current.on('message',message=>{
      if(child!==current||message?.type!=='vira-runtime')return;
      ready=message.ready===true;busy=message.busy!==false;lastHeartbeat=Date.now();
      if(ready)clearTimeout(startupTimer);
      if(ready&&rollbackAvailable&&!rollbackTimer)rollbackTimer=setTimeout(()=>{rollbackAvailable=false;rollbackTimer=null;},20000);
      void coordinator.idle().catch(error=>log('Không nạp lại được: '+error.message));
    });
    current.on('error',error=>log('Không mở được bot: '+error.message));
    current.on('exit',async(code,signal)=>{
      clearTimeout(startupTimer);
      if(child!==current||stopping||reloading)return;
      reloading=true;
      child=null;clearTimeout(rollbackTimer);rollbackTimer=null;
      await reapGroup(current);
      if(stopping){reloading=false;return;}
      if(rollbackAvailable) {
        rollbackAvailable=false;reloading=true;
        log('Bản build mới không chạy ổn; khôi phục build TypeScript trước.');
        try {await remove(dist);await fs.rename(previous,dist);startChild();}
        catch(error){log('Không khôi phục được: '+error.message);await shutdown();}
        finally{reloading=false;}
      } else {log(`Bot kết thúc (${code ?? signal}); không tự lặp khởi động vô hạn.`);await shutdown(code||0);}
    });
  }
  const coordinator=new ReloadCoordinator({
    build:()=>buildCandidate(root),discard:remove,log,
    busy:()=>reloading||rollbackAvailable||!ready||busy||Date.now()-lastHeartbeat>3000,
    reload:async candidate=>{
      const current=await fingerprint(root);
      if(current!==coordinator.observed) {
        coordinator.observed=current;coordinator.needsBuild=true;await remove(candidate);return;
      }
      reloading=true;clearTimeout(rollbackTimer);rollbackTimer=null;
      try {
        log('Code đã qua kiểm tra; dừng phiên cũ rồi nạp lại bot.');
        await stopChild();await remove(previous);await fs.rename(dist,previous);
        try {await fs.rename(candidate,dist);}catch(error){await fs.rename(previous,dist);throw error;}
        rollbackAvailable=true;startChild();
      } catch(error) {
        rollbackAvailable=false;
        if(!child)startChild();
        throw error;
      } finally {reloading=false;}
    },
  });
  async function shutdown(code=0) {
    if(stopping)return;stopping=true;coordinator.closing=true;clearInterval(watcher);clearTimeout(rollbackTimer);
    for(const current of validationChildren)current.kill('SIGTERM');
    await stopChild();
    if(coordinator.pending)await remove(coordinator.pending);
    await fs.unlink(lock).catch(()=>{});process.exitCode=code;
  }
  let watcher;
  process.once('SIGINT',()=>void shutdown());process.once('SIGTERM',()=>void shutdown());
  coordinator.observed=await fingerprint(root);startChild();
  if(process.env.CHATBOT_AUTO_RELOAD!=='false') {
    watcher=setInterval(async()=>{
      if(stopping||watching)return;watching=true;
      try {
        const version=await fingerprint(root);
        if(version!==coordinator.observed) {
          await new Promise(resolve=>setTimeout(resolve,700));
          const settled=await fingerprint(root);
          if(settled===version)void coordinator.changed(version).catch(error=>log('Không chuẩn bị được bản mới: '+error.message));
        }
        await coordinator.idle();
      }catch(error){log('Không kiểm tra được code: '+error.message);}finally{watching=false;}
    },2000);
    log('Đang theo dõi code; chờ lượt trò chuyện/tác vụ kết thúc rồi tự nạp lại. Ctrl+C sẽ dừng hẳn.');
  }
}
module.exports={fingerprint,buildCandidate,ReloadCoordinator};
if(require.main===module)main().catch(error=>{console.error('[Vira Reload]',error.message);process.exitCode=1;});
