const {test,after}=require('node:test');const assert=require('node:assert/strict');
process.env.WHISPLAY_WEB_ENABLED='false';process.env.DEVICE_TASKS_ENABLED='true';
const {addDeviceFeatureTools,attachDeviceFeatureHost,deviceTasks,withDeviceTurn,currentDeviceAction}=require('../dist/config/device-features');
let opens=[],released=0;
const close=attachDeviceFeatureHost({camera:async value=>{opens.push(value);return 'requested';},stopMusic:async()=> 'stopped',battery:()=>undefined});
deviceTasks.registerSource({name:'test_metric',description:'deterministic',unit:'x',minimumPollSeconds:.5,read:async()=>({value:9,at:Date.now()}),release:()=>released++});
after(close);
const definitions=[];addDeviceFeatureTools(definitions);const tools=new Map(definitions.map(tool=>[tool.function.name,tool.func]));
const actor=run=>withDeviceTurn(()=>true,run);
test('dedicated motion requires a current private turn even when generic background rules are disabled',()=>{
 assert.throws(()=>currentDeviceAction());
 let current=true;
 const oldTasks=process.env.DEVICE_TASKS_ENABLED;
 const oldHost=process.env.WHISPLAY_WEB_HOST,oldPassword=process.env.WHISPLAY_WEB_PASSWORD;
 process.env.DEVICE_TASKS_ENABLED='false';
 try {
  const isCurrent=withDeviceTurn(()=>current,()=>currentDeviceAction());
  assert.equal(isCurrent(),true);current=false;assert.equal(isCurrent(),false);
  assert.throws(()=>withDeviceTurn(()=>false,()=>currentDeviceAction()));
  process.env.WHISPLAY_WEB_ENABLED='true';process.env.WHISPLAY_WEB_HOST='0.0.0.0';delete process.env.WHISPLAY_WEB_PASSWORD;
  assert.throws(()=>withDeviceTurn(()=>true,()=>currentDeviceAction()));
 } finally {
  process.env.DEVICE_TASKS_ENABLED=oldTasks;process.env.WHISPLAY_WEB_ENABLED='false';
  for(const [key,value]of Object.entries({WHISPLAY_WEB_HOST:oldHost,WHISPLAY_WEB_PASSWORD:oldPassword})) {
   if(value===undefined)delete process.env[key];else process.env[key]=value;
  }
 }
});
test('discovery enumerates numeric sources/features and mutating tools require an active turn',async()=>{
 const discovery=await tools.get('getDeviceFeatures')({});assert(discovery.includes('cpu_temperature_c'));assert(discovery.includes('distance_cm'));assert(discovery.includes('bmp180_temperature_c'));assert(discovery.includes('bmp180_pressure_hpa'));assert(discovery.includes('bmp180_altitude_estimate_m'));assert(discovery.includes('camera_open'));
 assert.match(await tools.get('controlDeviceFeature')({feature:'camera_open'}),/^\[error\]/);assert.deepEqual(opens,[]);
 assert.match(await actor(()=>tools.get('controlDeviceFeature')({feature:'camera_open'})),/^\[success\]/);assert.deepEqual(opens,[true]);
 assert.match(await actor(()=>tools.get('controlDeviceFeature')({feature:'reboot'})),/^\[error\]/);
});
test('task tools preserve user-specified parameters and can stop the exact task',async()=>{
 const result=await actor(()=>tools.get('createDeviceTask')({title:'Custom request',source:'test_metric',operator:'lte',threshold:17,quiet_seconds:73,max_seconds:199,poll_seconds:.5,repeat:true,on_timeout:'ask'}));
 assert.match(result,/^\[success\]/);const task=JSON.parse(result.replace(/^\[success\] /,''));
 assert.equal(task.threshold,17);assert.equal(task.quietSeconds,73);assert.equal(task.maxSeconds,199);assert.equal(task.repeat,true);
 assert.match(await actor(()=>tools.get('stopDeviceTask')({task_id:task.id})),/"stopped":1/);assert(released>0);
});
test('stale asynchronous task creation is rejected and cannot survive a newer request',async()=>{
 let resolve,current=true;
 deviceTasks.registerSource({name:'delayed_metric',description:'delayed',unit:'x',minimumPollSeconds:.5,read:()=>new Promise(r=>resolve=r)});
 const pending=withDeviceTurn(()=>current,()=>tools.get('createDeviceTask')({title:'stale task',source:'delayed_metric',operator:'gt',threshold:0}));
 current=false;resolve({value:1,at:Date.now()});assert.match(await pending,/^\[error\]/);
 assert(!deviceTasks.list().some(task=>task.title==='stale task'));
});
test('timer adapter rejects conditions that would ask/expire before the requested action',async()=>{
 for(const args of [{threshold:4000},{threshold:20,quiet_seconds:10},{threshold:10,repeat:true},{threshold:10,operator:'eq'}]){
  const result=await actor(()=>tools.get('createDeviceTask')({title:'invalid timer',source:'task_elapsed_seconds',operator:'gte',...args}));
  assert.match(result,/^\[error\]/);
 }
});

test('BMP180 monitoring uses actual sensor source units and caller-specified thresholds',async()=>{
 const {environmentSensor}=require('../dist/device/environment-sensor');const original=environmentSensor.sample;
 environmentSensor.sample=async()=>({temperature_c:29.5,pressure_pa:101430,pressure_hpa:1014.3,at:Date.now(),oversampling:3});
 try{
  const result=await actor(()=>tools.get('createDeviceTask')({title:'Nhiệt độ môi trường',source:'bmp180_temperature_c',operator:'gt',threshold:37,quiet_seconds:61,max_seconds:243,poll_seconds:2}));
  assert.match(result,/^\[success\]/);const task=JSON.parse(result.replace(/^\[success\] /,''));assert.equal(task.threshold,37);assert.equal(task.unit,'°C');assert.equal(task.source,'bmp180_temperature_c');
  await actor(()=>tools.get('stopDeviceTask')({task_id:task.id}));
 }finally{environmentSensor.sample=original;}
});
