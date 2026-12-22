const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { chromium } = require('../remote/zalo-agent/node_modules/playwright');
const { ZaloBrowser } = require('../remote/zalo-agent/browser.cjs');
const { ZaloJobs } = require('../remote/zalo-agent/service.cjs');

test('private Zalo reads and social actions operate only on an intercepted fake site', async t => {
  const chromiumBrowser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium', headless: true, args: ['--no-sandbox'] });
  t.after(() => chromiumBrowser.close());
  const page = await chromiumBrowser.newPage();
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: `
    <meta charset="utf-8">
    <input id="contact-search-input">
    <div id="search-list"><div class="conv-item"><span class="name">Bạn giả lập</span></div></div>
    <div id="conversationList">
      <div class="conv-item"><span class="name">Bạn giả lập</span><div class="conv-item-title__more"><span class="fake-badge-wrapper"><span class="fake-badge">2</span></span></div><span class="z-conv-message__preview-message">PRIVATE-PREVIEW</span></div>
      <div class="conv-item"><span class="name">Tin mới</span><div class="z-conv-message --unread"><span class="z-conv-message__preview-message">PRIVATE-ICON-PREVIEW</span></div><div class="conv-action__unread-v2"><i class="z-noti-badge fa-5_Plus_24_Line"></i></div></div>
      <div class="conv-item"><span class="name">Đã đọc</span><span class="avatar-badge">99</span></div>
    </div>
    <div id="header"><span class="title">Chưa chọn</span><button id="ava_chat_box_view">Hồ sơ</button></div>
    <div id="messageViewContainer" style="height:100px;overflow:auto">
      <div class="chat-item"><div class="chat-message" id="msg-1"><div class="text-message__container">PRIVATE-ZALO-BODY. Mai học lúc 7 giờ.</div><span class="card-send-time__sendTime">10:00</span></div></div>
      <div class="chat-item me"><div class="chat-message" id="msg-2"><div class="text-message__container">Tôi sẽ đến.</div></div></div>
    </div>
    <div id="richInput" contenteditable="false" style="min-height:32px"></div>
    <button title="Thêm bạn" id="phone-lookup">Tra số</button>
    <div id="dialogs"></div>
    <script>
      window.invites=0;window.blocks=0;
      document.addEventListener('keydown',event=>{if(event.key==='Escape')document.querySelector('#dialogs').innerHTML='';});
      document.querySelector('.conv-item').onclick=()=>document.querySelector('#header .title').textContent='Bạn giả lập';
      function profile() {
        document.querySelector('#dialogs').innerHTML='<div role="dialog"><span class="profile-name">Bạn giả lập</span><button id="add">'+(window.invites?'Đã gửi lời mời':'Kết bạn')+'</button><button id="block">'+(window.blocks?'Bỏ chặn tin nhắn và cuộc gọi':'Chặn tin nhắn và cuộc gọi')+'</button></div>';
        document.querySelector('#add').onclick=()=>{
          const request=document.createElement('div');request.setAttribute('role','dialog');
          request.innerHTML='<textarea></textarea><button id="confirm-add">Gửi lời mời</button>';document.querySelector('#dialogs').append(request);
          document.querySelector('#confirm-add').onclick=()=>{window.invites++;request.remove();document.querySelector('#add').textContent='Đã gửi lời mời';};
        };
        document.querySelector('#block').onclick=()=>{
          const confirmation=document.createElement('div');confirmation.setAttribute('role','dialog');
          confirmation.innerHTML='<span>Chặn Bạn giả lập?</span><button id="confirm-block">Chặn</button>';document.querySelector('#dialogs').append(confirmation);
          document.querySelector('#confirm-block').onclick=()=>{window.blocks++;confirmation.remove();document.querySelector('#block').textContent='Bỏ chặn tin nhắn và cuộc gọi';};
        };
      }
      document.querySelector('#ava_chat_box_view').onclick=profile;
      document.querySelector('#phone-lookup').onclick=()=>{
        document.querySelector('#dialogs').innerHTML='<div role="dialog"><input type="tel"><button id="phone-search" class="btn-primary">Tìm kiếm</button></div>';
        document.querySelector('#phone-search').onclick=()=>{if(document.querySelector('input[type=tel]').value==='0000000000')document.querySelector('#dialogs').innerHTML='<div role=dialog>Số điện thoại không hợp lệ</div>';else profile();};
      };
    </script>` }));
  await page.goto('https://chat.zalo.me/');
  const controller = new ZaloBrowser({}); controller.page = page;
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'zalo-features-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const jobs = new ZaloJobs(controller, directory); await jobs.start();
  const readId = randomUUID();
  await jobs.submit({ id: readId, action: 'read', recipient: 'Bạn giả lập', limit: 2 }); await jobs.queue;
  const read = jobs.get(readId);
  assert.equal(read.status, 'completed'); assert.equal(read.result.messages.length, 2);
  assert.equal(read.result.messages[1].own, true);
  assert.equal(await page.locator('#richInput').getAttribute('contenteditable'), 'false', 'reading must work with a locked editor');
  assert.doesNotMatch(await fs.readFile(path.join(directory, readId + '.json'), 'utf8'), /PRIVATE-ZALO-BODY|Tôi sẽ đến/);
  const restarted = new ZaloJobs(controller, directory); await restarted.start();
  assert.equal(restarted.get(readId).status, 'expired');
  const unreadId = randomUUID();
  await jobs.submit({ id: unreadId, action: 'unread', recipient: 'inbox', limit: 5 }); await jobs.queue;
  assert.equal(jobs.get(unreadId).result.conversations[0].preview, 'PRIVATE-PREVIEW');
  assert.equal(jobs.get(unreadId).result.conversations.length, 2);
  assert.equal(jobs.get(unreadId).result.conversations[1].unread, 'chưa đọc');
  assert.doesNotMatch(await fs.readFile(path.join(directory, unreadId + '.json'), 'utf8'), /PRIVATE-PREVIEW/);
  assert.equal((await controller.lookupPhone('0000000000')).found, false);
  await page.locator('#phone-lookup').evaluate(button => {
    const original = button.onclick;
    button.onclick = () => {
      original();
      const search = document.querySelector('#phone-search');
      const find = search.onclick;
      search.onclick = () => {
        if (document.querySelector('input[type=tel]').value === '0999999999') document.querySelector('#dialogs').innerHTML = '<div role="dialog">Đang chờ</div>';
        else find();
      };
    };
  });
  await assert.rejects(controller.lookupPhone('0999999999'), /Chưa xác minh được hồ sơ/);
  const lookup = await controller.lookupPhone('0900000000');
  assert.equal(lookup.name, 'Bạn giả lập'); assert.equal(await page.evaluate(() => window.invites), 0);
  const profile = await controller.profileInfo('Bạn giả lập');
  assert.equal(profile.canRequestFriend, true); assert.equal(profile.canBlock, true);
  assert.equal(await page.evaluate(() => window.invites), 0);
  const friendId = randomUUID();
  await jobs.submit({ id: friendId, action: 'friend_request', recipient: 'Bạn giả lập', note: 'Lời mời được cho phép.' }); await jobs.queue;
  assert.equal(jobs.get(friendId).result.status, 'friend_requested');
  await jobs.submit({ id: friendId, action: 'friend_request', recipient: 'Bạn giả lập', note: 'Lời mời được cho phép.' }); await jobs.queue;
  assert.equal(await page.evaluate(() => window.invites), 1);
  const repeated = randomUUID();
  await jobs.submit({ id: repeated, action: 'friend_request', recipient: 'Bạn giả lập' }); await jobs.queue;
  assert.equal(jobs.get(repeated).result.status, 'already_requested');
  assert.equal(await page.evaluate(() => window.invites), 1);
  const blockId = randomUUID();
  await jobs.submit({ id: blockId, action: 'block', recipient: 'Bạn giả lập' }); await jobs.queue;
  assert.equal(jobs.get(blockId).result.status, 'blocked');
  assert.equal(await page.evaluate(() => window.blocks), 1);
  await assert.rejects(controller.profile('Người khác', '0900000000'), /không khớp/);
  assert.equal(await page.evaluate(() => window.invites), 1);
  assert.equal(await page.evaluate(() => window.blocks), 1);
  // Previously persisted request IDs keep their original fingerprints.
  const oldId = randomUUID(), oldInput = { action: 'search', recipient: 'Bạn giả lập' };
  const fingerprint = createHash('sha256').update(JSON.stringify(oldInput)).digest('hex');
  await fs.writeFile(path.join(directory, oldId + '.json'), JSON.stringify({ id: oldId, ...oldInput, fingerprint, status: 'completed' }));
  const legacy = new ZaloJobs(controller, directory); await legacy.start();
  assert.equal((await legacy.submit({ id: oldId, ...oldInput })).status, 'completed');
});
