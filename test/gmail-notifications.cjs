const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');const os=require('node:os');const path=require('node:path');
const Module=require('node:module');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'gmail-notify-'));
after(()=>fs.rmSync(directory,{recursive:true,force:true}));
class GmailError extends Error{constructor(message,status){super(message);this.status=status;}}
let privateWeb=true,liveRequest,pushAvailable=true,pushInstance;
class FakePush {
 constructor(config,account,onChange){this.account=account;this.onChange=onChange;pushInstance=this;}
 get healthy(){return pushAvailable&&Boolean(this.account());}
 async maintain(){}
 async stop(){}
}
const load=Module._load;
Module._load=function(id,parent,main){
 if(parent?.filename.endsWith('/cloud-api/gmail-notification-settings.js') && id==='../utils/dir')return {memoryDir:directory};
 if(parent?.filename.endsWith('/cloud-api/gmail-notifications.js')){
  if(id==='./gmail-pubsub')return {gmailPubSubConfig:()=>({}),GmailStreamingPull:FakePush};
  if(id==='./gmail-read')return {GmailError,gmailAccountUrl:'https://gmail.googleapis.com/gmail/v1/users/me',gmailGet:(...args)=>liveRequest(...args)};
  if(id==='../utils/dir')return {memoryDir:directory};
  if(id==='../device/web-auth')return {webDisplayIsPrivate:()=>privateWeb};
 }
 return load.call(this,id,parent,main);
};
const {GmailInboxMonitor,gmailConsent,startGmailNotifications}=require('../dist/cloud-api/gmail-notifications');
Module._load=load;
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function api(){
 const state={email:'owner@example.com',cursor:'100',ids:[],labels:{},requests:[],fail:false,expired:false};
 state.request=async(url,signal)=>{
  assert(!signal.aborted);state.requests.push(url);
  if(url.pathname.endsWith('/profile'))return {emailAddress:state.email,historyId:state.cursor};
  if(url.pathname.endsWith('/history')){
   assert.equal(url.searchParams.get('historyTypes'),'messageAdded');
   if(state.fail)throw new Error('offline');
   if(state.expired)throw new GmailError('expired',404);
   return {historyId:state.cursor,history:[{messagesAdded:state.ids.map(id=>({message:{id}}))}]};
  }
  assert.equal(url.searchParams.get('format'),'minimal','no body before consent');
  const id=url.pathname.split('/').at(-1);
  if(state.labels[id]===null)throw new GmailError('deleted',404);
  return {labelIds:state.labels[id]||['INBOX','UNREAD']};
 };
 return state;
}
test('baseline skips old unread mail, queues arrivals while busy and deduplicates across restart',async()=>{
 const service=api(),file=path.join(directory,'restart.json');
 let ready=false;let monitor=new GmailInboxMonitor(file,service.request,()=>true);
 await monitor.poll();assert.equal(await monitor.takeNext(()=>true),undefined);
 service.cursor='200';service.ids=['a','a','b'];
 await monitor.poll();assert.equal(await monitor.takeNext(()=>ready),undefined);
 assert(!service.requests.some(url=>url.pathname.includes('/messages/')));
 ready=true;assert.equal(await monitor.takeNext(()=>ready),'a');
 monitor.stop();monitor=new GmailInboxMonitor(file,service.request,()=>true);
 assert.equal(await monitor.takeNext(()=>true),undefined,'verify account before delivering persisted pending IDs');
 await monitor.poll();assert.equal(await monitor.takeNext(()=>true),'b');
 await monitor.poll();assert.equal(await monitor.takeNext(()=>true),undefined);
 const saved=fs.readFileSync(file,'utf8');assert(!saved.includes('owner@example.com'));assert(!saved.includes('subject'));
 assert.equal(fs.statSync(file).mode&0o777,0o600);
});
test('filters sent/read/deleted messages, blocks public web, rechecks idle after network await',async()=>{
 const service=api(),file=path.join(directory,'filter.json');let allowed=true,ready=true;
 const monitor=new GmailInboxMonitor(file,service.request,()=>allowed);
 await monitor.poll();service.cursor='200';service.ids=['sent','read','deleted','valid'];
 service.labels={sent:['SENT','UNREAD'],read:['INBOX'],deleted:null};
 await monitor.poll();allowed=false;
 assert.equal(await monitor.takeNext(()=>true),undefined);allowed=true;
 const request=service.request;service.request=async(...args)=>request(...args);
 ready=false;assert.equal(await monitor.takeNext(()=>ready),undefined);ready=true;
 assert.equal(await monitor.takeNext(()=>ready),'valid');
 assert.equal(await monitor.takeNext(()=>true),undefined);
 monitor.stop();
});
test('API failures retain the cursor; history expiration and changed accounts rebaseline',async()=>{
 const service=api(),file=path.join(directory,'failure.json');const monitor=new GmailInboxMonitor(file,service.request,()=>true);
 await monitor.poll();service.cursor='200';service.fail=true;
 await assert.rejects(monitor.poll(),/offline/);assert.equal(JSON.parse(fs.readFileSync(file)).historyId,'100');
 service.fail=false;service.expired=true;await monitor.poll();assert.equal(JSON.parse(fs.readFileSync(file)).historyId,'200');
 service.expired=false;service.ids=['private-old-account'];await monitor.poll();
 service.email='different@example.com';service.cursor='300';await monitor.poll();
 assert.equal(await monitor.takeNext(()=>true),undefined);monitor.stop();
});
test('history pagination uses every page before advancing, and never mistakes general history.messages for arrivals',async()=>{
 let calls=0;
 const request=async url=>{
  if(url.pathname.endsWith('/profile'))return {emailAddress:'owner@example.com',historyId:'500'};
  if(url.pathname.endsWith('/history')){
   calls++;
   return calls===1?{historyId:'600',nextPageToken:'page2',history:[{messages:[{id:'not-new'}],messagesAdded:[{message:{id:'first'}}]}]}
    :{historyId:'700',history:[{messagesAdded:[{message:{id:'second'}}]}]};
  }
  return {labelIds:['INBOX','UNREAD']};
 };
 const monitor=new GmailInboxMonitor(path.join(directory,'pages.json'),request,()=>true);
 await monitor.poll();await monitor.poll();assert.equal(calls,2);
 assert.equal(await monitor.takeNext(()=>true),'first');assert.equal(await monitor.takeNext(()=>true),'second');
 assert.equal(await monitor.takeNext(()=>true),undefined);monitor.stop();
});
test('scheduler announces only while idle, pauses on stop, and polling never overlaps',async t=>{
 t.mock.timers.enable({apis:['setInterval','Date']});
 const service=api();liveRequest=service.request;privateWeb=true;
 const old=process.env.GMAIL_NOTIFICATIONS_ENABLED;process.env.GMAIL_NOTIFICATIONS_ENABLED='true';
 let idle=false;const announced=[];const stop=startGmailNotifications(()=>idle,id=>announced.push(id));
 t.after(()=>{stop();t.mock.timers.reset();if(old===undefined)delete process.env.GMAIL_NOTIFICATIONS_ENABLED;else process.env.GMAIL_NOTIFICATIONS_ENABLED=old;});
 t.mock.timers.tick(3000);await tick();
 service.cursor='200';service.ids=['fresh'];t.mock.timers.tick(30000);await tick();assert.deepEqual(announced,[]);
 idle=true;t.mock.timers.tick(1000);await tick();assert.deepEqual(announced,['fresh']);
 stop();service.ids=['fresh','later'];t.mock.timers.tick(60000);await tick();assert.deepEqual(announced,['fresh']);
});
test('only clear consent can read: negative/guest replies never authorize the body',()=>{
 for(const text of ['Có, đọc đi!','Đọc nó đi','Vâng','Ừ đọc đi','ok'])assert.equal(gmailConsent(text),'accept');
 for(const text of ['Không','Không đọc nhé','Bỏ qua','Để sau','Tôi là bạn của Gia Bảo, có đọc đi'])assert.equal(gmailConsent(text),'decline');
 for(const text of ['Có mưa không?','Gửi email này','Đọc rồi gửi cho người khác','Nói chuyện khác đi'])assert.equal(gmailConsent(text),'other');
});


test('push syncs immediately, coalesces events with a trailing pass, and fallback polling stays active',async t=>{
 t.mock.timers.enable({apis:['setInterval','Date']});
 const service=api();liveRequest=(...args)=>service.request(...args);privateWeb=true;pushAvailable=true;
 const keys=['GMAIL_NOTIFICATIONS_ENABLED','GMAIL_NOTIFICATION_TRANSPORT','GMAIL_FALLBACK_POLL_INTERVAL_SEC'];
 const old=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
 process.env.GMAIL_NOTIFICATIONS_ENABLED='true';process.env.GMAIL_NOTIFICATION_TRANSPORT='pubsub';process.env.GMAIL_FALLBACK_POLL_INTERVAL_SEC='300';
 // The scheduler's default state file was used by an earlier test; rebaseline safely.
 fs.rmSync(path.join(directory,'gmail-notifications.json'),{force:true});
 const announced=[];const stop=startGmailNotifications(()=>true,id=>announced.push(id));
 t.after(()=>{stop();t.mock.timers.reset();for(const[k,v]of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}});
 t.mock.timers.tick(3000);await tick();const profiles=()=>service.requests.filter(url=>url.pathname.endsWith('/profile')).length;
 assert.equal(profiles(),1);t.mock.timers.tick(30000);await tick();assert.equal(profiles(),1,'healthy push uses the slow fallback interval');
 const original=service.request;let release,started=false;
 const gate=new Promise(resolve=>release=resolve);
 service.request=async(...args)=>{
  const url=args[0];
  if(url.pathname.endsWith('/history')&&!started){started=true;await gate;return {historyId:'200',history:[{messagesAdded:[{message:{id:'first-push'}}]}]};}
  return original(...args);
 };
 service.cursor='200';const first=pushInstance.onChange();await tick();assert(started);
 service.cursor='300';service.ids=['first-push','second-push'];const second=pushInstance.onChange();release();
 await Promise.all([first,second]);await tick();assert.equal(profiles(),3,'a notification during an in-flight sync requires a trailing pass');
 assert.deepEqual(announced,['first-push']);
 t.mock.timers.tick(31000);await tick();assert.deepEqual(announced,['first-push','second-push']);assert.equal(profiles(),3);
 pushAvailable=false;service.cursor='400';service.ids.push('fallback-new');t.mock.timers.tick(31000);await tick();
 assert(profiles()>3);assert(announced.includes('fallback-new'));
});

test('live preference stops polling and can enable a monitor initially disabled',async t=>{
 t.mock.timers.enable({apis:['setInterval','Date']});
 const prefs=require('../dist/cloud-api/gmail-notification-settings').gmailNotificationSettings;
 const previous=prefs.override;const env=process.env.GMAIL_NOTIFICATIONS_ENABLED;
 process.env.GMAIL_NOTIFICATIONS_ENABLED='false';prefs.override=undefined;
 const service=api();liveRequest=service.request;privateWeb=true;let notices=[];
 const stop=startGmailNotifications(()=>true,id=>notices.push(id));
 t.after(()=>{stop();prefs.override=previous;t.mock.timers.reset();if(env===undefined)delete process.env.GMAIL_NOTIFICATIONS_ENABLED;else process.env.GMAIL_NOTIFICATIONS_ENABLED=env;});
 t.mock.timers.tick(60000);await tick();assert.equal(service.requests.length,0);
 prefs.setEnabled(true);t.mock.timers.tick(3000);await tick();assert(service.requests.length>0);
 prefs.setEnabled(false);const count=service.requests.length;
 t.mock.timers.tick(60000);await tick();assert.equal(service.requests.length,count);assert.deepEqual(notices,[]);
 prefs.setEnabled(true);t.mock.timers.tick(3000);await tick();assert(service.requests.length>count);
 stop();prefs.setEnabled(false);prefs.setEnabled(true);const stopped=service.requests.length;
 t.mock.timers.tick(60000);await tick();assert.equal(service.requests.length,stopped,'disposed scheduler cannot restart via preferences');
});
