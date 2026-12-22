const {chromium}=require('../remote/zalo-agent/node_modules/playwright');
const assert=require('node:assert/strict'),fs=require('node:fs');
(async()=>{const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
try{const page=await browser.newPage({viewport:{width:1200,height:900}});const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
 const long='Toàn bộ nội dung nhiều năm trước. '.repeat(600)+'KẾT THÚC NGUYÊN VĂN <img src=x onerror="window.leaked=true">';
 let facts=[{id:'f1',key:'project:vira',content:'Dự án VIRA đang thực hiện',kind:'project',valid_from:'2019-01-01',source_turn:'t1',evidence:'Tôi đang làm VIRA'}];
 await page.route('http://memory.test/**',async route=>{const req=route.request(),u=new URL(req.url()),p=u.pathname;
  if(p==='/memory.html')return route.fulfill({contentType:'text/html',body:fs.readFileSync('web/whisplay-display/memory.html','utf8')});
  if(p==='/memory.js')return route.fulfill({contentType:'application/javascript',body:fs.readFileSync('web/whisplay-display/memory.js','utf8')});
  let data={};
  if(p.endsWith('/status'))data={turns:1,conversations:1,directory:'/USB/whisplay-memory'};
  else if(p.endsWith('/facts/f1')&&req.method()==='POST'){facts=[{...facts[0],content:req.postDataJSON().content,edited:true}];data={ok:true};}
  else if(p.endsWith('/facts/f1')&&req.method()==='DELETE'){facts=[];data={ok:true};}
  else if(p.endsWith('/facts'))data={facts};
  else if(p.endsWith('/turns/t1')){const offset=Number(u.searchParams.get('offset')||0);data={id:'t1',at:'2019-02-01',status:'complete',user:long.slice(offset,offset+8000),assistant:'Trả lời cũ'.slice(offset,offset+8000),next_offset:offset+8000<long.length?offset+8000:null};}
  else if(p.endsWith('/conversations'))data=u.searchParams.get('q')?{results:[{id:'t1',conversation_id:'c1',date:'2019-02-01',user:'Dự án robot VIRA',assistant:'Đã làm từ năm 2019'}]}:{conversations:[{id:'c1',title:'Dự án robot VIRA',started:'2019-02-01',turns:1,summary:'Tóm tắt dự án từ năm 2019'}]};
  return route.fulfill({json:data});});
 await page.goto('http://memory.test/memory.html');await page.getByRole('searchbox').fill('robot');await page.locator('#from').fill('2019-01-01');await page.locator('#to').fill('2019-12-31');await page.getByRole('button',{name:'Tìm',exact:true}).click();
 await page.getByRole('button',{name:'Đọc nguyên văn'}).click();await page.waitForFunction(()=>document.querySelector('#detail').textContent.includes('KẾT THÚC NGUYÊN VĂN'));assert.equal(await page.evaluate(()=>window.leaked),undefined);
 await page.getByRole('button',{name:'Hồ sơ & dự án'}).click();await page.getByRole('button',{name:'Sửa',exact:true}).click();await page.getByRole('textbox',{name:'Sửa ký ức'}).fill('Dự án VIRA đã hoàn thành');await page.getByRole('button',{name:'Lưu ký ức'}).click();await page.waitForFunction(()=>document.querySelector('#facts').textContent.includes('đã hoàn thành'));
 await page.getByRole('button',{name:'Xóa ký ức',exact:true}).click();await page.waitForFunction(()=>document.querySelector('#facts').textContent.includes('Chưa có hồ sơ'));
 await page.setViewportSize({width:375,height:812});assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));assert.deepEqual(errors,[]);
 console.log('PASS: search/date UI, full paginated original, XSS-safe text, edit/delete profile, mobile layout');
}finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
