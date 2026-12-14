const {test,after}=require('node:test'),assert=require('node:assert/strict'),Module=require('node:module');
const saved={...process.env},realNow=Date.now;let now=realNow(),calls=[],bad=false,delay;
Date.now=()=>now;process.env.BMP180_ENABLED='true';process.env.OPENAI_API_KEY='must-not-inherit';
const original=Module._load;
Module._load=function(id,parent,main){
 if(id==='child_process'&&parent?.filename.endsWith('/device/environment-sensor.js'))return {execFile(file,args,options,cb){
  calls.push({file,args,options});const finish=()=>cb(null,JSON.stringify({ok:true,temperature_c:bad?null:29.5,pressure_pa:101430,at:now/1000,oversampling:3}),'');delay?delay=finish:queueMicrotask(finish);
 }};
 return original.call(this,id,parent,main);
};
const {EnvironmentSensorService,pressureAltitude}=require('../dist/device/environment-sensor');Module._load=original;
after(()=>{Date.now=realNow;for(const k of Object.keys(process.env))if(!(k in saved))delete process.env[k];Object.assign(process.env,saved);});
test('coalesces concurrent reads, uses fresh timestamps and no API secrets in sensor worker',async()=>{
 calls=[];const sensor=new EnvironmentSensorService();const [a,b]=await Promise.all([sensor.sample(),sensor.sample()]);assert.equal(a,b);assert.equal(calls.length,1);
 assert.equal(a.pressure_hpa,1014.3);assert.equal(a.at,now);assert.equal(calls[0].file,'/usr/bin/python3');assert.equal(calls[0].options.env.OPENAI_API_KEY,undefined);assert.equal(calls[0].options.timeout,4000);
 await sensor.sample();assert.equal(calls.length,1);now+=1500;await sensor.sample();assert.equal(calls.length,2);
});
test('altitude and sea-level correction are estimates, calibration request does not silently persist',async()=>{
 const sensor=new EnvironmentSensorService();const v=await sensor.readings(1014.3,0);assert(Math.abs(v.altitude_estimate_m)<1e-6);assert.equal(v.sea_level_pressure_estimate_hpa,1014.3);assert.equal(v.pressure_trend,null);
 assert.equal((await sensor.readings()).sea_level_reference_hpa,1013.25);assert.equal(pressureAltitude(1013.25,1013.25),0);
 for(const p of [0,NaN,1300])await assert.rejects(sensor.readings(p));await assert.rejects(sensor.readings(1013.25,10000));
});
test('trend requires actual observations spanning sixty seconds; corrupt data is rejected',async()=>{
 const sensor=new EnvironmentSensorService();await sensor.sample();now+=30000;assert.equal((await sensor.readings()).pressure_trend,null);now+=30000;
 const trend=(await sensor.readings()).pressure_trend;assert.equal(trend.samples,3);assert.equal(trend.observed_seconds,60);assert.equal(trend.hpa_per_hour,0);
 now+=2000;bad=true;await assert.rejects(sensor.sample(),/lỗi|cũ/);bad=false;
 process.env.BMP180_ENABLED='false';await assert.rejects(sensor.sample(),/chưa được bật/);process.env.BMP180_ENABLED='true';
});
