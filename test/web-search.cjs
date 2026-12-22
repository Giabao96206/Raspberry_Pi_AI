const assert = require('node:assert/strict');
const {test} = require('node:test');

process.env.WEB_SEARCH_ENABLED = 'true';
process.env.WEB_SEARCH_PROVIDER = 'openai';
process.env.WEB_SEARCH_REGION = 'VN';
process.env.WEB_SEARCH_LANGUAGE = 'vi';
process.env.WEB_SEARCH_LEGACY_ENABLED = 'false';
process.env.WEB_SEARCH_MAX_RESULTS = '5';
process.env.LLM_SERVER = 'openai';
for (const key of ['TAVILY_API_KEY', 'SERP_API_KEY', 'GOOGLE_SEARCH_API_KEY', 'GOOGLE_SEARCH_CX', 'OPENAI_API_BASE_URL']) {
  process.env[key] = '';
}
const calls = [];
let nativeFails = false;
const stub = (file, exports) => { require.cache[require.resolve(file)] = {exports}; };
stub('../dist/cloud-api/openai/openai', {
  openai: {responses: {async create(input, options) {
    calls.push({provider: 'openai', input, options});
    if (nativeFails) throw Object.assign(new Error('provider unavailable'), {status: typeof nativeFails === 'number' ? nativeFails : 503});
    return {output: [{type: 'message', content: [{
      type: 'output_text', text: 'Thông số mẫu.',
      annotations: [
        {type: 'url_citation', title: 'Nguồn chính thức', url: 'https://vendor.example/pi?utm_source=test'},
        {type: 'url_citation', title: 'Trùng', url: 'https://vendor.example/pi'},
        {type: 'url_citation', title: 'Sai giao thức', url: 'javascript:example'},
      ],
    }]}]};
  }}},
});
stub('../dist/cloud-api/proxy-fetch', {
  async proxyFetch(address, options) {
    const url = new URL(address);
    calls.push({provider: url.hostname, url, options});
    if (url.hostname === 'news.google.com') {
      return new Response('<rss><channel><item><title>Tin mới</title><link>https://news.example/story</link>' +
        '<pubDate>Mon, 07 Dec 2026 02:30:00 GMT</pubDate><source>Báo mẫu</source></item></channel></rss>');
    }
    return new Response('<a class="result__a" href="https://vendor.example/ddg">Tiêu đề</a>' +
      '<a class="result__snippet">Trích <b>dẫn</b> có ích</a>');
  },
});
const { webSearchTools } = require('../dist/config/web-search');
const search = webSearchTools.find(tool => tool.function.name === 'web_search').func;

test('explicit OpenAI search uses the existing account, coalesces requests and deduplicates citations', async () => {
  const [first, second] = await Promise.all([search({query:'Thông số Pi'}), search({query:'Thông  số Pi'})]);
  assert.equal(first, second);
  assert.equal(await search({query:'Thông số Pi'}), first);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].input.store, false);
  assert.equal(calls[0].input.tools[0].user_location.country, 'VN');
  assert.equal(calls[0].options.maxRetries, 0);
  assert.match(first, /\[success\].*OpenAI Web Search/s);
  assert.match(first, /Thông số mẫu/);
  assert.equal(first.match(/https:\/\/vendor\.example\/pi/g).length, 1);
  assert.doesNotMatch(first, /utm_source|javascript:/);
  assert.ok(!webSearchTools.some(tool => tool.function.name === 'webSearch'));
});

test('explicit OpenAI news stays on OpenAI, requests date evidence and never calls Google RSS', async () => {
  const answer = await search({query:'Tin Việt Nam', search_type:'news'});
  const call = calls.at(-1);
  assert.equal(call.provider, 'openai');
  assert.equal(JSON.parse(call.input.input).type, 'news');
  assert.match(call.input.instructions, /publication dates from event dates/);
  assert.match(answer, /OpenAI Web Search/);
  assert(calls.every(c => c.provider === 'openai'));
});

test('explicit OpenAI failure is visible, never uses another provider or caches an error', async () => {
  nativeFails = true;
  assert.match(await search({query:'Thử fallback'}), /^\[error\].*OpenAI/s);
  assert.match(await search({query:'Thử nguồn bị chặn'}), /^\[error\]/);
  const before = calls.length;
  assert.match(await search({query:'Thử nguồn bị chặn'}), /^\[error\]/);
  assert.ok(calls.length > before);
  nativeFails = 429;
  assert.match(await search({query:'Kiểm tra hết hạn mức'}), /hạn mức/);
  nativeFails = 401;
  assert.match(await search({query:'Kiểm tra quyền API'}), /API key/);
  const callsBeforeInvalid = calls.length;
  assert.match(await search({query:'Tìm trong các website', search_type:'sites'}), /site:ten-mien/);
  assert.match(await search({query:' '.repeat(10)}), /^\[error\]/);
  assert.equal(calls.length, callsBeforeInvalid);
  assert(calls.every(c => c.provider === 'openai'));
});
