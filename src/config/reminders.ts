import fs from "fs";
import path from "path";
import { randomBytes } from "crypto";
import { memoryDir } from "../utils/dir";

const minute = 60_000;
const day = 24 * 60 * minute;
const lateWindow = 10 * minute;
export const remindersEnabled = process.env.REMINDERS_ENABLED?.toLowerCase() !== "false";
const defaultTimezone = "Asia/Ho_Chi_Minh";
const configuredTimezone = process.env.REMINDERS_TIMEZONE || defaultTimezone;
function getReminderTimezone(): string {
  try {
    new Intl.DateTimeFormat("en", { timeZone: configuredTimezone });
    return configuredTimezone;
  } catch {
    console.warn("[Reminders] Múi giờ cấu hình không hợp lệ. Dùng Asia/Ho_Chi_Minh.");
    return defaultTimezone;
  }
}
export const reminderTimezone = getReminderTimezone();

type Repeat = "once" | "daily" | "weekly";
type ReminderInput = {
  title: string;
  date?: string;
  time?: string;
  afterMinutes?: number;
  repeat?: Repeat;
  weekdays?: number[];
};
type Reminder = {
  id: string;
  title: string;
  due: number;
  time: string;
  repeat: Repeat;
  weekdays: number[];
};

const calendars = new Map<string, Intl.DateTimeFormat>();

function localClock(epoch: number, timezone: string): { date: string; time: string; localAsUtc: number } {
  let calendar = calendars.get(timezone);
  if (!calendar) {
    calendar = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    });
    calendars.set(timezone, calendar);
  }
  const parts = Object.fromEntries(calendar.formatToParts(epoch).map(part => [part.type, part.value]));
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  const time = `${parts.hour}:${parts.minute}`;
  return { date, time, localAsUtc: Date.parse(`${date}T${time}Z`) };
}

function validDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const epoch = Date.parse(date);
  return Number.isFinite(epoch) && new Date(epoch).toISOString().startsWith(date);
}

function shiftedDate(date: string, days: number): string {
  return new Date(Date.parse(date) + days * day).toISOString().slice(0, 10);
}

function resolveDate(date: string, now: number, timezone: string): string {
  const today = localClock(now, timezone).date;
  if (date === "today") return today;
  if (date === "tomorrow") return shiftedDate(today, 1);
  if (!validDate(date)) throw new Error("Ngày phải có dạng YYYY-MM-DD.");
  return date;
}

function atLocalTime(date: string, time: string, timezone: string): number | undefined {
  const wall = Date.parse(`${date}T${time}Z`);
  let candidate = wall;
  for (let attempt = 0; attempt < 4; attempt++) {
    const difference = wall - localClock(candidate, timezone).localAsUtc;
    if (!difference) return candidate;
    candidate += difference;
  }
  return undefined;
}

function atOrAfter(reminder: Pick<Reminder, "time" | "weekdays">, date: string, start: number, timezone: string): number {
  for (let offset = 0; offset < 15; offset++) {
    const candidateDate = shiftedDate(date, offset);
    const weekday = new Date(candidateDate).getUTCDay() || 7;
    if (!reminder.weekdays.includes(weekday)) continue;
    const candidate = atLocalTime(candidateDate, reminder.time, timezone);
    if (candidate !== undefined && candidate >= start) return candidate;
  }
  throw new Error("Không tìm được lần nhắc tiếp theo.");
}

export class ReminderStore {
  private entries?: Reminder[];

  constructor(private readonly file: string, private readonly timezone: string) {}

  clock(now = Date.now()): string {
    const clock = localClock(now, this.timezone);
    return `${clock.date} ${clock.time} (${this.timezone})`;
  }

  private load(): Reminder[] {
    if (this.entries) return this.entries;
    try {
      const stored = JSON.parse(fs.readFileSync(this.file, "utf8"));
      if (!Array.isArray(stored) || stored.some(item =>
        !item || typeof item.id !== "string" || typeof item.title !== "string" ||
        !Number.isFinite(item.due) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(item.time) ||
        !["once", "daily", "weekly"].includes(item.repeat) || !Array.isArray(item.weekdays)
      )) throw new Error("Dữ liệu lịch không hợp lệ.");
      return this.entries = stored;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return this.entries = [];
    }
  }

  private save(entries: Reminder[]): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const temporary = `${this.file}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(temporary, JSON.stringify(entries, null, 2) + "\n", { mode: 0o600, flush: true });
      fs.renameSync(temporary, this.file);
      this.entries = entries;
    } catch (error) {
      try { fs.rmSync(temporary, { force: true }); } catch {}
      throw error;
    }
  }

  create(input: ReminderInput, now = Date.now()) {
    const title = typeof input.title === "string" ? input.title.replace(/\s+/g, " ").trim() : "";
    if (!title || title.length > 160) throw new Error("Tên lịch phải dài từ 1 đến 160 ký tự.");
    const repeat = input.repeat ?? "once";
    if (!["once", "daily", "weekly"].includes(repeat)) throw new Error("Kiểu lặp không hợp lệ.");
    const weekdays = repeat === "weekly" ? input.weekdays : [1, 2, 3, 4, 5, 6, 7];
    if (!Array.isArray(weekdays) || !weekdays.length || weekdays.some(value => !Number.isInteger(value) || value < 1 || value > 7)) {
      throw new Error("Lịch theo tuần cần chọn ít nhất một thứ, từ 1 (thứ Hai) đến 7 (Chủ nhật).");
    }
    const days = [...new Set(weekdays)].sort();
    let time: string;
    let due: number | undefined;
    if (input.afterMinutes !== undefined) {
      if (repeat !== "once" || input.date || input.time ||
          !Number.isInteger(input.afterMinutes) || input.afterMinutes < 1 || input.afterMinutes > 10080) {
        throw new Error("Thời gian đếm ngược phải từ 1 đến 10080 phút và dùng cho lịch một lần.");
      }
      due = now + input.afterMinutes * minute;
      time = localClock(due, this.timezone).time;
    } else {
      time = input.time || "";
      if (typeof time !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) {
        throw new Error("Giờ phải có dạng HH:MM theo 24 giờ.");
      }
      if (repeat === "once" && !input.date) throw new Error("Lịch một lần cần có ngày cụ thể.");
      const date = resolveDate(input.date || "today", now, this.timezone);
      if (repeat === "once") {
        due = atLocalTime(date, time, this.timezone);
      } else {
        const today = localClock(now, this.timezone).date;
        due = atOrAfter({ time, weekdays: days }, date < today ? today : date, now + 1, this.timezone);
      }
    }
    if (due === undefined || due <= now) throw new Error("Chọn một thời điểm có thật và chưa qua.");
    const entries = this.load();
    const existing = entries.find(item =>
      item.title.toLowerCase() === title.toLowerCase() && item.due === due && item.repeat === repeat &&
      item.weekdays.join() === days.join()
    );
    if (existing) return { ...this.describe(existing), existing: true };
    if (entries.length >= 250) throw new Error("Lịch đã có 250 mục. Hãy hủy một lịch cũ trước.");
    const reminder = { id: randomBytes(4).toString("hex"), title, due, time, repeat, weekdays: days };
    this.save([...entries, reminder]);
    return this.describe(reminder);
  }

  private describe(reminder: Reminder) {
    return { id: reminder.id, title: reminder.title, when: this.clock(reminder.due),
      repeat: reminder.repeat, weekdays: reminder.repeat === "weekly" ? reminder.weekdays : undefined };
  }

  list(fromDate?: string, days = 1, now = Date.now()) {
    const entries = this.load();
    if (!fromDate) {
      const upcoming = entries.filter(item => item.due > now).sort((a, b) => a.due - b.due);
      return { total: upcoming.length, reminders: upcoming.slice(0, 20).map(item => this.describe(item)) };
    }
    if (!Number.isInteger(days) || days < 1 || days > 31) throw new Error("Chỉ xem được từ 1 đến 31 ngày mỗi lần.");
    const date = resolveDate(fromDate, now, this.timezone);
    const untilDate = shiftedDate(date, days);
    const occurrences: Reminder[] = [];
    for (const item of entries) {
      let due = item.due;
      const firstDate = localClock(due, this.timezone).date;
      if (item.repeat !== "once" && firstDate < date) {
        due = atOrAfter(item, date, due, this.timezone);
      }
      while (localClock(due, this.timezone).date < untilDate) {
        if (localClock(due, this.timezone).date >= date) occurrences.push({ ...item, due });
        if (item.repeat === "once") break;
        due = atOrAfter(item, shiftedDate(localClock(due, this.timezone).date, 1), due + 1, this.timezone);
      }
    }
    occurrences.sort((a, b) => a.due - b.due);
    return { total: occurrences.length, reminders: occurrences.slice(0, 30).map(item => this.describe(item)) };
  }

  cancel(id: string) {
    const entries = this.load();
    const item = entries.find(entry => entry.id === id);
    if (!item) throw new Error("Không tìm thấy lịch có mã này.");
    this.save(entries.filter(entry => entry !== item));
    return this.describe(item);
  }

  takeDue(now = Date.now()): string[] {
    const entries = this.load();
    if (!entries.some(item => item.due <= now)) return [];
    const ready: Reminder[] = [];
    const updated: Reminder[] = [];
    for (const item of entries) {
      if (item.due > now) {
        updated.push(item);
        continue;
      }
      if (now - item.due <= lateWindow) ready.push(item);
      if (item.repeat !== "once") {
        if (now - item.due > lateWindow) {
          const recentStart = now - lateWindow;
          const recent = atOrAfter(item, localClock(recentStart, this.timezone).date, recentStart, this.timezone);
          if (recent <= now) ready.push({ ...item, due: recent });
        }
        const date = localClock(now, this.timezone).date;
        updated.push({ ...item, due: atOrAfter(item, date, now + 1, this.timezone) });
      }
    }
    this.save(updated);
    return ready.sort((a, b) => a.due - b.due).map(item => item.title);
  }
}

export const reminderStore = new ReminderStore(path.join(memoryDir, "reminders.json"), reminderTimezone);

export function startReminders(canSpeak: () => boolean, announce: (text: string) => void): void {
  if (!remindersEnabled) return;
  let lastError = "";
  const tick = () => {
    if (!canSpeak()) return;
    let due: string[];
    try {
      due = reminderStore.takeDue();
      lastError = "";
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message !== lastError) console.warn("[Reminders] Không đọc hoặc ghi được lịch.", message);
      lastError = message;
      return;
    }
    if (due.length) announce(`Đến giờ rồi bạn ơi. ${due.map(title => `${title}.`).join(" ")}`);
  };
  setInterval(tick, 1000).unref();
}
