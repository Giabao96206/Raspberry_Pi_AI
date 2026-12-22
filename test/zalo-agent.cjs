const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { ZaloJobs, createServer } = require('../remote/zalo-agent/service.cjs');
const { ZaloBrowser } = require('../remote/zalo-agent/browser.cjs');
const { chromium } = require('../remote/zalo-agent/node_modules/playwright');
const tick = () => new Promise(resolve => setImmediate(resolve));

test('idempotency, uncertain sends and restart never replay an external action', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'vira-zalo-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  let sends = 0;
  const browser = { prepare: async () => {}, send: async (_recipient, _message, beforeSend) => {
    await beforeSend(); sends++; throw new Error('connection lost after Enter');
  } };
  const jobs = new ZaloJobs(browser, directory); await jobs.start();
  const input = { id: randomUUID(), action: 'send', recipient: 'Người giả lập', message: 'TEST ONLY' };
  await Promise.all([jobs.submit(input), jobs.submit(input)]); await jobs.queue;
  assert.equal(sends, 1); assert.equal(jobs.get(input.id).status, 'uncertain');
  await jobs.submit(input); await jobs.queue; assert.equal(sends, 1);
  await assert.rejects(jobs.submit({ ...input, message: 'changed' }), /ID/);
  const restarted = new ZaloJobs(browser, directory); await restarted.start();
  await restarted.submit(input); await restarted.queue; assert.equal(sends, 1);
  assert.equal(restarted.get(input.id).status, 'uncertain');
  assert(!JSON.stringify(restarted.get(input.id)).includes('TEST ONLY'));
});

test('HTTP auth and serialized jobs with no real Zalo connection', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'vira-zalo-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  let running = 0;
  const jobs = new ZaloJobs({ search: async query => {
    assert.equal(running++, 0); await tick(); running--; return [{ name: query }];
  } }, directory); await jobs.start();
  const token = 'test-token-'.repeat(5);
  const server = createServer(jobs, token);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(base + '/health')).status, 401);
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  assert.equal((await fetch(base + '/health', { headers: { ...headers, Origin: 'https://chat.zalo.me' } })).status, 403);
  const ids = [randomUUID(), randomUUID()];
  await Promise.all(ids.map(id => fetch(base + '/api/zalo/jobs', { method: 'POST', headers,
    body: JSON.stringify({ id, action: 'search', recipient: 'Fake' }) })));
  await jobs.queue;
  for (const id of ids) {
    const response = await fetch(base + '/api/zalo/jobs/' + id, { headers });
    assert.equal((await response.json()).status, 'completed');
  }
});

test('browser finds a unique name, checks header and sends once on an entirely mocked website', async t => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', headless: true, args: ['--no-sandbox'] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  // Every request is intercepted. No request can reach Zalo or another real site.
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: `
    <meta charset="utf-8">
    <input id="contact-search-input">
    <div id="search-list"><div class="conv-item"><span class="name">Người giả lập</span></div></div>
    <div id="header"><span class="title">Chưa chọn</span></div>
    <div id="richInput" contenteditable="false" style="min-height:32px"></div><div id="messages"></div>
    <script>
      document.querySelector('.conv-item').onclick=()=>document.querySelector('.title').textContent='Người\u00a0giả\u00a0lập';
      document.querySelector('#richInput').onclick=event=>event.currentTarget.contentEditable='true';
      document.querySelector('#richInput').onkeydown=event=>{
        if(event.key!=='Enter'||event.shiftKey)return;
        event.preventDefault();
        const text=document.createElement('span');text.className='text';text.innerText=event.target.innerText;
        const row=document.createElement('div');row.className='message-out';row.append(text);
        document.querySelector('#messages').append(row);event.target.innerText='';
      };
    </script>` }));
  await page.goto('https://chat.zalo.me/');
  const controller = new ZaloBrowser({}); controller.page = page;
  const results = await controller.search('Người giả lập');
  assert.equal(results[0].name, 'Người giả lập');
  assert.equal(await page.locator('#richInput').getAttribute('contenteditable'), 'false');
  await controller.prepare('Người giả lập', 'Chỉ gửi trên trang giả lập.');
  assert.equal(await page.locator('#richInput').getAttribute('contenteditable'), 'true');
  let marked = false;
  const result = await controller.send('Người giả lập', 'Chỉ gửi trên trang giả lập.', async () => { marked = true; });
  assert(marked); assert.equal(result.status, 'sent');
  assert.equal(await page.locator('.message-out').count(), 1);
  await page.locator('#search-list').evaluate(node => node.append(node.firstElementChild.cloneNode(true)));
  await assert.rejects(controller.prepare('Người giả lập', 'Không gửi'), /trùng tên/);
  assert.equal(await page.locator('.message-out').count(), 1);
  await page.locator('#richInput').fill('Bản nháp của chủ máy');
  await page.locator('#search-list .conv-item').last().evaluate(node => node.remove());
  await assert.rejects(controller.prepare('Người giả lập', 'Không đè bản nháp'), /bản nháp/);
  await page.locator('#richInput').fill('Nội dung');
  await page.locator('#header .title').evaluate(node => node.innerText = 'Người khác');
  await assert.rejects(controller.send('Người giả lập', 'Nội dung', async () => assert.fail('Must stop before send')), /đã đổi/);
  await page.locator('#richInput').evaluate(node => { node.innerText='';node.contentEditable='false';node.onclick=null; });
  await assert.rejects(controller.prepare('Người giả lập', 'Không ép bật ô bị khóa'), /chưa cho phép nhập/);
  assert.equal(await page.locator('#richInput').getAttribute('contenteditable'), 'false');
  assert.equal(await page.locator('.message-out').count(), 1);
});

test('partial-name opening resolves one conversation and returns choices without clicking when ambiguous', async t => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', headless: true, args: ['--no-sandbox'] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: `
    <meta charset="utf-8"><input id="contact-search-input"><div id="search-list"></div>
    <div class="message-hit"><span class="name">robotics in a message</span></div>
    <div class="file-hit"><span class="name">robotics.pdf</span></div>
    <div id="header"><span class="title">Chưa chọn</span></div>
    <div id="richInput" contenteditable="true" style="min-height:32px"></div>
    <script>
      window.openedNames=[];window.enterCount=0;
      document.querySelector('#richInput').onkeydown=e=>{if(e.key==='Enter')window.enterCount++;};
      window.setNames=names=>{
        const list=document.querySelector('#search-list');list.replaceChildren();
        for(const name of names){
          const row=document.createElement('div');row.className='conv-item';
          const label=document.createElement('span');label.className='name';label.textContent=name;row.append(label);
          row.onclick=()=>{window.openedNames.push(name);document.querySelector('#header .title').textContent=name;};list.append(row);
        }
        const hidden=document.createElement('div');hidden.className='conv-item';hidden.style.display='none';
        hidden.innerHTML='<span class="name">Robotics hidden</span>';list.append(hidden);
      };
      window.setNames(['VKU_(5) AI and Robotics']);
    </script>` }));
  await page.goto('https://chat.zalo.me/');
  const controller = new ZaloBrowser({}); controller.page = page;
  const first = await controller.openByQuery('ROBOTICS');
  assert.equal(first.status, 'opened');
  assert.equal(first.recipient, 'VKU_(5) AI and Robotics');
  assert.equal(await page.evaluate(() => window.openedNames.length), 1);
  await page.evaluate(() => window.setNames(['Robotics', 'Robotics 2026']));
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'zalo-partial-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const jobs = new ZaloJobs(controller, directory); await jobs.start();
  const id = randomUUID();
  await jobs.submit({ id, action: 'open', recipient: 'robotics' }); await jobs.queue;
  assert.equal(jobs.get(id).status, 'needs_selection');
  assert.deepEqual(jobs.get(id).result.candidates.map(row => row.name), ['Robotics', 'Robotics 2026']);
  assert.equal(await page.evaluate(() => window.openedNames.length), 1);
  // The owner selects the first complete name, which is also a prefix of the second.
  const selected = randomUUID();
  await jobs.submit({ id: selected, action: 'open', recipient: 'Robotics', exact: true }); await jobs.queue;
  assert.equal(jobs.get(selected).status, 'completed');
  assert.equal(jobs.get(selected).result.recipient, 'Robotics');
  await page.evaluate(() => window.setNames(['Đoàn Diệp Anh']));
  assert.equal((await controller.openByQuery('diep anh')).recipient, 'Đoàn Diệp Anh');
  await page.evaluate(() => window.setNames(['Nhóm không liên quan']));
  assert.equal((await controller.openByQuery('robotics')).status, 'not_found');
  await page.evaluate(() => window.setNames(['Robotics', ...Array.from({ length: 34 }, (_, i) => 'Other ' + i)]));
  const capped = await controller.openByQuery('robotics');
  assert.equal(capped.status, 'needs_selection'); assert.equal(capped.truncated, true);
  assert.equal(await page.evaluate(() => window.enterCount), 0, 'Searching/opening must never press Send');
});
