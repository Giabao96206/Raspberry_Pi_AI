(() => {
  const dialog = document.getElementById('travelMapDialog'), frame = document.getElementById('travelMapFrame');
  function open(path = '/trip-map.html') {
    if (typeof path !== 'string') return;
    let url; try { url = new URL(path, location.origin); } catch { return; }
    if (url.origin !== location.origin || url.pathname !== '/trip-map.html') return;
    if (!frame.getAttribute('src') || path !== '/trip-map.html') frame.src = url.pathname + url.search;
    if (!dialog.open) dialog.showModal();
  }
  document.getElementById('travelMapOpen')?.addEventListener('click', () => open());
  document.querySelectorAll('[data-travel-map]').forEach(a => a.addEventListener('click', e => { e.preventDefault(); open(); }));
  window.addEventListener('vira-travel-map', e => open(e.detail?.url));
})();
