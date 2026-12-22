const {test}=require('node:test');
const assert=require('node:assert/strict');
const cp=require('node:child_process');
let request,closed=false;
cp.execFile=(bin,args,options,done)=>{
 assert.equal(bin,'python3');assert(args[0].endsWith('/python/web_reader.py'));assert(options.timeout<=80000);
 return {stdin:{end(data){request=JSON.parse(data);setImmediate(()=>done(null,JSON.stringify({status:'partial',evidence:[{url:'https://school.example/k26.jpg',text:'OCR evidence'}],errors:[]})));},on(){}}};
};
const {readWebsite,websiteReaderTools}=require('../dist/config/website-reader-tools');
test('named-site and document tools are registered and preserve partial evidence',async()=>{
 assert.deepEqual(websiteReaderTools.map(t=>t.function.name),['read_website','read_web_document']);
 const result=await readWebsite({url:'https://school.example/',query:'Tết 2027',max_pages:100},'research');
 assert.equal(request.max_pages,30);assert.equal(request.mode,'research');assert.match(result,/\[success\].*No match does not prove absence/s);assert.match(result,/partial/);assert.match(result,/school.example/);
 assert.match(await readWebsite({url:'file:///etc/passwd'},'read'),/^\[error\]/);
});
