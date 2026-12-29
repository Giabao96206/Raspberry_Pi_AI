const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { validateDocument } = require('../dist/documents/types');
const { DocumentStore } = require('../dist/documents/store');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vira-documents-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const store = new DocumentStore(root);
const sample = { title: 'Thời khóa biểu mẫu – dữ liệu minh họa', paragraphs: ['Đây là lịch mẫu, không phải lịch học thực tế.'],
  schedule: [{ day: 2, start: '09:00', end: '10:00', activity: 'Robotics', location: 'Phòng thực hành' },
    { day: 1, start: '07:00', end: '08:30', activity: 'Toán ứng dụng', location: 'A101' }],
  chart: { type: 'bar', labels: ['Toán', 'Robotics'], series: [{ name: 'Giờ học minh họa', values: [1.5, 1] }], y_label: 'Giờ' } };

test('invalid data, overlapping schedules and nonfinite charts fail before rendering', async () => {
  assert.throws(() => validateDocument({ title: 'Trống' }), /chưa có nội dung/);
  assert.throws(() => validateDocument({ title: 'X', table: { headers: ['A'], rows: [['1', '2']] } }), /Số ô/);
  assert.throws(() => validateDocument({ ...sample, schedule: [sample.schedule[1], { ...sample.schedule[1], start: '08:00', end: '09:00' }] }), /trùng giờ/);
  for (const values of [[NaN, 2], [1], [Infinity, 2]]) assert.throws(() => validateDocument({ ...sample, chart: { ...sample.chart, series: [{ name: 'x', values }] } }));
  assert.throws(() => validateDocument({ ...sample, chart: { ...sample.chart, type: 'pie', series: [{ name: 'x', values: [-1, 2] }] } }));
  assert.throws(() => validateDocument({ title: 'X\0Y', paragraphs: ['data'] }));
  const badRoot = path.join(root, 'bad');
  await assert.rejects(new DocumentStore(badRoot).create({ title: 'Missing content' }));
  assert.equal(fs.existsSync(badRoot), false);
});

test('renders Vietnamese timetable and numeric chart into a readable DOCX with an embedded image', { timeout: 30000 }, async () => {
  const meta = await store.create(sample);
  assert.equal(meta.title, sample.title);
  const saved = await store.spec(meta.id);
  assert.equal(saved.schedule[0].day, 1);
  const word = await store.artifact(meta.id, 'document.docx');
  assert.equal(word.body.subarray(0, 2).toString(), 'PK');
  const diagnostics = JSON.parse(execFileSync('python3', ['-c', `
import sys,json,zipfile
from docx import Document
from PIL import Image
p=sys.argv[1]; d=Document(p+'/document.docx')
with zipfile.ZipFile(p+'/document.docx') as z: images=[n for n in z.namelist() if n.startswith('word/media/')]
print(json.dumps({'title':d.paragraphs[0].text,'rows':[[c.text for c in r.cells] for r in d.tables[0].rows],'images':len(images),'preview':Image.open(p+'/preview.png').size,'screen':Image.open(p+'/screen.png').size}))
`, path.join(root, meta.id)], { encoding: 'utf8' }));
  assert.equal(diagnostics.title, sample.title);
  assert.deepEqual(diagnostics.rows[1], ['Thứ Hai', '07:00 – 08:30', 'Toán ứng dụng', 'A101']);
  assert.equal(diagnostics.images, 1);
  assert.deepEqual(diagnostics.preview, [1280, 960]);
  assert.deepEqual(diagnostics.screen, [480, 560]);
  assert.equal((await store.list())[0].id, meta.id);
  fs.symlinkSync('/etc/hosts', path.join(root, meta.id, 'fake.png'));
  await assert.rejects(store.artifact(meta.id, 'fake.png'));
  await assert.rejects(store.artifact('../outside', 'document.docx'));
  fs.renameSync(path.join(root, meta.id, 'preview.png'), path.join(root, meta.id, 'original.png'));
  fs.symlinkSync('/etc/hosts', path.join(root, meta.id, 'preview.png'));
  await assert.rejects(store.artifact(meta.id, 'preview.png'));
});

test('canceled renders leave no incomplete artifacts and generic tables retain Unicode/multiline content', { timeout: 30000 }, async () => {
  const abort = new AbortController(); abort.abort();
  const before = (await store.list()).length;
  await assert.rejects(store.create(sample, abort.signal));
  assert.equal((await store.list()).length, before);
  const meta = await store.create({ title: 'Ghi chú mẫu', table: { headers: ['Môn', 'Ghi chú'], rows: [['Vật lý', 'Ôn tập\nBài 1 & bài 2']] } });
  assert.equal((await store.spec(meta.id)).table.rows[0][1], 'Ôn tập\nBài 1 & bài 2');
});

test('long Vietnamese documents survive validation, storage, rendering and download without truncation', { timeout: 150000 }, async () => {
  const input = {
    title: 'Tài liệu dài',
    paragraphs: Array.from({ length: 45 }, (_, i) => `Đoạn ${i}: ${'Giải thích đầy đủ: "trích dẫn", đường dẫn \\ và xuống dòng.\n'.repeat(65)}Kết thúc đoạn ${i}.`),
    notes: Array.from({ length: 22 }, (_, i) => `Ghi chú ${i}: ${'Nội dung chi tiết. '.repeat(80)}Kết thúc ghi chú.`),
  };
  assert(Buffer.byteLength(JSON.stringify(input)) > 60000);
  assert(input.paragraphs[0].length > 3000);
  const meta = await store.create(input);
  assert.deepEqual(await store.spec(meta.id), input);
  const word = await store.artifact(meta.id, 'document.docx');
  const download = path.join(root, 'long-download.docx');
  fs.writeFileSync(download, word.body);
  const actual = JSON.parse(execFileSync('python3', ['-c', `
import json,sys
from docx import Document
d=Document(sys.argv[1])
print(json.dumps([p.text for p in d.paragraphs], ensure_ascii=False))
`, download], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }));
  assert.deepEqual(actual, [input.title, ...input.paragraphs, 'Ghi chú', ...input.notes]);
});
