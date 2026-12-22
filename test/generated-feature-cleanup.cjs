const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
test('startup cleanup preserves personal memory and saved generated source while clearing transient data',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'vira-code-cleanup-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 for(const [name,content]of [['memory/facts.json','memory'],['features/example/current.json','code'],['recordings/old.wav','transient']]){
  const file=path.join(root,'data',name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,content);
 }
 const exports={};vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../dist/utils/dir.js'),'utf8'),{
  exports,__dirname:path.join(root,'dist/utils'),process:{env:{CLEAN_DATA_FOLDER_ON_START:'true'}},console:{log(){}},
  require:id=>id==='dotenv'?{config(){}}:require(id),
 });
 assert.equal(fs.readFileSync(path.join(root,'data/features/example/current.json'),'utf8'),'code');
 assert.equal(fs.readFileSync(path.join(root,'data/memory/facts.json'),'utf8'),'memory');
 assert(!fs.existsSync(path.join(root,'data/recordings/old.wav')));
});
