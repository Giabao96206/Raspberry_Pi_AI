const canvas = document.getElementById("mapCanvas");
const ctx = canvas.getContext("2d");
const elements = Object.fromEntries(
  [
    "mode", "simulation", "motion", "pose", "yaw", "distance",
    "tof", "motor", "vision", "objects", "visionZones", "avoidance",
    "error", "emptyMap", "destination", "previewCard",
    "previewTitle", "previewImage", "previewMeta", "toast",
    "liveCameraImage", "liveCameraStatus",
  ].map((id) => [id, document.getElementById(id)]),
);

let snapshot = { status: null, map: { nodes: [], edges: [] } };
let renderedNodes = [];
let liveCameraUrl;

function setLiveCameraStatus(message) {
  if (elements.liveCameraStatus.textContent !== message) {
    elements.liveCameraStatus.textContent = message;
  }
}

function clearLiveCamera() {
  elements.liveCameraImage.hidden = true;
  elements.liveCameraImage.removeAttribute("src");
  if (liveCameraUrl) URL.revokeObjectURL(liveCameraUrl);
  liveCameraUrl = undefined;
}

function shouldShowLiveCamera() {
  return !document.hidden && ["mapping", "navigating", "motion_sequence", "blocked"].includes(snapshot.status?.mode);
}

async function refreshLiveCamera() {
  let delay = 200;
  try {
    if (!shouldShowLiveCamera()) {
      if (liveCameraUrl) clearLiveCamera();
      setLiveCameraStatus("Chờ xe chạy");
      delay = 500;
      return;
    }
    const response = await fetch("/api/robot/live-camera", {
      cache: "no-store",
      signal: AbortSignal.timeout(2000),
    });
    if (!response.ok) throw new Error("Camera frame unavailable");
    const frame = await response.blob();
    if (!shouldShowLiveCamera()) return;
    const nextUrl = URL.createObjectURL(frame);
    const previous = liveCameraUrl;
    liveCameraUrl = nextUrl;
    elements.liveCameraImage.src = nextUrl;
    elements.liveCameraImage.hidden = false;
    if (previous) URL.revokeObjectURL(previous);
    setLiveCameraStatus("Trực tiếp");
  } catch {
    clearLiveCamera();
    setLiveCameraStatus("Chờ khung hình mới");
    delay = 500;
  } finally {
    setTimeout(refreshLiveCamera, delay);
  }
}

function resizeCanvas() {
  const ratio = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  canvas.width = Math.max(1, Math.round(rect.width * ratio));
  canvas.height = Math.max(1, Math.round(rect.height * ratio));
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  drawMap();
}

function boundsFor(nodes, pose) {
  const points = [...nodes.map((node) => ({ x: +node.x || 0, y: +node.y || 0 }))];
  if (pose) points.push({ x: +pose.x || 0, y: +pose.y || 0 });
  if (!points.length) points.push({ x: 0, y: 0 });
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  return { minX, maxX, minY, maxY };
}

function drawGrid(width, height, transform) {
  ctx.strokeStyle = "rgba(75, 135, 166, .13)";
  ctx.lineWidth = 1;
  const startX = Math.floor(transform.minX) - 2;
  const endX = Math.ceil(transform.maxX) + 2;
  const startY = Math.floor(transform.minY) - 2;
  const endY = Math.ceil(transform.maxY) + 2;
  for (let x = startX; x <= endX; x += 0.5) {
    const a = transform.toScreen(x, startY);
    const b = transform.toScreen(x, endY);
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  }
  for (let y = startY; y <= endY; y += 0.5) {
    const a = transform.toScreen(startX, y);
    const b = transform.toScreen(endX, y);
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  }
}

function makeTransform(nodes, pose, width, height) {
  const bounds = boundsFor(nodes, pose);
  const rangeX = Math.max(2, bounds.maxX - bounds.minX);
  const rangeY = Math.max(2, bounds.maxY - bounds.minY);
  const padding = 60;
  const scale = Math.min((width - padding * 2) / rangeX, (height - padding * 2) / rangeY);
  const centerX = (bounds.minX + bounds.maxX) / 2;
  const centerY = (bounds.minY + bounds.maxY) / 2;
  return {
    ...bounds,
    toScreen(x, y) {
      return { x: width / 2 + (x - centerX) * scale, y: height / 2 - (y - centerY) * scale };
    },
  };
}

function drawMap() {
  const ratio = window.devicePixelRatio || 1;
  const width = canvas.width / ratio;
  const height = canvas.height / ratio;
  ctx.clearRect(0, 0, width, height);
  const nodes = snapshot.map?.nodes || [];
  const edges = snapshot.map?.edges || [];
  const pose = snapshot.status?.pose || { x: 0, y: 0, yaw: 0 };
  elements.emptyMap.style.display = nodes.length ? "none" : "grid";
  const transform = makeTransform(nodes, pose, width, height);
  drawGrid(width, height, transform);
  const byId = new Map(nodes.map((node) => [String(node.id), node]));

  ctx.lineWidth = 3;
  ctx.strokeStyle = "rgba(69, 169, 255, .55)";
  edges.forEach((edge) => {
    const from = byId.get(String(edge.from));
    const to = byId.get(String(edge.to));
    if (!from || !to) return;
    const a = transform.toScreen(+from.x, +from.y);
    const b = transform.toScreen(+to.x, +to.y);
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  });

  renderedNodes = nodes.map((node) => {
    const point = transform.toScreen(+node.x, +node.y);
    const named = Boolean(node.name);
    ctx.beginPath(); ctx.arc(point.x, point.y, named ? 7 : 4, 0, Math.PI * 2);
    ctx.fillStyle = named ? "#ffd166" : "#45a9ff";
    ctx.fill();
    if (named) {
      ctx.fillStyle = "#edf7ff";
      ctx.font = "600 12px system-ui";
      ctx.fillText(node.name, point.x + 11, point.y - 9);
    }
    return { node, x: point.x, y: point.y };
  });

  const robot = transform.toScreen(+pose.x || 0, +pose.y || 0);
  const yaw = ((+pose.yaw || 0) * Math.PI) / 180;
  ctx.save();
  ctx.translate(robot.x, robot.y);
  ctx.rotate(-yaw);
  ctx.beginPath(); ctx.moveTo(15, 0); ctx.lineTo(-10, -9); ctx.lineTo(-6, 0); ctx.lineTo(-10, 9); ctx.closePath();
  ctx.fillStyle = "#44f28a"; ctx.shadowColor = "#44f28a"; ctx.shadowBlur = 14; ctx.fill();
  ctx.restore();
}

function renderStatus() {
  const status = snapshot.status;
  if (!status) return;
  elements.mode.textContent = status.mode || "unknown";
  elements.simulation.textContent = status.simulation ? "MÔ PHỎNG" : "PHẦN CỨNG";
  elements.motion.textContent = status.motion || "S";
  elements.pose.textContent = `${(+status.pose.x).toFixed(2)}, ${(+status.pose.y).toFixed(2)} m`;
  elements.yaw.textContent = `${(+status.pose.yaw).toFixed(1)}°`;
  elements.distance.textContent = status.distance_mm == null ? "--" : `${status.distance_mm} mm`;
  elements.tof.textContent = status.hardware?.vl53l0x ? "online" : "offline";
  const hardware = status.hardware || {};
  const uartState = !hardware.motor_enabled
    ? "Đã tắt"
    : hardware.motor_connected ? "Đã mở cổng" : "Chưa mở cổng";
  elements.motor.textContent = hardware.motor_enabled && hardware.serial_port
    ? `${uartState} · ${hardware.serial_port}`
    : uartState;
  const vision = status.vision || {};
  elements.vision.textContent = !vision.enabled
    ? "disabled"
    : !vision.available
      ? "offline"
      : vision.active
        ? `${vision.inference_ms ?? "--"} ms`
        : "standby";
  const labels = [...new Set((vision.detections || []).map((item) => item.label))];
  elements.objects.textContent = labels.length ? labels.join(", ") : "không thấy";
  const zones = vision.zones || {};
  elements.visionZones.textContent = ["left", "center", "right"]
    .map((key) => Number(zones[key] || 0).toFixed(3))
    .join(" / ");
  const avoidance = status.avoidance || {};
  const avoidanceLabels = {
    measure_initial: "Dừng để đo vật cản",
    turn: avoidance.direction === "L" ? "Xoay trái" : "Xoay phải",
    measure_turn: "Đo lại sau khi xoay",
    advance: "Tiến thử",
    measure_forward: "Dừng để kiểm tra lối đi",
  };
  elements.avoidance.textContent = avoidanceLabels[avoidance.phase] || "không";
  elements.error.textContent = status.last_error || "";
}

function renderDestinations() {
  const previous = elements.destination.value;
  const named = (snapshot.map?.nodes || []).filter((node) => node.name);
  elements.destination.replaceChildren(new Option("Chọn điểm đã lưu", ""));
  named.forEach((node) => elements.destination.add(new Option(node.name, node.id)));
  if (named.some((node) => String(node.id) === previous)) elements.destination.value = previous;
}

async function refresh() {
  try {
    const response = await fetch("/api/robot/state", { cache: "no-store" });
    const data = await response.json();
    if (!data.ok) throw new Error(data.error || "Không đọc được trạng thái");
    snapshot = data;
    renderStatus();
    renderDestinations();
    drawMap();
  } catch (error) {
    snapshot.status = null;
    elements.mode.textContent = "offline";
    elements.error.textContent = error.message;
  }
}

function toast(message, isError = false) {
  elements.toast.textContent = message;
  elements.toast.style.background = isError ? "#642a31" : "#102c3e";
  elements.toast.classList.add("show");
  setTimeout(() => elements.toast.classList.remove("show"), 2600);
}

async function command(payload) {
  const response = await fetch("/api/robot/command", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await response.json();
  if (!data.ok) throw new Error(data.error || "Lệnh thất bại");
  await refresh();
  return data.result;
}

document.getElementById("startBtn").onclick = async () => {
  try {
    await command({ command: "start_mapping", reset: document.getElementById("resetMap").checked, autonomous: document.getElementById("autonomous").checked });
    toast("Đã bắt đầu lập bản đồ");
  } catch (error) { toast(error.message, true); }
};
document.getElementById("stopBtn").onclick = async () => {
  try { await command({ command: "stop" }); toast("Xe đã dừng"); }
  catch (error) { toast(error.message, true); }
};
document.getElementById("saveBtn").onclick = async () => {
  const name = document.getElementById("locationName").value.trim();
  if (!name) return toast("Hãy nhập tên vị trí", true);
  try { await command({ command: "save_location", name }); toast(`Đã lưu ${name}`); }
  catch (error) { toast(error.message, true); }
};
document.getElementById("goBtn").onclick = async () => {
  const destination = elements.destination.value;
  if (!destination) return toast("Hãy chọn điểm đến", true);
  try { await command({ command: "go_to", destination }); toast("Đã bắt đầu đi tới điểm đích"); }
  catch (error) { toast(error.message, true); }
};

canvas.addEventListener("click", (event) => {
  const rect = canvas.getBoundingClientRect();
  const x = event.clientX - rect.left;
  const y = event.clientY - rect.top;
  const hit = renderedNodes
    .map((item) => ({ ...item, distance: Math.hypot(item.x - x, item.y - y) }))
    .filter((item) => item.distance <= 14)
    .sort((a, b) => a.distance - b.distance)[0];
  if (!hit) return;
  const node = hit.node;
  elements.previewCard.hidden = false;
  elements.previewTitle.textContent = node.name || node.id;
  elements.previewMeta.textContent = `x=${(+node.x).toFixed(2)}, y=${(+node.y).toFixed(2)}, yaw=${(+node.yaw).toFixed(1)}°`;
  if (node.keyframe) {
    elements.previewImage.src = `/api/robot/keyframes/${encodeURIComponent(node.keyframe)}?t=${Date.now()}`;
    elements.previewImage.style.display = "block";
  } else {
    elements.previewImage.style.display = "none";
  }
});

window.addEventListener("resize", resizeCanvas);
resizeCanvas();
refresh();
refreshLiveCamera();
setInterval(refresh, 1000);
