const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { completeResponseTurn, resetResponseTurns, useResponsesForTools } = require('../dist/cloud-api/openai/response-turn');
beforeEach(resetResponseTurns);
const tool = { type: 'function', function: { name: 'fakeAction', description: 'Fake only', parameters: { type: 'object', properties: {} } } };
const options = { model: 'gpt-5.6-luna', messages: [{ role: 'user', content: 'Hello' }], tools: [tool], stream: false, onText() {} };
const call = { type: 'function_call', id: 'fc_internal', call_id: 'call_1', name: 'fakeAction', arguments: '{"value":"one"}' };
test('Responses is selected for GPT-5.6 tool calls and legacy providers keep their existing endpoint', () => {
  assert.equal(useResponsesForTools('gpt-5.6-luna', true), true);
  assert.equal(useResponsesForTools('gpt-5', true), false);
  assert.equal(useResponsesForTools('gpt-5.6-luna', false), false);
});
test('tool call IDs and encrypted reasoning survive follow-ups without entering transcripts', async () => {
  const requests = [];
  const reasoning = { id: 'rs_one', type: 'reasoning', summary: [], encrypted_content: 'fake-encrypted-content' };
  const client = { responses: { create: async input => {
    requests.push(input);
    return { status: 'completed', output: requests.length === 1 ? [reasoning, call] : [] };
  } } };
  const first = await completeResponseTurn(client, { ...options, forcedTool: 'fakeAction' });
  assert.equal(first.functionCalls[0].id, 'call_1', 'Never use the internal fc item ID for tool outputs');
  assert.equal(requests[0].store, false);
  assert.equal(requests[0].tools[0].strict, false, 'Optional legacy function parameters remain optional');
  assert.deepEqual(requests[0].tool_choice, { type: 'function', name: 'fakeAction' });
  const messages = [...options.messages, { role: 'assistant', content: '', tool_calls: first.functionCalls }, { role: 'tool', content: '[success] fake', tool_call_id: 'call_1' }];
  await completeResponseTurn(client, { ...options, messages });
  assert.deepEqual(requests[1].input.slice(-3), [reasoning, callWithoutItemId(call), { type: 'function_call_output', call_id: 'call_1', output: '[success] fake' }]);
  assert.doesNotMatch(JSON.stringify(messages), /encrypted_content|fake-encrypted-content/);
  resetResponseTurns();
  await completeResponseTurn(client, { ...options, messages });
  assert(!requests[2].input.some(item => item.type === 'reasoning'));
});
function callWithoutItemId({ id, ...rest }) { return rest; }
test('streamed text remains incremental and only completed calls can execute', async () => {
  const chunks = [];
  const client = { responses: { create: async function* () {
    yield { type: 'response.output_text.delta', delta: 'Đang ' };
    yield { type: 'response.output_text.delta', delta: 'làm.' };
    yield { type: 'response.completed', response: { status: 'completed', output: [
      { type: 'message', content: [{ type: 'output_text', text: 'Đang làm.' }] }, call,
    ] } };
  } } };
  const result = await completeResponseTurn(client, { ...options, stream: true, onText: text => chunks.push(text) });
  assert.deepEqual(chunks, ['Đang ', 'làm.']);
  assert.equal(result.answer, 'Đang làm.');
  assert.equal(result.functionCalls.length, 1);
  client.responses.create = async function* () {
    yield { type: 'response.output_item.done', item: call };
    yield { type: 'response.incomplete', response: { status: 'incomplete' } };
  };
  await assert.rejects(completeResponseTurn(client, { ...options, stream: true }), /chưa hoàn tất/);
});
test('image inputs retain their payload and no server-side response storage is used', async () => {
  let request;
  const client = { responses: { create: async input => { request = input; return { status: 'completed', output: [] }; } } };
  await completeResponseTurn(client, { ...options, messages: [{ role: 'user', content: [
    { type: 'text', text: 'Ảnh này là gì?' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,FAKE' } },
  ] }] });
  assert.deepEqual(request.input[0].content, [{ type: 'input_text', text: 'Ảnh này là gì?' }, { type: 'input_image', image_url: 'data:image/png;base64,FAKE', detail: 'auto' }]);
  assert.equal(request.previous_response_id, undefined);
});
