(() => {
  const style = document.createElement('style');
  style.textContent = `.live-camera-panel{position:fixed;inset:auto 22px 22px auto;margin:0;width:min(850px,calc(100vw - 44px));max-height:85dvh;box-sizing:border-box;overflow:auto;background:#252729;color:#f4f4f4;border:1px solid #666;border-radius:16px;padding:12px;box-shadow:0 18px 70px #0009;z-index:1500}.live-camera-panel[hidden]{display:none}.live-camera-panel header{display:flex;align-items:center;justify-content:space-between;gap:16px;margin:0 0 10px}.live-camera-panel button{background:#414549;color:white;border:1px solid #777;border-radius:8px;padding:8px 14px;cursor:pointer}.live-camera-panel img{display:block;width:100%;height:min(60dvh,600px);object-fit:contain;background:#111;border-radius:8px}.live-camera-panel p{font:13px/1.5 system-ui;margin:9px 0 0;color:#c5c9cd}@media(max-width:600px){.live-camera-panel{inset:auto 8px 90px auto;width:calc(100vw - 16px)}}`;
  document.head.append(style);
  const panel = document.createElement('section');
  panel.className = 'live-camera-panel'; panel.hidden = true;
  panel.setAttribute('role','region'); panel.setAttribute('aria-label','Camera trực tiếp');
  if (panel.showPopover) panel.setAttribute('popover','manual');
  const bar = document.createElement('header'), title = document.createElement('strong'); title.textContent = 'Camera trực tiếp';
  const hide = document.createElement('button'); hide.type = 'button'; hide.textContent = 'Ẩn';
  const image = document.createElement('img'); image.alt = 'Hình camera trực tiếp từ Pi';
  const note = document.createElement('p'); note.textContent = 'Nói “tắt camera” để dừng camera. Bạn vẫn có thể trò chuyện khi đang xem.';
  bar.append(title, hide); panel.append(bar,image,note); document.body.append(panel);
  let active = false, dismissed = false, retry;
  function stop() { clearTimeout(retry); image.onerror = null; image.removeAttribute('src'); }
  function connect() {
    stop();
    image.onerror = () => { note.textContent = 'Đang chờ camera…'; retry = setTimeout(() => { if(active && !dismissed && !document.hidden) connect(); },1000); };
    image.onload = () => { note.textContent = 'Nói “tắt camera” để dừng camera. Bạn vẫn có thể trò chuyện khi đang xem.'; };
    image.src = '/camera-stream?t=' + Date.now();
  }
  function render() {
    const show = active && !dismissed;
    if (!show) {
      if(panel.hidePopover && panel.matches(':popover-open')) panel.hidePopover();
      panel.hidden = true; stop(); return;
    }
    panel.hidden = false;
    if(panel.showPopover && !panel.matches(':popover-open')) panel.showPopover();
    if(!document.hidden && !image.hasAttribute('src')) connect();
  }
  hide.addEventListener('click', () => { dismissed = true; render(); });
  window.addEventListener('vira-camera-state', event => {
    const next = Boolean(event.detail?.active);
    if(next !== active) dismissed = false;
    active = next; render();
  });
  document.addEventListener('visibilitychange', () => { if(document.hidden) stop(); else render(); });
  active = Boolean(window.viraCameraActive); render();
})();
