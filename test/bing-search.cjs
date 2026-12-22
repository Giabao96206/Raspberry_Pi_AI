const {test}=require('node:test');
const assert=require('node:assert/strict');
process.env.WEB_SEARCH_PROVIDER='bing';process.env.WEB_SEARCH_ENABLED='true';
let blocked=false;const calls=[];
const stub=(file,exports)=>{require.cache[require.resolve(file)]={exports}};
stub('../dist/cloud-api/openai/openai',{openai:{responses:{create(){assert.fail('No paid OpenAI search')}}}});
stub('../dist/cloud-api/proxy-fetch',{async proxyFetch(address){
 const url=new URL(address);calls.push(url);assert.equal(url.hostname,'www.bing.com');
 if(url.pathname==='/news/search')return new Response('<rss><channel><item><title>Tin h&#244;m nay</title><link>https://www.bing.com/news/apiclick.aspx?url=https%3A%2F%2Fnews.example%2Ftoday</link><description>Nội dung tin</description><pubDate>Mon, 21 Dec 2026 06:30:00 GMT</pubDate><News:Source>Báo mẫu</News:Source></item></channel></rss>');
 if(blocked)return new Response('<html>CAPTCHA</html>');
 return new Response('<rss><channel><item><title>Pi &amp; phần mềm</title><link>https://www.raspberrypi.com/software/</link><description><![CDATA[Thông tin <b>chính thức</b>]]></description></item><item><title>Trùng</title><link>https://www.raspberrypi.com/software/</link></item><item><title>Sai</title><link>javascript:alert(1)</link></item></channel></rss>');
}});
const search=require('../dist/config/web-search').webSearchTools.find(t=>t.function.name==='web_search').func;
test('Bing RSS uses real source links, caches/coalesces, and never calls paid search',async()=>{
 const [a,b]=await Promise.all([search({query:'Pi miễn phí'}),search({query:'Pi miễn phí'})]);assert.equal(a,b);assert.equal(await search({query:'Pi miễn phí'}),a);assert.equal(calls.length,1);
 assert.equal(calls[0].searchParams.get('format'),'rss');assert.match(a,/\[success\].*Bing RSS.*Thông tin chính thức/s);assert.equal(a.match(/https:\/\/www.raspberrypi.com\/software\//g).length,1);assert.doesNotMatch(a,/javascript:/);
 blocked=true;assert.match(await search({query:'Bing blocked'}),/^\[error\]/);assert.equal(calls.length,2);
 assert.match(await search({query:'Sites',search_type:'sites'}),/site:/);assert.equal(calls.length,2);
});

test('Bing news uses the news endpoint, publisher URL and supplied timestamp without Google fallback',async()=>{
 const answer=await search({query:'Tin hôm nay 21/12/2026',search_type:'news'});
 assert.equal(calls.at(-1).pathname,'/news/search');assert.match(answer,/Bing News RSS/);assert.match(answer,/Tin hôm nay/);assert.doesNotMatch(answer,/&#/);
 assert.match(answer,/https:\/\/news\.example\/today/);assert.match(answer,/Source: Báo mẫu/);
 assert.match(answer,/Published: 2026-12-21T06:30:00.000Z/);assert.doesNotMatch(answer,/apiclick|Google/);
});
