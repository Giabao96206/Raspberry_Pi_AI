export type DocumentSpec = {
  title: string;
  paragraphs: string[];
  notes: string[];
  table?: { headers: string[]; rows: string[][] };
  schedule?: { day: number; start: string; end: string; activity: string; location: string }[];
  chart?: { type: "bar" | "line" | "pie"; labels: string[]; series: { name: string; values: number[] }[]; y_label: string };
};
const text = (value: unknown, max: number): string => {
  if (typeof value !== "string" || !value.trim() || value.length > max || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value)) throw new Error("Nội dung tài liệu thiếu hoặc quá dài.");
  return value.trim();
};
function list(value: unknown, max: number): any[] {
  if (!Array.isArray(value) || value.length > max) throw new Error("Danh sách tài liệu không hợp lệ hoặc quá lớn.");
  return value;
}
export function validateDocument(input: any): DocumentSpec {
  if (!input || typeof input !== "object" || Buffer.byteLength(JSON.stringify(input)) > 60000) throw new Error("Tài liệu vượt 60 KB hoặc không hợp lệ.");
  const spec: DocumentSpec = { title: text(input.title, 160), paragraphs: list(input.paragraphs ?? [], 40).map(v => text(v, 3000)), notes: list(input.notes ?? [], 20).map(v => text(v, 1000)) };
  if (input.table) {
    const headers = list(input.table.headers, 8).map(v => text(v, 120));
    if (!headers.length) throw new Error("Bảng cần tiêu đề cột.");
    const rows = list(input.table.rows, 100).map(row => {
      if (!Array.isArray(row) || row.length !== headers.length) throw new Error("Số ô trong hàng không khớp số cột.");
      return row.map(v => v === "" ? "" : text(v, 800));
    });
    spec.table = { headers, rows };
  }
  if (input.schedule) {
    spec.schedule = list(input.schedule, 100).map(item => {
      if (!Number.isInteger(item.day) || item.day < 1 || item.day > 7 || !/^([01]\d|2[0-3]):[0-5]\d$/.test(item.start) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(item.end) || item.end <= item.start) throw new Error("Lịch cần day=1..7 (thứ Hai..Chủ nhật), giờ HH:mm và giờ kết thúc sau giờ bắt đầu.");
      return { day: item.day, start: item.start, end: item.end, activity: text(item.activity, 300), location: item.location ? text(item.location, 200) : "" };
    }).sort((a, b) => a.day - b.day || a.start.localeCompare(b.start));
    for (let i = 1; i < spec.schedule.length; i++) {
      const before = spec.schedule[i - 1], after = spec.schedule[i];
      if (before.day === after.day && before.end > after.start) throw new Error(`Lịch bị trùng giờ: ${before.activity} / ${after.activity}. Hãy hỏi người dùng cách xử lý.`);
    }
  }
  if (input.chart) {
    const chart = input.chart;
    if (!["bar", "line", "pie"].includes(chart.type)) throw new Error("Hỗ trợ biểu đồ cột, đường hoặc tròn.");
    const labels = list(chart.labels, 50).map(v => text(v, 100));
    if (!labels.length) throw new Error("Biểu đồ cần dữ liệu.");
    const series = list(chart.series, 6).map(item => {
      const values = list(item.values, 50);
      if (values.length !== labels.length || values.some(v => typeof v !== "number" || !Number.isFinite(v) || Math.abs(v) > 1e12)) throw new Error("Dữ liệu biểu đồ cần số hữu hạn, khớp số nhãn.");
      return { name: text(item.name, 100), values };
    });
    if (!series.length || (chart.type === "pie" && (series.length !== 1 || series[0].values.some(v => v < 0) || !series[0].values.some(v => v > 0)))) throw new Error("Biểu đồ tròn cần một chuỗi số không âm, tổng lớn hơn 0.");
    spec.chart = { type: chart.type, labels, series, y_label: chart.y_label ? text(chart.y_label, 100) : "" };
  }
  if (!spec.paragraphs.length && !spec.table && !spec.schedule?.length && !spec.chart) throw new Error("Tài liệu chưa có nội dung.");
  return spec;
}

export const documentId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
