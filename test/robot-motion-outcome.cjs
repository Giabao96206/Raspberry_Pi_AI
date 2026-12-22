const { test } = require('node:test');
const assert = require('node:assert/strict');
const { observeRobotMotion } = require('../dist/device/robot-motion-outcome');
const status = (state, motion = 'S', reason = '') => ({
  motion, motion_plan: { id: 'requested-plan', state, step_index: 0, reason },
});
const accepted = { accepted: true, status: status('running') };

test('accepted stationary command exposes the actual 169mm obstacle outcome instead of claiming motion', async () => {
  let clock = 0, reads = 0;
  const result = await observeRobotMotion(accepted, async () => ++reads === 1
    ? status('running') : status('blocked', 'S', 'distance sensor: 169 mm'), () => true,
  { now: () => clock, sleep: async ms => { clock += ms; } });
  assert.equal(reads, 2);
  assert.equal(result.plan.state, 'blocked');
  assert.equal(result.plan.reason, 'distance sensor: 169 mm');
  assert.equal(result.status.motion, 'S');
});

test('forward plan returns observed completion and a final stop', async () => {
  let reads = 0;
  const result = await observeRobotMotion(accepted, async () => ++reads === 1
    ? status('running', 'F') : status('completed'), () => true, { sleep: async () => {} });
  assert.equal(result.plan.state, 'completed');
  assert.equal(result.status.motion, 'S');
});

test('long or waiting plan has bounded observation and retains its actual state', async () => {
  let clock = 0;
  const result = await observeRobotMotion(accepted, async () => status('running'), () => true,
    { timeoutMs: 300, now: () => clock, sleep: async ms => { clock += ms; } });
  assert.equal(clock, 300);
  assert.equal(result.plan.state, 'running');
  assert.equal(result.status.motion, 'S');
});

test('interruption and replacement never report a newer plan as the old command outcome', async () => {
  await assert.rejects(observeRobotMotion(accepted, async () => ({ motion_plan: { id: 'newer-plan', state: 'completed' } }), () => true), /Kế hoạch đã thay đổi/);
  let current = true;
  await assert.rejects(observeRobotMotion(accepted, async () => { current = false; return status('completed'); }, () => current), /bị người dùng ngắt/);
});

test('the actual tool returns error with the stop reason for a blocked forward request, without resubmitting', async () => {
  process.env.ROBOT_NAV_ENABLED = 'true';
  const stub = (id, exports) => { require.cache[require.resolve(id)] = { exports }; };
  let plugin, submissions = 0;
  stub('../dist/config/device-features', { currentDeviceAction: () => () => true });
  stub('../dist/device/display', { display: async () => {} });
  stub('../dist/plugin/registry', { pluginRegistry: { register: value => { plugin = value; } } });
  stub('../dist/device/robot-navigation', { robotNavigationService: {
    runMotionPlan: async steps => { submissions++; assert.deepEqual(steps, [{ action: 'forward', seconds: 3 }]); return accepted; },
    getStatus: async () => status('blocked', 'S', 'distance sensor: 169 mm'),
  } });
  require('../dist/plugin/builtin/robot-navigation-tools').registerRobotNavigationToolsPlugin();
  const tools = plugin.activate({ env: { ROBOT_MOTION_REQUIRE_DISTANCE_SENSOR: 'false' } }).getTools();
  const capabilities = await tools.find(t => t.function.name === 'getRobotMotionCapabilities').func();
  assert.match(capabilities, /"distanceSensorRequired": false/);
  const tool = tools.find(t => t.function.name === 'runRobotMotion');
  const reply = await tool.func({ steps: [{ action: 'forward', seconds: 3 }] });
  assert.match(reply, /^\[error\]/);
  assert.match(reply, /169 mm/);
  assert.match(reply, /Chưa hoàn thành lệnh/);
  assert.equal(submissions, 1);
});
