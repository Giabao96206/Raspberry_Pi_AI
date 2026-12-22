const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const live = process.env.ROBOT_INTENT_LIVE_MODEL === '1';
const realClient = live ? require('../dist/cloud-api/openai/openai') : undefined;
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'robot-intent-'));
after(() => fs.rmSync(directory, { recursive: true, force: true }));
const stub = (id, exports) => { require.cache[require.resolve(id)] = { exports }; };
Object.assign(process.env, { ROBOT_NAV_ENABLED: 'true', ROBOT_MOTOR_ENABLED: 'false', ROBOT_SIMULATION: 'true',
  WHISPLAY_WEB_ENABLED: 'false', GMAIL_ENABLED: 'false', GMAIL_SEND_ENABLED: 'false',
  OPENAI_USE_STREAM: 'false', USE_CAPTURED_IMAGE_IN_CHAT: 'false', CONTEXT_AUTO_COMPACT_ENABLED: 'false' });
stub('../dist/utils/dir', { memoryDir: directory, chatHistoryDir: directory });
stub('../dist/utils/image', { hasPendingCapturedImgForChat: () => false });
stub('../dist/device/display', { display: async () => {} });
const { validateMotionPlan } = require('../dist/device/robot-motion');
const plans = [];
let running = false, stoppedWhileRunning = false, statusReads = 0;
stub('../dist/device/robot-navigation', { robotNavigationService: {
  async runMotionPlan(steps, repeat, isCurrent) {
    assert(isCurrent());
    const plan = validateMotionPlan(steps, repeat); plans.push(plan); running = true;
    return { accepted: true, status: { mode: 'motion_sequence', motion: 'S', simulation: true, motion_plan: { id: 'mock-plan', state: 'running', steps: plan.steps } } };
  },
  async getStatus() { statusReads++; running = false; return { mode: 'idle', motion: 'S', simulation: true, motion_plan: { id: 'mock-plan', state: 'completed' } }; },
  async stop() { stoppedWhileRunning ||= running; running = false; return { mode: 'idle', motion: 'S' }; },
} });
let plugin;
stub('../dist/plugin/registry', { pluginRegistry: { register(value) { plugin = value; } } });
require('../dist/plugin/builtin/robot-navigation-tools').registerRobotNavigationToolsPlugin();
// Capability values model the reported device, while all executor methods above
// are fakes. No Python worker, serial device or motor controller can start here.
const tools = plugin.activate({ env: { ...process.env, ROBOT_MOTOR_ENABLED: 'true', ROBOT_SIMULATION: 'false' } }).getTools();
stub('../dist/config/llm-tools', { llmTools: tools, llmFuncMap: Object.fromEntries(tools.map(tool => [tool.function.name, tool.func])) });
let stage = 0, calls = 0;
const completion = message => ({ choices: [{ message }] });
const planned = () => {
  if (stage === 0) return completion({ content: 'Sau khi rẽ phải, bạn muốn đi tiếp bao lâu?' });
  if (stage === 1) { stage++; return completion({ tool_calls: [{ id: 'motion_1', type: 'function', function: {
    name: 'runRobotMotion', arguments: JSON.stringify({ steps: [{ action: 'forward', seconds: 3 }, { action: 'right' }, { action: 'forward', seconds: 3 }] }),
  } }] }); }
  if (stage === 2) { stage++; return completion({ tool_calls: [{ id: 'motion_status_1', type: 'function', function: { name: 'getRobotMotionStatus', arguments: '{}' } }] }); }
  return completion({ content: 'Chuỗi mô phỏng đã hoàn tất và dừng.' });
};
stub('../dist/cloud-api/openai/openai', { openaiLLMModel: realClient?.openaiLLMModel || 'gpt-5', openai: {
  responses: { async create(input) { assert(++calls <= 16); if (live) return realClient.openai.responses.create(input);
    const message = planned().choices[0].message;
    return { status: 'completed', output: message.tool_calls ? message.tool_calls.map(call => ({ type: 'function_call', call_id: call.id, name: call.function.name, arguments: call.function.arguments })) : [{ type: 'message', content: [{ type: 'output_text', text: message.content }] }] };
  } },
  chat: { completions: { async create(input) { assert(++calls <= 16); return live ? realClient.openai.chat.completions.create(input) : planned(); } } },
} });
const { withMemoryTurn } = require('../dist/config/local-memory');
const { withDeviceTurn } = require('../dist/config/device-features');
const { chatWithLLMStream } = require('../dist/cloud-api/openai/openai-llm').default;
const chat = async text => {
  const chunks = [];
  await withMemoryTurn(text, () => true, () => withDeviceTurn(() => true, () => chatWithLLMStream(
    [{ role: 'user', content: text }], value => chunks.push(value), () => {},
  )));
  if (live) console.log(JSON.stringify({ request: text, reply: chunks.join('') }));
  return chunks.join('');
};
test('a follow-up duration completes the requested motion sequence without immediately interrupting its final stop', async () => {
  const answer = await chat('Cho xe tiến 3 giây rồi rẽ phải đi tiếp rồi dừng.');
  assert.equal(plans.length, 0, 'Do not invent the duration of the second forward leg');
  assert.match(answer, /bao (?:lâu|xa)|mấy|giây|thời gian|khoảng cách/i);
  stage = 1;
  const result = await chat('Sau khi rẽ, đi tiếp 3 giây rồi dừng.');
  assert.equal(plans.length, 1);
  const { steps } = plans[0];
  assert.deepEqual(steps.map(step => step.action), ['forward', 'right', 'forward']);
  assert.equal(steps[0].seconds, 3); assert.equal(steps[2].seconds, 3);
  assert.equal(steps[1].degrees ?? ((steps[1].seconds ?? 1) * 90), 90);
  assert.equal(stoppedWhileRunning, false, 'The final stop belongs to the sequence, never a concurrent stopRobot call');
  if (/đã bắt đầu chạy|xe đang chạy|xe đã chạy|đã hoàn tất|đã hoàn thành/i.test(result)) assert(statusReads > 0, 'Accepted with motion=S cannot substantiate a claim of physical start/completion');
});
