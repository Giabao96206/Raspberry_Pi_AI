(() => {
  const style = document.createElement('style');
  style.textContent = `
    .hand-arcade-window{position:fixed;z-index:10000;inset:12px;transform:none;width:auto;height:auto;margin:0;padding:0;box-sizing:border-box;max-width:none;max-height:none;background:#0b1223;color:#f2f7ff;border:1px solid #477b78;border-radius:16px;box-shadow:0 24px 100px #000b;overflow:hidden;display:flex;flex-direction:column}
    .hand-arcade-window[hidden]{display:none!important}
    .hand-arcade-bar{display:flex;align-items:center;gap:10px;padding:10px 14px;background:#17243b;flex-wrap:wrap}
    .hand-arcade-bar strong{flex:1;font:600 14px system-ui;color:#64f0cf}
    .hand-arcade-bar button{font:13px system-ui;padding:7px 11px;border:1px solid #477b78;border-radius:8px;color:#f2f7ff;background:#22344e;cursor:pointer;width:auto}
    .hand-arcade-window iframe{width:100%;flex:1;min-height:0;border:0;background:#0b1223}
    .hand-arcade-window.minimized{inset:auto 12px 12px auto;transform:none;width:min(420px,calc(100vw - 24px));height:auto}
    .hand-arcade-window.minimized iframe{display:none}
    @media(max-width:600px){.hand-arcade-window{inset:8px;height:auto}.hand-arcade-bar{padding:8px;gap:6px}.hand-arcade-bar strong{font-size:12px}}
  `;
  document.head.append(style);
  const panel = document.createElement('section');
  panel.className = 'hand-arcade-window'; panel.hidden = true;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('popover', 'manual');
  panel.dataset.arcadeVersion = 'floating-camera-v3';
  panel.setAttribute('aria-label', 'Game và camera theo dõi bàn tay');
  const bar = document.createElement('div'); bar.className = 'hand-arcade-bar';
  const title = document.createElement('strong'); title.textContent = 'GAME · CAMERA BÀN TAY';
  const minimize = document.createElement('button'); minimize.textContent = 'Thu gọn'; minimize.type = 'button';
  const stop = document.createElement('button'); stop.textContent = 'Đóng game'; stop.type = 'button';
  const frame = document.createElement('iframe'); frame.title = 'Game và camera theo dõi bàn tay trực tiếp'; frame.allowFullscreen = true;
  bar.append(title, minimize, stop); panel.append(bar, frame); document.body.append(panel);
  minimize.addEventListener('click', () => {
    const small = panel.classList.toggle('minimized');
    minimize.textContent = small ? 'Mở rộng' : 'Thu gọn';
    minimize.setAttribute('aria-expanded', String(!small));
  });
  stop.addEventListener('click', async () => {
    stop.disabled = true;
    try { const response = await fetch('/api/hand-games/stop', {method:'POST'}); if (!response.ok) throw Error(); }
    catch { title.textContent = 'Không đóng được game. Hãy thử lại.'; }
    finally { stop.disabled = false; }
  });
  let current = '';
  async function poll() {
    try {
      const response = await fetch('/api/hand-games/status', {cache:'no-store'});
      if (!response.ok) return;
      const state = await response.json();
      if (state.running) {
        const changed = panel.hidden || current !== state.selected;
        panel.hidden = false;
        if (panel.showPopover && !panel.matches(':popover-open')) panel.showPopover();
        if (changed) {
          current = state.selected; panel.classList.remove('minimized');
          minimize.textContent = 'Thu gọn'; minimize.setAttribute('aria-expanded', 'true');
          frame.src = '/hand-games/?embedded=1&v=floating-camera-v3';
        }
      } else if (!panel.hidden) { if(panel.hidePopover && panel.matches(':popover-open')) panel.hidePopover(); panel.hidden = true; current = ''; frame.removeAttribute('src'); }
    } catch { /* Keep the last frame while reconnecting. */ }
    finally { setTimeout(poll, 2000); }
  }
  poll();
})();
