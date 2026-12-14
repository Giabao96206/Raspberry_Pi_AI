const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const os=require('node:os');const path=require('node:path');
const {provision,configuration,saveEnvironment}=require('../scripts/setup-gmail-pubsub.cjs');
const config={topic:'projects/test-project/topics/vira-gmail',subscription:'projects/test-project/subscriptions/vira-gmail-pi'};
test('setup grants only Gmail topic publishing while preserving existing IAM and validates existing pull subscription',async()=>{
 const requests=[];const policy={version:3,etag:'original',bindings:[{role:'roles/pubsub.viewer',members:['user:keep@example.com'],condition:{title:'keep',expression:'true'}}]};
 const api=async(method,resource,body)=>{requests.push({method,resource,body});
  if(resource.includes(':getIamPolicy'))return policy;
  if(resource.endsWith(':setIamPolicy'))return {};
  if(resource.endsWith(':testIamPermissions'))return {permissions:['pubsub.subscriptions.consume']};
  if(resource===config.subscription)return {topic:config.topic};return {name:config.topic};
 };
 await provision(config,api);
 const updated=requests.find(x=>x.resource.endsWith(':setIamPolicy')).body.policy;
 assert.equal(updated.etag,'original');assert.equal(updated.version,3);assert.equal(updated.bindings[0].condition.title,'keep');
 assert.deepEqual(updated.bindings[1],{role:'roles/pubsub.publisher',members:['serviceAccount:gmail-api-push@system.gserviceaccount.com']});
 assert(!requests.some(x=>x.method==='PUT'),'existing resources must not be overwritten');
});
test('setup creates missing resources idempotently and rejects another topic or a push subscription',async()=>{
 let puts=0;
 const api=async(method,resource,body)=>{
  if(resource.includes(':getIamPolicy'))return {bindings:[{role:'roles/pubsub.publisher',members:['serviceAccount:gmail-api-push@system.gserviceaccount.com']}]};
  if(resource.endsWith(':testIamPermissions'))return {permissions:['pubsub.subscriptions.consume']};
  if(method==='GET')return undefined;
  if(method==='PUT'){puts++;return body.topic?{topic:body.topic}:{};}
  throw Error('unexpected write');
 };
 await provision(config,api);assert.equal(puts,2);
 await assert.rejects(provision(config,async(method,resource,body)=>resource===config.subscription?{topic:'other-topic'}:api(method,resource,body)),/không phải pull/);
});
test('configuration keeps Pub/Sub grant separate from Gmail and environment writes preserve multiline private prompts',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pubsub-setup-'));
 try{
  const client=path.join(dir,'client.json');fs.writeFileSync(client,JSON.stringify({installed:{project_id:'test-project',client_id:'id',client_secret:'secret'}}));
  const c=configuration({MEMORY_DIR:dir,GMAIL_CLIENT_FILE:client});assert.equal(c.topic,config.topic);assert.notEqual(c.credentialsFile,client);
  assert.throws(()=>configuration({MEMORY_DIR:dir,GMAIL_CLIENT_FILE:client,GMAIL_PUBSUB_CREDENTIALS_FILE:client}),/phải khác/);
  const env=path.join(dir,'.env');fs.writeFileSync(env,'SYSTEM_PROMPT="Private\nkeep me"\nGMAIL_POLL_INTERVAL_SEC=30\n');saveEnvironment(c,env);
  const parsed=require('dotenv').parse(fs.readFileSync(env));assert.equal(parsed.SYSTEM_PROMPT,'Private\nkeep me');assert.equal(parsed.GMAIL_NOTIFICATION_TRANSPORT,'pubsub');assert.equal(parsed.GMAIL_FALLBACK_POLL_INTERVAL_SEC,'300');
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('separate Pub/Sub OAuth uses loopback, PKCE and state validation without requesting Gmail scopes',async()=>{
 const http=require('node:http');const crypto=require('node:crypto');
 const probe=http.createServer();await new Promise(resolve=>probe.listen(0,'127.0.0.1',resolve));
 const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));
 const {authorizeInstalledApp}=require('../scripts/lib/google-installed-auth.cjs');
 const scope='https://www.googleapis.com/auth/pubsub';let showLink;const link=new Promise(resolve=>showLink=resolve);let exchanged;
 const result=authorizeInstalledApp({client:{client_id:'test-client',client_secret:'test-secret'},scopes:[scope],port,
  log:text=>{if(text.startsWith('https://accounts.google.com/'))showLink(new URL(text));},
  request:async(url,options)=>{assert.equal(url,'https://oauth2.googleapis.com/token');exchanged=options.body;return Response.json({refresh_token:'TEST-REFRESH',scope});}});
 const authorization=await link;
 assert.equal(authorization.searchParams.get('scope'),scope);assert.equal(authorization.searchParams.get('code_challenge_method'),'S256');
 const callback=new URL(authorization.searchParams.get('redirect_uri'));callback.searchParams.set('state','wrong');callback.searchParams.set('code','test-code');
 assert.equal((await fetch(callback)).status,404);
 callback.searchParams.set('state',authorization.searchParams.get('state'));assert.equal((await fetch(callback)).status,200);
 assert.equal(await result,'TEST-REFRESH');assert.equal(exchanged.get('code'),'test-code');
 assert.equal(crypto.createHash('sha256').update(exchanged.get('code_verifier')).digest('base64url'),authorization.searchParams.get('code_challenge'));
});
