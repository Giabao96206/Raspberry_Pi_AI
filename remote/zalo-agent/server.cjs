const fs = require('node:fs');
const path = require('node:path');
const { ZaloBrowser } = require('./browser.cjs');
const { ZaloJobs, createServer } = require('./service.cjs');
process.chdir(__dirname);
async function main() {
  const config = JSON.parse(fs.readFileSync('config.json', 'utf8'));
  if (!/^(?:100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+|127\.0\.0\.1)$/.test(config.host)) throw new Error('host cần là IP Tailscale của PC hoặc 127.0.0.1.');
  if (!Number.isInteger(config.port) || config.port < 1024 || config.port > 65535 || typeof config.token !== 'string' || config.token.length < 32) throw new Error('Cấu hình port/token không hợp lệ.');
  const browser = new ZaloBrowser(config);
  const jobs = new ZaloJobs(browser, path.resolve('jobs'));
  await jobs.start();
  await browser.start();
  let closing = false;
  const close = () => {
    if (closing) return;
    closing = true;
    server.close();
    void browser.close().finally(() => process.exit());
  };
  const server = createServer(jobs, config.token, close);
  server.requestTimeout = 15000;
  server.on('error', async error => { console.error(error.code); await browser.close(); process.exitCode = 1; });
  server.listen(config.port, config.host, () => console.log(`[Zalo] http://${config.host}:${config.port} — Đăng nhập trong cửa sổ Zalo vừa mở. Giữ cửa sổ này hoạt động.`));
  process.once('SIGINT', close); process.once('SIGTERM', close);
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
