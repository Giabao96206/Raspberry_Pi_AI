const {test,after}=require('node:test'),assert=require('node:assert/strict'),Module=require('node:module');
const saved={...process.env},calls=[],agents=[];const keys=['HTTPS_PROXY','https_proxy','HTTP_PROXY','http_proxy','ALL_PROXY','all_proxy'];for(const key of keys)delete process.env[key];delete process.env.GMAIL_FORCE_IPV4;
const original=Module._load;Module._load=function(id,parent,main){
 if(parent?.filename.endsWith('/cloud-api/gmail-fetch.js')){
  if(id==='undici')return {Agent:class {constructor(options){this.options=options;agents.push(this)}}};
  if(id==='./proxy-fetch')return {proxyFetch:async(input,options)=>{calls.push({input,options});return Response.json({ok:true})}};
 }
 return original.call(this,id,parent,main);
};const {gmailFetch}=require('../dist/cloud-api/gmail-fetch');Module._load=original;
after(()=>{for(const k of Object.keys(process.env))if(!(k in saved))delete process.env[k];Object.assign(process.env,saved)});
test('Gmail uses IPv4 without changing hostname, TLS policy, body or cancellation',async()=>{
 const signal=AbortSignal.timeout(1000),headers={Authorization:'Bearer fake'};
 await gmailFetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send',{method:'POST',body:'fake-payload',headers,signal,redirect:'error'});
 const c=calls.at(-1);assert.equal(c.input,'https://gmail.googleapis.com/gmail/v1/users/me/messages/send');assert.equal(c.options.dispatcher,agents[0]);assert.equal(agents[0].options.connect.family,4);assert.equal(agents[0].options.connect.autoSelectFamily,false);assert.equal(agents[0].options.connect.rejectUnauthorized,undefined);assert.equal(c.options.method,'POST');assert.equal(c.options.body,'fake-payload');assert.equal(c.options.signal,signal);assert.equal(c.options.headers,headers);
});
test('explicit proxy and opt-out keep existing proxy transport without a conflicting dispatcher',async()=>{
 process.env.HTTPS_PROXY='http://configured-proxy:8080';await gmailFetch('https://oauth2.googleapis.com/token',{method:'POST'});assert.equal(calls.at(-1).options.dispatcher,undefined);delete process.env.HTTPS_PROXY;
 process.env.GMAIL_FORCE_IPV4='false';await gmailFetch('https://oauth2.googleapis.com/token');assert.equal(calls.at(-1).options.dispatcher,undefined);
});
