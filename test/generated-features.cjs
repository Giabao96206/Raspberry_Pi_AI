const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {runFeatureCode}=require('../dist/features/sandbox');
const {FeatureStore}=require('../dist/features/store');
const {FeatureService,testFeature}=require('../dist/features/service');
const {validateFeature}=require('../dist/features/types');
const root=fs.mkdtemp(path.join(os.tmpdir(),'vira-feature-tests-'));
after(async()=>fs.rm(await root,{recursive:true,force:true}));
const feature=(source='async function main(input) {return input.value * 2;}',permissions=[])=>({name:'double-number',description:'Nhân đôi một số tùy chọn',source,permissions,tests:[{input:{value:0},expected:0},{input:{value:3},expected:6}]});
const deny=async()=>{throw new Error('Unexpected real host call');};
const tick=()=>new Promise(resolve=>setTimeout(resolve,20));
async function completed(service,id){for(let i=0;i<250;i++){const value=service.status(id);if(value.state!=='running')return value;await tick();}throw new Error('Job did not finish');}

test('real WASM executes novel computations without Node/process/require or a constructor escape',async()=>{
 process.env.VIRA_SANDBOX_SECRET='must-never-be-readable';
 const source=`async function main(input){return {sum:input.reduce((a,b)=>a+b,0),process:typeof process,require:typeof require,fetch:typeof fetch,escape:(()=>{}).constructor('return typeof process')()};}`;
 const output=await runFeatureCode(feature(source),[2,5,13],deny);
 assert.deepEqual(output,{sum:20,process:'undefined',require:'undefined',fetch:'undefined',escape:'undefined'});
 delete process.env.VIRA_SANDBOX_SECRET;
});
test('infinite CPU loops, excessive memory and unresolved promises cannot hang the bot',async()=>{
 for(const source of ['async function main(){while(true){}}','async function main(){let a=[];while(true)a.push(new Array(10000).fill(9));}','async function main(){return new Promise(()=>{});}']){
  const start=Date.now();await assert.rejects(runFeatureCode(feature(source),{},deny,{timeoutMs:1800}));assert(Date.now()-start<6000);
 }
});
test('undeclared and admin capabilities fail closed even when generated code catches errors',async()=>{
 let calls=0;
 for(const [source,permissions]of [
  ['async function main(){try{await api.call("requestLocalSystemCommand",{command:"reboot"});}catch{}return true;}',[]],
  ['async function main(input,api){await api.call("runSystemCheck",{check:"memory"});return true;}',[]],
 ])await assert.rejects(runFeatureCode(feature(source,permissions),{},async()=>{calls++;return {};},{timeoutMs:3000}));
 assert.equal(calls,0);
 assert.throws(()=>validateFeature(feature('async function main(){}',['shell'])));
});
test('async JSON-only API bridge returns host data, and dry tests use fixtures without hardware',async()=>{
 const definition=feature('async function main(input,api){const value=await api.call("runSystemCheck",{check:"memory"});return value.available * input.factor;}',['runSystemCheck']);
 definition.tests=[{input:{factor:2},expected:40,fixtures:[{tool:'runSystemCheck',args:{check:'memory'},result:{available:20}}]},
 {input:{factor:3},expected:90,fixtures:[{tool:'runSystemCheck',args:{check:'memory'},result:{available:30}}]}];
 await testFeature(validateFeature(definition));
 const value=await runFeatureCode(definition,{factor:4},async(method,args)=>{assert.equal(method,'call');assert.equal(args.name,'runSystemCheck');return {available:7};});
 assert.equal(value,28);
});
test('unawaited effects and non-JSON results cannot be reported as completed',async()=>{
 await assert.rejects(runFeatureCode(feature('async function main(input,api){api.sleep(100);return true;}',['sleep']),{},async()=>new Promise(resolve=>setTimeout(()=>resolve(null),100))),/await/);
 await assert.rejects(runFeatureCode(feature('async function main(){return 1n;}'),{},deny,{timeoutMs:3000}));
});
test('test failure repairs once, preserves the old revision on failure and refuses stale installation',async()=>{
 const store=new FeatureStore(path.join(await root,'versions')),service=new FeatureService(store);
 let attempts=0;
 const saved=await service.install(async(failure,previous)=>{
  attempts++;if(attempts===1)return feature('async function main(){return -1;}');
  assert.match(failure,/kiểm tra/);assert(previous.source.includes('return -1'));return feature();
 },()=>true);
 assert.equal(attempts,2);assert.equal((await store.load(saved.name)).revision,saved.revision);
 await assert.rejects(service.install(async()=>feature('async function main(){return -99;}'),()=>true));
 assert.equal((await store.load(saved.name)).revision,saved.revision);
 let current=true;
 await assert.rejects(service.install(async()=>{current=false;return feature();},()=>current));
 assert.equal((await store.load(saved.name)).revision,saved.revision);
});
test('workspace blocks traversal, symlinks, hardlinks and over-limit files; saved revisions survive reload',async()=>{
 const location=path.join(await root,'workspace'),store=new FeatureStore(location);
 const saved=await store.save(feature());
 await store.writeArtifact(saved.name,'report.csv','x,y\n1,2');
 assert.equal(await store.readArtifact(saved.name,'report.csv'),'x,y\n1,2');
 await assert.rejects(store.writeArtifact(saved.name,'../.env','bad'));
 await assert.rejects(store.writeArtifact(saved.name,'large.txt','x'.repeat(262145)));
 const secret=path.join(await root,'outside.txt');await fs.writeFile(secret,'outside');
 const workspace=path.join(location,saved.name,'workspace');
 await fs.symlink(secret,path.join(workspace,'link.txt'));
 await assert.rejects(store.readArtifact(saved.name,'link.txt'));await assert.rejects(store.writeArtifact(saved.name,'link.txt','bad'));
 await fs.link(secret,path.join(workspace,'hardlink.txt'));
 await assert.rejects(store.writeArtifact(saved.name,'hardlink.txt','bad'));assert.equal(await fs.readFile(secret,'utf8'),'outside');
 const fresh=new FeatureStore(location);assert.equal((await fresh.load(saved.name)).revision,saved.revision);
 await fresh.select(saved.name,null);assert.deepEqual(await fresh.list(),[]);
 await fresh.select(saved.name,saved.revision);assert.equal((await fresh.load(saved.name)).revision,saved.revision);
});
test('real jobs record completion, stop sleepers and reject duplicate concurrent runs',async()=>{
 const store=new FeatureStore(path.join(await root,'jobs')),service=new FeatureService(store);
 await store.save(feature());
 const job=await service.start('double-number',{value:11},4,()=>true);
 assert.equal(job.state,'running');assert.equal((await completed(service,job.id)).result,22);
 await store.save(feature('async function main(input,api){await api.sleep(5000);return 5;}',['sleep']));
 const sleeping=await service.start('double-number',{},10,()=>true);
 await assert.rejects(service.start('double-number',{},10,()=>true),/đang chạy/);
 assert.equal(service.stop(sleeping.id),true);assert.equal(service.status(sleeping.id).state,'stopped');
 assert.equal(service.stop(sleeping.id),false);service.close();
});
