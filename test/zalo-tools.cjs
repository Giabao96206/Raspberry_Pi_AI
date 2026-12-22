const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
process.env.ZALO_ENABLED = 'true';
process.env.LLM_SERVER = 'openai';
process.env.ZALO_AGENT_URL = 'http://100.81.9.49:8766';
process.env.ZALO_AGENT_TOKEN = 'mock-token-'.repeat(4);
let posts = [], fail = false, current = true, jobStatus = 'sent', jobResult, failedJobId, failNextPost = false;
const originalLoad = Module._load;
Module._load = function(id, parent, main) {
  if (parent?.filename.endsWith('/config/zalo-tools.js')) {
    if (id === '../cloud-api/proxy-fetch') return { proxyFetch: async (url, options) => {
      const body = options.body && JSON.parse(options.body);
      if (body) posts.push(body);
      if (body && failNextPost) { failNextPost = false; throw new Error('Lost new send response'); }
      if (fail) throw new Error('Network interrupted');
      const id = body?.id || String(url).split('/').pop();
      return Response.json({ id, action: body?.action || posts.find(post => post.id === id)?.action, status: !body && id === failedJobId ? 'failed' : jobStatus, result: jobResult });
    } };
    if (id === '../device/web-auth') return { webDisplayIsPrivate: () => true };
    if (id === './local-memory') return { activePersonalUserText: () => current ? 'Nhắn Zalo theo yêu cầu' : '' };
  }
  return originalLoad.call(this, id, parent, main);
};
const { addZaloTools, withZaloTurn, rememberZaloConversationAnswer, getZaloConversationContext, resetZaloConversation } = require('../dist/config/zalo-tools');
Module._load = originalLoad;
beforeEach(() => { resetZaloConversation(); jobResult = undefined; failedJobId = undefined; failNextPost = false; });
const tools = []; addZaloTools(tools);
const send = tools.find(tool => tool.function.name === 'sendZaloMessage').func;
const search = tools.find(tool => tool.function.name === 'searchZaloContacts').func;
const prepare = tools.find(tool => tool.function.name === 'prepareZaloMessage').func;
test('stale and out-of-turn callbacks cannot send, and duplicate tool calls share the persisted job ID', async () => {
  assert.match(await send({ recipient: 'Fake', message: 'Test' }), /^\[error\]/);
  assert.equal(posts.length, 0);
  await withZaloTurn(() => current, async () => {
    current = false;
    assert.match(await send({ recipient: 'Fake', message: 'Test' }), /^\[error\]/);
    current = true;
    const first = await send({ recipient: 'Fake', message: 'Test' });
    const second = await send({ recipient: 'Fake', message: 'Test' });
    assert.equal(first, second); assert.equal(posts.length, 1);
  });
});
test('a lost POST response remains uncertain and a repeat only queries the same job', async () => {
  posts = []; fail = true;
  await withZaloTurn(() => true, async () => {
    const first = await send({ recipient: 'Fake', message: 'Test' });
    assert.match(first, /uncertain/);
    assert.match(first, /^\[error\]/);
    const id = JSON.parse(first.slice('[error]'.length)).id;
    fail = false;
    const second = await send({ recipient: 'Fake', message: 'Test' });
    assert.match(second, new RegExp(id)); assert.equal(posts.length, 1);
  });
});
test('a disconnected search reports an error without claiming a send is uncertain', async () => {
  fail = true;
  await withZaloTurn(() => true, async () => {
    const reply = await search({ query: 'Fake' });
    assert.match(reply, /^\[error\]/);
    const result = JSON.parse(reply.slice('[error]'.length));
    assert.equal(result.status, 'unavailable');
    assert.equal(result.action, 'search');
    assert.doesNotMatch(reply, /uncertain/);
  });
  fail = false;
});
test('a job-level failure is returned as a tool error', async () => {
  jobStatus = 'failed';
  await withZaloTurn(() => true, async () => {
    assert.match(await send({ recipient: 'Fake', message: 'Test' }), /^\[error\]/);
  });
  jobStatus = 'sent';
});

test('a fresh owner request retries a known pre-send failure once while same-turn duplicates reuse its ID', async () => {
  posts = []; jobStatus = 'failed';
  await withZaloTurn(() => current, async () => {
    const result = await send({ recipient: 'Fake', message: 'New explicit send' });
    failedJobId = JSON.parse(result.slice('[error]'.length)).id;
    await send({ recipient: 'Fake', message: 'New explicit send' });
    assert.equal(posts.length, 1);
  });
  jobStatus = 'sent';
  await withZaloTurn(() => current, async () => {
    const first = await send({ recipient: 'Fake', message: 'New explicit send' });
    const second = await send({ recipient: 'Fake', message: 'New explicit send' });
    assert.equal(first, second);
    assert.equal(posts.length, 2);
    assert.notEqual(posts[1].id, failedJobId);
  });
});

test('a lost response on a fresh send after failure reports the new job ID and never posts twice', async () => {
  posts = []; jobStatus = 'failed';
  await withZaloTurn(() => current, async () => {
    const result = await send({ recipient: 'Fake', message: 'Retry only after owner request' });
    failedJobId = JSON.parse(result.slice('[error]'.length)).id;
  });
  jobStatus = 'sent'; failNextPost = true;
  await withZaloTurn(() => current, async () => {
    const result = await send({ recipient: 'Fake', message: 'Retry only after owner request' });
    const uncertain = JSON.parse(result.slice('[error]'.length));
    assert.equal(uncertain.status, 'uncertain');
    assert.equal(uncertain.id, posts[1].id);
    assert.notEqual(uncertain.id, failedJobId);
    await send({ recipient: 'Fake', message: 'Retry only after owner request' });
    assert.equal(posts.length, 2);
  });
});
test('invalid read limits and phone numbers are rejected before dispatching a job', async () => {
  const before = posts.length;
  await withZaloTurn(() => true, async () => {
    const read = tools.find(tool => tool.function.name === 'readZaloConversation').func;
    const lookup = tools.find(tool => tool.function.name === 'findZaloUserByPhone').func;
    assert.match(await read({ recipient: 'Fake', limit: 1000 }), /^\[error\]/);
    assert.match(await lookup({ phone: 'someone' }), /^\[error\]/);
  });
  assert.equal(posts.length, before);
});
test('a follow-up read reuses only the recent conversation name and expires after five minutes', async () => {
  const read = tools.find(tool => tool.function.name === 'readZaloConversation').func;
  jobStatus = 'completed';
  await withZaloTurn(() => true, () => read({ recipient: 'Fake conversation' }));
  const before = posts.length;
  await withZaloTurn(() => true, () => read({}));
  assert.equal(posts[before].recipient, 'Fake conversation');
  const now = Date.now;
  Date.now = () => now() + 301000;
  try {
    const count = posts.length;
    await withZaloTurn(() => true, async () => assert.match(await read({}), /^\[error\]/));
    assert.equal(posts.length, count);
  } finally { Date.now = now; jobStatus = 'sent'; }
});

test('a selected conversation source is preserved across recipient changes, failed searches and uncertain sends', async () => {
  posts = [];
  const answer = 'Một nội dung bất kỳ.\nKhông có từ khóa chủ đề cố định.';
  let draftId;
  await withZaloTurn(() => current, async () => {
    rememberZaloConversationAnswer(answer);
  });
  await withZaloTurn(() => current, async () => {
    const sourceId = getZaloConversationContext().sources[0].id;
    const result = await prepare({ recipient: 'Tên không tồn tại', source_id: sourceId });
    draftId = JSON.parse(result.slice('[success]'.length)).draft_id;
    assert.equal(posts.length, 0, 'Preparing must never contact the PC');
    fail = true;
    await search({ query: 'Tên không tồn tại' });
    fail = false;
    rememberZaloConversationAnswer('Không tìm thấy người nhận.');
    assert.equal(getZaloConversationContext().sources.length, 1, 'Tool status cannot become source content');
  });
  await withZaloTurn(() => current, async () => {
    fail = true;
    assert.match(await send({ recipient: 'My Document', draft_id: draftId }), /uncertain/);
    fail = false;
  });
  const attempts = posts.length;
  await withZaloTurn(() => current, async () => {
    const value = getZaloConversationContext().draft;
    assert.equal(value.id, draftId);
    assert.equal(value.message, answer);
    assert.equal(value.recipient, 'My Documents');
    await send({ recipient: 'My Documents', draft_id: draftId });
    assert.equal(posts.length, attempts, 'A new turn only checks the existing uncertain send');
    assert.equal(posts.at(-1).message, answer);
    assert.equal(posts.at(-1).recipient, 'My Documents');
    await search({ query: 'My Document Team' });
    assert.equal(posts.at(-1).recipient, 'My Document Team');
  });
});

test('source selection rejects missing, mixed, oversized, expired and stale content before dispatch', async () => {
  const before = posts.length;
  let sourceId;
  await withZaloTurn(() => current, async () => {
    rememberZaloConversationAnswer('x'.repeat(2001));
    sourceId = getZaloConversationContext().sources[0].id;
  });
  await withZaloTurn(() => current, async () => {
    assert.match(await send({ recipient: 'My Documents', use_previous_answer: true }), /Không tự lấy câu trả lời gần nhất/);
    assert.match(await send({ recipient: 'My Documents', source_id: 'invented' }), /Không có nội dung/);
    assert.match(await send({ recipient: 'My Documents', source_id: sourceId, message: 'Khác' }), /Chọn đúng một nội dung/);
    current = false;
    assert.match(await send({ recipient: 'My Documents', source_id: sourceId }), /^\[error\]/);
    current = true;
    assert.match(await send({ recipient: 'My Documents', source_id: sourceId }), /chưa cắt nội dung/);
    const now = Date.now;
    Date.now = () => now() + 31 * 60000;
    try { assert.match(await send({ recipient: 'My Documents', source_id: sourceId }), /Không có nội dung/); }
    finally { Date.now = now; }
  });
  assert.equal(posts.length, before);
});

test('multiple matches wait for the owner and a later selection opens its exact full name', async () => {
  const before = posts.length;
  jobStatus = 'needs_selection';
  jobResult = { status: 'needs_selection', candidates: [{ name: 'Robotics' }, { name: 'Robotics 2026' }] };
  await withZaloTurn(() => current, async () => {
    assert.match(await search({ query: 'robotics', open: true }), /needs_selection/);
    assert.deepEqual(getZaloConversationContext().selection.candidates.map(row => row.name), ['Robotics', 'Robotics 2026']);
    assert.match(await search({ query: 'Robotics', open: true }), /đợi câu trả lời/);
    assert.match(await send({ recipient: 'Robotics', message: 'Do not send' }), /đợi câu trả lời/);
    assert.equal(posts.length, before + 1);
  });
  jobStatus = 'completed'; jobResult = { status: 'opened', recipient: 'Robotics' };
  await withZaloTurn(() => current, async () => {
    await search({ query: 'Robotics', open: true });
    assert.equal(posts.at(-1).exact, true);
    assert.equal(getZaloConversationContext().selection, undefined);
    assert.equal(getZaloConversationContext().lastOperation.recipient, 'Robotics');
  });
  jobStatus = 'sent';
});
