const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('../remote/zalo-agent/node_modules/playwright');
(async()=>{
 const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try {
  const page=await browser.newPage({viewport:{width:1440,height:900}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('http://camera.test/**',r=>{
   const p=new URL(r.request().url()).pathname;
   if(p==='/camera-stream')return r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480"><rect width="640" height="480" fill="#777"/></svg>'});
   if(p.endsWith('.css'))return r.fulfill({contentType:'text/css',body:fs.readFileSync(path.join('web/whisplay-display',p),'utf8')});
   if(p==='/camera-panel.js')return r.fulfill({contentType:'application/javascript',body:fs.readFileSync('web/whisplay-display/camera-panel.js','utf8')});
   if(p.endsWith('.js'))return r.fulfill({contentType:'application/javascript',body:''});
   return r.fulfill({contentType:'text/html',body:fs.readFileSync('web/whisplay-display/index.html','utf8')});
  });
  await page.goto('http://camera.test/');
  const state=active=>page.evaluate(active=>window.dispatchEvent(new CustomEvent('vira-camera-state',{detail:{active}})),active);
  const panel=page.getByRole('region',{name:'Camera trực tiếp'});
  await state(true);await panel.waitFor({state:'visible'});
  await page.waitForFunction(()=>document.querySelector('.live-camera-panel img').naturalWidth===640);
  assert(await page.locator('body').evaluate(e=>e.classList.contains('face-mode')));
  assert((await panel.boundingBox()).width>600);
  await page.locator('body').evaluate(e=>e.classList.remove('face-mode'));assert(await panel.isVisible());
  await panel.getByRole('button',{name:'Ẩn',exact:true}).click();assert(await panel.isHidden());
  assert.equal(await page.locator('.live-camera-panel img').getAttribute('src'),null);
  await state(true);assert(await panel.isHidden());
  await state(false);await state(true);assert(await panel.isVisible());
  await page.setViewportSize({width:375,height:812});
  const box=await panel.boundingBox();assert(box.x>=0&&box.x+box.width<=376);
  await state(false);assert(await panel.isHidden());
  assert.deepEqual(errors,[]);
  console.log('PASS: camera visible in face/chat modes, hide/reopen, stream cleanup, mobile fit.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
