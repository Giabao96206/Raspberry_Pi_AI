const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { GoogleDocumentsExporter, documentsScope } = require('../dist/cloud-api/google-documents');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'google-docs-test-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const credentials = path.join(root, 'test-credentials.json');
fs.writeFileSync(credentials, JSON.stringify({ client_id: 'fake-client', client_secret: 'fake-secret', refresh_token: 'fake-refresh', scope: documentsScope }));
const id = '11111111-1111-4111-8111-111111111111';
function fixture(behavior = 'ok') {
  let meta = { id, title: 'Tài liệu mẫu', createdAt: new Date().toISOString() }, posts = 0;
  const store = { meta: async () => structuredClone(meta), saveMeta: async value => { meta = structuredClone(value); },
    artifact: async () => ({ body: Buffer.from('fake-docx') }) };
  const calls = [];
  const request = async (url, options) => {
    calls.push({ url: String(url), options });
    if (String(url).includes('/token')) return Response.json({ access_token: 'fake-access', scope: documentsScope });
    if (options.method === 'POST') {
      posts++;
      assert.equal(meta.google.state, 'publishing', 'Persist the side effect before uploading');
      if (behavior === 'lost') throw new Error('simulated connection loss after upload');
      if (behavior === '403') return new Response('', { status: 403 });
      return Response.json({ id: 'fakeGoogleDocument123', mimeType: 'application/vnd.google-apps.document' });
    }
    return Response.json({ files: behavior === 'lost' ? [{ id: 'fakeGoogleDocument123', mimeType: 'application/vnd.google-apps.document' }] : [] });
  };
  return { exporter: new GoogleDocumentsExporter(store, request, () => credentials), calls, get posts() { return posts; }, get meta() { return meta; } };
}
test('uploads Word as native Google Docs, returns verified URL and reuses the same result', async () => {
  const f = fixture();
  const result = await f.exporter.publish(id, () => true);
  assert.equal(result.google.url, 'https://docs.google.com/document/d/fakeGoogleDocument123/edit');
  const upload = f.calls.find(call => call.url.includes('/upload/'));
  assert.match(upload.options.headers['Content-Type'], /multipart\/related/);
  assert.match(upload.options.body.toString(), /application\/vnd.google-apps.document/);
  assert.match(upload.options.body.toString(), /viraDocumentId/);
  await f.exporter.publish(id, () => true); assert.equal(f.posts, 1);
});
test('lost response reconciles by artifact ID without another create POST', async () => {
  const f = fixture('lost');
  await assert.rejects(f.exporter.publish(id, () => true), /connection loss/);
  assert.equal(f.meta.google.state, 'uncertain');
  const result = await f.exporter.publish(id, () => true);
  assert.equal(result.google.state, 'published'); assert.equal(f.posts, 1);
});
test('explicit failure and expired turn never claim creation, and missing authorization preserves local artifacts', async () => {
  const f = fixture('403');
  await assert.rejects(f.exporter.publish(id, () => true), /403/);
  assert.equal(f.meta.google.state, 'failed');
  await assert.rejects(f.exporter.publish(id, () => false), /bị ngắt/);
  const noAccess = new GoogleDocumentsExporter({ meta: async () => ({ id }) }, async () => { throw new Error('must not contact Google'); }, () => path.join(root, 'missing.json'));
  await assert.rejects(noAccess.publish(id, () => true), /authorize-documents/);
});
test('documents OAuth can reuse client but must not overwrite any Gmail credentials', () => {
  const { configuration } = require('../scripts/authorize-documents.cjs');
  const client = path.join(root, 'client.json');
  fs.writeFileSync(client, JSON.stringify({ installed: { client_id: 'fake', client_secret: 'fake' } }));
  const env = { MEMORY_DIR: root, GMAIL_CLIENT_FILE: client };
  assert.equal(configuration(env).credentialsFile, path.join(root, 'google-documents-credentials.json'));
  for (const target of [client, path.join(root, 'gmail-token.json'), path.join(root, 'gmail-pubsub-credentials.json')]) {
    assert.throws(() => configuration({ ...env, GOOGLE_DOCUMENTS_CREDENTIALS_FILE: target }), /phải khác/);
  }
});
