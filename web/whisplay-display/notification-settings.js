(() => {
  const checkbox = document.getElementById('gmailNotificationsToggle');
  const status = document.getElementById('gmailNotificationsStatus');
  if (!checkbox || !status) return;
  let saving = false;
  function show(state) {
    if (typeof state.enabled !== 'boolean') throw Error('invalid');
    checkbox.checked = state.enabled;
    status.textContent = !state.gmailAllowed ? 'Gmail đang bị tắt trong cấu hình thiết bị.' : state.enabled
      ? 'Đã bật thông báo thư mới. Cần kết nối Gmail hợp lệ để nhận thông báo.' : 'Đã tắt thông báo thư mới.';
  }
  async function refresh() {
    if (saving || document.hidden) return;
    try {
      const response = await fetch('/api/settings/gmail-notifications', {cache:'no-store',signal:AbortSignal.timeout(5000)});
      if (!response.ok) throw Error();
      show(await response.json()); checkbox.disabled = false;
    } catch { status.textContent = 'Chưa đọc được thiết lập thông báo. Đang thử lại…'; }
  }
  checkbox.addEventListener('change', async () => {
    saving = true; checkbox.disabled = true; status.textContent = 'Đang lưu…';
    try {
      const response = await fetch('/api/settings/gmail-notifications', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({enabled:checkbox.checked}),signal:AbortSignal.timeout(5000)});
      if (!response.ok) throw Error();
      show(await response.json());
    } catch { checkbox.checked = !checkbox.checked; status.textContent = 'Chưa xác nhận được thay đổi. Đang kiểm tra lại…'; }
    finally { saving = false; checkbox.disabled = false; }
  });
  setInterval(refresh, 5000);
  document.addEventListener('visibilitychange', refresh);
  refresh();
})();
