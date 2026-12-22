const http = require('node:http');
const { timingSafeEqual, createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { ZaloBrowserError } = require('./browser.cjs');
const digest = value => createHash('sha256').update(value).digest();
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const privateRead = action => ['read', 'unread'].includes(action);

class ZaloJobs {
  constructor(browser, directory) {
    this.browser = browser;
    this.directory = directory;
    this.jobs = new Map();
    this.queue = Promise.resolve();
    this.pending = 0;
  }
  async start() {
    await fs.mkdir(this.directory, { recursive: true, mode: 0o700 });
    for (const file of await fs.readdir(this.directory)) {
      if (!/^[a-f0-9-]{36}\.json$/i.test(file)) continue;
      const job = JSON.parse(await fs.readFile(path.join(this.directory, file), 'utf8'));
      if (privateRead(job.action) && job.status === 'completed') {
        job.status = 'expired'; job.error = 'Nội dung đọc chỉ giữ trong RAM và đã hết phiên. Hãy yêu cầu đọc lại.';
      }
      if (['queued', 'running'].includes(job.status)) {
        job.status = 'interrupted';
        job.error = 'Chương trình đã khởi động lại. Tác vụ bị ngắt, chưa gửi.';
        await this.save(job);
      }
      // 'uncertain' survives restarts and is never replayed.
      this.jobs.set(job.id, job);
    }
  }
  async save(job) {
    const file = path.join(this.directory, `${job.id}.json`);
    const stored = { ...job };
    if (privateRead(job.action)) delete stored.result;
    await fs.writeFile(file + '.tmp', JSON.stringify(stored), { mode: 0o600 });
    await fs.rename(file + '.tmp', file);
  }
  get(id) {
    const job = this.jobs.get(id);
    if (!job) throw new Error('Không tìm thấy tác vụ.');
    if (privateRead(job.action) && job.status === 'completed' && job.expiresAt <= Date.now()) {
      delete job.result; job.status = 'expired'; job.error = 'Kết quả đọc đã hết hạn. Hãy yêu cầu đọc lại.';
    }
    const { fingerprint, ...result } = job;
    return result;
  }
  async submit(input) {
    const { id, action, recipient, message, phone, note, exact, limit = 20, scrollPages = 0 } = input;
    if (!uuid.test(id || '') || !['search', 'open', 'prepare', 'send', 'read', 'unread', 'lookup_phone', 'profile', 'friend_request', 'block'].includes(action)) throw new Error('ID hoặc hành động không hợp lệ.');
    if (typeof recipient !== 'string' || !recipient.trim() || recipient.length > 100 || /[\x00-\x1f]/.test(recipient)) throw new Error('Tên tìm kiếm cần dài 1–100 ký tự.');
    if (exact !== undefined && (action !== 'open' || typeof exact !== 'boolean')) throw new Error('Chọn tên chính xác chỉ dùng cho thao tác mở.');
    if (['prepare', 'send'].includes(action) && (typeof message !== 'string' || !message.trim() || message.length > 2000 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(message))) throw new Error('Tin nhắn cần dài 1–2000 ký tự, chỉ hỗ trợ văn bản.');
    if ((phone !== undefined && (typeof phone !== 'string' || !/^\+?\d{8,15}$/.test(phone))) || (action === 'lookup_phone' && !/^\+?\d{8,15}$/.test(recipient))) throw new Error('Số điện thoại cần từ 8–15 chữ số, có thể bắt đầu bằng +.');
    if (note !== undefined && (typeof note !== 'string' || note.length > 150 || /[\x00-\x1f]/.test(note))) throw new Error('Lời mời tối đa 150 ký tự, một dòng.');
    if (!Number.isInteger(limit) || limit < 1 || limit > 50 || !Number.isInteger(scrollPages) || scrollPages < 0 || scrollPages > 5) throw new Error('Giới hạn đọc 1–50 tin, cuộn tối đa 5 lần.');
    const payload = ['search', 'open', 'prepare', 'send'].includes(action)
      ? { action, recipient, message, ...(exact === true ? { exact: true } : {}) }
      : { action, recipient, message, phone, note, limit, scrollPages };
    const fingerprint = digest(JSON.stringify(payload)).toString('hex');
    const existing = this.jobs.get(id);
    if (existing) {
      if (existing.fingerprint !== fingerprint) throw new Error('ID đã được dùng cho yêu cầu khác.');
      return this.get(id);
    }
    if (this.pending >= 8) throw new Error('Hàng đợi đang đầy.');
    const job = { id, action, recipient, fingerprint, status: 'queued', createdAt: new Date().toISOString() };
    this.jobs.set(id, job);
    // Reserve the ID synchronously, persist before returning acceptance.
    try { await this.save(job); } catch (error) { this.jobs.delete(id); throw error; }
    this.pending++;
    this.queue = this.queue.then(async () => {
      try {
        job.status = 'running'; await this.save(job);
        const beforeChange = async () => { job.status = 'uncertain'; await this.save(job); };
        if (action === 'search') {
          job.result = { candidates: await this.browser.search(recipient) };
          job.status = 'completed';
        } else if (action === 'open') {
          job.result = exact === true ? await this.browser.open(recipient) : await this.browser.openByQuery(recipient);
          job.status = job.result.status === 'needs_selection' ? 'needs_selection' : job.result.status === 'not_found' ? 'failed' : 'completed';
          if (job.result.status === 'not_found') job.error = 'Không tìm thấy người hoặc nhóm có tên phù hợp.';
        } else if (action === 'prepare') {
          await this.browser.prepare(recipient, message);
          job.result = { recipient, status: 'prepared', verified: true, characters: message.length, sent: false };
          job.status = 'prepared';
        } else if (action === 'read') {
          job.result = await this.browser.read(recipient, limit, scrollPages);
          job.status = 'completed'; job.expiresAt = Date.now() + 300000;
        } else if (action === 'unread') {
          job.result = await this.browser.unread(limit);
          job.status = 'completed'; job.expiresAt = Date.now() + 300000;
        } else if (action === 'lookup_phone') {
          job.result = await this.browser.lookupPhone(recipient); job.status = 'completed';
        } else if (action === 'profile') {
          job.result = await this.browser.profileInfo(recipient, phone); job.status = 'completed';
        } else if (action === 'friend_request') {
          job.result = await this.browser.friendRequest(recipient, phone, note, beforeChange); job.status = 'completed';
        } else if (action === 'block') {
          job.result = await this.browser.block(recipient, phone, beforeChange); job.status = 'completed';
        } else {
          await this.browser.prepare(recipient, message, { replaceExisting: true });
          job.result = await this.browser.send(recipient, message, beforeChange);
          job.status = 'sent';
        }
      } catch (error) {
        job.step = this.browser.step;
        job.errorType = error.name;
        job.errorMethod = /^([A-Za-z]+\.[A-Za-z]+)/.exec(error.message || '')?.[1];
        if (job.status !== 'uncertain') job.status = 'failed';
        job.error = job.status === 'uncertain'
          ? 'Thao tác có thể đã được thực hiện. Kiểm tra trên Zalo trước khi yêu cầu lại.'
          : error instanceof ZaloBrowserError ? error.message
          : 'Giao diện Zalo chưa sẵn sàng hoặc bộ chọn cần cập nhật. Thao tác chưa hoàn tất.';
      } finally {
        try { await this.save(job); } catch { console.error('[Zalo] Cannot persist final job status'); }
        if (privateRead(job.action) && job.status === 'completed') {
          setTimeout(() => {
            delete job.result; job.status = 'expired'; job.error = 'Kết quả đọc đã hết hạn. Hãy yêu cầu đọc lại.';
          }, Math.max(0, job.expiresAt - Date.now())).unref();
        }
        this.pending--;
      }
    });
    return this.get(id);
  }
}
function createServer(jobs, token, shutdown) {
  if (typeof token !== 'string' || token.length < 32) throw new Error('Token phải có ít nhất 32 ký tự.');
  return http.createServer(async (req, res) => {
    const reply = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
    if (!timingSafeEqual(digest(req.headers.authorization || ''), digest(`Bearer ${token}`))) return reply(401, { error: 'Unauthorized' });
    if (req.headers.origin) return reply(403, { error: 'Browser requests are disabled' });
    try {
      if (req.method === 'GET' && req.url === '/health') return reply(200, { ok: true, version: 1, capabilities: ['partial_name_open', 'recipient_selection', 'multiline_draft'], pending: jobs.pending, browserReady: Boolean(await jobs.browser.ready?.()) });
      if (req.method === 'GET' && req.url === '/api/zalo/inspect') return reply(200, await jobs.browser.inspect());
      if (req.method === 'GET' && req.url === '/api/zalo/screenshot') {
        const buffer = await jobs.browser.page.screenshot();
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
        res.end(buffer); return;
      }
      if (req.method === 'POST' && req.url === '/api/zalo/shutdown' && shutdown) {
        if (jobs.pending) return reply(409, { error: 'Có tác vụ đang chạy.' });
        reply(200, { ok: true }); setImmediate(shutdown); return;
      }
      const match = /^\/api\/zalo\/jobs\/([a-f0-9-]{36})$/i.exec(req.url);
      if (req.method === 'GET' && match) return reply(200, jobs.get(match[1]));
      if (req.method !== 'POST' || !['/api/zalo/jobs', '/api/zalo/selectors', '/api/zalo/check-draft'].includes(req.url)) return reply(404, { error: 'Not found' });
      let body = '';
      req.setEncoding('utf8');
      for await (const chunk of req) {
        body += chunk;
        if (Buffer.byteLength(body) > 16000) { reply(413, { error: 'Too large' }); return; }
      }
      const input = JSON.parse(body);
      if (req.url === '/api/zalo/check-draft') {
        if (jobs.pending) return reply(409, { error: 'Có tác vụ đang chạy.' });
        if (typeof input?.recipient !== 'string' || !input.recipient || input.recipient.length > 100 || typeof input.message !== 'string' || input.message.length > 2000) throw new Error('Cần tên và nội dung bản nháp cần đối chiếu.');
        return reply(200, await jobs.browser.checkDraft(input.recipient, input.message));
      }
      if (req.url === '/api/zalo/selectors') {
        if (jobs.pending) return reply(409, { error: 'Có tác vụ đang chạy.' });
        const keys = Object.keys(jobs.browser.selectors);
        if (!input || Array.isArray(input) || Object.entries(input).some(([key, value]) => !keys.includes(key) || typeof value !== 'string' || !value || value.length > 1000)) throw new Error('Bộ chọn không hợp lệ.');
        for (const selector of Object.values(input)) await jobs.browser.page.locator(selector).count();
        const file = path.resolve('config.json');
        const config = JSON.parse(await fs.readFile(file, 'utf8'));
        config.selectors = { ...config.selectors, ...input };
        await fs.writeFile(file + '.tmp', JSON.stringify(config, null, 2), { mode: 0o600 });
        await fs.rename(file + '.tmp', file);
        Object.assign(jobs.browser.selectors, input);
        return reply(200, { ok: true });
      }
      return reply(202, await jobs.submit(input));
    } catch (error) { return reply(400, { error: String(error.message || 'Request failed').slice(0, 400) }); }
  });
}
module.exports = { ZaloJobs, createServer };
