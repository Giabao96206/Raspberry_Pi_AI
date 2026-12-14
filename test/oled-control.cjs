const {test}=require('node:test');const assert=require('node:assert/strict');
const Module=require('node:module'),{EventEmitter}=require('node:events'),{PassThrough}=require('node:stream');
let child,writes=[];
const original=Module._load;
Module._load=function(id,parent,main){
 if(id==='child_process'&&parent?.filename.endsWith('/device/oled-display.js'))return {spawn(){
  child=new EventEmitter();child.stdin=new PassThrough();child.stdout=new PassThrough();child.stderr=new PassThrough();child.killed=false;child.exitCode=null;child.kill=()=>{};
  child.stdin.on('data',data=>writes.push(JSON.parse(data.toString())));return child;
 }};
 return original.call(this,id,parent,main);
};
const {OledDisplayService,validateOledControl}=require('../dist/device/oled-display');Module._load=original;
test('OLED only reports acknowledged changes, and optional hardware failure remains nonfatal',async()=>{
 const before=process.env.OLED_ENABLED;process.env.OLED_ENABLED='true';const service=new OledDisplayService();
 try{
  await assert.rejects(service.control({mode:'text',text:'Xin chào Gia Bảo'}),/sẵn sàng/);
  child.stdout.write('{"event":"ready"}\n');
  const pending=service.control({mode:'text',text:'Xin chào Gia Bảo'});const call=writes.at(-1);
  assert.deepEqual((await service.control({mode:'get'})).override,{mode:'auto'});
  service.updateDisplay({status:'thinking',text:'Automatic update'});
  child.stdout.write(JSON.stringify({event:'control_ack',id:call.id,ok:true,result:{mode:'text'}})+'\n');await pending;
  assert.equal((await service.control({mode:'get'})).override.text,'Xin chào Gia Bảo');
  const failure=service.control({mode:'expression',expression:'happy'});const id=writes.at(-1).id;
  child.stdout.write(JSON.stringify({event:'control_ack',id,ok:false,error:'I2C unavailable'})+'\n');await assert.rejects(failure,/I2C/);
  assert.equal((await service.control({mode:'get'})).override.mode,'text');
  const stopped=service.control({mode:'off'});child.emit('exit',1,null);await assert.rejects(stopped,/dừng/);
  assert.equal((await service.control({mode:'get'})).ready,false);
 }finally{service.close();if(before===undefined)delete process.env.OLED_ENABLED;else process.env.OLED_ENABLED=before;}
});
test('OLED schema bounds parameters and strips unrelated commands',()=>{
 assert.deepEqual(validateOledControl({mode:'off',command:'reboot',approved:true}),{mode:'off'});
 for(const request of [{mode:'text',text:''},{mode:'expression',expression:'whatever'},{mode:'off',contrast:256},{mode:'off',duration_seconds:-1},{mode:'off',font_size:33}])assert.throws(()=>validateOledControl(request));
});
