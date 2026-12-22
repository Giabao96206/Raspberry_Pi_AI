const path = require('node:path');
const { readPlainText, comparableText } = require('./editable-text.cjs');

const defaultSelectors = {
  search: '#contact-search-input',
  results: '#searchResultList .conv-item, #search-list .conv-item, .search-result-list .conv-item, .search-result .conv-item',
  resultName: '.conv-item-title__name, .conv-item-title, .name',
  header: '#header .title, #header .header-title, .chat-header .title',
  editor: '#richInput',
  outgoing: '.chat-item.me .text-message__container, .message-out .text, .me .text, .message--self .text',
  conversations: '#conversationList .conv-item',
  unreadBadge: '.conv-item-title__more [class*="badge"], .conv-item-unread, .unread-count',
  unreadMarker: '.z-conv-message.--unread',
  messageRows: '#messageViewContainer .chat-item',
  messageText: '.text-message__container',
  messageSender: '.sender-name, .message-sender-name',
  messageTime: '.card-send-time__sendTime',
  historyScroll: '#messageViewContainer',
  profileOpen: '#ava_chat_box_view',
  dialog: '[role="dialog"], .zl-modal__dialog, .z-modal, .modal',
  profileName: '.pi-mini-info-section__name, .user-profile__name, .profile-name',
  profileMenu: '[title="Thêm"], [aria-label="Thêm"], .user-profile__more, .fa-more',
  phoneLookup: '[title="Thêm bạn"], [aria-label="Thêm bạn"], [data-translate-title="STR_ADD_FRIEND"]',
  phoneInput: 'input[type="tel"], input[placeholder*="điện thoại"], input[placeholder*="phone"]',
  phoneSubmit: '.btn-primary',
};
class ZaloBrowserError extends Error {}
const normalizedName = value => value.normalize('NFC').replace(/\s+/gu, ' ').trim();
const searchName = value => normalizedName(value).normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase();
const uiLabel = pattern => {
  const source = pattern.source.replace(/ /g, '\\s+');
  const padded = source.startsWith('^') && source.endsWith('$') ? '^\\s*' + source.slice(1, -1) + '\\s*$' : source;
  return new RegExp(padded, pattern.flags);
};

class ZaloBrowser {
  constructor(config) {
    this.config = config;
    this.selectors = { ...defaultSelectors, ...config.selectors };
  }
  async start() {
    process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(__dirname, 'browsers');
    const { chromium } = require('playwright');
    this.context = await chromium.launchPersistentContext(path.resolve(this.config.profile || 'profile'), {
      headless: false, viewport: { width: 1280, height: 900 },
      ...(this.config.channel ? { channel: this.config.channel } : {}),
    });
    this.page = this.context.pages()[0] || await this.context.newPage();
    this.page.setDefaultTimeout(10000);
    try { await this.page.goto('https://chat.zalo.me/', { waitUntil: 'domcontentloaded' }); }
    catch (error) { await this.close(); throw error; }
  }
  async ready() {
    try { this.assertPage(); return await this.page.locator(this.selectors.search).isVisible(); }
    catch { return false; }
  }
  async inspect() {
    const selectors = {};
    for (const [key, selector] of Object.entries(this.selectors)) {
      const elements = this.page.locator(selector);
      selectors[key] = { selector, count: await elements.count(), visible: await elements.first().isVisible().catch(() => false) };
    }
    const nodes = await this.page.evaluate(() => [...new Map([...document.querySelectorAll('input,[contenteditable], [id], [class]')]
      .filter(element => /search|rich|header|chat|conv|message|title|text|profile|friend|phone|modal|popup|user|block|badge|unread/i.test(element.id + ' ' + element.className) || element.closest('.zl-modal__dialog')
        || element.matches('input,[contenteditable]'))
      .map(element => [element.tagName + '|' + element.className + '|' + element.parentElement?.className, element])).values()]
      .slice(0, 400).map(element => ({
        tag: element.tagName, id: element.id, class: String(element.className).slice(0, 180),
        placeholder: element.getAttribute('placeholder'), editable: element.getAttribute('contenteditable'),
        title: element.getAttribute('title'), label: element.getAttribute('aria-label'), translateTitle: element.getAttribute('data-translate-title'),
        parent: element.parentElement?.id || String(element.parentElement?.className || '').slice(0, 120),
      })));
    const header = this.page.locator('#header .header-title').first();
    const headerText = await header.count() ? await header.innerText().catch(() => '') : '';
    return { url: this.page.url(), selectors, nodes, headerText };
  }
  assertPage() {
    if (!this.page || this.page.isClosed() || new URL(this.page.url()).origin !== 'https://chat.zalo.me') {
      throw new ZaloBrowserError('Hãy mở lại chương trình và đăng nhập Zalo Web.');
    }
  }
  async search(query) {
    this.step = 'search';
    this.assertPage();
    await this.dismissOwnedDialogs();
    if (!await this.ready()) throw new ZaloBrowserError('Hãy đăng nhập Zalo Web hoặc kiểm tra bộ chọn ô tìm kiếm.');
    const search = this.page.locator(this.selectors.search);
    await search.fill(query);
    const rows = this.page.locator(this.selectors.results).filter({ visible: true });
    await rows.first().waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
    // Require a settled result list after the debounced Zalo search finishes.
    let previous = '', stable = 0, candidates = [];
    for (let attempt = 0; attempt < 16; attempt++) {
      const snapshot = await rows.evaluateAll((elements, nameSelector) => elements.slice(0, 30).map((row, index) => ({
        index, name: (row.querySelector(nameSelector)?.textContent || '').trim(),
        detail: (row.innerText || '').trim().slice(0, 240),
      })), this.selectors.resultName);
      const signature = JSON.stringify(snapshot);
      stable = signature === previous ? stable + 1 : 0;
      previous = signature;
      candidates = snapshot;
      if (candidates.length && stable >= 3) break;
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    this.candidates = candidates.filter(row => row.name);
    this.searchTruncated = await rows.count() > 30;
    return this.candidates.map(({ name, detail }) => ({ name, detail }));
  }
  async openByQuery(query) {
    await this.search(query);
    const matches = this.candidates.filter(row => searchName(row.name).includes(searchName(query)));
    if (matches.length > 1 || this.searchTruncated) return {
      status: 'needs_selection', query, candidates: matches.map(({ name, detail }) => ({ name, detail })),
      truncated: this.searchTruncated,
      message: 'Có nhiều kết quả hoặc danh sách chưa đầy đủ. Hãy hỏi người dùng chọn tên hoặc thu hẹp tìm kiếm; chưa mở cuộc trò chuyện.',
    };
    if (!matches.length) return { status: 'not_found', query, candidates: [] };
    return this.openCandidate(matches[0], true);
  }
  async open(recipient, focusEditor = true) {
    await this.search(recipient);
    const matches = this.candidates.filter(row => normalizedName(row.name) === normalizedName(recipient));
    if (matches.length !== 1) throw new ZaloBrowserError(matches.length
      ? 'Có nhiều người trùng tên. Hãy mở đúng cuộc trò chuyện trên máy tính và đổi tên gợi nhớ riêng rồi tìm lại.'
      : 'Chưa tìm thấy duy nhất người nhận đúng tên. Hãy kiểm tra đăng nhập hoặc bộ chọn giao diện.');
    return this.openCandidate(matches[0], focusEditor);
  }
  async openCandidate(candidate, focusEditor) {
    const recipient = candidate.name;
    const row = this.page.locator(this.selectors.results).filter({ visible: true }).nth(candidate.index);
    this.step = 'open_name';
    const actualName = (await row.locator(this.selectors.resultName).first().innerText()).trim();
    if (normalizedName(actualName) !== normalizedName(recipient)) throw new ZaloBrowserError('Kết quả tìm kiếm đã thay đổi.');
    this.step = 'open_click';
    await row.click();
    const header = this.page.locator(this.selectors.header).first();
    await header.waitFor({ state: 'visible' });
    const deadline = Date.now() + 10000;
    this.step = 'verify_header';
    while (normalizedName(await header.innerText()) !== normalizedName(recipient)) {
      if (Date.now() >= deadline) throw new ZaloBrowserError('Tên cuộc trò chuyện chưa khớp người nhận.');
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    const editorReady = focusEditor ? await this.activateEditor() : undefined;
    return { recipient, status: 'opened', editorReady };
  }
  async activateEditor() {
    this.step = 'activate_editor';
    const editor = this.page.locator(this.selectors.editor);
    await editor.click();
    const deadline = Date.now() + 3000;
    while (!await editor.evaluate(element => element.isContentEditable)) {
      if (Date.now() >= deadline) return false;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    return true;
  }
  async checkDraft(recipient, message) {
    this.assertPage();
    const header = await this.page.locator(this.selectors.header).first().innerText();
    if (normalizedName(header) !== normalizedName(recipient)) throw new ZaloBrowserError('Cuộc trò chuyện đã đổi, dừng kiểm tra.');
    const snapshot = await this.page.locator(this.selectors.editor).evaluate(element => ({
      innerText: element.innerText, textContent: element.textContent,
      shape: [...element.childNodes].slice(0, 20).map(node => ({ tag: node.nodeName, length: node.textContent?.length, children: [...node.childNodes].slice(0, 10).map(child => child.nodeName) })),
    }));
    const mismatch = value => {
      let index = 0;
      while (index < message.length && value[index] === message[index]) index++;
      return { length: value.length, matches: value === message, firstDifference: index,
        actualCodePoint: value.codePointAt(index), expectedCodePoint: message.codePointAt(index),
        newlines: (value.match(/\n/g) || []).length, nbsp: (value.match(/\u00a0/g) || []).length,
        matchesWithNbspNormalized: value.replace(/\u00a0/g, ' ') === message,
      };
    };
    const plainText = await this.page.locator(this.selectors.editor).evaluate(readPlainText);
    return { expectedLength: message.length, matches: comparableText(plainText) === comparableText(message), plainText: mismatch(plainText), innerText: mismatch(snapshot.innerText), textContent: mismatch(snapshot.textContent), shape: snapshot.shape };
  }
  async prepare(recipient, message, { replaceExisting = false } = {}) {
    const opened = await this.open(recipient);
    if (!opened.editorReady) throw new ZaloBrowserError('Zalo chưa cho phép nhập vào ô soạn sau khi bấm chọn. Hãy kiểm tra cuộc trò chuyện hoặc thông báo của Zalo. Chưa gửi tin.');
    this.step = 'read_draft';
    const editor = this.page.locator(this.selectors.editor);
    const existing = await editor.evaluate(readPlainText);
    if (existing.trim() && !replaceExisting) {
      const owned = this.preparedDraft;
      if (!owned || normalizedName(owned.recipient) !== normalizedName(recipient) || owned.message !== message || comparableText(existing) !== comparableText(message)) {
        throw new ZaloBrowserError('Ô soạn tin đã có nội dung. Hãy xử lý bản nháp đó trước.');
      }
    } else {
      if (existing.trim()) {
        this.step = 'clear_draft';
        await editor.fill('');
        if ((await editor.evaluate(readPlainText)).trim()) throw new ZaloBrowserError('Chưa xóa hết nội dung cũ trong ô soạn. Chưa gửi tin.');
      }
      this.step = 'fill_draft';
      await editor.fill(message);
      this.preparedDraft = { recipient, message };
    }
    this.step = 'verify_draft';
    const deadline = Date.now() + 2500;
    let matches = 0;
    while (Date.now() < deadline) {
      if (comparableText(await editor.evaluate(readPlainText)) === comparableText(message)) {
        if (++matches >= 2) return;
      } else matches = 0;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new ZaloBrowserError('Nội dung điền chưa khớp sau khi ô soạn ổn định. Chưa gửi tin.');
  }
  async send(recipient, message, beforeSend) {
    this.assertPage();
    const header = (await this.page.locator(this.selectors.header).first().innerText()).trim();
    if (normalizedName(header) !== normalizedName(recipient)) throw new ZaloBrowserError('Cuộc trò chuyện đã đổi, dừng gửi.');
    const editor = this.page.locator(this.selectors.editor);
    if (comparableText(await editor.evaluate(readPlainText)) !== comparableText(message)) throw new ZaloBrowserError('Bản nháp đã đổi, dừng gửi.');
    const outgoingCount = async () => (await this.page.locator(this.selectors.outgoing).evaluateAll(readPlainText))
      .filter(text => comparableText(text).trim() === comparableText(message).trim()).length;
    const count = await outgoingCount();
    // Persist uncertainty before the only operation capable of sending.
    await beforeSend();
    await editor.press('Enter');
    const deadline = Date.now() + 12000;
    while (Date.now() < deadline) {
      const [newCount, currentDraft] = await Promise.all([outgoingCount(), editor.evaluate(readPlainText)]);
      if (newCount > count && !currentDraft.trim()) {
        this.preparedDraft = undefined;
        return { status: 'sent', recipient, message: 'Đã thấy tin nhắn mới trong khung tin gửi của Zalo Web.' };
      }
      await new Promise(resolve => setTimeout(resolve, 150));
    }
    throw new ZaloBrowserError('Đã bấm gửi nhưng chưa xác minh được tin mới và ô soạn trống. Không tự gửi lại.');
  }
  async unread(limit = 10) {
    this.assertPage();
    this.step = 'list_unread';
    const conversations = await this.page.locator(this.selectors.conversations).evaluateAll((rows, selectors) => rows.map(row => ({
      name: row.querySelector(selectors.resultName)?.textContent?.trim() || '',
      unread: [...row.querySelectorAll(selectors.unreadBadge)].map(node => node.textContent?.trim() || '').find(value => /^[1-9]\d*\+?$/.test(value)) || (row.querySelector(selectors.unreadMarker) ? 'chưa đọc' : ''),
      preview: row.querySelector('.z-conv-message__preview-message')?.textContent?.trim().slice(0, 500) || '',
    })).filter(row => row.name && row.unread && row.unread !== '0'), this.selectors);
    return { conversations: conversations.slice(0, limit), scope: 'Các hội thoại đang được Zalo Web tải trong danh sách.', truncated: conversations.length > limit };
  }
  async read(recipient, limit = 20, scrollPages = 0) {
    await this.open(recipient, false);
    this.step = 'read_history';
    await this.page.locator(this.selectors.historyScroll).evaluate(element => { element.scrollTop = element.scrollHeight; });
    await new Promise(resolve => setTimeout(resolve, 400));
    const collected = new Map();
    let truncated = false;
    for (let page = 0; page <= scrollPages; page++) {
      const header = await this.page.locator(this.selectors.header).first().innerText();
      if (normalizedName(header) !== normalizedName(recipient)) throw new ZaloBrowserError('Cuộc trò chuyện đã đổi khi đang đọc.');
      const rows = await this.page.locator(this.selectors.messageRows).evaluateAll((elements, selectors) => elements.map((row, index) => {
        const text = row.querySelector(selectors.messageText)?.innerText?.trim() || '';
        const file = row.querySelector('.file-message__content-title')?.textContent?.trim() || '';
        const own = row.classList.contains('me');
        return {
          id: row.querySelector('.chat-message')?.id || row.id || '', index,
          sender: own ? 'Bạn' : row.querySelector(selectors.messageSender)?.textContent?.trim() || '',
          own, text: text.slice(0, 2000), attachment: file.slice(0, 240),
          time: row.querySelector(selectors.messageTime)?.textContent?.trim() || '',
          date: row.closest('.block-date, [id^="block-date"]')?.querySelector('.chat-date')?.textContent?.trim() || '',
          truncated: text.length > 2000,
        };
      }), this.selectors);
      // Earlier pages precede later pages while virtualized rows can overlap.
      const earlier = rows.filter(row => row.text || row.attachment);
      const merged = new Map(earlier.map(row => [row.id || JSON.stringify(row), row]));
      for (const [key, row] of collected) if (!merged.has(key)) merged.set(key, row);
      collected.clear(); for (const [key, row] of merged) collected.set(key, row);
      if (collected.size >= limit || page === scrollPages) { truncated = collected.size > limit || page === scrollPages; break; }
      await this.page.locator(this.selectors.historyScroll).evaluate(element => { element.scrollTop = 0; element.dispatchEvent(new Event('scroll')); });
      await new Promise(resolve => setTimeout(resolve, 700));
    }
    const header = await this.page.locator(this.selectors.header).first().innerText();
    if (normalizedName(header) !== normalizedName(recipient)) throw new ZaloBrowserError('Cuộc trò chuyện đã đổi khi đang đọc.');
    return { recipient, messages: [...collected.values()].slice(-limit), truncated,
      scope: 'Phần lịch sử Zalo Web đang tải được. Tin cũ chưa đồng bộ có thể thiếu, tệp và hình ảnh chưa được đọc nội dung.' };
  }
  async unique(locator, description) {
    const visible = locator.filter({ visible: true });
    await visible.first().waitFor({ state: 'visible', timeout: 5000 });
    if (await visible.count() !== 1) throw new ZaloBrowserError(`Chưa xác định duy nhất ${description}.`);
    return visible;
  }
  async dismissOwnedDialogs() {
    if (!this.ownsDialog) return;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (!await this.page.locator(this.selectors.dialog).filter({ visible: true }).count()) { this.ownsDialog = false; return; }
      await this.page.keyboard.press('Escape');
      await new Promise(resolve => setTimeout(resolve, 150));
    }
    if (await this.page.locator(this.selectors.dialog).filter({ visible: true }).count()) throw new ZaloBrowserError('Hãy đóng hộp thoại Zalo đang mở để tiếp tục.');
    this.ownsDialog = false;
  }
  dialog() { return this.page.locator(this.selectors.dialog).filter({ visible: true }).last(); }
  async lookupPhone(phone) {
    this.assertPage(); this.step = 'lookup_phone';
    await this.dismissOwnedDialogs();
    await this.page.locator(this.selectors.search).fill('');
    await this.page.locator(this.selectors.search).press('Escape');
    await (await this.unique(this.page.locator(this.selectors.phoneLookup), 'nút tìm bạn bằng số điện thoại')).click();
    this.ownsDialog = true;
    const dialog = this.dialog();
    await dialog.waitFor({ state: 'visible' });
    this.step = 'phone_input';
    await (await this.unique(dialog.locator(this.selectors.phoneInput), 'ô số điện thoại')).fill(phone);
    const enteredPhone = await dialog.locator(this.selectors.phoneInput).inputValue();
    if (enteredPhone.replace(/[\s()-]/g, '') !== phone) throw new ZaloBrowserError('Số trong ô tìm kiếm chưa khớp yêu cầu.');
    this.step = 'phone_search';
    const submit = dialog.locator(this.selectors.phoneSubmit).filter({ visible: true });
    const search = await submit.count() ? submit : dialog.getByText(uiLabel(/^(Tìm kiếm|Tìm|Search)$/));
    await (await this.unique(search, 'nút tìm số điện thoại')).click();
    this.step = 'phone_result';
    const names = this.dialog().locator(this.selectors.profileName).filter({ visible: true });
    const notFound = this.dialog().getByText(uiLabel(/không tìm thấy|không tồn tại|không hợp lệ|không đúng|kiểm tra lại số điện thoại|không cho phép tìm/i)).filter({ visible: true });
    try { await names.or(notFound).first().waitFor({ state: 'visible', timeout: 7000 }); }
    catch (error) {
      if (error.name === 'TimeoutError') throw new ZaloBrowserError('Chưa xác minh được hồ sơ từ số điện thoại này. Zalo có thể chưa trả kết quả hoặc tài khoản hạn chế tìm kiếm. Hãy kiểm tra số và kết quả trên PC.');
      throw error;
    }
    if (!await names.count() && await notFound.count()) return { phone, found: false, notice: 'Zalo chưa trả hồ sơ cho số này. Số có thể không hợp lệ hoặc tài khoản hạn chế tìm kiếm.' };
    const name = await this.unique(names, 'tên người dùng từ số điện thoại');
    return { phone, found: true, name: (await name.innerText()).trim(), source: 'Kết quả tra số điện thoại hiển thị trên Zalo Web.' };
  }
  async profile(recipient, phone) {
    if (phone) {
      const found = await this.lookupPhone(phone);
      if (!found.found) throw new ZaloBrowserError('Chưa có hồ sơ xác minh cho số điện thoại này.');
      if (normalizedName(found.name) !== normalizedName(recipient)) throw new ZaloBrowserError('Tên trong kết quả số điện thoại không khớp người được yêu cầu.');
    } else {
      await this.open(recipient, false);
      await (await this.unique(this.page.locator(this.selectors.profileOpen), 'nút mở hồ sơ')).click();
      this.ownsDialog = true;
    }
    const dialog = this.dialog();
    const name = await this.unique(dialog.locator(this.selectors.profileName), 'tên trong hồ sơ');
    if (normalizedName(await name.innerText()) !== normalizedName(recipient)) throw new ZaloBrowserError('Hồ sơ đang mở không khớp người được yêu cầu.');
    return dialog;
  }
  async profileInfo(recipient, phone) {
    const profile = await this.profile(recipient, phone);
    return { recipient,
      friendRequested: Boolean(await profile.getByText(uiLabel(/^(Hủy lời mời|Thu hồi lời mời|Đã gửi lời mời)$/)).filter({ visible: true }).count()),
      alreadyFriends: Boolean(await profile.getByText(uiLabel(/^(Bạn bè|Hủy kết bạn|Xóa bạn|Xóa khỏi danh sách bạn bè)$/)).filter({ visible: true }).count()),
      blocked: Boolean(await profile.getByText(uiLabel(/^Bỏ chặn(?: cuộc gọi và tin nhắn| tin nhắn và cuộc gọi| tin nhắn)?$/)).filter({ visible: true }).count()),
      canRequestFriend: Boolean(await profile.getByText(uiLabel(/^(Kết bạn|Thêm bạn)$/)).filter({ visible: true }).count()),
      canBlock: Boolean(await profile.getByText(uiLabel(/^(Chặn|Chặn người này|Chặn người dùng|Chặn tin nhắn|Chặn cuộc gọi và tin nhắn|Chặn tin nhắn và cuộc gọi)$/)).filter({ visible: true }).count()),
    };
  }
  async friendRequest(recipient, phone, note, beforeChange) {
    const profile = await this.profile(recipient, phone);
    this.step = 'friend_request';
    if (await profile.getByText(uiLabel(/^(Hủy lời mời|Thu hồi lời mời|Đã gửi lời mời)$/)).filter({ visible: true }).count()) return { status: 'already_requested', recipient };
    if (await profile.getByText(uiLabel(/^(Bạn bè|Hủy kết bạn|Xóa bạn|Xóa khỏi danh sách bạn bè)$/)).filter({ visible: true }).count()) return { status: 'already_friends', recipient };
    const add = await this.unique(profile.getByText(uiLabel(/^(Kết bạn|Thêm bạn)$/)), 'nút kết bạn');
    await beforeChange();
    await add.click();
    const confirm = this.dialog().getByText(uiLabel(/^(Gửi lời mời|Gửi yêu cầu|Gửi)$/)).filter({ visible: true });
    const pending = this.dialog().getByText(uiLabel(/^(Hủy lời mời|Thu hồi lời mời|Đã gửi lời mời)$/)).filter({ visible: true });
    await pending.or(confirm).first().waitFor({ state: 'visible', timeout: 7000 });
    if (await confirm.count()) {
      if (note) await (await this.unique(this.dialog().locator('textarea'), 'ô lời mời')).fill(note);
      await (await this.unique(confirm, 'nút gửi lời mời')).click();
    }
    await this.dialog().getByText(uiLabel(/^(Hủy lời mời|Thu hồi lời mời|Đã gửi lời mời)$/)).filter({ visible: true }).first().waitFor({ state: 'visible', timeout: 7000 });
    return { status: 'friend_requested', recipient };
  }
  async block(recipient, phone, beforeChange) {
    const profile = await this.profile(recipient, phone);
    this.step = 'block_user';
    if (await profile.getByText(uiLabel(/^Bỏ chặn(?: cuộc gọi và tin nhắn| tin nhắn và cuộc gọi| tin nhắn)?$/)).filter({ visible: true }).count()) return { status: 'already_blocked', recipient };
    let blockOptions = profile.getByText(uiLabel(/^(Chặn|Chặn người này|Chặn người dùng|Chặn tin nhắn|Chặn cuộc gọi và tin nhắn|Chặn tin nhắn và cuộc gọi)$/)).filter({ visible: true });
    if (!await blockOptions.count()) {
      await (await this.unique(profile.locator(this.selectors.profileMenu), 'menu thao tác hồ sơ')).click();
      blockOptions = this.page.getByText(uiLabel(/^(Chặn|Chặn người này|Chặn người dùng|Chặn tin nhắn|Chặn cuộc gọi và tin nhắn|Chặn tin nhắn và cuộc gọi)$/)).filter({ visible: true });
    }
    const block = await this.unique(blockOptions, 'nút chặn trong hồ sơ');
    const dialogCount = await this.page.locator(this.selectors.dialog).filter({ visible: true }).count();
    await beforeChange();
    await block.click();
    const dialogs = this.page.locator(this.selectors.dialog).filter({ visible: true });
    const deadline = Date.now() + 7000;
    while (!await this.dialog().getByText(uiLabel(/^Bỏ chặn(?: cuộc gọi và tin nhắn| tin nhắn và cuộc gọi| tin nhắn)?$/)).filter({ visible: true }).count()) {
      const confirmation = this.dialog();
      if (await dialogs.count() > dialogCount || !await confirmation.locator(this.selectors.profileName).count()) {
        if (!normalizedName(await confirmation.innerText()).includes(normalizedName(recipient))) throw new ZaloBrowserError('Hộp xác nhận chưa xác minh được tên người bị chặn.');
        await (await this.unique(confirmation.getByText(uiLabel(/^Chặn$/)), 'nút xác nhận chặn')).click();
        break;
      }
      if (Date.now() >= deadline) throw new ZaloBrowserError('Chưa xác minh được kết quả chặn.');
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    await this.dialog().getByText(uiLabel(/^Bỏ chặn(?: cuộc gọi và tin nhắn| tin nhắn và cuộc gọi| tin nhắn)?$/)).filter({ visible: true }).first().waitFor({ state: 'visible', timeout: 7000 });
    return { status: 'blocked', recipient };
  }
  async close() { await this.context?.close(); }
}
module.exports = { ZaloBrowser, ZaloBrowserError, defaultSelectors };
