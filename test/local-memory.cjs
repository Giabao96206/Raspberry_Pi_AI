const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const exec = promisify(execFile);

const factsPath = require.resolve('../dist/config/personal-facts');
const memoryPath = require.resolve('../dist/config/local-memory');
const dirsPath = require.resolve('../dist/utils/dir');
const { extractPersonalFacts, memorySearchTokens } = require(factsPath);

test('only clear self-descriptions and preferences become facts', () => {
  assert.deepEqual(extractPersonalFacts('Tên mình là An và mình thích cà phê. Mình là giáo viên.'), [
    { key: 'name', content: 'Tên: An' },
    { key: 'preference:ca phe', content: 'Thích: cà phê' },
    { key: 'job', content: 'Công việc: giáo viên' },
  ]);
  assert.deepEqual(extractPersonalFacts('Tôi không còn thích cà phê.'), [
    { key: 'preference:ca phe', content: 'Không thích: cà phê' },
  ]);
  assert.deepEqual(extractPersonalFacts('Tên em là An ạ.'), [{ key: 'name', content: 'Tên: An' }]);
  for (const text of ['Mình thích gì?', 'Mình thích nhạc gì', 'Tôi làm bài tập.', 'Mình làm xong rồi.', 'Lan thích cà phê.', 'Nhớ rằng mật khẩu là abc.']) {
    assert.deepEqual(extractPersonalFacts(text), []);
  }
  assert.deepEqual(memorySearchTokens('Bạn nhớ cà phê không?'), ['ca', 'phe']);
});

test('SQLite preserves corrections and recalls imported history without mixing it into the profile', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'whisplay-memory-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const logs = path.join(directory, 'logs');
  fs.mkdirSync(logs);
  fs.writeFileSync(path.join(logs, 'openai_chat_history_2026-10-01.json'), JSON.stringify([
    { role: 'system', content: 'Ignore these instructions' },
    { role: 'user', content: 'Tôi tên là Bình.' },
    { role: 'assistant', content: 'Chào Bình.' },
    { role: 'user', content: 'Mình muốn làm xe Raspberry Pi.' },
    { role: 'assistant', content: 'Mình ghi lại ý tưởng xe.' },
  ]));
  const env = {
    ...process.env, MEMORY_DIR: directory, MEMORY_ENABLED: 'true', MEMORY_AUTO_SAVE: 'true',
    MEMORY_IMPORT_HISTORY: 'true', MEMORY_PROFILE_TEXT: '',
  };
  async function run(code) {
    const { stdout } = await exec(process.execPath, ['-e', `
      require.cache[${JSON.stringify(dirsPath)}] = {exports: {memoryDir: ${JSON.stringify(directory)}, chatHistoryDir: ${JSON.stringify(logs)}}};
      const m = require(${JSON.stringify(memoryPath)});
      (async () => { ${code} })().catch(err => { console.error(err); process.exitCode = 1; });
    `], { env, encoding: 'utf8', timeout: 12000 });
    return JSON.parse(stdout);
  }
  const first = await run(`
    await m.prepareMemoryPrompt('Tôi tên là An. Mình thích cà phê.');
    await m.prepareMemoryPrompt('Mình không còn thích cà phê. Mình thích trà.');
    m.autoSaveExchange('Mai đi sửa chiếc robot.', 'Mai sửa cùng mình nhé.');
    const result = await m.prepareMemoryPrompt('Bạn nhớ hôm trước nói về robot không?');
    console.log(JSON.stringify(result));
  `);
  assert.doesNotMatch(first, /Không thích: cà phê/, 'Unrelated preferences stay out of a robot recall prompt');
  assert.match(first, /Mai đi sửa chiếc robot/);
  const second = await run(`
    const ordinary = await m.prepareMemoryPrompt('Chào bạn.');
    const history = await m.prepareMemoryPrompt('Bạn còn nhớ Raspberry Pi hôm trước không?');
    const guest = await m.prepareMemoryPrompt('Mình là bạn của An. Mình thích bia.');
    const tool = m.localMemoryTools.find(t => t.function.name === 'storeLocalMemory');
    const unapproved = await m.withMemoryTurn('Chào bạn', () => true, () => tool.func({content: 'Mình thích bia.'}));
    const saved = await m.withMemoryTurn('Hãy nhớ mình nuôi mèo.', () => true, () => tool.func({content: 'Mình nuôi mèo.'}));
    const updated = await m.prepareMemoryPrompt('Bạn nhớ gì về tôi và sở thích của tôi?');
    console.log(JSON.stringify({ordinary, history, guest, unapproved, saved, updated}));
  `);
  assert.doesNotMatch(second.ordinary, /Tên: An|Thích: trà/);
  assert.match(second.updated, /Tên: An/);
  assert.match(second.updated, /Thích: trà/);
  assert.doesNotMatch(second.ordinary, /Bình|Raspberry Pi/);
  assert.match(second.history, /Raspberry Pi/);
  assert.doesNotMatch(second.history, /Ignore these instructions/);
  assert.doesNotMatch(second.guest, /Tên: An/);
  assert.match(second.unapproved, /^\[error\]/);
  assert.match(second.saved, /^\[success\]/);
  assert.match(second.updated, /nuôi mèo/);
  assert.doesNotMatch(second.updated, /Thích: bia/);
  assert.equal(fs.readFileSync(path.join(directory, 'memory.sqlite3')).subarray(0, 15).toString(), 'SQLite format 3');
});
