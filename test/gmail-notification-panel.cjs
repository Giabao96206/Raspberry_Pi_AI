const assert=require('node:assert/strict'),fs=require('node:fs');
const {chromium}=require('../remote/zalo-agent/node_modules/playwright');
(async()=>{const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
try{const page=await browser.newPage();let enabled=false,fail=false;const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',async route=>{const url=new URL(route.request().url());if(url.hostname!=='settings.test')return route.abort();const p=url.pathname;
 if(p==='/api/settings/gmail-notifications'){if(route.request().method()==='POST'){if(fail)return route.fulfill({status:500,body:'failed'});enabled=route.request().postDataJSON().enabled;}return route.fulfill({json:{enabled,gmailAllowed:true}});}
 if(p==='/notification-settings.js')return route.fulfill({contentType:'application/javascript',body:fs.readFileSync('web/whisplay-display/notification-settings.js','utf8')});
 if(p==='/styles.css')return route.fulfill({contentType:'text/css',body:fs.readFileSync('web/whisplay-display/styles.css','utf8')});
 if(p.endsWith('.js'))return route.fulfill({body:'',contentType:'application/javascript'});
 if(p==='/')return route.fulfill({contentType:'text/html',body:fs.readFileSync('web/whisplay-display/index.html','utf8').replace('<body class="face-mode">','<body>')});return route.fulfill({status:204});});
 await page.goto('http://settings.test/');const toggle=page.getByRole('checkbox',{name:'Báo khi có email Gmail mới'});
 await page.waitForFunction(()=>!document.querySelector('#gmailNotificationsToggle').disabled);assert.equal(await toggle.isChecked(),false);
 await toggle.check();await page.waitForFunction(()=>document.querySelector('#gmailNotificationsStatus').textContent.startsWith('Đã bật'));assert(enabled);
 await page.reload();await page.waitForFunction(()=>!document.querySelector('#gmailNotificationsToggle').disabled);assert(await toggle.isChecked());
 enabled=false;await page.waitForFunction(()=>!document.querySelector('#gmailNotificationsToggle').checked,{},{timeout:10000});
 // A failed save may roll back before Playwright's check() postcondition.
 fail=true;await toggle.click();await page.waitForFunction(()=>document.querySelector('#gmailNotificationsStatus').textContent.startsWith('Chưa xác nhận'));assert.equal(await toggle.isChecked(),false);
 assert.deepEqual(errors,[]);console.log('PASS: Gmail notification switch, saved/reloaded state, cross-tab refresh, failed-save recovery');
}finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
