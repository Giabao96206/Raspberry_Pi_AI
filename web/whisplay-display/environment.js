/* Independent of chat/audio state: readings never replace the conversation. */
(() => {
  const card = document.getElementById("environmentCard");
  if (!card) return;
  const temperature = document.getElementById("environmentTemperature");
  const pressure = document.getElementById("environmentPressure");
  const altitude = document.getElementById("environmentAltitude");
  const reference = document.getElementById("environmentReference");
  const status = document.getElementById("environmentStatus");
  const number = (value, digits) => new Intl.NumberFormat("vi-VN", { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
  let timer, staleTimer, controller, generation = 0;
  function clearValues(message) {
    clearTimeout(staleTimer);
    temperature.textContent = pressure.textContent = altitude.textContent = "—";
    reference.textContent = "Độ cao tính theo áp suất tham chiếu.";
    status.textContent = message; card.dataset.state = "error";
  }
  async function poll() {
    if (document.hidden) return;
    const current = generation;
    controller = new AbortController();
    const active = controller;
    const timeout = setTimeout(() => active.abort(), 6500);
    try {
      const response = await fetch("/api/environment", { cache: "no-store", credentials: "same-origin", signal: active.signal });
      if (response.status === 401) throw new Error("Đăng nhập lại để xem số đo.");
      const data = await response.json();
      if (current !== generation) return;
      if (data.disabled) { clearValues("BMP180 đang tắt."); return; }
      if (!response.ok || !data.ok) throw new Error("Chưa đọc được BMP180. Đang thử lại…");
      if (![data.temperature_c, data.pressure_hpa, data.altitude_estimate_m, data.sea_level_reference_hpa, data.age_ms].every(Number.isFinite) || data.age_ms < 0 || data.age_ms >= 15000 || !Number.isFinite(Date.parse(data.measuredAt))) throw new Error("Số đo đã cũ hoặc không hợp lệ. Đang thử lại…");
      temperature.textContent = number(data.temperature_c, 1);
      pressure.textContent = number(data.pressure_hpa, 2);
      altitude.textContent = number(data.altitude_estimate_m, 1);
      reference.textContent = `Tham chiếu mực biển: ${number(data.sea_level_reference_hpa, 2)} hPa.`;
      status.textContent = `Đo lúc ${new Date(data.measuredAt).toLocaleTimeString("vi-VN")} · cập nhật mỗi 5 giây`;
      card.dataset.state = "ready";
      clearTimeout(staleTimer);
      staleTimer = setTimeout(() => clearValues("Số đo đã cũ. Đang chờ kết nối…"), 15000 - data.age_ms);
    } catch (error) {
      if (current === generation) clearValues(error.message === "Đăng nhập lại để xem số đo." ? error.message : "Chưa có số đo hiện tại. Đang thử lại…");
    } finally {
      clearTimeout(timeout);
      if (current === generation) { controller = undefined; timer = setTimeout(poll, 5000); }
    }
  }
  function pause() { generation++; clearTimeout(timer); clearTimeout(staleTimer); controller?.abort(); controller = undefined; }
  document.addEventListener("visibilitychange", () => {
    pause();
    clearValues(document.hidden ? "Tạm dừng cập nhật khi ẩn trang." : "Đang lấy số đo mới…");
    if (!document.hidden) void poll();
  });
  window.addEventListener("pagehide", pause);
  window.addEventListener("pageshow", event => { if (event.persisted && !document.hidden) { pause(); clearValues("Đang lấy số đo mới…"); void poll(); } });
  void poll();
})();
