(() => {
  const preview = document.getElementById('documentPreview');
  const dialog = document.getElementById('documentDialog');
  const empty = document.getElementById('documentEmpty');
  document.getElementById('documentOpen')?.addEventListener('click', () => dialog.showModal());
  let last = '';
  function show(item, open = false) {
    if (!item || !/^[0-9a-f-]{36}$/.test(item.id || '')) return;
    const revision = item.id + ':' + (item.revision || '');
    if (revision !== last) {
      last = revision; preview.src = `/documents.html?id=${item.id}`; preview.hidden = false;
      if (empty) empty.hidden = true;
    }
    if (open && dialog && !dialog.open) dialog.showModal();
  }
  window.addEventListener('vira-document', event => show(event.detail, true));
  fetch('/api/documents', { cache: 'no-store' }).then(response => response.ok ? response.json() : null)
    .then(data => { if (!last) show(data?.documents?.[0]); }).catch(() => {});
})();
