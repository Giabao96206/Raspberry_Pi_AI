const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const stub = (id, exports) => { require.cache[require.resolve(id)] = { exports }; };
let current = true, shown = [], rendered = [], images = [], published = [];
const meta = { id: '11111111-1111-4111-8111-111111111111', title: 'Biểu đồ học tập mẫu', createdAt: '2026-12-16T00:00:00Z' };
const spec = { title: meta.title, chart: { type: 'line', labels: ['Thứ Hai', 'Thứ Ba'], series: [{ name: 'Giờ học minh họa', values: [2, 3] }] } };
stub('../dist/config/device-features', { currentDeviceAction: () => { if (!current) throw new Error('Lượt không còn hợp lệ'); return () => current; } });
stub('../dist/device/display', { display: async value => { shown.push(value); } });
stub('../dist/utils/image', { setLatestGenImg: image => images.push(image) });
const actualStore = require('../dist/documents/store');
stub('../dist/documents/store', { documentLinks: actualStore.documentLinks, documentStore: {
  create: async (input, signal) => { assert(!signal.aborted); rendered.push(input); return meta; },
  directory: async () => '/tmp/test-only-documents/' + meta.id,
  meta: async id => { assert.equal(id, meta.id); return meta; }, spec: async () => spec, list: async () => [meta],
} });
stub('../dist/cloud-api/google-documents', { documentsConnected: async () => false, googleDocumentsExporter: {
  publish: async (id, active) => { assert(active()); published.push(id); return { ...meta, google: { state: 'published', id: 'fakeGoogle123', url: 'https://docs.google.com/document/d/fakeGoogle123/edit' } }; },
} });
const { addDocumentTools } = require('../dist/config/document-tools');
const tools = []; addDocumentTools(tools);
const run = (name, args) => tools.find(tool => tool.function.name === name).func(args);
test('chat-created document receives supplied data, shows an actual preview and returns local downloads', async () => {
  const result = await run('createDocument', { spec_json: JSON.stringify(spec) });
  assert.match(result, /^\[success\]/);
  const value = JSON.parse(result.slice('[success] '.length));
  assert.deepEqual(rendered, [spec]);
  assert.equal(value.status, 'created'); assert.equal(value.google_connected, false); assert.equal(value.reminders_created, false);
  assert.equal(value.word_url, `/api/documents/${meta.id}/files/document.docx`);
  assert.equal(shown[0].document_artifact.id, meta.id);
  assert.equal(images[0], path.join('/tmp/test-only-documents', meta.id, 'screen.png'));
  assert.equal(published.length, 0, 'Local creation never implicitly writes to Drive');
});
test('edits can retrieve the prior structured content and explicitly export it to Google Docs', async () => {
  const previous = await run('getDocument', {});
  assert.deepEqual(JSON.parse(previous.slice('[success] '.length)).spec, spec);
  const exported = await run('exportGoogleDocument', { document_id: meta.id });
  assert.match(exported, /docs.google.com/); assert.deepEqual(published, [meta.id]);
});
test('long tool content is accepted and malformed JSON is reported separately without rendering', async () => {
  const longSpec = { title: 'Nội dung dài', paragraphs: ['Tiếng Việt "đầy đủ".\n'.repeat(5000)] };
  assert(Buffer.byteLength(JSON.stringify(longSpec)) > 60000);
  assert.match(await run('createDocument', { spec_json: JSON.stringify(longSpec) }), /^\[success\]/);
  assert.deepEqual(rendered.at(-1), longSpec);
  const counts = [rendered.length, shown.length];
  const failed = await run('createDocument', { spec_json: '{"title":"Chưa đóng' });
  assert.match(failed, /^\[error\].*sai định dạng/);
  assert.match(failed, /không tự rút ngắn/);
  assert.deepEqual([rendered.length, shown.length], counts);
});
test('stale turns cannot render, publish or display anything', async () => {
  current = false;
  const counts = [rendered.length, published.length, shown.length];
  assert.match(await run('createDocument', { spec_json: JSON.stringify(spec) }), /^\[error\]/);
  assert.match(await run('exportGoogleDocument', { document_id: meta.id }), /^\[error\]/);
  assert.deepEqual([rendered.length, published.length, shown.length], counts);
});
