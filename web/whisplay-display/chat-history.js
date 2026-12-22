(() => {
  const $ = id => document.getElementById(id);
  const panel = $('chatPanel'), thread = $('chatThread'), messages = $('chatMessages');
  if (!panel || !thread || !messages) return;
  const select = $('chatConversation'), notice = $('chatNotice'), older = $('chatOlder'), latest = $('chatLatest');
  const conversation = document.querySelector('.conversation');
  let archiveAvailable = null, privateLive = false, stateLive = false;
  const liveVisibility = () => conversation.classList.toggle("chat-live", privateLive || stateLive);
  let activeId = '', generation = 0, sequence = 0, inFlight = false, dirty = false, timer;
  let turns = new Map(), nodes = new Map(), expanded = new Map(), hasMore = false, pending = null;
  const node = (tag, text, cls) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; };
  const atBottom = () => thread.scrollHeight - thread.scrollTop - thread.clientHeight < 90;
  function visibility() { panel.hidden = !turns.size && !pending; conversation.classList.toggle('has-chat', !panel.hidden); }
  function error(e) { notice.textContent = e.message || 'Chưa tải được lịch sử. Đang chờ kết nối lại…'; }
  async function api(path) {
    const response = await fetch('/api/memory/' + path, {cache:'no-store'});
    if (!response.ok) throw Error(response.status === 403 ? 'Lịch sử cần kết nối web riêng tư có đăng nhập.' : 'Chưa đọc được lịch sử USB. Tin nhắn chưa bị xóa.');
    return response.json();
  }
  function sourceText(body, text, assistant) {
    if (assistant && typeof renderToolTaggedText === 'function') renderToolTaggedText(body, text);
    else body.textContent = text;
  }
  function message(turn, role, text) {
    const box = node('article', undefined, `chat-message chat-${role}`);
    box.dataset.turnId = turn.id;
    const meta = node('div', undefined, 'chat-meta');
    meta.append(node('span', role === 'user' ? (turn.speaker === 'guest' ? 'Khách' : 'Bạn') : 'VIRA', 'chat-author'));
    const date = new Date(turn.at);
    if (Number.isFinite(date.getTime())) {
      const time = node('time', date.toLocaleTimeString('vi-VN', {hour:'2-digit',minute:'2-digit'}));
      time.dateTime = turn.at; time.title = date.toLocaleString('vi-VN'); meta.append(time);
    }
    if (role === 'assistant' && turn.status === 'interrupted') meta.append(node('span', 'Đã dừng', 'chat-interrupted'));
    const body = node('div', undefined, 'chat-message-text');
    sourceText(body, text || (role === 'assistant' ? (turn.status === 'streaming' ? 'VIRA đang soạn trả lời…' : 'Chưa có nội dung trả lời.') : ''), role === 'assistant');
    if (role === 'assistant' && turn.status === 'streaming') box.classList.add('is-streaming');
    box.append(meta, body);
    return box;
  }
  function pair(turn) {
    const wrapper = node('div', undefined, 'chat-turn');
    const extra = expanded.get(turn.id);
    const user = extra?.user ?? turn.user, assistant = extra?.assistant ?? turn.assistant;
    wrapper.append(message(turn, 'user', user), message(turn, 'assistant', assistant));
    const offset = extra?.offset ?? 12000;
    if (offset !== null && Math.max(turn.user_length || 0, turn.assistant_length || 0) > offset) {
      const more = node('button', 'Đọc tiếp nội dung dài', 'chat-read-more'); more.type = 'button';
      more.onclick = async () => {
        const version = generation; more.disabled = true;
        try {
          const part = await api('turns/' + encodeURIComponent(turn.id) + '?offset=' + offset);
          if (version !== generation || !turns.has(turn.id)) return;
          expanded.set(turn.id, {user:user + part.user, assistant:assistant + part.assistant, offset:part.next_offset});
          nodes.delete(turn.id); render();
        } catch (e) { error(e); } finally { more.disabled = false; }
      };
      wrapper.append(more);
    }
    return wrapper;
  }
  function render(prepend = false) {
    const follow = atBottom(), top = thread.scrollTop, height = thread.scrollHeight;
    const desired = [];
    const days = new Map([...messages.querySelectorAll(':scope > .chat-day')].map(e => [e.textContent,e]));
    let day = '';
    const sorted = [...turns.values()].sort((a,b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
    for (const turn of sorted) {
      const nextDay = new Date(turn.at).toLocaleDateString('vi-VN', {day:'2-digit',month:'2-digit',year:'numeric'});
      if (day !== nextDay) { desired.push(days.get(nextDay) || node('div', nextDay, 'chat-day')); day = nextDay; }
      const signature = JSON.stringify(turn);
      let entry = nodes.get(turn.id);
      if (!entry || entry.signature !== signature) {
        if (entry && entry.signature !== signature) expanded.delete(turn.id);
        entry = {signature, element:pair(turn)}; nodes.set(turn.id, entry);
      }
      desired.push(entry.element);
    }
    if (pending) {
      const waiting = {id:'pending',at:new Date(pending.at).toISOString(),status:'streaming'};
      desired.push(message(waiting, 'user', pending.text), message(waiting,'assistant',''));
    }
    const keep = new Set(desired);
    for (const child of [...messages.children]) if (!keep.has(child)) child.remove();
    let cursor = messages.firstChild;
    for (const element of desired) {
      if (element === cursor) cursor = cursor.nextSibling;
      else messages.insertBefore(element, cursor);
    }
    for (const id of nodes.keys()) if (!turns.has(id)) { nodes.delete(id); expanded.delete(id); }
    older.hidden = !hasMore; visibility();
    if (prepend) thread.scrollTop = top + thread.scrollHeight - height;
    else if (follow) thread.scrollTop = thread.scrollHeight;
    latest.hidden = atBottom();
  }
  function accept(data, prepend) {
    const cid = data.conversation?.id || '';
    if (cid !== activeId) { activeId = cid; turns.clear(); nodes.clear(); expanded.clear(); }
    const incoming = data.turns || [];
    if (!prepend) {
      // Replace the newest window, removing turns purged/edited on the server.
      const boundary = incoming[0];
      for (const [id,t] of turns) if (!boundary || t.at > boundary.at || (t.at === boundary.at && id >= boundary.id)) turns.delete(id);
    }
    for (const turn of incoming) turns.set(turn.id, turn);
    if (prepend || turns.size <= incoming.length) hasMore = Boolean(data.has_more);
    if (pending && incoming.some(t => t.user === pending.text && new Date(t.at).getTime() >= pending.at - 5000)) pending = null;
    notice.textContent = privateLive ? 'Thông tin riêng tư chỉ hiển thị tạm thời, không lưu vào lịch sử.' : cid ? 'Lịch sử từ USB · Tự lưu trong cuộc trò chuyện' : 'Chưa có tin nhắn được lưu. Bắt đầu trò chuyện bên dưới.';
    if (cid && ![...select.options].some(o => o.value === cid)) {
      const option = node('option', data.conversation.title || 'Hội thoại'); option.value = cid; select.append(option);
    }
    render(prepend);
  }
  async function refresh(prepend = false) {
    if (document.hidden) return;
    if (inFlight) { dirty = true; return; }
    const version = generation, serial = ++sequence;
    const query = new URLSearchParams(); if (select.value) query.set('conversation_id', select.value);
    if (prepend) {
      const first = [...turns.values()].sort((a,b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id))[0];
      if (!first || !activeId) return;
      query.set('conversation_id', activeId); query.set('before', first.id); older.disabled = true;
    }
    inFlight = true;
    try {
      const data = await api('chat?' + query);
      if (version === generation && serial === sequence) { archiveAvailable = true; accept(data, prepend); }
    } catch (e) { if (version === generation) { archiveAvailable = false; if (!turns.size) { pending = null; visibility(); } error(e); } }
    finally {
      inFlight = false; if (prepend) older.disabled = false;
      if (dirty) { dirty = false; schedule(); }
    }
  }
  function schedule() { clearTimeout(timer); timer = setTimeout(() => refresh(), 180); }
  select.addEventListener('change', () => { generation++; activeId=''; turns.clear(); nodes.clear(); expanded.clear(); hasMore=false; pending=null; render(); refresh(); });
  older.addEventListener('click', () => refresh(true));
  latest.addEventListener('click', () => { thread.scrollTop = thread.scrollHeight; latest.hidden = true; });
  thread.addEventListener('scroll', () => { latest.hidden = atBottom(); }, {passive:true});
  window.addEventListener('vira-chat-state', event => { stateLive = event.detail.live; liveVisibility(); });
  window.addEventListener('vira-chat-changed', event => {
    privateLive = Boolean(event.detail?.transient); liveVisibility();
    if (event.detail?.reset) { generation++; turns.clear(); nodes.clear(); expanded.clear(); hasMore = false; render(); }
    schedule();
  });
  window.addEventListener('vira-chat-connected', schedule);
  window.addEventListener('vira-chat-sent', event => {
    if (archiveAvailable === false) return;
    if (select.value) { select.value=''; generation++; activeId=''; turns.clear(); nodes.clear(); expanded.clear(); hasMore=false; }
    pending = {text:event.detail.text, at:Date.now()}; render(); thread.scrollTop = thread.scrollHeight; schedule();
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) schedule(); });
  setInterval(() => { if (!document.hidden) refresh(); }, 15000);
  api('conversations').then(data => {
    for (const c of data.conversations || []) {
      if ([...select.options].some(o=>o.value===c.id)) continue;
      const option = node('option', new Date(c.started).toLocaleDateString('vi-VN') + ' · ' + c.title); option.value=c.id; select.append(option);
    }
  }).catch(() => {});
  refresh();
})();
