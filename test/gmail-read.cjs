const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { once } = require('node:events');
const { test, after } = require('node:test');
const Koa = require('koa');
const { WebSocket, WebSocketServer } = require('ws');

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'whisplay-gmail-'));
after(() => fs.rmSync(directory, { recursive: true, force: true }));
const stub = (module, exports) => { require.cache[require.resolve(module)] = { exports }; };
stub('../dist/utils/dir', { memoryDir: directory, chatHistoryDir: directory });
process.env.LLM_SERVER = 'openai';
process.env.GMAIL_ENABLED = 'true';
process.env.GMAIL_CLIENT_FILE = path.join(directory, 'client.json');
process.env.GMAIL_TOKEN_FILE = path.join(directory, 'token.json');
process.env.OPENAI_USE_STREAM = 'false';
process.env.USE_CAPTURED_IMAGE_IN_CHAT = 'false';
process.env.CONTEXT_AUTO_COMPACT_ENABLED = 'false';
const scope = 'https://www.googleapis.com/auth/gmail.readonly';
const marker = 'MAIL-PAYLOAD-MARKER';
const apiRequests = [];
const data = text => Buffer.from(text).toString('base64url');
const headers = [
  {name: 'From', value: 'Teacher <teacher@example.com>'},
  {name: 'SUBJECT', value: 'Lịch học'},
];
stub('../dist/cloud-api/proxy-fetch', { proxyFetch: async (url, options) => {
  apiRequests.push({url: new URL(url), options});
  if (String(url) === 'https://oauth2.googleapis.com/token') {
    return Response.json({access_token: 'access', expires_in: 3600, scope});
  }
  if (!new URL(url).pathname.endsWith('/abc')) return Response.json({messages: [{id: 'abc'}]});
  return Response.json({id: 'abc', snippet: 'Tóm tắt', payload: {
    headers, parts: [
      {mimeType: 'text/html', body: {data: data('<script>BAD</script><p>HTML fall-back</p>')}},
      {mimeType: 'text/plain', body: {data: data(`Giờ học: 07:00. ${marker}.`)}},
      {mimeType: 'text/plain', filename: 'attachment.txt', body: {data: data('ATTACHMENT-MARKER')}},
    ],
  }});
} });
const { addGmailTool } = require('../dist/cloud-api/gmail-read');
const { withMemoryTurn } = require('../dist/config/local-memory');
const tools = [];
addGmailTool(tools);
const gmail = tools[0];
const run = (text, callback) => withMemoryTurn(text, () => true, callback);

test('Gmail checks current intent and web privacy, then calls only read endpoints', async () => {
  assert.match(await run('Đọc mail mới giúp mình', () => gmail.func({})), /chưa được kết nối/);
  fs.writeFileSync(process.env.GMAIL_CLIENT_FILE, JSON.stringify({installed: {client_id: 'test-client', client_secret: 'test-secret'}}));
  fs.writeFileSync(process.env.GMAIL_TOKEN_FILE, JSON.stringify({refresh_token: 'refresh', scope}));
  process.env.WHISPLAY_WEB_ENABLED = '1';
  process.env.WHISPLAY_WEB_HOST = '0.0.0.0';
  process.env.WHISPLAY_WEB_PASSWORD = '';
  assert.match(await run('Đọc mail mới giúp mình', () => gmail.func({})), /mật khẩu/);
  assert.match(await run('Chào Robot', () => gmail.func({})), /yêu cầu rõ/);
  assert.equal(apiRequests.length, 0);
  process.env.WHISPLAY_WEB_PASSWORD = 'test-web-password';
  const result = await run('Đọc mail chưa đọc', () => gmail.func({query: 'is:unread'}));
  assert.match(result, /^\[success\]/);
  const records = JSON.parse(result.slice('[success]'.length));
  assert.match(records[0].text, new RegExp(marker));
  assert.doesNotMatch(records[0].text, /ATTACHMENT|fall-back/);
  assert.equal(records[0].subject, 'Lịch học');
  assert.equal(apiRequests[0].options.body.get('grant_type'), 'refresh_token');
  assert.equal(apiRequests[1].url.searchParams.get('q'), 'is:unread');
  assert.match(apiRequests[1].options.headers.Authorization, /^Bearer /);
  assert.equal(apiRequests[2].url.searchParams.get('format'), 'full');
  assert.ok(apiRequests.slice(1).every(item => !item.options.method));
  const listing = await run('Xem có mail nào', () => gmail.func({includeBody: false}));
  assert.doesNotMatch(listing, new RegExp(marker));
  assert.equal(apiRequests[4].url.searchParams.get('format'), 'metadata');
});

test('OpenAI summarizes email without tools and strips the turn from persistent and later context', async () => {
  const requests = [];
  let unrelatedToolCalls = 0;
  stub('../dist/utils/image', { hasPendingCapturedImgForChat: () => false });
  stub('../dist/config/llm-tools', {
    llmTools: [gmail, {type: "function", function: {name: "createReminder", parameters: {}}}],
    llmFuncMap: { readGmail: gmail.func, createReminder: async () => { unrelatedToolCalls++; } },
  });
  stub('../dist/cloud-api/openai/openai', {
    openaiLLMModel: 'gpt-5',
    openai: {chat: {completions: {async create(input) {
      requests.push(input);
      if (requests.length !== 1) return {choices: [{message: {content: 'SUMMARY-MARKER'}}]};
      return {choices: [{message: {tool_calls: [
        {index: 0, id: '1', type: 'function', function: {name: 'readGmail', arguments: '{}'}},
        {index: 1, id: '2', type: 'function', function: {name: 'createReminder', arguments: '{}'}},
      ]}}]};
    }}}},
  });
  const { chatWithLLMStream } = require('../dist/cloud-api/openai/openai-llm').default;
  const reply = [];
  const text = 'Đọc mail mới giúp mình';
  await run(text, () => chatWithLLMStream([{role: 'user', content: text}], chunk => reply.push(chunk), () => {}));
  assert.match(reply.join(''), /SUMMARY-MARKER/);
  assert.equal(unrelatedToolCalls, 0);
  assert.deepEqual(requests[0].tools.map(t=>t.function.name), ['readGmail']);
  assert.deepEqual(requests[0].tool_choice, {type:'function',function:{name:'readGmail'}});
  assert.equal(requests[1].tools, undefined);
  assert.match(JSON.stringify(requests[1].messages), new RegExp(marker));
  await chatWithLLMStream([{role: 'user', content: 'Chào Robot'}], () => {}, () => {});
  assert.doesNotMatch(JSON.stringify(requests[2].messages), /MAIL-PAYLOAD-MARKER|SUMMARY-MARKER|Đọc mail mới/);
  const logfile = fs.readdirSync(directory).find(file => file.startsWith('openai_chat_history_'));
  assert.doesNotMatch(fs.readFileSync(path.join(directory, logfile), 'utf8'), /MAIL-PAYLOAD-MARKER|Đọc mail mới/);
});

test('HTTP login protects the WebSocket carrying the chat and speech', async t => {
  const { createWebAuth } = require('../dist/device/web-auth');
  const auth = createWebAuth('test-password');
  const app = new Koa();
  app.use(auth.middleware);
  app.use(ctx => { ctx.body = 'private'; });
  const server = http.createServer(app.callback());
  const sockets = new WebSocketServer({server, path: '/ws', verifyClient: ({req}) => auth.canUpgrade(req)});
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  t.after(() => { sockets.close(); server.close(); });
  const host = `127.0.0.1:${server.address().port}`;
  const address = `http://${host}`;
  assert.equal((await fetch(address)).status, 401);
  const login = await fetch(address, {headers: {Authorization: 'Basic ' + data('whisplay:test-password')}});
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  assert.equal((await fetch(address, {headers: {Cookie: cookie}})).status, 200);
  const refused = new WebSocket(`ws://${host}/ws`, {headers: {Cookie: cookie, Origin: 'https://unrelated.example'}});
  await new Promise(resolve => refused.once('error', resolve));
  const allowed = new WebSocket(`ws://${host}/ws`, {headers: {Cookie: cookie, Origin: address}});
  t.after(() => allowed.terminate());
  await once(allowed, 'open');
});


test('sender lookup requests only From metadata, without subject, snippet or mail body fields',async()=>{
 const {readGmailSender}=require('../dist/cloud-api/gmail-read');
 const before=apiRequests.length;
 assert.equal(await readGmailSender('abc',AbortSignal.timeout(1000)),'Teacher');
 const call=apiRequests[before];assert.equal(call.url.searchParams.get('format'),'metadata');
 assert.deepEqual(call.url.searchParams.getAll('metadataHeaders'),['From']);
 assert.equal(call.url.searchParams.get('fields'),'payload(headers)');
});

test('sender labels handle service names, addresses and Vietnamese MIME headers',()=>{
 const {formatMailSender}=require('../dist/utils/mail-sender');
 for(const [from,label]of [
  ['Facebook <notification@facebookmail.com>','Facebook'],
  ['"OpenAI" <noreply@email.openai.com>','OpenAI'],
  ['person@gmail.com','person@gmail.com'],
  ['<person@gmail.com>','person@gmail.com'],
  ['=?UTF-8?B?'+Buffer.from('Nguyễn Văn An').toString('base64')+'?= <an@gmail.com>','Nguyễn Văn An'],
  ['=?UTF-8?Q?Nguy=E1=BB=85n_V=C4=83n_An?= <an@gmail.com>','Nguyễn Văn An'],
  ['=?unknown?B?AA==?= <fallback@gmail.com>','fallback@gmail.com'],
  ['',''],
 ])assert.equal(formatMailSender(from),label);
});
