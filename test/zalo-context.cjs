const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Optional semantic evaluation against the configured model. All Zalo tools
// still use the fake RPC below. Never connects to the PC or sends real messages.
const live = process.env.ZALO_CONTEXT_LIVE_MODEL === '1';
const realClient = live ? require('../dist/cloud-api/openai/openai') : undefined;
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'zalo-context-'));
after(() => fs.rmSync(directory, { recursive: true, force: true }));
const stub = (id, exports) => { require.cache[require.resolve(id)] = { exports }; };
Object.assign(process.env, {
  OPENAI_USE_STREAM: process.env.ZALO_CONTEXT_STREAM === '1' ? 'true' : 'false', USE_CAPTURED_IMAGE_IN_CHAT: 'false',
  CONTEXT_AUTO_COMPACT_ENABLED: 'false', ZALO_ENABLED: 'true', LLM_SERVER: 'openai',
  GMAIL_ENABLED: 'true', GMAIL_SEND_ENABLED: 'true',
  ZALO_AGENT_URL: 'http://zalo.invalid:8766', ZALO_AGENT_TOKEN: 'mock-token-'.repeat(4),
});
stub('../dist/utils/dir', { memoryDir: directory, chatHistoryDir: directory });
stub('../dist/utils/image', { hasPendingCapturedImgForChat: () => false });
stub('../dist/config/llm-config', { systemPrompt: 'Bạn là Robot. Trả lời bằng tiếng Việt. Chỉ nói đã làm khi kết quả công cụ xác nhận.', shouldResetChatHistory: () => false, updateLastMessageTime() {} });
stub('../dist/device/web-auth', { webDisplayIsPrivate: () => true });
stub('../dist/cloud-api/gmail-read', {
  gmailToolName: 'readGmail', checkGmailSendAccess() {},
  GmailError: class GmailError extends Error {},
});
const jobs = [], lookups = [];
let partialLookup;
const missing = 'Liên Hệ Giả Lập Không Tồn Tại';
stub('../dist/cloud-api/proxy-fetch', { proxyFetch: async (url, options) => {
  assert.equal(new URL(url).hostname, 'zalo.invalid', 'Only the fake Zalo service is allowed');
  if (options.method === 'GET') {
    const id = new URL(url).pathname.split('/').at(-1);
    const job = jobs.find(value => value.id === id);
    assert(job, 'Only an actually attempted job can be checked');
    lookups.push(id);
    return Response.json({ id, action: job.action, status: 'uncertain', error: 'Chưa xác minh được tin gửi, không tự gửi lại.' });
  }
  assert.equal(options.method, 'POST');
  const body = JSON.parse(options.body); jobs.push(body);
  if (['search', 'open'].includes(body.action)) {
    if (body.recipient === missing) return Response.json({ id: body.id, action: body.action, status: 'failed', error: 'Không tìm thấy cuộc trò chuyện đúng tên.' });
    if (partialLookup && body.recipient.toLowerCase() === 'robotics') {
      const candidates = [{ name: 'VKU_(5) AI and Robotics' }, ...(partialLookup === 'multiple' ? [{ name: 'Robotics 2026' }] : [])];
      return Response.json({ id: body.id, action: body.action, status: body.action === 'open' && candidates.length > 1 ? 'needs_selection' : 'completed',
        result: body.action === 'open' && candidates.length === 1 ? { status: 'opened', recipient: candidates[0].name } : { status: 'needs_selection', candidates } });
    }
    return Response.json({ id: body.id, action: body.action, status: 'completed', result: body.action === 'open' ? { status: 'opened', recipient: body.recipient } : { candidates: [{ name: body.recipient }] } });
  }
  assert.equal(body.action, 'send');
  return Response.json({ id: body.id, action: 'send', status: 'uncertain', error: 'Chưa xác minh được tin gửi, không tự gửi lại.' });
} });
const { addZaloTools, withZaloTurn, getZaloConversationContext } = require('../dist/config/zalo-tools');
const tools = []; addZaloTools(tools);
tools.push({ type: 'function', function: { name: 'readGmail', parameters: {} }, func: () => assert.fail('Must not read Gmail') });
stub('../dist/config/llm-tools', { llmTools: tools, llmFuncMap: Object.fromEntries(tools.map(tool => [tool.function.name, tool.func])) });

let plan = [], requests = 0;
const reply = content => ({ choices: [{ message: { content } }] });
const call = (name, args) => () => ({ choices: [{ message: { tool_calls: [{
  id: `call-${requests}`, type: 'function', function: { name, arguments: JSON.stringify(typeof args === 'function' ? args() : args) },
}] } }] });
function plannedCompletion(input) {
  const step = plan.shift();
  assert(step, 'No unexpected completion or tool loop');
  return typeof step === 'function' ? step(input) : reply(step);
}
stub('../dist/cloud-api/openai/openai', {
  openaiLLMModel: realClient?.openaiLLMModel || 'gpt-5', openai: { responses: { create: async input => {
    assert(++requests <= 40, 'Bound model/tool requests during the evaluation');
    assert.equal(input.store, false);
    if (live) return realClient.openai.responses.create(input);
    const completion = plannedCompletion(input).choices[0].message;
    return { status: 'completed', output: [
      ...(completion.content ? [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: completion.content }] }] : []),
      ...(completion.tool_calls || []).map(call => ({ type: 'function_call', id: `fc_${call.id}`, call_id: call.id, name: call.function.name, arguments: call.function.arguments })),
    ] };
  } }, chat: { completions: { create: async input => {
    assert(++requests <= 40, 'Bound model/tool requests during the evaluation');
    assert.equal(input.response_format, undefined, 'A stale Gmail draft must not consume a Zalo follow-up');
    if (live) {
      assert(realClient.openai, 'Configure the model API before running live evaluation');
      return realClient.openai.chat.completions.create(input);
    }
    return plannedCompletion(input);
  } } } },
});

test('partial-name group lookup opens a unique result and asks the owner before opening an ordinal choice', async () => {
  const start = jobs.length;
  partialLookup = 'unique';
  await chat('Mở nhóm robotics trên Zalo.', [
    call('searchZaloContacts', { query: 'robotics', open: true }),
    'Đã mở nhóm VKU_(5) AI and Robotics.',
  ]);
  assert.equal(context().lastOperation.recipient, 'VKU_(5) AI and Robotics');
  partialLookup = 'multiple';
  await chat('Tìm rồi mở nhóm robotics trên Zalo.', [
    call('searchZaloContacts', { query: 'robotics', open: true }),
    'Có hai nhóm: VKU_(5) AI and Robotics và Robotics 2026. Bạn muốn mở nhóm nào?',
  ]);
  assert.equal(context().selection.candidates.length, 2);
  const beforeChoice = jobs.length;
  await chat('Nhóm thứ hai nhé.', [
    call('searchZaloContacts', { query: 'Robotics 2026', open: true }),
    'Đã mở Robotics 2026.',
  ]);
  assert.equal(jobs[beforeChoice].recipient, 'Robotics 2026');
  assert.equal(jobs[beforeChoice].exact, true);
  assert.equal(context().lastOperation.recipient, 'Robotics 2026');
  assert.equal(context().selection, undefined);
  assert(!jobs.slice(start).some(job => job.action === 'send'), 'Opening or choosing a group never authorizes sending');
});
const { withMemoryTurn } = require('../dist/config/local-memory');
const { handleGmailSendTurn } = require('../dist/cloud-api/gmail-send');
const { chatWithLLMStream } = require('../dist/cloud-api/openai/openai-llm').default;
const chat = async (text, steps) => {
  plan = steps;
  const chunks = [];
  await withMemoryTurn(text, () => true, () => withZaloTurn(() => true, () => chatWithLLMStream(
    [{ role: 'user', content: text }], chunk => chunks.push(chunk), () => {},
  )));
  if (!live) assert.equal(plan.length, 0);
  if (live) console.log(JSON.stringify({ request: text, reply: chunks.join('') }));
  return chunks.join('');
};
const context = () => withMemoryTurn('Kiểm tra nội bộ', () => true, () => withZaloTurn(() => true, getZaloConversationContext));

test('semantic topic selection survives a missing contact, recipient-only change, uncertain send and an intervening different topic', async () => {
  const answer = await chat('Vì sao Obito hắc hóa? Giải thích trong khoảng 100 từ.', [
    'Obito tuyệt vọng khi Rin chết, bị Madara thao túng và mất niềm tin vào thực tại. Nỗi đau cùng sự thao túng khiến cậu theo kế hoạch Nguyệt Nhãn.',
  ]);
  assert(answer.length > 20);
  const sourceId = context().sources[0].id;
  // An unrelated Gmail draft is a fixture only; no mail API exists here.
  await withMemoryTurn('Soạn email báo lịch học', () => true, () => handleGmailSendTurn(async () => ({
    subject: 'Bản nháp Gmail cũ', body: 'Lịch học ngày mai.',
  })));
  await chat(`Tìm ${missing} trên Zalo.`, [
    call('searchZaloContacts', { query: missing }),
    'Không tìm thấy cuộc trò chuyện.',
  ]);
  assert.equal(jobs.filter(job => job.action === 'send').length, 0);
  assert.equal(context().sources.length, 1, 'The failed-search notice must not replace the original content');
  await chat('Gửi lại vào documents', [
    call('prepareZaloMessage', { source_id: sourceId, recipient: 'My Documents' }),
    call('searchZaloContacts', { query: 'My Documents' }),
    call('sendZaloMessage', () => ({ draft_id: getZaloConversationContext().draft.id, recipient: 'My Documents' })),
    'Chưa xác minh được trạng thái gửi đến My Documents.',
  ]);
  const sent = jobs.filter(job => job.action === 'send');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].recipient, 'My Documents');
  assert.equal(sent[0].message, answer, 'Forward the intended explanation, never the latest failure/status sentence');
  await chat('Gửi lý do vì sao Obito hắc hóa đến đó đi', [
    call('getZaloJob', { id: sent[0].id }),
  ]);
  assert.equal(jobs.filter(job => job.action === 'send').length, 1, 'An uncertain message must not be submitted again');
  assert(lookups.includes(sent[0].id));
  const other = await chat('Vì sao cầu vồng có nhiều màu? Giải thích ngắn.', [
    'Ánh sáng Mặt Trời gồm nhiều màu. Giọt nước khúc xạ và tán sắc ánh sáng nên ta thấy các dải màu của cầu vồng.',
  ]);
  assert.notEqual(other, answer);
  await chat('Gửi nguyên phần giải thích về Obito lúc trước cho Bạn Kiểm Thử trên Zalo, không phải phần cầu vồng.', [
    call('prepareZaloMessage', { source_id: sourceId, recipient: 'Bạn Kiểm Thử' }),
    call('searchZaloContacts', { query: 'Bạn Kiểm Thử' }),
    call('sendZaloMessage', () => ({ draft_id: getZaloConversationContext().draft.id, recipient: 'Bạn Kiểm Thử' })),
    'Chưa xác minh được trạng thái gửi đến Bạn Kiểm Thử.',
  ]);
  assert.equal(jobs.filter(job => job.action === 'send').length, 2);
  assert.equal(jobs.at(-1).message, answer, 'Explicitly named earlier content must win over the latest topic');
  assert.equal(context().sources.length, 2);
  assert.equal(context().draft.message, answer);
  if (live) console.log(`Semantic evaluation passed with the configured model in ${requests} requests; all Zalo effects were mocked.`);
});
