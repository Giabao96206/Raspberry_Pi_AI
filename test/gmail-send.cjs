const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, after } = require('node:test');

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'whisplay-gmail-send-'));
after(() => fs.rmSync(directory, { recursive: true, force: true }));
const stub = (id, exports) => { require.cache[require.resolve(id)] = { exports }; };
stub('../dist/utils/dir', { memoryDir: directory, chatHistoryDir: directory });
process.env.GMAIL_ENABLED = 'true';
process.env.GMAIL_SEND_ENABLED = 'true';
process.env.WHISPLAY_WEB_ENABLED = 'true';
process.env.WHISPLAY_WEB_HOST = '0.0.0.0';
process.env.WHISPLAY_WEB_PASSWORD = 'test-password-only';
process.env.GMAIL_CLIENT_FILE = path.join(directory, 'client.json');
process.env.GMAIL_TOKEN_FILE = path.join(directory, 'token.json');

const readScope = 'https://www.googleapis.com/auth/gmail.readonly';
const sendScope = 'https://www.googleapis.com/auth/gmail.send';
const both = sendScope + ' ' + readScope;
fs.writeFileSync(process.env.GMAIL_CLIENT_FILE, JSON.stringify({installed: {client_id: 'fake', client_secret: 'fake'}}));
function grant(scope, refresh = 'fake-token') {
  fs.writeFileSync(process.env.GMAIL_TOKEN_FILE, JSON.stringify({refresh_token: refresh, scope}));
}
let refreshedScope = both;
let failSend = false;
const deliveries = [];
let profileHook;
stub('../dist/cloud-api/proxy-fetch', { proxyFetch: async (url, options) => {
  const pathname = new URL(url).pathname;
  if (pathname === '/token') return Response.json({access_token: 'fake-access', scope: refreshedScope, expires_in: 3600});
  if (pathname.endsWith('/profile')) {
    profileHook?.();
    return Response.json({emailAddress: 'owner@example.com'});
  }
  assert.equal(pathname, '/gmail/v1/users/me/messages/send');
  assert.equal(options.method, 'POST');
  deliveries.push(Buffer.from(JSON.parse(options.body).raw, 'base64url').toString());
  if (failSend) throw new Error('Timed out');
  return Response.json({id: 'fake-message'});
} });

const { withMemoryTurn } = require('../dist/config/local-memory');
const { handleGmailSendTurn } = require('../dist/cloud-api/gmail-send');
const draft = { to: 'student+one@example.com', subject: 'Lịch học thứ Tư', body: 'Chào bạn,\nMình gửi lịch học mới.' };
const command = 'Soạn email cho student+one@example.com báo lịch học thay đổi';
const noCompose = () => assert.fail('The model must not run during this turn');
const turn = (text, generate = noCompose, current = () => true) =>
  withMemoryTurn(text, current, () => handleGmailSendTurn(generate));

test('a read-only token or unprotected LAN blocks Gmail sending before composing', async () => {
  grant(readScope);
  assert.match(await turn(command), /chưa có quyền gửi/);
  grant(both);
  process.env.WHISPLAY_WEB_PASSWORD = '';
  try {
    assert.match(await turn(command), /mật khẩu/);
  } finally {
    process.env.WHISPLAY_WEB_PASSWORD = 'test-password-only';
  }
  assert.equal(deliveries.length, 0);
});

test('review, exact confirmation and duplicate protection send the frozen UTF-8 draft once', async () => {
  const proposed = { ...draft };
  const review = await turn(command, async () => proposed);
  assert.match(review, /student\+one@example.com/);
  assert.match(review, /Lịch học thứ Tư/);
  assert.match(review, /Mình gửi lịch học mới/);
  assert.equal(deliveries.length, 0);
  proposed.body = 'Changed after preview';
  assert.match(await turn('Gửi email này.'), /Đã gửi email/);
  assert.match(await turn('Gửi email này.'), /Chưa có bản nháp/);
  assert.equal(deliveries.length, 1);
  const mime = deliveries[0];
  assert.match(mime, /^From: owner@example.com\r\nTo: student\+one@example.com\r\n/);
  assert.equal(Buffer.from(mime.match(/Subject: =\?UTF-8\?B\?([^?]+)/)[1], 'base64').toString(), draft.subject);
  assert.equal(Buffer.from(mime.split('\r\n\r\n')[1], 'base64').toString(), draft.body.replace('\n', '\r\n'));
});

test('clarification, cancellation and ambiguous delivery never send without a new confirmation', async () => {
  assert.match(await turn('Soạn email để báo lịch học mới', async () => ({subject: draft.subject, body: draft.body})), /địa chỉ email/);
  assert.match(await turn('Người nhận là student+one@example.com', async (input, _, context) => {
    assert.match(context.initialRequest, /Soạn email để báo lịch học mới/);
    return {action: 'update', to: draft.to};
  }), /bản nháp/i);
  assert.match(await turn('Hủy bản nháp'), /Đã hủy/);
  assert.match(await turn('Gửi email này'), /Chưa có bản nháp/);
  await turn(command, async () => ({...draft, subject: 'Thử\r\nBcc: hidden@example.com'}));
  assert.match(await turn('Gửi email này'), /Chưa có bản nháp/);
  assert.equal(deliveries.length, 1);
  await turn(command, async () => draft);
  failSend = true;
  try {
    assert.match(await turn('Gửi email này'), /Chưa xác định/);
    assert.match(await turn('Gửi email này'), /Chưa có bản nháp/);
  } finally {
    failSend = false;
  }
  assert.equal(deliveries.length, 2);
});

test('interrupting before the Gmail POST prevents delivery', async () => {
  await turn(command, async () => draft);
  let active = true;
  profileHook = () => { active = false; };
  try {
    assert.match(await turn('Gửi email này', noCompose, () => active), /trước khi gửi/);
  } finally {
    profileHook = undefined;
  }
  assert.equal(deliveries.length, 2);
});

test('a pending Gmail draft cannot consume an explicit Zalo transfer or enable a shorthand email send', async () => {
  await turn(command, async () => draft);
  const before = deliveries.length;
  const request = 'Gửi nhứng thông tin này đén My Document của Zalo';
  assert.equal(await turn(request), undefined);
  assert.equal(await withMemoryTurn(request, () => true, () => handleGmailSendTurn(noCompose, { requestedByModel: true })), undefined);
  assert.match(await turn('Gửi nó đi'), /Gửi email này/);
  assert.equal(deliveries.length, before);
  assert.match(await turn('Đọc lại bản nháp'), /Lịch học thứ Tư/);
  await turn('Hủy bản nháp');
});

test('OpenAI compose runs without tools and does not store mail turns in transcripts', async () => {
  const callInputs = [];
  process.env.OPENAI_USE_STREAM = 'false';
  process.env.USE_CAPTURED_IMAGE_IN_CHAT = 'false';
  process.env.CONTEXT_AUTO_COMPACT_ENABLED = 'false';
  stub('../dist/utils/image', {});
  stub('../dist/config/llm-tools', { llmTools: [], llmFuncMap: {} });
  stub('../dist/cloud-api/openai/openai', {
    openaiLLMModel: 'gpt-5',
    openai: {chat: {completions: {async create(input) {
      callInputs.push(input);
      const payload = input.response_format ? JSON.parse(input.messages.at(-1).content) : undefined;
      if (!payload && input.messages.at(-1).content.startsWith('Chuyển phần giải thích')) {
        assert.ok(input.tools.some(tool => tool.function.name === 'prepareGmailDraft'));
        return {choices: [{message: {content: '', tool_calls: [{
          id: 'prepare-mail', type: 'function',
          function: {name: 'prepareGmailDraft', arguments: '{}'},
        }]}}]};
      }
      let content = 'Itachi chọn ngăn cuộc đảo chính để tránh nội chiến.';
      if (payload) {
        const {request, source, draftContext} = payload;
        let result = source ? {...draft, body: source.answer} : draft;
        if (request.includes('Uyên Thái')) {
          result = {action: 'new', subject: 'Gửi Uyên Thái', body: 'Uyên Thái, mình nhớ bạn.'};
        } else if (draftContext?.initialRequest.includes('Uyên Thái')) {
          if (request === 'Cứ soạn trước nội dung') result = {action: 'update'};
          if (request === 'Nỗi nhớ da diết k thể kể với cô ấy') {
            result = {action: 'update', body: 'Uyên Thái, có một nỗi nhớ da diết mà mình vẫn chưa thể nói thành lời.'};
          }
          if (request === draft.to) result = {action: 'update', to: request};
        }
        content = JSON.stringify(result);
      }
      return {choices: [{message: {content}}]};
    }}}},
  });
  const { chatWithLLMStream } = require('../dist/cloud-api/openai/openai-llm').default;
  const chat = async text => {
    const chunks = [];
    await withMemoryTurn(text, () => true, () =>
      chatWithLLMStream([{role: 'user', content: text}], chunk => chunks.push(chunk), () => {}));
    return chunks.join('');
  };
  assert.match(await chat(command), /bản nháp/i);
  assert.equal(callInputs[0].tools, undefined);
  assert.equal(JSON.parse(callInputs[0].messages.at(-1).content).source, undefined);
  assert.match(await chat('Gửi email này'), /Đã gửi email/);
  assert.equal(callInputs.length, 1);
  const earlierQuestion = 'Giải thích cho tôi vì sao Itachi lại diệt tộc';
  const earlierAnswer = await chat(earlierQuestion);
  assert.doesNotMatch(JSON.stringify(callInputs[1].messages), /student\+one@example.com|Gửi email này/);
  const sendEarlierAnswer = 'Gửi thông tin này đến email student+one@example.com';
  const before = deliveries.length;
  assert.match(await chat(sendEarlierAnswer), /bản nháp.*Itachi/sui);
  assert.deepEqual(JSON.parse(callInputs[2].messages.at(-1).content), {
    request: sendEarlierAnswer, source: {question: earlierQuestion, answer: earlierAnswer},
  });
  assert.equal(deliveries.length, before);
  assert.match(await chat('Gửi email đó đi'), /Đã gửi email/);
  assert.equal(deliveries.length, before + 1);
  const initialRequest = 'Soạn cho tôi một gmail nói về nỗi nhớ với cô ấy, Uyên Thái';
  assert.match(await chat(initialRequest), /Uyên Thái, mình nhớ bạn/);
  assert.match(await chat('Cứ soạn trước nội dung'), /Uyên Thái, mình nhớ bạn/);
  assert.match(await chat('Nỗi nhớ da diết k thể kể với cô ấy'), /nỗi nhớ da diết/);
  const intent = JSON.parse(callInputs.at(-1).messages.at(-1).content);
  assert.equal(intent.draftContext.initialRequest, initialRequest);
  assert.equal(intent.draftContext.recentTurns.at(-1).request, 'Cứ soạn trước nội dung');
  assert.match(await chat('Gửi email này'), /giữ nội dung.*địa chỉ email/);
  const inferenceCount = callInputs.length;
  assert.match(await chat(`Gửi đến eamail ${draft.to}`), /đang chờ gửi.*nỗi nhớ da diết/su);
  assert.match(await chat(`Gửi đến email ${draft.to} cho tôi`), /đang chờ gửi.*nỗi nhớ da diết/su);
  assert.equal(callInputs.length, inferenceCount);
  assert.equal(deliveries.length, before + 1);
  assert.match(await chat('Gửi đi'), /Đã gửi email/);
  assert.equal(deliveries.length, before + 2);
  await chat(earlierQuestion);
  assert.match(await chat('Chuyển phần giải thích vào hộp thư của bạn tôi'), /bản nháp.*Itachi/sui);
  assert.equal(callInputs.at(-1).tools, undefined);
  assert.equal(deliveries.length, before + 2);
  assert.match(await chat('Hủy bản nháp'), /Đã hủy/);
  const log = fs.readdirSync(directory).find(filename => filename.startsWith('openai_chat_history_'));
  assert.doesNotMatch(fs.readFileSync(path.join(directory, log), 'utf8'), /student\+one@example.com|Gửi email này/);
});

test('a recipient-first request keeps the exact address for the next drafting turn', async () => {
  assert.match(await turn(`Gửi đến email ${draft.to} cho tôi`), /đã ghi địa chỉ/);
  const response = await turn('Chỉ vài dòng báo lịch học', async (_, source, context) => {
    assert.equal(context.draft.to, draft.to);
    return {action: 'update', subject: draft.subject, body: draft.body};
  });
  assert.match(response, /Người nhận: student\+one@example.com/);
  assert.match(await turn('Hủy bản nháp'), /Đã hủy/);
});

test('natural drafting requests and short voice confirmation use the real Gmail draft', async () => {
  const before = deliveries.length;
  const request = 'Robot ơi, soạn giúp tôi 1 email cho student+one@example.com báo lịch học mới';
  assert.match(await turn(request, async () => draft), /Bản nháp Gmail đang chờ gửi/);
  await turn('Ừ rồi');
  assert.match(await turn('Gửi nó đi.'), /Đã gửi email/);
  assert.equal(deliveries.length, before + 1);
});

test('a request to send the previous answer asks for content if no answer is available', async () => {
  const before = deliveries.length;
  assert.match(await turn('Gửi thông tin này đến email student+one@example.com'), /chưa thấy nội dung/);
  assert.equal(deliveries.length, before);
});

test('unrelated speech keeps a draft but requires an explicit email confirmation', async () => {
  const before = deliveries.length;
  await turn('Tạo bản nháp Gmail báo lịch học', async () => draft);
  assert.equal(await turn('Hôm nay thứ mấy?', async () => ({action: 'unrelated'})), undefined);
  assert.match(await turn('Gửi đi'), /Gửi email này/);
  assert.equal(deliveries.length, before);
  assert.match(await turn('Gửi email đó đi'), /Đã gửi email/);
  assert.equal(deliveries.length, before + 1);
});

test('a confirmation with đó and trailing ellipsis sends once and does not start a new draft', async () => {
  const before = deliveries.length;
  await turn(command, async () => draft);
  assert.match(await turn('Gửi email đó đi?', noCompose), /vẫn đang chờ/);
  assert.equal(deliveries.length, before);
  assert.match(await turn('Gửi email đó đi…'), /Đã gửi email/);
  assert.match(await turn('Gửi email đó đi'), /Chưa có bản nháp/);
  assert.equal(deliveries.length, before + 1);
});

test('review can recover short confirmation and the expiry still prevents old mail from being sent', async () => {
  const before = deliveries.length;
  await turn(command, async () => draft);
  await turn('Nói chuyện khác đi', async () => ({action: 'unrelated'}));
  assert.match(await turn('Đọc lại bản nháp'), /student\+one@example.com/);
  assert.match(await turn('Gửi'), /Đã gửi email/);
  await turn(command, async () => draft);
  const realNow = Date.now;
  const future = realNow() + 5 * 60_000 + 1000;
  try {
    Date.now = () => future;
    assert.match(await turn('Gửi email này'), /Chưa có bản nháp/);
  } finally {
    Date.now = realNow;
  }
  assert.equal(deliveries.length, before + 1);
});

test('mailbox reads bypass even an active draft and a model request cannot turn them into composition',async()=>{
 await turn('Hủy bản nháp');
 const request='kiểm tra gmail của tôi xem có tin nào mới từ openAI về cụ 2500 credits không';
 const before=deliveries.length;
 assert.equal(await turn(request,noCompose),undefined);
 await turn(command,async()=>({...draft}));
 assert.equal(await turn(request,noCompose),undefined);
 const routed=await withMemoryTurn(request,()=>true,()=>handleGmailSendTurn(noCompose,{requestedByModel:true}));
 assert.equal(routed,undefined);assert.equal(deliveries.length,before);
 // A stale shorthand cannot send the previous draft after switching to reading.
 assert.match(await turn('Gửi nó đi'),/Gửi email này/);assert.equal(deliveries.length,before);
 await turn('Hủy bản nháp');
});
