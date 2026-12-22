const {test}=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {TtsTunnel,ttsTunnelConfig,ttsSshArgs}=require('../dist/device/tts-tunnel');
const config={target:'agent@ccarenv_b64_AbC123',codex:'/usr/bin/codex',localPort:17860,remotePort:7860,endpoint:'http://127.0.0.1:17860/api/tts',timeoutMs:1000};
function child(){const c=new EventEmitter();Object.assign(c,{pid:12345,exitCode:null,signalCode:null,stderr:new EventEmitter(),kills:[]});c.kill=signal=>{c.kills.push(signal);c.signalCode=signal;c.emit('exit',null,signal);return true;};return c;}
test('SSH arguments preserve case-sensitive environment, loopback binding and host verification',()=>{
 const args=ttsSshArgs(config);assert.equal(args.at(-1),config.target);assert(args.includes('127.0.0.1:17860:127.0.0.1:7860'));
 assert(args.some(v=>v.includes('tcp-tunnel --environment-id %n')));assert(!args.some(v=>/StrictHostKeyChecking=no|UserKnownHostsFile=/.test(v)));
 assert(args.includes("ProxyCommand='/usr/bin/codex' tcp-tunnel --environment-id %n"));
 assert.equal(ttsTunnelConfig({}),undefined);
 for(const target of ['host; touch /tmp/bad','agent@example.com'])assert.throws(()=>ttsTunnelConfig({TTS_SSH_TUNNEL_ENABLED:'true',TTS_SSH_TARGET:target}));
 assert.throws(()=>ttsTunnelConfig({TTS_SSH_TUNNEL_ENABLED:'true',TTS_SSH_TARGET:config.target,TTS_LINK:'http://0.0.0.0:17860/api/tts'}));
 assert.throws(()=>ttsTunnelConfig({TTS_SSH_TUNNEL_ENABLED:'true',TTS_SSH_TARGET:config.target,WHISPLAY_WEB_PORT:'17860'}),/trùng cổng web/);
});
test('an existing HTTP listener is not borrowed or killed',async()=>{
 let spawned=0;const m=new TtsTunnel(config,{spawn:()=>{spawned++;return child();},portOpen:async()=>true,httpReady:async()=>true});await assert.rejects(m.ensureReady(),/tiến trình khác/);await m.stop();assert.equal(spawned,0);
});
test('concurrent calls share one owned SSH process, then stop cleans it',async()=>{
 const c=child();let spawned=0,probes=0;const m=new TtsTunnel(config,{spawn:()=>{spawned++;return c;},portOpen:async()=>false,httpReady:async()=>++probes>1});
 await Promise.all([m.ensureReady(),m.ensureReady()]);assert.equal(spawned,1);await m.stop();assert.deepEqual(c.kills,['SIGTERM']);
});
test('a closed owned tunnel restarts; foreign unhealthy port is not commandeered',async()=>{
 let probes=0,spawned=0;const children=[];const m=new TtsTunnel(config,{spawn:()=>{spawned++;const c=child();children.push(c);return c;},portOpen:async()=>false,httpReady:async()=>++probes%2===0});
 await m.ensureReady();children[0].kill('SIGTERM');await m.ensureReady();assert.equal(spawned,2);await m.stop();
 const occupied=new TtsTunnel(config,{spawn:()=>assert.fail('must not spawn'),portOpen:async()=>true,httpReady:async()=>false});await assert.rejects(occupied.ensureReady(),/tiến trình/);await occupied.stop();
});
test('aborted callers do not run a request and stop cancels startup ownership',async()=>{
 const abort=new AbortController();abort.abort();const m=new TtsTunnel(config,{spawn:()=>assert.fail('no spawn'),portOpen:async()=>false,httpReady:async()=>false});await assert.rejects(m.ensureReady(abort.signal),/hủy/);
 let release;const waiting=new TtsTunnel(config,{spawn:()=>assert.fail('stopped'),portOpen:async()=>false,httpReady:()=>new Promise(r=>release=r)});const pending=waiting.ensureReady();await waiting.stop();release(false);await assert.rejects(pending,/đã dừng/);
});
test('shutdown while checking the port cannot spawn a late SSH child',async()=>{
 let release;const waiting=new TtsTunnel(config,{spawn:()=>assert.fail('stopped'),portOpen:()=>new Promise(r=>release=r),httpReady:async()=>false});const pending=waiting.ensureReady();await new Promise(r=>setImmediate(r));await waiting.stop();release(false);await assert.rejects(pending,/đã dừng/);
});
