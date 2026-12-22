const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const {ReloadCoordinator,fingerprint}=require('../scripts/chatbot-supervisor.cjs');
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
function harness(){const events=[];let busy=true,count=0;
 const hooks={build:async()=>{events.push('build');return 'candidate-'+(++count);},discard:async value=>events.push('discard:'+value),reload:async value=>events.push('reload:'+value),busy:()=>busy,log:line=>events.push(line)};
 return {hooks,events,setBusy:value=>busy=value,coordinator:new ReloadCoordinator(hooks)};
}
test('reload waits for interaction/background work; invalid code keeps the current bot',async()=>{
 const h=harness();await h.coordinator.changed('a');assert.deepEqual(h.events,['build']);
 h.setBusy(false);await h.coordinator.idle();assert(h.events.includes('reload:candidate-1'));
 h.hooks.build=async()=>{throw new Error('invalid TypeScript');};await h.coordinator.changed('b');
 assert.equal(h.events.filter(e=>e.startsWith('reload:')).length,1);assert(h.events.some(e=>e.includes('giữ bot hiện tại')));
});
test('new edits while compiling discard the stale candidate and build the latest version',async()=>{
 const h=harness(),wait=deferred();let count=0;
 h.hooks.build=async()=>++count===1?wait.promise:'latest';
 const first=h.coordinator.changed('a');await Promise.resolve();await h.coordinator.changed('b');wait.resolve('stale');await first;
 assert(h.events.includes('discard:stale'));assert.equal(h.coordinator.pending,'latest');
});
test('a pending build is discarded if a newer edit fails validation',async()=>{
 const h=harness();await h.coordinator.changed('a');h.hooks.build=async()=>{throw new Error('bad');};
 await h.coordinator.changed('b');h.setBusy(false);await h.coordinator.idle();assert(!h.events.some(e=>e.startsWith('reload:')));
});
test('an edit arriving during reload is built afterwards instead of being lost',async()=>{
 const h=harness(),wait=deferred();h.setBusy(false);let count=0;
 h.hooks.reload=async value=>{h.events.push('reload:'+value);if(++count===1)await wait.promise;};
 const first=h.coordinator.changed('a');while(!h.events.some(e=>e.startsWith('reload:')))await new Promise(r=>setImmediate(r));
 await h.coordinator.changed('b');wait.resolve();await first;
 assert.equal(h.events.filter(e=>e.startsWith('reload:')).length,2);
});
test('watch fingerprint covers code and installed revisions, excludes generated outputs/secrets/runtime',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'vira-reload-test-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 await fs.mkdir(path.join(root,'src'));await fs.mkdir(path.join(root,'data/features'),{recursive:true});
 await fs.writeFile(path.join(root,'src/main.ts'),'first');const a=await fingerprint(root);
 await fs.writeFile(path.join(root,'.env'),'secret');await fs.writeFile(path.join(root,'data/random.txt'),'runtime');assert.equal(await fingerprint(root),a);
 await fs.writeFile(path.join(root,'src/main.ts'),'second');const b=await fingerprint(root);assert.notEqual(b,a);
 await fs.writeFile(path.join(root,'data/features/reload.json'),'revision');assert.notEqual(await fingerprint(root),b);
});
