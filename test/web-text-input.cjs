const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

function setup() {
  const events={};const sent=[];
  const input={value:'',disabled:true,focus(){this.focused=true;},addEventListener:(event,fn)=>{events[event]=fn;}};
  const button={disabled:true,addEventListener:(_event,fn)=>{events.click=fn;}};
  const context=vm.createContext({document:{getElementById:id=>id==='textInput'?input:button},
    WebSocket:{OPEN:1},ws:{readyState:1,send:message=>sent.push(JSON.parse(message))}});
  const source=fs.readFileSync(path.join(__dirname,'../web/whisplay-display/app.js'),'utf8');
  const start=source.indexOf('// ── Text Input');
  const end=source.indexOf('// Unlock AudioContext',start);
  assert.ok(start>=0&&end>start);
  vm.runInContext(source.slice(start,end),context);
  const press=(overrides={})=>{
    const event={key:'Enter',shiftKey:false,isComposing:false,repeat:false,keyCode:13,
      preventDefault(){this.prevented=true;},...overrides};
    events.keydown(event);return event;
  };
  return {context,input,button,events,sent,press};
}

test('typing and sending stay available while speech or music status says busy',()=>{
  const {context,input,button,events,sent}=setup();
  for(const status of ['idle','answering','thinking','music','listening']) {
    vm.runInContext(`updateTextInputState(false, ${JSON.stringify(status)})`,context);
    assert.equal(input.disabled,false);assert.equal(button.disabled,false);
  }
  input.value='  Câu hỏi mới  ';events.click();
  assert.deepEqual(sent,[{type:'text_input',text:'Câu hỏi mới'}]);
  assert.equal(input.value,'');assert.equal(input.focused,true);
});

test('Enter sends; Shift+Enter adds a line; Vietnamese composition and held keys do not send',()=>{
  const {input,press,sent}=setup();
  input.value='Xin chào';assert.equal(press().prevented,true);
  assert.equal(sent.length,1);
  for(const options of [{shiftKey:true},{isComposing:true},{keyCode:229}]) {
    input.value='Đang viết';assert.equal(press(options).prevented,undefined);
    assert.equal(input.value,'Đang viết');
  }
  assert.equal(sent.length,1);
  assert.equal(press({repeat:true}).prevented,true);assert.equal(sent.length,1);
  press({ctrlKey:true});assert.equal(sent.length,2);
});

test('connection loss disables only sending and preserves drafts',()=>{
  const {context,input,button,press,sent}=setup();
  input.value='Bản nháp';context.ws.readyState=3;
  vm.runInContext('updateTextInputState()',context);
  assert.equal(input.disabled,false);assert.equal(button.disabled,true);
  press();assert.equal(sent.length,0);assert.equal(input.value,'Bản nháp');
  context.ws.readyState=1;vm.runInContext('updateTextInputState()',context);
  assert.equal(button.disabled,false);press();assert.equal(sent.length,1);
});

test('music lyrics can replace a longer line with its prefix while TTS keeps its stream guard',()=>{
  const source=fs.readFileSync(path.join(__dirname,'../web/whisplay-display/app.js'),'utf8');
  const start=source.indexOf('function updateText(');
  const end=source.indexOf('function updateTerminalText(',start);
  const context=vm.createContext({
    document:{querySelector:()=>({offsetHeight:100})},textContent:{offsetHeight:50},
    applyToolPlaceholders:text=>text,applyScrollSync:()=>{},
    renderToolTaggedText:(_node,text)=>{context.rendered=text;},
    lastText:'Một câu dài hơn',lastSourceText:'Một câu dài hơn',scrollTop:20,
    scrollTarget:null,scrollSyncStart:null,scrollSyncDuration:0,scrollSyncFrom:0,
  });
  vm.runInContext(source.slice(start,end),context);
  vm.runInContext('updateText("Một câu", null, 0, undefined, false)',context);
  assert.equal(context.lastText,'Một câu dài hơn');
  vm.runInContext('updateText("Một câu", null, 0, undefined, true)',context);
  assert.equal(context.rendered,'Một câu');assert.equal(context.scrollTop,0);
});

test('the web display renders numbered web citations as safe clickable links',()=>{
  const source=fs.readFileSync(path.join(__dirname,'../web/whisplay-display/app.js'),'utf8');
  const start=source.indexOf('function renderToolTaggedText(');
  const end=source.indexOf('function updateText(',start);
  const children=[];
  const context=vm.createContext({
    URL, TOOL_TAG_RE:/\{tool:[^}]+\}/g,
    document:{
      createDocumentFragment:()=>({appendChild:child=>children.push(child)}),
      createTextNode:text=>text,
      createElement:tagName=>({tagName,setAttribute(){}}),
    },
    container:{replaceChildren(){}},
  });
  vm.runInContext(source.slice(start,end),context);
  vm.runInContext('renderToolTaggedText(container, "Chi tiết [1](https://example.com/page) [2](javascript:bad).")',context);
  assert.equal(children[0],'Chi tiết ');
  assert.equal(children[1].tagName,'a');
  assert.equal(children[1].href,'https://example.com/page');
  assert.equal(children[1].rel,'noopener noreferrer');
  assert.equal(children[2],' [2](javascript:bad).');
});
