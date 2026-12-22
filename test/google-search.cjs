const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
process.env.WEB_SEARCH_PROVIDER = 'google';
process.env.WEB_SEARCH_ENABLED = 'true';
process.env.GOOGLE_SEARCH_API_KEY = '';
process.env.GOOGLE_SEARCH_CX = '';
let blocked = false;
const calls = [];
const cp = require('node:child_process');
cp.spawn = (bin, args) => {
  calls.push({bin,args});
  const child = new EventEmitter();
  child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.kill = () => true;
  setImmediate(() => {
    if (blocked) child.stderr.emit('data', 'Google yêu cầu CAPTCHA');
    else child.stdout.emit('data', JSON.stringify({source:'Google Search (Chromium)',results:[{title:'Nguồn chính thức',url:'https://example.org/source',snippet:'Thông tin đã tìm thấy'}]}));
    child.emit('close', blocked ? 1 : 0);
  });
  return child;
};
const stub = (file, exports) => { require.cache[require.resolve(file)] = {exports}; };
stub('../dist/cloud-api/openai/openai', {openai:{responses:{create(){assert.fail('Google must not call paid OpenAI search');}}}});
stub('../dist/cloud-api/proxy-fetch', {proxyFetch(){assert.fail('Google browser mode must not fall back to other providers');}});
const search = require('../dist/config/web-search').webSearchTools.find(t=>t.function.name==='web_search').func;
test('Google browser results are cached and never call paid search; blocked searches return errors', async()=>{
 const first=await search({query:'Google browser test'});
 assert.match(first,/\[success\].*Google Search.*Thông tin đã tìm thấy/s);
 assert.equal(await search({query:'Google browser test'}),first);assert.equal(calls.length,1);
 assert(calls[0].args[0].endsWith('/scripts/google-search.cjs'));
 blocked=true;assert.match(await search({query:'Google blocked test'}),/^\[error\].*CAPTCHA/s);
 assert.equal(calls.length,2);
});
