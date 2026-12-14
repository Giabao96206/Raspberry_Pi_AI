const {test}=require('node:test');
const assert=require('node:assert/strict');
const {getChatReasoningOptions}=require('../dist/cloud-api/openai/chat-options');

test('GPT-5.5 aliases/snapshots preserve low effort and accept only supported values',()=>{
  for(const model of ['gpt-5.5','gpt-5.5-2026-04-23']){
    assert.deepEqual(getChatReasoningOptions(model),{reasoning_effort:'low'});
    for(const effort of ['low','medium','high'])assert.deepEqual(getChatReasoningOptions(model,effort),{reasoning_effort:effort});
    assert.deepEqual(getChatReasoningOptions(model,'minimal'),{reasoning_effort:'low'});
    assert.deepEqual(getChatReasoningOptions(model,'invalid'),{reasoning_effort:'low'});
  }
});
test('legacy model validation stays separate and unrelated models receive no effort override',()=>{
  assert.deepEqual(getChatReasoningOptions('gpt-5','minimal'),{reasoning_effort:'minimal'});
  assert.deepEqual(getChatReasoningOptions('gpt-5-2025-08-07','none'),{reasoning_effort:'low'});
  for(const model of ['gpt-4.1-mini','gpt-5.5-pro','gpt-5.5-custom','other'])assert.deepEqual(getChatReasoningOptions(model),{});
});

test('GPT-5.5 Chat Completions function tools use API-required none, while non-tool calls preserve effort',()=>{
  for(const model of ['gpt-5.5','gpt-5.5-2026-04-23']){
    assert.deepEqual(getChatReasoningOptions(model,'low',true),{reasoning_effort:'none'});
    assert.deepEqual(getChatReasoningOptions(model,'high',true),{reasoning_effort:'none'});
    assert.deepEqual(getChatReasoningOptions(model,'low',false),{reasoning_effort:'low'});
  }
  assert.deepEqual(getChatReasoningOptions('gpt-5','low',true),{reasoning_effort:'low'});
});

test('GPT-5.6 Luna honors none for low-cost chat/tools and accepts documented efforts independently',()=>{
 for(const model of ['gpt-5.6-luna','gpt-5.6-luna-2026-07-09']){
  for(const tools of [false,true])for(const effort of ['none','low','medium','high','xhigh','max'])assert.deepEqual(getChatReasoningOptions(model,effort,tools),{reasoning_effort:effort});
  assert.deepEqual(getChatReasoningOptions(model,'invalid'),{reasoning_effort:'none'});
 }
 assert.deepEqual(getChatReasoningOptions('gpt-5.6-luna-custom','none'),{});
});
