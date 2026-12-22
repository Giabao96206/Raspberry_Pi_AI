(() => {
  const list = document.getElementById('documentList'), content = document.getElementById('documentContent');
  const status = document.getElementById('documentStatus'), word = document.getElementById('wordDownload');
  const google = document.getElementById('googleDocument'), publish = document.getElementById('publishGoogle');
  let selected = '', revision = 0, publishing = false;
  const validId = id => /^[0-9a-f-]{36}$/.test(id || '');
  function node(tag, text) { const el = document.createElement(tag); if (text !== undefined) el.textContent = text; return el; }
  function table(data) {
    const wrap = node('div'); wrap.className = 'table-wrap';
    const el = node('table'), head = node('thead'), row = node('tr');
    for (const title of data.headers) row.append(node('th', title));
    head.append(row); el.append(head);
    const body = node('tbody');
    for (const cells of data.rows) { const tr = node('tr'); for (const cell of cells) tr.append(node('td', cell)); body.append(tr); }
    el.append(body); wrap.append(el); content.append(wrap);
  }
  function cloudLink(meta) {
    const id = meta.google?.id;
    google.hidden = meta.google?.state !== 'published' || !/^[\w-]{5,200}$/.test(id || '');
    if (!google.hidden) google.href = `https://docs.google.com/document/d/${id}/edit`;
    publish.textContent = meta.google?.state === 'uncertain' || meta.google?.state === 'publishing' ? 'Kiểm tra lần xuất trước' : 'Xuất sang Google Docs';
    publish.disabled = publishing || !google.hidden;
  }
  async function show(id) {
    const token = ++revision; selected = id; content.replaceChildren(); word.hidden = true; google.hidden = true; publish.disabled = true;
    if (!validId(id)) return;
    status.textContent = 'Đang mở tài liệu…';
    try {
      const response = await fetch(`/api/documents/${id}`, { cache: 'no-store' });
      if (!response.ok) throw new Error('Chưa mở được tài liệu.');
      const meta = await response.json();
      if (token !== revision) return;
      const spec = meta.spec; content.append(node('h2', spec.title));
      for (const paragraph of spec.paragraphs) content.append(node('p', paragraph));
      if (spec.schedule?.length) table({ headers: ['Ngày', 'Thời gian', 'Hoạt động', 'Địa điểm'], rows: spec.schedule.map(item => [
        ['Thứ Hai','Thứ Ba','Thứ Tư','Thứ Năm','Thứ Sáu','Thứ Bảy','Chủ nhật'][item.day - 1], `${item.start} – ${item.end}`, item.activity, item.location,
      ]) });
      if (spec.table) table(spec.table);
      if (spec.chart) {
        const img = node('img'); img.src = `/api/documents/${id}/files/chart.png`; img.alt = spec.title; content.append(img);
        table({ headers: ['Nhãn', ...spec.chart.series.map(item => item.name)], rows: spec.chart.labels.map((label, i) => [label, ...spec.chart.series.map(item => String(item.values[i]))]) });
      }
      for (const note of spec.notes) content.append(node('p', note));
      word.href = `/api/documents/${id}/files/document.docx`; word.hidden = false;
      cloudLink(meta); status.textContent = 'Đã lưu trên Pi. Bảng lịch này chưa tạo nhắc việc tự động.';
    } catch (error) { if (token === revision) status.textContent = error.message; }
  }
  publish.addEventListener('click', async () => {
    if (!validId(selected) || publishing) return;
    const id = selected; publishing = true; publish.disabled = true; list.disabled = true;
    status.textContent = 'Đang xuất sang Google Docs…';
    try {
      const response = await fetch(`/api/documents/${id}/google`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Chưa xuất được Google Docs.');
      publishing = false; cloudLink(result); status.textContent = 'Đã tạo Google Docs. Bạn có thể mở và chỉnh sửa.';
    } catch (error) { status.textContent = error.message; publish.disabled = false; }
    finally { publishing = false; list.disabled = false; }
  });
  list.addEventListener('change', () => { history.replaceState(null, '', `/documents.html?id=${list.value}`); void show(list.value); });
  async function init() {
    try {
      const response = await fetch('/api/documents', { cache: 'no-store' });
      if (!response.ok) throw new Error('Không tải được tài liệu. Kiểm tra đăng nhập.');
      const data = await response.json(); list.replaceChildren();
      if (!data.documents.length) { list.append(node('option', 'Chưa có tài liệu')); status.textContent = 'Hãy yêu cầu robot tạo biểu đồ hoặc thời khóa biểu.'; return; }
      for (const item of data.documents) { const option = node('option', item.title); option.value = item.id; list.append(option); }
      const wanted = new URLSearchParams(location.search).get('id');
      list.value = data.documents.some(item => item.id === wanted) ? wanted : data.documents[0].id;
      await show(list.value);
    } catch (error) { status.textContent = error.message; }
  }
  void init();
})();
