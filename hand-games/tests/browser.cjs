// Uses the existing repo Playwright install; adds no dependency to the game.
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { chromium } = require(process.env.HAND_GAMES_PLAYWRIGHT_PATH ||
  path.resolve(__dirname, '../../remote/zalo-agent/node_modules/playwright'));

async function run() {
  const server = spawn(process.env.HAND_GAMES_PYTHON || 'python3',
    [path.resolve(__dirname, '../app.py'), '--demo', '--port', '0'],
    { env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let browser;
  let output = '';
  server.stderr.on('data', data => { output += data.toString(); });
  try {
    const url = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error(`Server timeout: ${output}`)), 15000);
      server.stdout.on('data', data => {
        output += data.toString();
        const match = output.match(/Web: (http:\/\/127\.0\.0\.1:\d+)/);
        if (match) { clearTimeout(timeout); resolve(match[1]); }
      });
      server.once('exit', code => { clearTimeout(timeout); reject(new Error(`Server exited ${code}: ${output}`)); });
    });
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
      headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('requestfailed', request => console.error('Request failed:', request.method(), request.url(), request.failure()));
    await page.goto(url);
    await page.waitForFunction(() => document.querySelector('#badge').textContent.includes('DEMO'));
    await page.waitForFunction(() => document.querySelector('#screen').naturalWidth === 240);
    await page.waitForFunction(() => document.querySelector('#camera').naturalWidth === 480);
    const state = () => page.evaluate(() => fetch('/status').then(response => response.json()));
    async function waitState(predicate) {
      let latest;
      for (let i = 0; i < 100; i++) {
        latest = await state();
        if (predicate(latest)) return latest;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      throw new Error(`Unexpected game state: ${JSON.stringify(latest)}`);
    }
    const games = ['catch', 'bricks', 'dodge', 'bubbles', 'paint', 'rps'];
    for (let i = 0; i < games.length; i++) {
      await page.locator(`[data-game="${i}"]`).click();
      await waitState(s => s.game === games[i] && s.mode === 'playing');
      console.log(`Selected ${games[i]}`);
    }
    await page.locator('[data-game="4"]').click();
    await waitState(s=>s.game==='paint');
    await page.locator('#paint-controls').waitFor({state:'visible'});
    await page.getByRole('button',{name:'Nhấc bút',exact:true}).click();
    await waitState(s=>s.paint.mode==='up');
    await page.getByRole('button',{name:'Xanh dương',exact:true}).click();
    await waitState(s=>s.paint.color===2 && s.paint.tool==='pen');
    await page.locator('#paint-size').selectOption('6');
    await waitState(s=>s.paint.size===6);
    await page.getByRole('button',{name:'Hạ bút',exact:true}).click();
    await waitState(s=>s.paint.mode==='down');
    const paperBox=await page.locator('#screen').boundingBox();
    await page.mouse.move(paperBox.x+paperBox.width*.5,paperBox.y+paperBox.height*.5);
    await waitState(s=>s.paint.down);
    await page.getByRole('button',{name:'Tẩy',exact:true}).click();
    await waitState(s=>s.paint.tool==='eraser');
    await page.getByRole('button',{name:'Hoàn tác',exact:true}).click();
    await page.getByRole('button',{name:'Xóa giấy',exact:true}).click();
    console.log('PASS: paper controls, lift/lower, color, width, eraser, undo, clear');
    await page.locator('[data-game="0"]').click();
    await waitState(s=>s.game==='catch');
    const box = await page.locator('#screen').boundingBox();
    await page.mouse.move(box.x + box.width * .5, box.y + box.height * .7);
    await waitState(s=>s.hand);
    await page.locator('#pause').click();
    await waitState(s=>s.paused);
    await page.locator('#pause').click();
    await waitState(s=>!s.paused);
    await page.locator('[data-action="home"]').click();
    await waitState(s=>s.mode==='menu');
    await page.screenshot({ path: '/tmp/hand-games-browser.png', fullPage: true });
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(url + '/?embedded=1');
    await page.waitForFunction(() => document.querySelector('#camera').naturalWidth === 480);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.screenshot({ path: '/tmp/hand-games-mobile.png', fullPage: true });
    assert.deepEqual(errors, []);
    console.log('PASS: 6 games, game + camera images, pointer, pause/resume, home, embedded mobile width, no JS errors.');
  } catch (error) {
    await new Promise(resolve => setTimeout(resolve, 200));
    console.error('Game server output:\n' + output);
    throw error;
  } finally {
    if (browser) await browser.close();
    if (server.exitCode === null) {
      server.kill('SIGTERM');
      await new Promise(resolve => {
        const timer = setTimeout(() => { server.kill('SIGKILL'); resolve(); }, 5000);
        server.once('exit', () => { clearTimeout(timer); resolve(); });
      });
    }
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
