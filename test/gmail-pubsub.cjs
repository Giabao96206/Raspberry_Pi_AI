const {test,after}=require('node:test');const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');const {createHash}=require('node:crypto');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),Module=require('node:module');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'gmail-push-test-'));
after(()=>fs.rmSync(directory,{recursive:true,force:true}));
const load=Module._load;let request;
Module._load=function(id,parent,main){
 if(parent?.filename.endsWith('/cloud-api/gmail-pubsub.js')){
  if(id==='./gmail-read')return {accessToken:async()=> 'TEST-TOKEN',gmailAccountUrl:'https://gmail.googleapis.com/gmail/v1/users/me',GmailError:class extends Error{constructor(message,status){super(message);this.status=status;}}};
  if(id==='./proxy-fetch')return {proxyFetch:(...args)=>request(...args)};
  if(id==='../utils/dir')return {memoryDir:directory};
  if(id==='../device/web-auth')return {webDisplayIsPrivate:()=>true};
 }
 return load.call(this,id,parent,main);
};
const {GmailStreamingPull,renewGmailWatch,gmailPubSubConfig}=require('../dist/cloud-api/gmail-pubsub');
Module._load=load;
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const hash=email=>createHash('sha256').update(email).digest('hex');
const config={topic:'projects/test-project/topics/vira-gmail',subscription:'projects/test-project/subscriptions/vira-gmail-pi',projectId:'test-project'};
function message(email='owner@example.com',historyId='200'){
 return {data:Buffer.from(JSON.stringify({emailAddress:email,historyId})),acks:0,nacks:0,ack(){this.acks++;},nack(){this.nacks++;}};
}
function fixture(sync=async()=>{}){
 const state={now:1_000_000,account:hash('owner@example.com'),allowed:true,streams:[],watches:0,fail:false};
 state.push=new GmailStreamingPull(config,()=>state.account,sync,{
  now:()=>state.now,allowed:()=>state.allowed,
  transport:()=>{const sub=new EventEmitter();const stream={subscription:sub,closed:false,async close(){this.closed=true;}};state.streams.push(stream);return stream;},
  watch:async(topic,signal)=>{assert.equal(topic,config.topic);assert(!signal.aborted);state.watches++;if(state.fail)throw new Error('watch failed');return {historyId:'100',expiration:String(state.now+7*86400000)};},
 });return state;
}
test('StreamingPull ACK waits for durable synchronization; invalid/foreign messages do not sync',async()=>{
 let resolve;let syncs=0;const gate=new Promise(r=>resolve=r);const f=fixture(async()=>{syncs++;await gate;});
 await f.push.maintain();assert(f.push.healthy);const sub=f.streams[0].subscription;
 const incoming=message();sub.emit('message',incoming);await tick();assert.equal(syncs,1);assert.equal(incoming.acks,0);
 resolve();await tick();assert.equal(incoming.acks,1);
 const foreign=message('other@example.com');sub.emit('message',foreign);
 const bad=message();bad.data=Buffer.from('not json');sub.emit('message',bad);await tick();
 assert.equal(syncs,1);assert.equal(foreign.acks,1);assert.equal(bad.acks,1);await f.push.stop();assert(f.streams[0].closed);
});
test('sync failures NACK for redelivery, and shutdown cannot ACK an unfinished event',async()=>{
 let fail=true,release;const gate=new Promise(resolve=>release=resolve);
 const f=fixture(async()=>{if(fail)throw new Error('history offline');await gate;});await f.push.maintain();
 const first=message();f.streams[0].subscription.emit('message',first);await tick();assert.equal(first.nacks,1);assert.equal(first.acks,0);
 fail=false;const second=message();f.streams[0].subscription.emit('message',second);await tick();await f.push.stop();release();await tick();
 assert.equal(second.acks,0);assert.equal(second.nacks,1);
});
test('watch renews daily and on account changes; transport failures retry without losing fallback',async()=>{
 const f=fixture();await Promise.all([f.push.maintain(),f.push.maintain()]);assert.equal(f.watches,1);assert.equal(f.streams.length,1);
 f.now+=23*3600000;await f.push.maintain();assert.equal(f.watches,1);
 f.now+=2*3600000;await f.push.maintain();assert.equal(f.watches,2);
 f.account=hash('new@example.com');await f.push.maintain();assert.equal(f.watches,3);
 f.streams[0].subscription.emit('error',new Error('gRPC disconnected'));await tick();assert(!f.push.healthy);assert(f.streams[0].closed);
 await f.push.maintain();assert.equal(f.streams.length,1);f.now+=31000;await f.push.maintain();assert.equal(f.streams.length,2);assert(f.push.healthy);
 f.allowed=false;await f.push.maintain();assert(!f.push.healthy);assert(f.streams[1].closed);await f.push.stop();
});
test('watch setup errors stay degraded, back off, and recover after credentials/IAM are fixed',async()=>{
 const f=fixture();f.fail=true;await f.push.maintain();assert(!f.push.healthy);assert.equal(f.watches,1);
 await f.push.maintain();assert.equal(f.watches,1);f.fail=false;f.now+=61000;await f.push.maintain();assert(f.push.healthy);await f.push.stop();
});
test('watch uses existing Gmail read access and registers INBOX without changing the history cursor',async()=>{
 let options;
 request=async(url,input)=>{assert.equal(url,'https://gmail.googleapis.com/gmail/v1/users/me/watch');options=input;return Response.json({historyId:'999',expiration:'9999999999999'});};
 await renewGmailWatch(config.topic,AbortSignal.timeout(1000));assert.equal(options.method,'POST');assert.equal(options.headers.Authorization,'Bearer TEST-TOKEN');
 assert.deepEqual(JSON.parse(options.body),{topicName:config.topic,labelIds:['INBOX'],labelFilterBehavior:'INCLUDE'});
});
test('full names and separate credentials are validated before creating a client',()=>{
 const keys=['GMAIL_PUBSUB_TOPIC','GMAIL_PUBSUB_SUBSCRIPTION','GMAIL_PUBSUB_CREDENTIALS_FILE'];const old=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
 try{process.env.GMAIL_PUBSUB_TOPIC=config.topic;process.env.GMAIL_PUBSUB_SUBSCRIPTION=config.subscription;delete process.env.GMAIL_PUBSUB_CREDENTIALS_FILE;
  assert.equal(gmailPubSubConfig().projectId,'test-project');process.env.GMAIL_PUBSUB_SUBSCRIPTION='projects/another-project/subscriptions/sub';assert.throws(gmailPubSubConfig,/same project/);
  process.env.GMAIL_PUBSUB_SUBSCRIPTION=config.subscription;process.env.GMAIL_PUBSUB_CREDENTIALS_FILE='/missing';assert.throws(gmailPubSubConfig,/missing/);
 }finally{for(const [k,v]of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
});


test('real Gmail numeric historyId triggers sync before ACK, alongside documented string IDs',async()=>{
 let syncs=0;const f=fixture(async()=>{syncs++;});await f.push.maintain();const sub=f.streams[0].subscription;
 for(const id of [398580,'398581']){
  const event=message('owner@example.com',id);sub.emit('message',event);await tick();
  assert.equal(event.acks,1);assert.equal(event.nacks,0);
 }
 assert.equal(syncs,2,'numeric Gmail events must not be silently discarded');
 for(const id of [Number.MAX_SAFE_INTEGER+1,-1,12.5,null,{}]){
  const event=message('owner@example.com',id);sub.emit('message',event);await tick();assert.equal(event.acks,1);
 }
 assert.equal(syncs,2,'invalid numeric IDs must not trigger mailbox reads');await f.push.stop();
});
