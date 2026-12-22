const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('../remote/zalo-agent/node_modules/playwright');
const root=path.resolve(__dirname,'../web/whisplay-display');
const out=process.env.VIRA_UI_SCREENSHOTS||'/tmp';
(async()=>{const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
 const page=await browser.newPage({viewport:{width:1600,height:1000}}),errors=[],warnings=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='warning'||m.type()==='error')warnings.push(m.text().slice(0,500))});
 await page.addInitScript(()=>{window.sent=[];window.sockets=[];window.WebSocket=class extends EventTarget{static OPEN=1;constructor(){super();this.readyState=1;window.sockets.push(this);setTimeout(()=>{this.dispatchEvent(new Event('open'));this.emit({type:'state',payload:{ready:true,status:'idle',emoji:'😊',text:'Mình ở đây, nghe bạn nói.',brightness:100,RGB:'#b3edcf'}});},20)}emit(m){this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(m)}))}send(m){window.sent.push(JSON.parse(m))}};});
 await page.route('**/*',async route=>{
  const u=new URL(route.request().url());if(u.hostname!=='workspace.test')return route.abort();
  if(u.pathname==='/api/memory/conversations')return route.fulfill({json:{conversations:[{id:'sample',title:'Lên ý tưởng cho VIRA'}]}});
  if(u.pathname==='/api/memory/chat')return route.fulfill({json:{conversation:{id:'sample',title:'Lên ý tưởng cho VIRA'},has_more:false,turns:[
   {id:'t1',at:'2026-12-22T09:30:00Z',user:'Mình muốn có một góc làm việc thật dễ chịu.',assistant:'Mình nghĩ có thể bắt đầu từ những điều nhỏ nhé.\n\nMột chút ánh sáng tự nhiên, bàn làm việc thoáng hơn và một bản nhạc bạn thích. Bạn muốn mình cùng lên ý tưởng cho không gian hay sắp xếp lịch làm việc trước?',status:'complete'},
   {id:'t2',at:'2026-12-22T09:32:00Z',user:'Cùng lên ý tưởng cho một dự án mới đi!',assistant:'Được chứ! Mình đang nghĩ đến một khu vườn nhỏ có thể tự nhắc bạn chăm cây. 🌱\n\nBạn có thể tận dụng Raspberry Pi để đo độ ẩm, theo dõi ánh sáng và trò chuyện về cây mỗi ngày. Mình bắt đầu từ bản phác thảo nhé?',status:'complete'},
  ]}});
  if(u.pathname==='/api/settings/gmail-notifications')return route.fulfill({json:{enabled:false,gmailAllowed:true}});
  if(u.pathname==='/api/hand-games/status')return route.fulfill({json:{running:false}});
  if(u.pathname==='/api/environment')return route.fulfill({json:{ok:true,temperature_c:25.2,pressure_hpa:1013.25,altitude_estimate_m:4.2,sea_level_reference_hpa:1013.25,measuredAt:new Date().toISOString(),age_ms:0}});
  if(u.pathname.startsWith('/api/'))return route.fulfill({json:{documents:[],conversation:null,turns:[],has_more:false}});
  const file=path.join(root,u.pathname==='/'?'index.html':u.pathname.slice(1));if(!fs.existsSync(file)||!fs.statSync(file).isFile())return route.fulfill({status:404});
  return route.fulfill({body:fs.readFileSync(file),contentType:u.pathname.endsWith('.js')?'application/javascript':u.pathname.endsWith('.css')?'text/css':u.pathname.endsWith('.png')?'image/png':'text/html'});
 });
 await page.goto('http://workspace.test/');await page.waitForFunction(()=>document.getElementById('faceStage').dataset.renderer,{},{timeout:10000}).catch(e=>{e.message+=' '+JSON.stringify({errors,warnings});throw e});assert.equal(await page.locator('#faceStage').getAttribute('data-renderer'),'webgl',JSON.stringify({errors,warnings}));await page.waitForSelector('#chatMessages .chat-turn',{state:'attached'});
 assert(await page.locator('#faceWelcome').isVisible());assert.equal(await page.locator('.workspace-connection').getAttribute('data-connection-state'),'online');
 const face=await page.locator('#faceCanvas').boundingBox(),composer=await page.locator('#faceComposer').boundingBox();assert(face.x+face.width<=composer.x,'Face canvas does not sit behind the composer');assert(face.width>800&&face.height>600,'Face retains a large dedicated area');
 await page.waitForTimeout(650);await page.screenshot({path:path.join(out,'vira-studio-face-desktop.png')});
 await page.getByRole('button',{name:'Cùng lên ý tưởng',exact:true}).click();assert.match(await page.locator('#faceTextInput').inputValue(),/lên ý tưởng/);assert.equal((await page.evaluate(()=>window.sent)).length,0,'Suggestion fills a draft without sending');
 await page.getByRole('button',{name:'Mở cuộc trò chuyện',exact:true}).click();assert(await page.locator('#chatPanel').isVisible());assert.match(await page.locator('#textInput').inputValue(),/lên ý tưởng/);assert.equal(await page.locator('[data-view=chat]').getAttribute('aria-pressed'),'true');
 await page.locator('#textInput').fill('');await page.locator('#textInput').dispatchEvent('input');await page.locator('#chatThread').evaluate(e=>e.scrollTop=e.scrollHeight);await page.screenshot({path:path.join(out,'vira-studio-chat-desktop.png')});
 await page.locator('[data-view=face]').click();assert(await page.locator('#faceWelcome').isVisible());
 await page.evaluate(()=>window.sockets.at(-1).emit({type:'speech_visual',phase:'turn',turn:{id:1,question:'Bạn có thể giúp mình lên ý tưởng không?',answer:'Được chứ! Mình cùng bắt đầu từ điều bạn yêu thích nhé.'}}));
 assert(await page.locator('#faceWelcome').isHidden());assert(await page.locator('#faceTranscript').isVisible());
 await page.evaluate(()=>window.sockets.at(-1).emit({type:'state',payload:{ready:true,status:'thinking',emoji:'🤔',text:'Đang suy nghĩ',brightness:100}}));assert.equal(await page.locator('#faceStage').getAttribute('data-expression'),'thinking');
 await page.screenshot({path:path.join(out,'vira-studio-conversation-desktop.png')});
 await page.evaluate(()=>window.sockets.at(-1).emit({type:'speech_visual',phase:'clear'}));assert(await page.locator('#faceWelcome').isVisible());assert(await page.locator('#faceTranscript').isHidden());
 await page.setViewportSize({width:390,height:844});await page.waitForTimeout(250);await page.screenshot({path:path.join(out,'vira-studio-face-mobile.png')});
 for(const size of [{width:390,height:844},{width:360,height:640},{width:844,height:390}]){
  await page.setViewportSize(size);await page.waitForTimeout(100);assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  const a=await page.locator('#faceComposer').boundingBox(),b=await page.locator('#displayModeToggle').boundingBox();assert(a.x>=0&&a.x+a.width<=size.width&&a.y+a.height<=b.y,'Composer and view button fit without overlap');
  await page.locator('#faceTalk').click();
 }
 await page.setViewportSize({width:390,height:844});await page.locator('#displayModeToggle').click();await page.locator('#chatThread').evaluate(e=>e.scrollTop=e.scrollHeight);assert(await page.locator('#textInput').isVisible());
 assert((await page.locator('#textInputCard').boundingBox()).y+(await page.locator('#textInputCard').boundingBox()).height<844);await page.screenshot({path:path.join(out,'vira-studio-chat-mobile.png')});
 await page.locator('#displayModeToggle').click();await page.locator('#travelMapOpen').click();assert(await page.locator('#travelMapDialog').isVisible());await page.getByRole('button',{name:'Đóng bản đồ',exact:true}).click();
 await page.evaluate(()=>{window.viraFaceState={status:'offline'};window.dispatchEvent(new CustomEvent('vira-face-state',{detail:window.viraFaceState}))});assert.equal(await page.locator('.workspace-connection').getAttribute('data-connection-state'),'connecting');
 assert.deepEqual(errors,[]);console.log('PASS: real 3D layout, mode navigation/draft preservation, draft-only suggestions, transcript lifecycle, live connection badge, mobile/landscape controls and map access');
}finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1});
