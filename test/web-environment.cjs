const {test,after}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm'),{once}=require('node:events');
const {EnvironmentWebReader}=require('../dist/device/web-environment');
test('all browser clients share one read/cache and failed reads do not return old values',async()=>{
 let at=Date.now(),count=0,finish,enabled=true,bad=false;
 const reader=new EnvironmentWebReader(()=>{count++;return new Promise(resolve=>finish=()=>resolve({temperature_c:bad?NaN:29.5,pressure_hpa:1014.33,altitude_estimate_m:-9,sea_level_reference_hpa:1013.25,at}));},()=>at,()=>enabled);
 const a=reader.snapshot(),b=reader.snapshot();assert.equal(count,1);finish();assert.equal((await a).ok,true);assert.deepEqual(await b,await a);
 await reader.snapshot();assert.equal(count,1);at+=5001;bad=true;const next=reader.snapshot();finish();assert.equal((await next).ok,false);assert.equal((await reader.snapshot()).ok,false);assert.equal(count,2);
 enabled=false;assert.equal((await reader.snapshot()).disabled,true);assert.equal(count,2);
});
function browser(){
 const els={},events={},timers=new Map();let seq=0,calls=0,resolve;
 const context=vm.createContext({Intl,Date,Number,Error,AbortController,
  document:{hidden:false,getElementById:id=>els[id]??=( {textContent:'',dataset:{}} ),addEventListener:(event,fn)=>events[event]=fn},
  window:{addEventListener:(event,fn)=>events[event]=fn},
  setTimeout:(fn,ms)=>{const id=++seq;timers.set(id,{fn,ms});return id},clearTimeout:id=>timers.delete(id),
  fetch:()=>{calls++;return new Promise(r=>resolve=r)}
 });
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../web/whisplay-display/environment.js'),'utf8'),context);
 return {context,els,events,timers,get calls(){return calls},respond:data=>resolve({status:200,ok:data.ok,json:async()=>data}),run(ms){const item=[...timers].find(([,v])=>v.ms===ms);assert(item,`Missing ${ms} timer`);timers.delete(item[0]);item[1].fn();}};
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const reading=()=>({ok:true,temperature_c:29.5,pressure_hpa:1014.33,altitude_estimate_m:-9,sea_level_reference_hpa:1013.25,age_ms:0,measuredAt:new Date().toISOString()});
test('web updates all units/reference, avoids overlapping polls and clears readings after failure',async()=>{
 const b=browser();assert.equal(b.calls,1);assert(![...b.timers.values()].some(v=>v.ms===5000));b.respond(reading());await tick();
 assert.equal(b.els.environmentTemperature.textContent,'29,5');assert.equal(b.els.environmentPressure.textContent,'1.014,33');assert.equal(b.els.environmentAltitude.textContent,'-9,0');assert.match(b.els.environmentReference.textContent,/1.013,25/);
 b.run(5000);assert.equal(b.calls,2);b.respond({ok:false});await tick();assert.equal(b.els.environmentTemperature.textContent,'—');assert.equal(b.els.environmentCard.dataset.state,'error');
});
test('stale numbers clear, hidden tabs stop polling and delayed responses cannot overwrite resumed readings',async()=>{
 const b=browser();b.respond(reading());await tick();b.run(15000);assert.equal(b.els.environmentAltitude.textContent,'—');
 b.run(5000);b.context.document.hidden=true;b.events.visibilitychange();b.respond(reading());await tick();assert.equal(b.els.environmentPressure.textContent,'—');assert.equal(b.timers.size,0);
 b.context.document.hidden=false;b.events.visibilitychange();assert.equal(b.calls,3);b.respond({...reading(),disabled:true,ok:false});await tick();assert.match(b.els.environmentStatus.textContent,/đang tắt/);
 b.events.pageshow({persisted:true});assert.equal(b.calls,4);assert.equal(b.els.environmentTemperature.textContent,'—');b.respond(reading());await tick();assert.equal(b.els.environmentTemperature.textContent,'29,5');
});
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'vira-web-environment-'));after(()=>fs.rmSync(directory,{recursive:true,force:true}));
const stub=(id,exports)=>require.cache[require.resolve(id)]={exports};
stub('../dist/utils/dir',{dataDir:directory,cameraFeedDir:directory,robotKeyframesDir:directory});
stub('../dist/utils/image',{getImageMimeType:()=>''});
stub('../dist/device/robot-navigation',{robotNavigationService:{}});
stub('../dist/device/web-audio-bridge',{webAudioBridge:{setServer(){}}});
stub('../dist/features/store',{featureStore:{readArtifact:async(name,file)=>{if(name!=='test-feature'||file!=='chart.svg')throw new Error('invalid');return '<svg><script>alert(1)</script></svg>';}}});
let failed=false;
stub('../dist/device/web-environment',{EnvironmentWebReader,environmentWebReader:{snapshot:async()=>failed?{ok:false,error:'Sensor unavailable'}:{ok:true,reading:{temperature_c:29.5,pressure_hpa:1014.33,altitude_estimate_m:-9,sea_level_reference_hpa:1013.25,at:Date.now()}}}});
test('environment endpoint requires the same login and returns no-store measurements or explicit failure',async()=>{
 const old=process.env.WHISPLAY_WEB_PASSWORD;process.env.WHISPLAY_WEB_PASSWORD='test-only';
 const {WebDisplayServer}=require('../dist/device/web-display');const web=new WebDisplayServer({host:'127.0.0.1',port:0,onButtonPress(){},onButtonRelease(){}});
 try{
  await once(web.server,'listening');const address=`http://127.0.0.1:${web.server.address().port}/api/environment`;
  assert.equal((await fetch(address)).status,401);
  const headers={Authorization:'Basic '+Buffer.from('whisplay:test-only').toString('base64')};
  const response=await fetch(address,{headers});assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');const v=await response.json();assert.equal(v.temperature_c,29.5);assert.equal(v.altitude_estimate_m,-9);assert.equal(v.update_interval_ms,5000);
  failed=true;const failure=await fetch(address,{headers});assert.equal(failure.status,503);assert.equal((await failure.json()).ok,false);
  const artifact=address.replace('/api/environment','/api/features/test-feature/files/chart.svg');
  assert.equal((await fetch(artifact)).status,401);
  const download=await fetch(artifact,{headers});assert.equal(download.status,200);
  assert.match(download.headers.get('content-disposition'),/^attachment/);
  assert.equal(download.headers.get('content-security-policy'),"sandbox; default-src 'none'");
  assert.equal(download.headers.get('x-content-type-options'),'nosniff');
  assert.match(download.headers.get('content-type'),/application\/octet-stream/);
 }finally{web.close();if(old===undefined)delete process.env.WHISPLAY_WEB_PASSWORD;else process.env.WHISPLAY_WEB_PASSWORD=old;}
});
