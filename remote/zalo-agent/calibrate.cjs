// Run locally on the PC while the main agent is closed. Selection never sends.
const fs = require('node:fs');
const readline = require('node:readline/promises');
const { ZaloBrowser } = require('./browser.cjs');
process.chdir(__dirname);
async function main() {
  const config = JSON.parse(fs.readFileSync('config.json', 'utf8'));
  const browser = new ZaloBrowser(config);
  await browser.start();
  const terminal = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    console.log('Đăng nhập rồi mở cuộc trò chuyện có một tin bạn đã gửi trước đây. Không nhập hay gửi tin mới.');
    await terminal.question('Nhấn Enter khi sẵn sàng. ');
    const selectors = {};
    for (const [key, label] of [
      ['search', 'ô tìm kiếm'], ['header', 'tên người nhận trên đầu cuộc trò chuyện'],
      ['editor', 'vùng nhập tin nhắn'], ['outgoing', 'phần chữ của một tin nhắn do bạn gửi trước đây'],
    ]) {
      console.log('Bấm vào ' + label + ' trong trình duyệt.');
      selectors[key] = await browser.page.evaluate(key => new Promise(resolve => {
        document.addEventListener('click', function pick(event) {
          event.preventDefault(); event.stopImmediatePropagation();
          let element = event.target;
          const parts = [];
          while (element && element !== document.body) {
            if (element.id && key !== 'outgoing') { parts.unshift('#' + CSS.escape(element.id)); break; }
            const classes = [...element.classList].filter(name => !/active|hover|selected|focus/.test(name));
            parts.unshift(element.tagName.toLowerCase() + classes.map(name => '.' + CSS.escape(name)).join(''));
            element = element.parentElement;
          }
          resolve(parts.join(' > '));
        }, { once: true, capture: true });
      }), key);
      console.log('Bộ chọn gợi ý ' + selectors[key]);
      const custom = await terminal.question('Nhập CSS để chỉnh, hoặc Enter để giữ. Với tin gửi, cần chọn toàn bộ phần chữ của các tin gửi. ');
      if (custom.trim()) selectors[key] = custom.trim();
    }
    console.log('Mở tìm kiếm thủ công để thấy kết quả.');
    await terminal.question('Nhấn Enter rồi làm theo hướng dẫn tiếp. ');
    for (const [key, label] of [['results', 'hàng kết quả người nhận (vùng trống cạnh tên)'], ['resultName', 'chữ tên trong hàng kết quả']]) {
      console.log('Bấm vào ' + label + '.');
      selectors[key] = await browser.page.evaluate(key => new Promise(resolve => {
        document.addEventListener('click', function pick(event) {
          event.preventDefault(); event.stopImmediatePropagation();
          const element = event.target;
          resolve(element.id ? '#' + CSS.escape(element.id) : element.tagName.toLowerCase() + [...element.classList].map(name => '.' + CSS.escape(name)).join(''));
        }, { once: true, capture: true });
      }), key);
    }
    config.selectors = selectors;
    fs.writeFileSync('config.json', JSON.stringify(config, null, 2), { mode: 0o600 });
    console.log('Đã lưu bộ chọn giao diện. Khởi động lại Start-Zalo.cmd.');
  } finally { terminal.close(); await browser.close(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
