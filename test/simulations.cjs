process.env.CLEAN_DATA_FOLDER_ON_START='false';
process.env.MEMORY_ARCHIVE_DIR='';process.env.WHISPLAY_WEB_ENABLED='true';process.env.WHISPLAY_WEB_HOST='127.0.0.1';
const {test}=require('node:test'),assert=require('node:assert/strict'),Koa=require('koa'),Router=require('@koa/router'),serve=require('koa-static'),path=require('node:path'),{once}=require('node:events');
const {SimulationStore}=require('../dist/simulations/service'),{registerSimulationRoutes}=require('../dist/simulations/routes');
const fixture={title:'Chuyển động tròn',description:'Ví dụ kiểm tra, không phải số đo phần cứng.',parameters:[{key:'rpm',label:'Vòng/phút',min:1,max:60,step:1,value:10}],code:'ctx.fillStyle="#cbd6b9";ctx.font="20px sans-serif";ctx.fillText("Chuyển động tròn",30,35);ctx.beginPath();ctx.arc(state.width/2+Math.cos(state.time*state.params.rpm/10)*100,state.height/2+Math.sin(state.time*state.params.rpm/10)*100,25,0,Math.PI*2);ctx.fill();'};
test('generated drawing runs in isolated worker; pause, step, params, minimize, close and hung-worker termination work',async()=>{
 const {chromium}=require('../remote/zalo-agent/node_modules/playwright');const store=new SimulationStore(),sim=store.save(fixture);
 assert.throws(()=>store.save({...fixture,parameters:[{key:'constructor.bad',min:0,max:1,step:1,value:0}]}));
 const app=new Koa(),router=new Router();registerSimulationRoutes(router,store);app.use(router.routes());app.use(serve(path.resolve(__dirname,'../web/whisplay-display')));const server=app.listen(0,'127.0.0.1');await once(server,'listening');const base='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox','--disable-gpu']});
 try{
 const run=await fetch(base+'/api/simulations/'+sim.id+'/run');assert.match(run.headers.get('content-security-policy'),/sandbox allow-scripts/);assert.match(run.headers.get('content-security-policy'),/connect-src 'none'/);assert(!run.headers.get('content-security-policy').includes('allow-same-origin'));assert.equal(run.headers.get('cache-control'),'no-store');assert.equal((await (await fetch(base+'/api/simulations/'+sim.id)).json()).code,undefined);
 const page=await browser.newPage({viewport:{width:1440,height:900}});
 await page.goto(base+'/simulation.html?id='+sim.id);await page.waitForFunction(()=>!document.getElementById('simulationPlay').disabled);await page.waitForTimeout(300);assert.equal(await page.locator('#simulationStatus').getAttribute('data-error'),'false');
 await page.locator('#simulationPlay').click();const frozen=await page.locator('#simulationTime').textContent();await page.waitForTimeout(250);assert.equal(await page.locator('#simulationTime').textContent(),frozen);await page.locator('#simulationStep').click();await page.waitForTimeout(100);assert.notEqual(await page.locator('#simulationTime').textContent(),frozen);
 await page.locator('#simulationSpeed').evaluate(e=>{e.value='2';e.dispatchEvent(new Event('input'))});assert.equal(await page.locator('#simulationSpeedValue').textContent(),'2×');await page.locator('#simulationReset').click();assert.match(await page.locator('#simulationTime').textContent(),/^0/);
 await page.getByRole('slider',{name:'Vòng/phút'}).evaluate(e=>{e.value='20';e.dispatchEvent(new Event('input'))});await page.waitForTimeout(150);assert.equal(await page.locator('.parameter output').textContent(),'20');await page.screenshot({path:'/tmp/vira-simulation-desktop.png'});
 await page.setViewportSize({width:390,height:844});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:'/tmp/vira-simulation-mobile.png'});
 const hung=store.save({...fixture,code:'while(true){}'});await page.goto(base+'/simulation.html?id='+hung.id);await page.waitForFunction(()=>document.getElementById('simulationStatus').dataset.error==='true');assert.match(await page.locator('#simulationStatus').textContent(),/tính quá lâu/);assert(await page.locator('#simulationPlay').isDisabled());
 const blocked=store.save({...fixture,code:'fetch("http://127.0.0.1:9999/private")'});await page.goto(base+'/simulation.html?id='+blocked.id);await page.waitForFunction(()=>document.getElementById('simulationStatus').dataset.error==='true');
 await page.addInitScript(()=>{const get=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(t,...a){return /webgl/.test(t)?null:get.call(this,t,...a)};window.WebSocket=class extends EventTarget{static OPEN=1;constructor(){super();this.readyState=1;window.testSocket=this;}send(){}};});
 await page.route('**/api/**',route=>route.request().url().includes('/api/simulations')?route.continue():route.fulfill({json:{turns:[],conversations:[],documents:[],running:false}}));
 await page.goto(base);await page.waitForFunction(()=>window.testSocket);
 await page.evaluate(s=>window.testSocket.dispatchEvent(new MessageEvent('message',{data:JSON.stringify({type:'simulation',event:{action:'open',...s}})})),sim);
 await page.locator('#simulationDialog').waitFor();const viewer=page.frameLocator('#simulationFrame');await viewer.locator('#simulationPlay:not([disabled])').waitFor();await page.locator('#simulationMinimize').click();assert(await page.locator('#simulationRestore').isVisible());await page.waitForTimeout(100);const before=await viewer.locator('#simulationTime').textContent();await page.waitForTimeout(200);assert.equal(await viewer.locator('#simulationTime').textContent(),before);await page.locator('#simulationRestore').click();assert.equal(await viewer.locator('#simulationPlay').textContent(),'Chạy');await page.getByRole('button',{name:'Đóng mô phỏng',exact:true}).click();assert.equal(await page.locator('#simulationFrame').getAttribute('src'),null);
 console.log('PASS: simulation worker, CSP, playback/step/reset/sliders, mobile, timeout, network isolation and main-page minimize/close');
 }finally{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r))}
});
test('tool returns metadata only, preserves all visual topics, and never opens an interrupted generation',async()=>{
 const generate=require.resolve('../dist/cloud-api/simulation-generation');let cancelled=false,alive=true,calls=0;
 require.cache[generate]={exports:{generateSimulation:async()=>{calls++;if(cancelled)alive=false;return fixture}}};
 const {withDeviceTurn}=require('../dist/config/device-features'),{withMemoryTurn}=require('../dist/config/local-memory'),{addSimulationTools}=require('../dist/config/simulation-tools'),{onSimulation}=require('../dist/simulations/service');
 const tools=[];addSimulationTools(tools);const events=[];const off=onSimulation(e=>events.push(e));
 const run=p=>withDeviceTurn(()=>alive,()=>withMemoryTurn('Mô phỏng Backtracking giúp tôi',()=>alive,()=>tools[0].func(p)));
 try{
  const result=await run({action:'create',instruction:'Backtracking 4 quân hậu'});assert.match(result,/\[success\]/);assert(!result.includes(fixture.code));assert.equal(events.length,1);assert.equal(events[0].action,'open');
  cancelled=true;const rejected=await run({action:'create',instruction:'Mô phỏng khác'});assert.match(rejected,/bị ngắt/);assert.equal(events.length,1);assert.equal(calls,2);
  alive=true;assert.match(await run({action:'close'}),/success/);assert.equal(events.at(-1).action,'close');
 }finally{off()}
});
