const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
require('ts-node/register');
const { cameraStream } = require('../src/device/camera-stream');

test('latest JPEG stream skips duplicate frames, ignores stale files and stops cleanly', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vira-camera-stream-'));
  const file = path.join(dir, 'camera.jpg');
  const publish = async value => { await fs.writeFile(file + '.tmp', value); await fs.rename(file + '.tmp', file); };
  let stream;
  try {
    await publish('first-jpeg');
    stream = cameraStream(() => file, () => true);
    const iterator = stream[Symbol.asyncIterator]();
    assert.match((await iterator.next()).value.toString(), /Content-Length: 10\r\n\r\nfirst-jpeg/);
    let delivered = false;
    const next = iterator.next().then(value => { delivered = true; return value; });
    await delay(80);
    assert.equal(delivered, false, 'Unchanged file must not resend');
    await fs.utimes(file, new Date(0), new Date(0));
    await delay(40);
    assert.equal(delivered, false, 'Stale image is never sent as live');
    await publish('newest-jpeg');
    assert.match((await next).value.toString(), /newest-jpeg/);
    await iterator.return();
    assert(stream.destroyed);
  } finally { stream?.destroy(); await fs.rm(dir, { recursive: true, force: true }); }
});

test('slow readers have bounded buffering and receive recent frames after resuming', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vira-camera-slow-'));
  const file = path.join(dir, 'camera.jpg');
  const bytes = Buffer.alloc(80 * 1024, 42);
  await fs.writeFile(file, bytes);
  const stream = cameraStream(() => file, () => true);
  try {
    stream.read(0);
    await delay(100);
    assert(stream.readableLength <= bytes.length + 200);
    await fs.writeFile(file + '.tmp', 'latest-frame'); await fs.rename(file + '.tmp', file);
    const iterator = stream[Symbol.asyncIterator]();
    await iterator.next();
    assert.match((await iterator.next()).value.toString(), /latest-frame/);
    await iterator.return();
  } finally { stream.destroy(); await fs.rm(dir, { recursive: true, force: true }); }
});
