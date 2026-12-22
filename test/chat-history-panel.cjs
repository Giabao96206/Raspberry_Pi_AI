const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('../remote/zalo-agent/node_modules/playwright');
const root = path.resolve(__dirname, '../web/whisplay-display');
(async () => {
 const browser = await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 try {
  const page = await browser.newPage({viewport:{width:1440,height:900}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  let turns=Array.from({length:20},(_,i)=>({id:'t'+String(i+5).padStart(2,'0'),at:`2026-12-21T12:${String(i+5).padStart(2,'0')}:00Z`,user:`Câu hỏi ${i+5}`,assistant:'Đây là nội dung trao đổi trước đó.\n'.repeat(3),status:'complete',user_length:12,assistant_length:100}));
  let olderLoaded=false;
  await page.addInitScript(() => {
   window.sockets=[];
   window.WebSocket=class extends EventTarget {
    static OPEN=1;
    constructor(){super();this.readyState=1;window.sockets.push(this);setTimeout(()=>{
     this.dispatchEvent(new Event('open'));
     this.emit({type:'state',payload:{ready:true,status:'idle',emoji:'😊',text:'Gọi Alo VIRA để trò chuyện.',brightness:100}});
    },20);}
    emit(data){this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(data)}));}
    send(data){window.sent=JSON.parse(data);}
   };
  });
  await page.route('**/*',async route=>{
   const u=new URL(route.request().url()),p=u.pathname;
   if(u.hostname!=='chat.test')return route.abort();
   if(p==='/api/memory/conversations')return route.fulfill({json:{conversations:[{id:'current',title:'Cùng làm dự án VIRA',started:'2026-12-21T12:00:00Z'}]}});
   if(p==='/api/memory/turns/t24')return route.fulfill({json:{user:'',assistant:'Nội dung còn lại của tin nhắn dài',next_offset:null}});
   if(p==='/api/memory/chat'){
    const data=u.searchParams.has('before')?[{id:'t00',at:'2026-12-21T12:00:00Z',user:'Tin đầu tiên',assistant:'Lượt hỏi đáp đầu tiên',status:'complete'}]:turns;
    return route.fulfill({json:{conversation:{id:'current',title:'Cùng làm dự án VIRA'},turns:data,has_more:!u.searchParams.has('before')&&!olderLoaded}});
   }
   if(p.endsWith('.js')&&!['/app.js','/chat-history.js','/face-avatar.js','/face-composer.js'].includes(p)&&!p.startsWith('/vendor/'))return route.fulfill({body:'',contentType:'application/javascript'});
   const file=path.join(root,p==='/'?'index.html':p.slice(1));
   if(fs.existsSync(file)&&fs.statSync(file).isFile())return route.fulfill({body:fs.readFileSync(file),contentType:p.endsWith('.css')?'text/css':p.endsWith('.js')?'application/javascript':p.endsWith('.png')?'image/png':'text/html'});
   return route.fulfill({status:404,body:''});
  });
  await page.goto('http://chat.test/');
  await page.waitForFunction(()=>document.getElementById('faceStage').dataset.renderer);
  assert(await page.locator('#faceStage').isVisible());
  assert.equal(await page.locator('.wrap').isVisible(),false,'Default mode contains the face only');
  assert.equal(await page.locator('#faceStage').getAttribute('data-renderer'),'webgl','Real 3D renderer initialized');
  await page.waitForTimeout(800);
  await page.screenshot({path:'/tmp/vira-3d-face-desktop.png'});
  await page.evaluate(()=>window.sockets.at(-1).emit({type:'state',payload:{ready:true,status:'thinking',emoji:'🤔',text:'Đang nghĩ',brightness:100}}));
  assert.equal(await page.locator('#faceStage').getAttribute('data-expression'),'thinking');
  await page.evaluate(()=>{
   const socket=window.sockets.at(-1);
   socket.emit({type:'speech_visual',phase:'turn',turn:{id:42,question:'Lịch nghỉ Tết có chưa?',answer:'Mình đã tìm thấy lịch trong kế hoạch đào tạo.'}});
   socket.emit({type:'speech_visual',phase:'start',id:99,levels:Array(500).fill(.8),stepMs:20,durationMs:10000,startedAt:Date.now(),browser:false});
  });
  assert(await page.locator('#faceTranscript').isVisible());
  assert.equal(await page.locator('#faceQuestion').textContent(),'Lịch nghỉ Tết có chưa?');
  assert.equal(await page.locator('#faceStage').getAttribute('data-expression'),'answering');
  await page.waitForFunction(()=>Number(document.getElementById('faceStage').dataset.mouthEnergy)>.3);
  await page.screenshot({path:'/tmp/vira-speech-face.png'});
  await page.evaluate(()=>window.sockets.at(-1).emit({type:'speech_visual',phase:'end',id:99}));
  await page.waitForFunction(()=>Number(document.getElementById('faceStage').dataset.mouthEnergy)<.08);
  assert(await page.locator('#faceTranscript').isVisible(),'Text stays between speech chunks');
  await page.evaluate(()=>window.sockets.at(-1).emit({type:'speech_visual',phase:'clear'}));
  assert.equal(await page.locator('#faceTranscript').isVisible(),false,'Answer completion clears the temporary transcript');
  await page.locator('#faceTalk').hover();await page.mouse.down();await page.mouse.up();
  assert.deepEqual(await page.evaluate(()=>window.sent),{type:'button',action:'release'});
  // Exercise the actual browser audio decode/analyser path, not a fake energy getter.
  const rate=16000, count=rate*4, wav=Buffer.alloc(44+count*2);
  wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(rate,24);wav.writeUInt32LE(rate*2,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(count*2,40);
  for(let i=rate*.4;i<rate*2.4;i++)wav.writeInt16LE(Math.sin(i*.12)*13000,44+i*2);
  await page.evaluate(data=>{
   const socket=window.sockets.at(-1);
   socket.emit({type:'speech_visual',phase:'start',id:101,browser:true,levels:[],stepMs:20,durationMs:4000,startedAt:Date.now()});
   socket.emit({type:'play_audio',data,format:'wav',duration:4000,playId:901});
  },wav.toString('base64'));
  await page.waitForFunction(()=>Number(document.getElementById('faceStage').dataset.mouthEnergy)>.2);
  await page.waitForFunction(()=>Number(document.getElementById('faceStage').dataset.mouthEnergy)<.05);
  await page.evaluate(()=>window.sockets.at(-1).emit({type:'speech_visual',phase:'clear'}));
  await page.setViewportSize({width:390,height:844});
  await page.waitForTimeout(800);
  const quickBox=await page.locator('#faceComposer').boundingBox(),modeBox=await page.locator('#displayModeToggle').boundingBox();
  assert(quickBox.x>=0&&quickBox.x+quickBox.width<=390&&quickBox.y+quickBox.height<=modeBox.y,'Quick composer fits above mode switch');
  await page.locator('#faceTextInput').fill('Bản nháp dùng chung');
  await page.screenshot({path:'/tmp/vira-3d-face-mobile.png'});
  await page.locator('#displayModeToggle').click();
  assert.equal(await page.locator('#faceStage').isVisible(),false);
  assert(await page.locator('#textInput').isVisible());
  assert.equal(await page.locator('#textInput').inputValue(),'Bản nháp dùng chung');
  await page.locator('#displayModeToggle').click();
  assert(await page.locator('#faceStage').isVisible());
  assert.equal(await page.locator('#faceTextInput').inputValue(),'Bản nháp dùng chung');
  await page.locator('#faceTextInput').fill('');
  await page.locator('#displayModeToggle').click();
  await page.setViewportSize({width:1440,height:900});

  await page.locator('.chat-user').last().waitFor();
  assert.equal(await page.locator('.chat-user').count(),20);
  for(const state of ['thinking','listening','answering','idle']) {
   await page.evaluate(status=>window.sockets.at(-1).emit({type:'state',payload:{ready:true,status,emoji:'🤔',text:'Trạng thái trực tiếp không thay lịch sử',brightness:100}}),state);
   assert(await page.locator('#viraEyes').isVisible());
   assert.equal(await page.locator('#viraEyes').getAttribute('data-state'),state);
   assert.equal(await page.locator('.chat-user').count(),20);
  }
  let composer=await page.locator('#textInput').boundingBox();assert(composer.y+composer.height<900);
  await page.locator('#chatThread').evaluate(e=>{e.scrollTop=0});
  await page.locator('#chatOlder').click();olderLoaded=true;
  await page.getByText('Tin đầu tiên',{exact:true}).waitFor();
  assert.equal(await page.locator('.chat-user').count(),21);
  await page.reload();await page.waitForFunction(()=>document.getElementById('faceStage').dataset.renderer);await page.locator('#displayModeToggle').click();await page.locator('.chat-user').last().waitFor();
  assert.equal(await page.locator('.chat-user').count(),20,'Reload reconstructs server history');
  const saved={...turns.at(-1)};
  Object.assign(turns.at(-1),{assistant:'Văn bản dài. '.repeat(1000).slice(0,12000),assistant_length:12031});
  await page.evaluate(()=>window.sockets.at(-1).emit({type:'chat_changed'}));
  await page.getByRole('button',{name:'Đọc tiếp nội dung dài'}).click();
  await page.getByText(/Nội dung còn lại của tin nhắn dài/).waitFor();
  turns[turns.length-1]=saved;
  await page.locator('#textInput').fill('Tìm lịch nghỉ Tết VKU');await page.locator('#textInput').press('Enter');
  await page.locator('[data-turn-id="pending"]').first().waitFor();
  turns.push({id:'new',at:new Date().toISOString(),user:'Tìm lịch nghỉ Tết VKU',assistant:'Tôi đang kiểm tra',status:'streaming'});
  await page.evaluate(()=>window.sockets.at(-1).emit({type:'chat_changed'}));
  await page.locator('[data-turn-id="new"]').first().waitFor();assert.equal(await page.locator('[data-turn-id="pending"]').count(),0);
  await page.locator('#chatThread').evaluate(e=>{e.scrollTop=0});
  const top=await page.locator('#chatThread').evaluate(e=>e.scrollTop);
  turns.at(-1).assistant='Đã tìm thấy lịch. [1](https://daotao.vku.udn.vn/ke-hoach-nam) <img src=x onerror=alert(1)>';
  turns.at(-1).status='complete';
  await page.evaluate(()=>window.sockets.at(-1).emit({type:'chat_changed'}));
  await page.locator('.chat-assistant a.source-link').waitFor();
  assert.equal(await page.locator('[data-turn-id="new"]').count(),2,'Streaming updates one pair instead of appending duplicates');
  assert.equal(await page.locator('.chat-message-text img').count(),0,'Message content is not interpreted as HTML');
  assert(Math.abs(await page.locator('#chatThread').evaluate(e=>e.scrollTop)-top)<10,'Updates preserve reading position');
  assert(await page.locator('#chatLatest').isVisible());
  await page.locator('#chatLatest').click();await page.waitForTimeout(600);
  assert(await page.locator('#chatThread').evaluate(e=>e.scrollHeight-e.clientHeight-e.scrollTop<95));
  turns=turns.slice(-2);
  Object.assign(turns[0],{at:'2026-12-22T08:30:00Z',user:'Chào VIRA',assistant:'Chào bạn, mình nghe đây!',status:'complete'});
  Object.assign(turns[1],{at:'2026-12-22T08:31:00Z',user:'Bạn tìm được lịch nghỉ Tết VKU chưa?',assistant:'Đã có lịch trong kế hoạch K26: nghỉ 01–14/02/2027. [1](https://daotao.vku.udn.vn/uploads/2026/k26.jpg)'});
  await page.evaluate(()=>window.sockets.at(-1).emit({type:'chat_changed',reset:true}));
  await page.getByText('Chào bạn, mình nghe đây!',{exact:true}).waitFor();
  await page.locator('#chatThread').evaluate(e=>{e.scrollTop=e.scrollHeight});
  await page.evaluate(()=>window.sockets.at(-1).emit({type:'state',payload:{ready:true,status:'thinking',emoji:'🤔',text:'Đang suy nghĩ',brightness:100}}));
  assert(await page.locator('#viraEyes').isVisible());
  await page.screenshot({path:'/tmp/vira-thinking-eyes-desktop.png'});
  await page.screenshot({path:'/tmp/vira-chat-history-desktop.png'});
  await page.setViewportSize({width:390,height:844});
  composer=await page.locator('#textInput').boundingBox();assert(composer.y+composer.height<844);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  assert(await page.locator('#viraEyes').isVisible());
  assert.equal(await page.locator('#viraEyes').getAttribute('data-state'),'thinking');
  await page.screenshot({path:'/tmp/vira-thinking-eyes-mobile.png'});
  await page.screenshot({path:'/tmp/vira-chat-history-mobile.png'});
  turns=turns.filter(t=>t.id!=='new');
  await page.evaluate(()=>window.sockets.at(-1).emit({type:'chat_changed',reset:true,transient:true}));
  await page.waitForTimeout(500);assert.equal(await page.locator('[data-turn-id="new"]').count(),0,'Purged private turns disappear');
  assert(await page.locator('.conversation').evaluate(e=>e.classList.contains('chat-live')));
  await page.evaluate(()=>document.getElementById('documentDialog').showModal());
  await page.keyboard.press('Escape');assert.equal(await page.locator('#faceStage').isVisible(),false,'Escape closes dialog before switching views');
  await page.keyboard.press('Escape');assert(await page.locator('#faceStage').isVisible());
  await page.locator('#faceTextInput').fill('Nhắn thử từ khuôn mặt');
  await page.locator('#faceTextInput').press('Shift+Enter');
  await page.locator('#faceTextInput').press('Enter');
  assert.deepEqual(await page.evaluate(()=>window.sent),{type:'text_input',text:'Nhắn thử từ khuôn mặt'});
  assert.equal(await page.locator('#faceTextInput').inputValue(),'');
  assert.equal(await page.locator('#textInput').inputValue(),'');
  await page.evaluate(()=>{const socket=window.sockets.at(-1);socket.readyState=3;socket.dispatchEvent(new Event('close'));});
  await page.locator('#faceTextInput').fill('Bản nháp khi mất mạng');
  assert(await page.locator('#faceTextSend').isDisabled());
  await page.locator('#faceTextInput').press('Enter');
  assert.equal(await page.locator('#faceTextInput').inputValue(),'Bản nháp khi mất mạng');
  await page.addInitScript(()=>{const original=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(type,...args){if(/webgl/.test(type))return null;return original.call(this,type,...args);};});
  await page.reload();await page.waitForFunction(()=>document.getElementById('faceStage').dataset.renderer==='fallback');
  assert(await page.locator('#faceFallback').isVisible());
  await page.locator('#displayModeToggle').click();assert(await page.locator('#textInput').isVisible());
  assert.deepEqual(errors,[]);console.log('PASS: real 3D WebGL, face/chat switch, voice hold, fallback, USB-style history restore, older paging, streaming dedup, source links/XSS, scroll position, private purge, desktop/mobile composer');
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
