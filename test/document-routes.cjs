const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const Koa = require('koa'), Router = require('@koa/router');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'document-routes-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const id = '11111111-1111-4111-8111-111111111111';
process.env.WHISPLAY_WEB_ENABLED = 'true'; process.env.WHISPLAY_WEB_PASSWORD = 'test-docs-only';
const { DocumentStore, documentLinks } = require('../dist/documents/store');
const store = new DocumentStore(root);
require.cache[require.resolve('../dist/documents/store')] = { exports: { documentStore: store, documentLinks } };
let posts = 0;
require.cache[require.resolve('../dist/cloud-api/google-documents')] = { exports: {
  documentsConnected: async () => false,
  googleDocumentsExporter: { publish: async () => { posts++; throw new Error('Chưa kết nối Google Docs'); } },
} };
const { registerDocumentRoutes } = require('../dist/documents/routes');
const { createWebAuth } = require('../dist/device/web-auth');
test('authenticated preview, download and export routes preserve data and reject traversal/cross-origin writes', async () => {
  fs.mkdirSync(path.join(root, id));
  fs.writeFileSync(path.join(root, id, 'spec.json'), JSON.stringify({ title: '<script>Không chạy</script>', paragraphs: ['Nội dung mẫu'] }));
  fs.writeFileSync(path.join(root, id, 'document.docx'), 'test-docx');
  fs.writeFileSync(path.join(root, id, 'preview.png'), 'test-png');
  await store.saveMeta({ id, title: 'Bảng mẫu', createdAt: new Date().toISOString() });
  const app = new Koa(), router = new Router();
  app.use(createWebAuth('test-docs-only').middleware); registerDocumentRoutes(router); app.use(router.routes());
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const headers = { Authorization: 'Basic ' + Buffer.from('whisplay:test-docs-only').toString('base64') };
  try {
    assert.equal((await fetch(base + '/api/documents')).status, 401);
    const listing = await fetch(base + '/api/documents', { headers });
    assert.equal(listing.headers.get('cache-control'), 'no-store');
    assert.equal((await listing.json()).documents[0].id, id);
    const preview = await fetch(`${base}/api/documents/${id}`, { headers });
    assert.equal((await preview.json()).spec.title, '<script>Không chạy</script>');
    const word = await fetch(`${base}/api/documents/${id}/files/document.docx`, { headers });
    assert.equal(word.status, 200); assert.match(word.headers.get('content-disposition'), /^attachment/);
    assert.match(word.headers.get('content-type'), /wordprocessingml.document/);
    assert.equal(word.headers.get('x-content-type-options'), 'nosniff');
    assert.equal((await fetch(`${base}/api/documents/${id}/files/meta.json`, { headers })).status, 404);
    assert.equal((await fetch(`${base}/api/documents/not-an-id`, { headers })).status, 404);
    const target = `${base}/api/documents/${id}/google`;
    assert.equal((await fetch(target, { method: 'POST', headers: { ...headers, Origin: 'https://untrusted.test', 'Content-Type': 'application/json' }, body: '{}' })).status, 403);
    assert.equal((await fetch(target, { method: 'POST', headers })).status, 403);
    assert.equal(posts, 0);
    const cloud = await fetch(target, { method: 'POST', headers: { ...headers, Origin: base, 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(cloud.status, 400); assert.match((await cloud.json()).error, /Chưa kết nối/); assert.equal(posts, 1);
    assert.equal((await fetch(`${base}/api/documents/${id}/files/document.docx`, { headers })).status, 200, 'Cloud failure keeps Word usable');
    process.env.DOCUMENTS_ENABLED = 'false';
    assert.equal((await fetch(base + '/api/documents', { headers })).status, 403);
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});
