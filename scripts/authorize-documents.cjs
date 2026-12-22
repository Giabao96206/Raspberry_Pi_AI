#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const { authorizeInstalledApp } = require('./lib/google-installed-auth.cjs');
const scope = 'https://www.googleapis.com/auth/drive.file';

function configuration(env = process.env) {
  const memory = path.resolve(env.MEMORY_DIR || 'data/memory');
  const clientFile = path.resolve(env.GOOGLE_DOCUMENTS_CLIENT_FILE || env.GMAIL_CLIENT_FILE || path.join(memory, 'gmail-client.json'));
  const credentialsFile = path.resolve(env.GOOGLE_DOCUMENTS_CREDENTIALS_FILE || path.join(memory, 'google-documents-credentials.json'));
  const reserved = [clientFile, path.resolve(env.GMAIL_TOKEN_FILE || path.join(memory, 'gmail-token.json')),
    path.resolve(env.GMAIL_PUBSUB_CREDENTIALS_FILE || path.join(memory, 'gmail-pubsub-credentials.json'))];
  if (reserved.includes(credentialsFile)) throw new Error('Tệp quyền Google Docs phải khác các tệp quyền Gmail/OAuth/PubSub.');
  const client = JSON.parse(fs.readFileSync(clientFile, 'utf8')).installed;
  if (!client?.client_id || !client.client_secret) throw new Error('Cần OAuth client loại Desktop app, có thể dùng client Gmail hiện tại.');
  return { client, credentialsFile, port: Number(env.GOOGLE_DOCUMENTS_OAUTH_PORT || 8767) };
}
async function main() {
  require('dotenv').config({ quiet: true });
  const config = configuration();
  const { gmailFetch } = require('../dist/cloud-api/gmail-fetch');
  console.log('Bật Google Drive API trong project Google Cloud trước khi kết nối.');
  const refresh_token = await authorizeInstalledApp({ client: config.client, scopes: [scope], port: config.port,
    request: gmailFetch, label: 'Google Docs (drive.file)' });
  fs.mkdirSync(path.dirname(config.credentialsFile), { recursive: true, mode: 0o700 });
  const temporary = config.credentialsFile + '.' + process.pid + '.tmp';
  try {
    fs.writeFileSync(temporary, JSON.stringify({ type: 'authorized_user', client_id: config.client.client_id,
      client_secret: config.client.client_secret, refresh_token, scope }) + '\n', { mode: 0o600, flag: 'wx' });
    fs.renameSync(temporary, config.credentialsFile);
  } finally { fs.rmSync(temporary, { force: true }); }
  console.log('Đã kết nối Google Docs. Quyền Gmail được giữ nguyên.');
}
module.exports = { configuration };
if (require.main === module) main().catch(error => { console.error('[Google Docs] ' + error.message); process.exitCode = 1; });
