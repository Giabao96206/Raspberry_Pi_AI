const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { chromium } = require('../remote/zalo-agent/node_modules/playwright');
const { ZaloBrowser } = require('../remote/zalo-agent/browser.cjs');
const { ZaloJobs } = require('../remote/zalo-agent/service.cjs');
const { readPlainText, comparableText } = require('../remote/zalo-agent/editable-text.cjs');

// Exact 542-character answer from the reported verify_draft failure.
const madara = [
  'Madara tin vào Nguyệt Độc vì ông ta cho rằng thế giới thực vốn đầy chiến tranh, đau khổ và phản bội, nên con người không thể tự tạo ra hòa bình lâu dài. Ông muốn dùng Ảo thuật Vĩnh hằng để đưa tất cả vào một giấc mơ hoàn hảo, nơi ai cũng được sống theo mong muốn của mình.',
  'Nói ngắn gọn, Madara không tin vào ý chí và khả năng thay đổi thế giới của con người; ông chọn áp đặt một “hạnh phúc giả tạo” thay vì để con người tự đấu tranh cho hòa bình. bi kịch là ông bị Hắc Zetsu lợi dụng, biến kế hoạch đó thành bước chuẩn bị để hồi sinh Kaguya.',
].join('\n\n');

async function fakeEditor(t) {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', headless: true, args: ['--no-sandbox'] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: `
    <meta charset="utf-8"><input id="contact-search-input">
    <div id="search-list"><div class="conv-item"><span class="name">Người giả lập</span></div></div>
    <div id="header"><span class="title">Người giả lập</span></div>
    <div id="richInput" contenteditable="true" style="white-space:pre-wrap;min-height:32px"></div><div id="messages"></div>
    <script>
      window.enterCount=0;
      document.querySelector('.conv-item').onclick=()=>document.querySelector('#header .title').textContent='Người giả lập';
      document.querySelector('#richInput').onkeydown=event=>{
        if(event.key!=='Enter'||event.shiftKey)return;
        event.preventDefault();window.enterCount++;
        const text=document.createElement('div');text.className='text';text.style.whiteSpace='pre-wrap';
        if(window.renderAsText)text.textContent=window.expectedPayload;
        else text.innerHTML=event.target.innerHTML;
        const row=document.createElement('div');row.className='message-out';row.append(text);
        document.querySelector('#messages').append(row);event.target.replaceChildren();
      };
    </script>` }));
  await page.goto('https://chat.zalo.me/');
  const controller = new ZaloBrowser({}); controller.page = page;
  return { page, controller, editor: page.locator('#richInput') };
}

test('the reported multiline failure reproduces with Chromium innerText and sends exactly once through the mock job queue', async t => {
  const { page, controller, editor } = await fakeEditor(t);
  assert.equal(madara.length, 542);
  await editor.fill(madara);
  assert.notEqual(await editor.innerText(), madara, 'Original raw innerText check must reproduce the bug');
  assert.equal((await editor.innerText()).length, 543);
  assert.equal(await editor.evaluate(readPlainText), madara);
  const report = await controller.checkDraft('Người giả lập', madara);
  assert.equal(report.matches, true); assert.equal(report.plainText.length, 542);
  await editor.fill('');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'zalo-editor-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const jobs = new ZaloJobs(controller, directory); await jobs.start();
  const input = { id: randomUUID(), action: 'send', recipient: 'Người giả lập', message: madara };
  await editor.fill('Bản nháp cũ cần thay theo lệnh gửi mới');
  await jobs.submit(input); await jobs.queue;
  assert.equal(jobs.get(input.id).status, 'sent');
  assert.equal(await page.locator('.message-out .text').evaluate(readPlainText), madara);
  assert.doesNotMatch(await page.locator('.message-out .text').textContent(), /Bản nháp cũ/);
  assert.equal(await editor.evaluate(readPlainText), '');
  await jobs.submit(input); await jobs.queue;
  assert.equal(await page.evaluate(() => window.enterCount), 1);
  assert.doesNotMatch(await fs.readFile(path.join(directory, `${input.id}.json`), 'utf8'), /Madara|Kaguya/);
});

test('blank lines, Unicode, CRLF, indentation and long messages retain content through fill/verify/send', async t => {
  const { page, controller, editor } = await fakeEditor(t);
  const messages = ['one\ntwo', 'one\n\ntwo', 'one\n\n\ntwo', '\nleading\n', 'trailing\n\n',
    '  Giữ  hai khoảng trắng\n\tgiữ tab', 'Tiếng Việt 🙂 “dấu ngoặc” — <tag> & https://example.com/a?x=1',
    'Đoạn một\r\n\r\nĐoạn hai', 'a'.repeat(999) + '\n\n' + 'b'.repeat(999)];
  for (const message of messages) {
    await page.evaluate(text => { window.expectedPayload = text; window.renderAsText = true; }, message);
    await controller.prepare('Người giả lập', message);
    assert.equal(comparableText(await editor.evaluate(readPlainText)), comparableText(message));
    await controller.send('Người giả lập', message, async () => {});
  }
  assert.equal(await page.evaluate(() => window.enterCount), messages.length);
  await editor.evaluate(node => { node.innerHTML = '<p>Đoạn một</p><p><br></p><p><span>Đoạn hai</span><img alt="🙂"><span style="display:none">hidden</span></p>'; });
  assert.equal(await editor.evaluate(readPlainText), 'Đoạn một\n\nĐoạn hai🙂');
});

test('changed words, lost paragraph boundaries, changed numbers and existing drafts still block Enter', async t => {
  const { page, controller, editor } = await fakeEditor(t);
  const expected = 'Đến lớp lúc 7 giờ.\n\nMang 2500 đồng.';
  for (const changed of ['Đến lớp lúc 8 giờ.\n\nMang 2500 đồng.', 'Đến lớp lúc 7 giờ.\nMang 2500 đồng.', 'Đến lớp lúc 7 giờ.\n\nMang 250 đồng.']) {
    await editor.fill(changed);
    await assert.rejects(controller.send('Người giả lập', expected, async () => assert.fail('Must stop before sending')), /Bản nháp đã đổi/);
  }
  await assert.rejects(controller.prepare('Người giả lập', expected), /đã có nội dung/);
  assert.equal(await page.evaluate(() => window.enterCount), 0);
  // A prepare-only diagnostic must fill/verify but never enter the send branch.
  await editor.fill('');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'zalo-prepare-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const jobs = new ZaloJobs(controller, directory); await jobs.start();
  const id = randomUUID();
  await jobs.submit({ id, action: 'prepare', recipient: 'Người giả lập', message: expected }); await jobs.queue;
  assert.equal(jobs.get(id).status, 'prepared');
  assert.equal(jobs.get(id).result.sent, false);
  assert.equal(await editor.evaluate(readPlainText), expected);
  assert.equal(await page.evaluate(() => window.enterCount), 0);
  const sendId = randomUUID();
  await jobs.submit({ id: sendId, action: 'send', recipient: 'Người giả lập', message: expected }); await jobs.queue;
  assert.equal(jobs.get(sendId).status, 'sent', 'An explicit later send replaces the old editor draft with the requested content');
  assert.equal(await page.evaluate(() => window.enterCount), 1);
  await editor.fill(expected);
  await assert.rejects(controller.prepare('Người giả lập', expected), /đã có nội dung/, 'Manual drafts are not attributed to the previous completed send');
});
