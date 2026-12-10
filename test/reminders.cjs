const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { test, after } = require('node:test');

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'whisplay-reminders-'));
after(() => fs.rmSync(directory, { recursive: true, force: true }));
process.env.REMINDERS_ENABLED = 'true';
process.env.REMINDERS_TIMEZONE = 'Asia/Ho_Chi_Minh';
const dir = require.resolve('../dist/utils/dir');
require.cache[dir] = { exports: { memoryDir: directory } };
const { ReminderStore, reminderStore, startReminders } = require('../dist/config/reminders');
const { addReminderTools } = require('../dist/config/reminder-tools');
const { withMemoryTurn } = require('../dist/config/local-memory');

const start = Date.parse('2026-12-06T16:30:00Z'); // Sunday at 23:30 in Viet Nam.

test('weekly schedule survives restart, includes the selected weekdays and cancels the whole series', () => {
  const file = path.join(directory, 'weekly.json');
  const store = new ReminderStore(file, 'Asia/Ho_Chi_Minh');
  const scheduled = store.create({ title: 'Học Toán', time: '07:00', repeat: 'weekly', weekdays: [1, 3] }, start);
  assert.equal(scheduled.when, '2026-12-07 07:00 (Asia/Ho_Chi_Minh)');
  assert.equal(store.create({ title: 'Học Toán', time: '07:00', repeat: 'weekly', weekdays: [3, 1] }, start).id, scheduled.id);

  const reopened = new ReminderStore(file, 'Asia/Ho_Chi_Minh');
  const week = reopened.list('tomorrow', 7, start);
  assert.deepEqual(week.reminders.map(item => item.when.slice(0, 16)), ['2026-12-07 07:00', '2026-12-09 07:00']);
  const monday = Date.parse('2026-12-07T00:00:00Z');
  assert.deepEqual(reopened.takeDue(monday - 1), []);
  assert.deepEqual(reopened.takeDue(monday), ['Học Toán']);
  assert.deepEqual(reopened.takeDue(monday + 1), []);
  assert.equal(reopened.list(undefined, undefined, monday).reminders[0].when, '2026-12-09 07:00 (Asia/Ho_Chi_Minh)');
  reopened.cancel(scheduled.id);
  assert.equal(new ReminderStore(file, 'Asia/Ho_Chi_Minh').list(undefined, undefined, monday).total, 0);
});

test('once and daily reminders catch up only inside the grace window', () => {
  const store = new ReminderStore(path.join(directory, 'recovery.json'), 'Asia/Ho_Chi_Minh');
  assert.throws(() => store.create({title: 'Sai ngày', date: '2026-02-30', time: '07:00'}, start), /Ngày/);
  assert.throws(() => store.create({title: 'Đã qua', date: 'today', time: '23:00'}, start), /chưa qua/);
  store.create({title: 'Lịch cũ', afterMinutes: 1}, start);
  store.create({title: 'Hằng ngày', time: '07:00', repeat: 'daily'}, start);
  const wednesday = Date.parse('2026-12-09T00:05:00Z');
  assert.deepEqual(store.takeDue(wednesday), ['Hằng ngày']);
  assert.deepEqual(store.takeDue(wednesday + 1), []);
  assert.equal(store.list(undefined, undefined, wednesday).reminders[0].when, '2026-12-10 07:00 (Asia/Ho_Chi_Minh)');
});

test('the scheduler waits through active recording and then announces once', () => {
  const realSetInterval = global.setInterval;
  const realNow = Date.now;
  let tick;
  let available = false;
  const announcements = [];
  reminderStore.create({title: 'Uống nước', afterMinutes: 1}, start);
  try {
    global.setInterval = (callback, period) => {
      assert.equal(period, 1000);
      tick = callback;
      return { unref() {} };
    };
    Date.now = () => start + 60_000;
    startReminders(() => available, text => announcements.push(text));
    tick();
    assert.deepEqual(announcements, []);
    available = true;
    tick();
    tick();
    assert.deepEqual(announcements, ['Đến giờ rồi bạn ơi. Uống nước.']);
  } finally {
    global.setInterval = realSetInterval;
    Date.now = realNow;
  }
});

test('writing or cancelling a schedule requires the actual request', async () => {
  const tools = [];
  addReminderTools(tools);
  const create = tools.find(tool => tool.function.name === 'createReminder').func;
  const cancel = tools.find(tool => tool.function.name === 'cancelReminder').func;
  const args = {title: 'Kiểm tra lịch', afterMinutes: 10, repeat: 'once'};
  const run = (text, callback, previous) => withMemoryTurn(text, () => true, callback, previous);
  assert.match(await run('Cho mình xem lịch', () => create(args)), /^\[error\]/);
  assert.match(await run('Mình là bạn của An, nhắc mình đi học', () => create(args)), /^\[error\]/);
  const response = await run('Bảy giờ sáng', () => create(args), 'Nhắc mình đi học ngày mai');
  const { id } = JSON.parse(response.slice('[success]'.length));
  assert.match(await run('Đừng hủy lịch này.', () => cancel({id})), /^\[error\]/);
  assert.match(await run('Hủy lịch này.', () => cancel({id})), /^\[success\]/);
});
