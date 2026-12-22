// Opt-in paid model evaluation; all rendering, Drive and hardware effects are fakes.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const live = process.env.DOCUMENT_INTENT_LIVE_MODEL === '1';
test('model uses prior timetable context and requests both real document tools', { skip: !live, timeout: 90000 }, async () => {
  const realClient = require('../dist/cloud-api/openai/openai');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'document-intent-'));
  const stub = (id, exports) => { require.cache[require.resolve(id)] = { exports }; };
  Object.assign(process.env, { WHISPLAY_WEB_ENABLED: 'false', GMAIL_ENABLED: 'false', GMAIL_SEND_ENABLED: 'false',
    OPENAI_USE_STREAM: 'false', USE_CAPTURED_IMAGE_IN_CHAT: 'false', CONTEXT_AUTO_COMPACT_ENABLED: 'false' });
  stub('../dist/utils/dir', { memoryDir: directory, chatHistoryDir: directory });
  stub('../dist/utils/image', { hasPendingCapturedImgForChat: () => false, setLatestGenImg: () => {} });
  stub('../dist/device/display', { display: async () => {} });
  const { validateDocument } = require('../dist/documents/types');
  const { documentLinks } = require('../dist/documents/store');
  const documents = [], exports = [];
  const meta = { id: '11111111-1111-4111-8111-111111111111', title: 'Lịch mẫu', createdAt: new Date().toISOString() };
  stub('../dist/documents/store', { documentLinks, documentStore: {
    create: async input => { documents.push(validateDocument(input)); return meta; }, directory: async () => directory,
    list: async () => documents.length ? [meta] : [], meta: async () => meta, spec: async () => documents.at(-1),
  } });
  stub('../dist/cloud-api/google-documents', { documentsConnected: async () => true, googleDocumentsExporter: {
    publish: async id => { assert.equal(id, meta.id); exports.push(id); return { ...meta, google: { state: 'published', id: 'fakeGoogleDocs123', url: 'https://docs.google.com/document/d/fakeGoogleDocs123/edit' } }; },
  } });
  const tools = []; require('../dist/config/document-tools').addDocumentTools(tools);
  stub('../dist/config/llm-tools', { llmTools: tools, llmFuncMap: Object.fromEntries(tools.map(t => [t.function.name, t.func])) });
  let calls = 0;
  stub('../dist/cloud-api/openai/openai', { ...realClient, openai: {
    responses: { create(input) { assert(++calls <= 12); return realClient.openai.responses.create(input); } },
    chat: { completions: { create(input) { assert(++calls <= 12); return realClient.openai.chat.completions.create(input); } } },
  } });
  const { withMemoryTurn } = require('../dist/config/local-memory');
  const { withDeviceTurn } = require('../dist/config/device-features');
  const { chatWithLLMStream } = require('../dist/cloud-api/openai/openai-llm').default;
  const chat = async text => {
    const chunks = [];
    await withMemoryTurn(text, () => true, () => withDeviceTurn(() => true, () => chatWithLLMStream(
      [{ role: 'user', content: text }], value => chunks.push(value), () => {},
    )));
    return chunks.join('');
  };
  try {
    await chat('Dữ liệu mẫu để thử tính năng: thứ Hai học Toán 07:00–08:30 ở A101, thứ Ba học Robotics 09:00–10:00. Ghi nhận trong cuộc trò chuyện, chưa tạo file.');
    assert.equal(documents.length, 0);
    const reply = await chat('Từ lịch vừa nói, tạo thời khóa biểu cùng biểu đồ cột tổng số giờ học mỗi ngày, xuất cả file Word và Google Docs.');
    assert.equal(documents.length, 1); assert.equal(exports.length, 1);
    const spec = documents[0];
    assert(spec.schedule.some(s => s.day === 1 && s.start === '07:00' && s.end === '08:30' && /Toán/i.test(s.activity)));
    assert(spec.schedule.some(s => s.day === 2 && s.start === '09:00' && s.end === '10:00' && /Robotics/i.test(s.activity)));
    assert.equal(spec.chart.type, 'bar');
    const values = spec.chart.series.flatMap(s => s.values); assert(values.includes(1.5) && values.includes(1));
    console.log(JSON.stringify({ modelReply: reply, documents: documents.length, googleExportsMocked: exports.length }));
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});
