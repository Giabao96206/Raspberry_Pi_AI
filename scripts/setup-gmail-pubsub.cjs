#!/usr/bin/env node
const fs=require('node:fs');
const path=require('node:path');
const dotenv=require('dotenv');
const {authorizeInstalledApp}=require('./lib/google-installed-auth.cjs');
const pubsubScope='https://www.googleapis.com/auth/pubsub';
const gmailPublisher='serviceAccount:gmail-api-push@system.gserviceaccount.com';

function configuration(env=process.env) {
  const memory=path.resolve(env.MEMORY_DIR||'data/memory');
  const clientFile=path.resolve(env.GMAIL_CLIENT_FILE||path.join(memory,'gmail-client.json'));
  const client=JSON.parse(fs.readFileSync(clientFile,'utf8')).installed;
  if(!client?.client_id||!client.client_secret||!client.project_id)throw new Error('Cần tệp OAuth Gmail loại Desktop app có project_id.');
  const projectId=client.project_id;
  const topic=env.GMAIL_PUBSUB_TOPIC||`projects/${projectId}/topics/vira-gmail`;
  const subscription=env.GMAIL_PUBSUB_SUBSCRIPTION||`projects/${projectId}/subscriptions/vira-gmail-pi`;
  const resource=new RegExp(`^projects/${projectId.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}/(?:topics|subscriptions)/[A-Za-z][\\w.~+%-]{2,254}$`);
  if(!resource.test(topic)||!topic.includes('/topics/')||!resource.test(subscription)||!subscription.includes('/subscriptions/')){
    throw new Error('Topic và subscription phải thuộc đúng project của OAuth Gmail.');
  }
  const credentialsFile=path.resolve(env.GMAIL_PUBSUB_CREDENTIALS_FILE||path.join(memory,'gmail-pubsub-credentials.json'));
  const gmailToken=path.resolve(env.GMAIL_TOKEN_FILE||path.join(memory,'gmail-token.json'));
  if(credentialsFile===clientFile||credentialsFile===gmailToken)throw new Error('Tệp quyền Pub/Sub phải khác tệp OAuth/token Gmail.');
  return {client,clientFile,projectId,topic,subscription,credentialsFile};
}

async function provision(config, api) {
  // GET existing resources first; never overwrite another topic/subscription.
  let topic=await api('GET',config.topic,undefined,true);
  if(!topic)topic=await api('PUT',config.topic,{});
  const policy=await api('GET',`${config.topic}:getIamPolicy?options.requestedPolicyVersion=3`);
  const bindings=policy.bindings||[];
  let binding=bindings.find(item=>item.role==='roles/pubsub.publisher'&&!item.condition);
  if(!binding){binding={role:'roles/pubsub.publisher',members:[]};bindings.push(binding);}
  if(!binding.members.includes(gmailPublisher)){
    binding.members.push(gmailPublisher);
    // Preserve all bindings, conditional policies and etag; abort on conflicts.
    await api('POST',`${config.topic}:setIamPolicy`,{policy:{...policy,bindings}});
  }
  let subscription=await api('GET',config.subscription,undefined,true);
  if(!subscription)subscription=await api('PUT',config.subscription,{topic:config.topic,ackDeadlineSeconds:30});
  if(subscription.topic!==config.topic||subscription.pushConfig?.pushEndpoint||subscription.filter){
    throw new Error('Subscription đã tồn tại nhưng không phải pull subscription riêng cho topic Gmail này.');
  }
  const permissions=await api('POST',`${config.subscription}:testIamPermissions`,{permissions:['pubsub.subscriptions.consume']});
  if(!permissions.permissions?.includes('pubsub.subscriptions.consume'))throw new Error('Thông tin đăng nhập chưa có quyền Subscriber trên subscription.');
}

function saveEnvironment(config, file='.env') {
  let source=fs.existsSync(file)?fs.readFileSync(file,'utf8'):'';
  const values={GMAIL_NOTIFICATIONS_ENABLED:'true',GMAIL_NOTIFICATION_TRANSPORT:'pubsub',
    GMAIL_PUBSUB_TOPIC:config.topic,GMAIL_PUBSUB_SUBSCRIPTION:config.subscription,
    GMAIL_PUBSUB_CREDENTIALS_FILE:config.credentialsFile,GMAIL_FALLBACK_POLL_INTERVAL_SEC:'300',GMAIL_POLL_INTERVAL_SEC:'30'};
  for(const [key,value]of Object.entries(values)){
    const entry=`${key}=${JSON.stringify(value)}`;
    const pattern=new RegExp('^'+key+'=.*$','gm');
    if(pattern.test(source))source=source.replace(pattern,()=>entry);else source+='\n'+entry+'\n';
  }
  fs.writeFileSync(file,source,{mode:0o600});fs.chmodSync(file,0o600);
}

async function main() {
  dotenv.config();
  const config=configuration();
  const {proxyFetch}=require('../dist/cloud-api/proxy-fetch');
  if(!fs.existsSync(config.credentialsFile)){
    const refresh_token=await authorizeInstalledApp({client:config.client,scopes:[pubsubScope],
      port:Number(process.env.GMAIL_PUBSUB_OAUTH_PORT||8766),request:proxyFetch});
    fs.mkdirSync(path.dirname(config.credentialsFile),{recursive:true,mode:0o700});
    const temporary=`${config.credentialsFile}.${process.pid}.tmp`;
    fs.writeFileSync(temporary,JSON.stringify({type:'authorized_user',client_id:config.client.client_id,
      client_secret:config.client.client_secret,refresh_token,quota_project_id:config.projectId})+'\n',{mode:0o600,flag:'wx'});
    fs.renameSync(temporary,config.credentialsFile);
  }
  const {PubSub}=require('@google-cloud/pubsub');
  const client=new PubSub({projectId:config.projectId,keyFilename:config.credentialsFile});
  try {
    const token=await client.auth.getAccessToken();
    if(!token)throw new Error('Không lấy được access token Pub/Sub.');
    const api=async(method,resource,body,allowMissing=false)=>{
      const response=await proxyFetch(`https://pubsub.googleapis.com/v1/${resource}`,{
        method,redirect:'error',signal:AbortSignal.timeout(20000),
        headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},
        ...(body===undefined?{}:{body:JSON.stringify(body)}),
      });
      if(allowMissing&&response.status===404)return undefined;
      if(!response.ok){
        if(response.status===403)throw new Error(`Google từ chối quyền Pub/Sub. Bật Pub/Sub API tại https://console.cloud.google.com/apis/library/pubsub.googleapis.com?project=${config.projectId} và kiểm tra quyền IAM của tài khoản.`);
        throw new Error(`Pub/Sub ${method} thất bại (HTTP ${response.status}); giữ nguyên cấu hình đang có.`);
      }
      return response.json();
    };
    await provision(config,api);
    const {renewGmailWatch}=require('../dist/cloud-api/gmail-pubsub');
    await renewGmailWatch(config.topic,AbortSignal.timeout(15000));
    saveEnvironment(config);
    console.log('Đã tạo/kiểm tra Pub/Sub và đăng ký Gmail watch. Khởi động lại bot để nhận StreamingPull; kiểm tra dự phòng vẫn được giữ.');
  } finally {await client.close();}
}
if(require.main===module)main().catch(error=>{console.error(`[GmailPush setup] ${error.message}`);process.exitCode=1;});
module.exports={configuration,provision,saveEnvironment};
