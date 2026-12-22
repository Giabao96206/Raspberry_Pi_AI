const {test,after}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),Module=require('node:module');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'gmail-preferences-'));after(()=>fs.rmSync(directory,{recursive:true,force:true}));
const original=Module._load;Module._load=function(id,parent,main){if(parent?.filename.endsWith('/gmail-notification-settings.js')&&id==='../utils/dir')return {memoryDir:directory};return original.call(this,id,parent,main);};
const settingsModule=require('../dist/cloud-api/gmail-notification-settings');Module._load=original;
const {GmailNotificationSettings}=settingsModule;
test('preferences preserve explicit false over env and survive restart with private atomic storage',()=>{
 const file=path.join(directory,'saved.json');let def=true;const prefs=new GmailNotificationSettings(file,()=>def);
 assert.equal(prefs.enabled(),true);let calls=0;const unsubscribe=prefs.subscribe(()=>calls++);
 prefs.setEnabled(false);assert.equal(prefs.enabled(),false);assert.equal(calls,1);
 assert.equal(new GmailNotificationSettings(file,()=>true).enabled(),false);
 assert.equal(fs.statSync(file).mode&0o777,0o600);assert.equal(fs.existsSync(file+'.tmp'),false);
 prefs.setEnabled(false);assert.equal(calls,1);unsubscribe();prefs.setEnabled(true);assert.equal(calls,1);
 assert.throws(()=>prefs.setEnabled('false'));assert.equal(prefs.enabled(),true);
 fs.writeFileSync(file,'broken');assert.equal(new GmailNotificationSettings(file,()=>false).enabled(),false);
});
test('web routes enforce boolean and origin; voice tool uses the same saved preference',async()=>{
 const prefs=new GmailNotificationSettings(path.join(directory,'routes.json'),()=>false);
 const saved=settingsModule.gmailNotificationSettings;settingsModule.gmailNotificationSettings=prefs;
 const {registerGmailNotificationRoutes}=require('../dist/device/gmail-notification-routes');
 const {addGmailNotificationTools}=require('../dist/config/gmail-notification-tools');
 const Koa=require('koa'),Router=require('@koa/router'),body=require('koa-bodyparser');
 const app=new Koa(),router=new Router();app.use(body());registerGmailNotificationRoutes(router,prefs);app.use(router.routes());
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+server.address().port;
 try{
 let r=await fetch(base+'/api/settings/gmail-notifications');assert.equal((await r.json()).enabled,false);
 const post=(body,origin)=>fetch(base+'/api/settings/gmail-notifications',{method:'POST',headers:{'Content-Type':'application/json',...(origin?{Origin:origin}:{})},body:JSON.stringify(body)});
 r=await post({enabled:true},base);assert.equal(r.status,200);assert.equal((await r.json()).enabled,true);
 for(const value of ['false',1,null])assert.equal((await post({enabled:value},base)).status,400);
 assert.equal((await post({enabled:false},'http://foreign.invalid')).status,403);assert.equal(prefs.enabled(),true);
 const tools=[];addGmailNotificationTools(tools);await tools[0].func({action:'disable'});assert.equal(prefs.enabled(),false);
 assert.equal((await (await fetch(base+'/api/settings/gmail-notifications')).json()).enabled,false);
 assert.match(await tools[0].func({action:'status'}),/false/);assert.match(await tools[0].func({action:'unknown'}),/\[error\]/);
 }finally{settingsModule.gmailNotificationSettings=saved;await new Promise(r=>server.close(r));}
});
