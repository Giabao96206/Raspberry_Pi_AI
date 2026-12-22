const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
let child;
const original = Module._load;
Module._load = function(id, parent, main) {
  if (id === 'child_process' && parent?.filename.endsWith('/device/distance-sensor.js')) return { spawn() {
    child = new EventEmitter(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
    child.stdin = { end() {} }; child.exitCode = 0; child.kill = () => {};
    return child;
  } };
  return original.call(this, id, parent, main);
};
const { DistanceSensorService } = require('../dist/device/distance-sensor');
Module._load = original;
const sample = mm => child.stdout.write(JSON.stringify({ mm, at: Date.now() / 1000 }) + '\n');
const tick = () => new Promise(resolve => setImmediate(resolve));
test('8190/8191 never become metres of clearance; a valid sample resolves the waiting sensor read', async t => {
  const sensor = new DistanceSensorService(); t.after(() => sensor.close());
  let resolved = false;
  const reading = sensor.sample().then(value => { resolved = true; return value; });
  sample(8190); sample(8191); sample(null); await tick();
  assert.equal(resolved, false);
  sample(393);
  assert.equal((await reading).value, 39.3);
  sample(8190);
  let nextResolved = false;
  const next = sensor.sample().then(value => { nextResolved = true; return value; });
  await tick(); assert.equal(nextResolved, false, 'Invalid readings must also clear the earlier valid cache');
  sample(405); assert.equal((await next).value, 40.5);
});
