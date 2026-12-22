// One isolated, short-lived browser search; no login or CAPTCHA automation.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
async function main() {
  const [query, limitRaw = '5', language = 'vi', region = 'VN'] = process.argv.slice(2);
  if (!query || query.length > 2000) throw new Error('Invalid Google query');
  let chromium;
  try { ({ chromium } = require('playwright')); }
  catch { ({ chromium } = require('../remote/zalo-agent/node_modules/playwright')); }
  // Temporary browser profiles need symlinks (FAT USB cannot support them).
  // Use RAM when the system disk is low; never retain searches or cookies.
  let temp = os.tmpdir();
  const disk = fs.statfsSync(temp);
  if (disk.bavail * disk.bsize < 128 * 1024 * 1024 && fs.existsSync('/dev/shm')) temp = '/dev/shm';
  process.env.TMPDIR = temp;
  const profile = fs.mkdtempSync(path.join(temp, 'vira-google-'));
  let context;
  let closing = false;
  async function cleanup() {
    if (closing) return;
    closing = true;
    try { await context?.close(); } finally { fs.rmSync(profile, { recursive: true, force: true }); }
  }
  const stop = () => { void cleanup().finally(() => process.exit(1)); };
  process.once('SIGTERM', stop); process.once('SIGINT', stop);
  try {
    context = await chromium.launchPersistentContext(profile, {
      executablePath: process.env.GOOGLE_CHROME_BIN || '/usr/bin/chromium', headless: true,
      args: ['--no-sandbox', '--disable-gpu'], locale: language,
    });
    const page = context.pages()[0] || await context.newPage();
    const params = new URLSearchParams({ q: query, hl: language, gl: region, udm: '14' });
    await page.goto(`https://www.google.com/search?${params}`, { waitUntil: 'domcontentloaded', timeout: 10000 });
    try { await page.locator('a h3').first().waitFor({ timeout: 6000 }); }
    catch { throw new Error('Google không trả kết quả đọc được hoặc yêu cầu xác minh/CAPTCHA. Không gọi dịch vụ tìm kiếm có phí.'); }
    const results = await page.locator('a:has(h3)').evaluateAll((links, limit) => {
      const seen = new Set(); const output = [];
      for (const a of links) {
        let url;
        try { url = new URL(a.href); } catch { continue; }
        if (!['http:', 'https:'].includes(url.protocol) || /(^|\.)google\.[a-z.]+$/.test(url.hostname) || seen.has(url.href)) continue;
        seen.add(url.href);
        const title = a.querySelector('h3').textContent.trim();
        const block = a.closest('div.MjjYud') || a.parentElement?.parentElement?.parentElement;
        output.push({ title, url: url.href, snippet: (block?.innerText || '').slice(0, 900) });
        if (output.length >= limit) break;
      }
      return output;
    }, Math.max(1, Math.min(10, Number(limitRaw) || 5)));
    if (!results.length) throw new Error('Google không có kết quả đọc được.');
    process.stdout.write(JSON.stringify({ source: 'Google Search (Chromium)', results }));
  } finally { await cleanup(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
