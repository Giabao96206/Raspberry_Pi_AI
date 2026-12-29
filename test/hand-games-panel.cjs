const assert = require('node:assert/strict');
const fs = require('node:fs');
const {chromium} = require('../remote/zalo-agent/node_modules/playwright');
(async () => {
 const browser = await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 try {
  const page = await browser.newPage({viewport:{width:1920,height:1080}});
  const gameImage = require('node:child_process').execFileSync('python3',['-c',"import sys;sys.path.insert(0,'hand-games');from render import Renderer;from engine import Arcade;from app import DemoScores;from tracking import Control;g=Arcade(DemoScores());g.start(1);Renderer().draw(g,Control(True,.5,.7)).save(sys.stdout.buffer,format='PNG')"]);
  let running=false, selected='bricks', rawPreview=false; const errors=[]; page.on('pageerror',e=>errors.push(e.message));
  await page.route('http://arcade.test/**',async route=>{
   const p=new URL(route.request().url()).pathname;
   if(p==='/hand-games-panel.js')return route.fulfill({contentType:'application/javascript',body:fs.readFileSync('web/whisplay-display/hand-games-panel.js','utf8')});
   if(p==='/styles.css')return route.fulfill({contentType:'text/css',body:fs.readFileSync('web/whisplay-display/styles.css','utf8')});
   if(p.endsWith('.js'))return route.fulfill({contentType:'application/javascript',body:''});
   if(p==='/api/hand-games/status')return route.fulfill({json:{running,selected}});
   if(p==='/api/hand-games/stop'){running=false;return route.fulfill({json:{ok:true}});}
   if(p==='/hand-games/status')return route.fulfill({json:{game:selected,mode:'playing',demo:true,hand:false,camera_raw:rawPreview,camera_mirror:rawPreview,landmarks:rawPreview?Array.from({length:21},()=>[.25,.75]):[]}});
   if(p==='/hand-games/action')return route.fulfill({json:{ok:true}});
   if(p==='/hand-games/')return route.fulfill({contentType:'text/html',body:fs.readFileSync('hand-games/web.html','utf8')});
   if((p.endsWith('frame.jpg')||p.endsWith('frame.mjpg')))return route.fulfill({contentType:'image/png',body:gameImage});
   if((p.endsWith('.jpg')||p.endsWith('.mjpg'))){const camera=(p.endsWith('camera.jpg')||p.endsWith('camera.mjpg'));return route.fulfill({contentType:'image/svg+xml',body:`<svg xmlns="http://www.w3.org/2000/svg" width="${camera?480:240}" height="${camera?360:280}"><rect width="100%" height="100%" fill="#17243b"/><text x="20" y="60" fill="#64f0cf">${camera?'CAMERA / HAND':'GAME'}</text></svg>`});}
   return route.fulfill({contentType:'text/html',body:fs.readFileSync('web/whisplay-display/index.html','utf8').replace('<body class="face-mode">','<body>')});
  });
  await page.goto('http://arcade.test/');
  running=true; const popup=page.getByRole('dialog'); await popup.waitFor({state:'visible'});
  const frame=page.frameLocator('.hand-arcade-window iframe'); await frame.locator('#camera').waitFor();
  await page.waitForFunction(()=>document.querySelector('.hand-arcade-window iframe').contentDocument.querySelector('#camera').naturalWidth===480);
  rawPreview=true;
  await frame.locator('#hand-overlay circle').first().waitFor();
  assert.equal(await frame.locator('#hand-overlay circle').count(),21);
  assert(await frame.locator('#camera').evaluate(e=>e.classList.contains('mirrored')));
  const overlayPoint = await frame.locator('#hand-overlay circle').first().evaluate(e=>({x:+e.getAttribute('cx'),y:+e.getAttribute('cy'),width:document.querySelector('#camera').getBoundingClientRect().width,height:document.querySelector('#camera').getBoundingClientRect().height}));
  assert(Math.abs(overlayPoint.x-overlayPoint.width*.25)<1);
  assert(Math.abs(overlayPoint.y-overlayPoint.height*.75)<1);
  rawPreview=false;
  assert.equal(await popup.evaluate(e=>getComputedStyle(e).position),'fixed');
  const large = await popup.boundingBox(); assert(large.width>1850 && large.height>1000,JSON.stringify(large));
  console.log('Actual chatbot page 1920x1080, popup:',JSON.stringify(large));
  assert((await frame.locator('#screen').boundingBox()).width > 600, 'Desktop game should occupy the main window');
  await page.screenshot({path:'/tmp/hand-games-floating.png'});
  await page.getByRole('button',{name:'Thu gọn',exact:true}).click(); await page.getByRole('textbox',{name:'Message',exact:true}).fill('Đổi game');
  assert.equal(await page.getByRole('textbox',{name:'Message',exact:true}).inputValue(),'Đổi game');
  await page.getByRole('button',{name:'Mở rộng',exact:true}).click();
  await page.setViewportSize({width:375,height:812}); const box=await popup.boundingBox(); assert(box.x>=0 && box.x+box.width<=375);
  assert(await frame.locator('#camera').isVisible()); assert(await frame.locator('#screen').isVisible());
  assert((await frame.locator('#screen').boundingBox()).width > 300, 'Mobile game should span the screen');
  assert.equal(await frame.locator('.camera-card').evaluate(e=>getComputedStyle(e).position),'fixed');
  await page.screenshot({path:'/tmp/hand-games-floating-mobile.png'});
  await page.getByRole('button',{name:'Đóng game',exact:true}).click(); await popup.waitFor({state:'hidden'});
  assert.deepEqual(errors,[]); console.log('PASS: floating game + camera, minimize/restore, chat input, mobile fit, close, no JS errors');
 } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
