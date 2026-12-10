import { LLMTool, ToolReturnTag } from "../type";
import { activePersonalUserText, previousPersonalUserText } from "./local-memory";
import { foldMemoryText } from "./personal-facts";
import { reminderStore, remindersEnabled, reminderTimezone } from "./reminders";

const scheduleWords = /\b(?:lich|nhac|hen|bao thuc|thoi khoa bieu|timetable|schedule|reminder|alarm)\b/;
const createWords = /\b(?:dat|len|them|tao|luu|ghi|lap|nhac|hen|bao thuc|create|set|add|remind)\b/;
const alertMe = /\b(?:bao|goi) (?:cho |giup )?(?:minh|toi|em)\b/;
const dateOrTime = /\b(?:\d{1,2}[:h]\d{0,2}|\d+ (?:gio|phut|tieng|ngay)|sang|chieu|toi mai|toi nay|hom nay|ngay mai|thu [2-7]|chu nhat)\b/;
const noChange = /\b(?:dung|khong can|chua can|khoi) (?:dat|len|them|tao|luu|nhac|huy|xoa|bo)\b/;
const requested = () => foldMemoryText(activePersonalUserText());
const asksForReminder = (text: string) => (scheduleWords.test(text) && createWords.test(text)) || alertMe.test(text);

function result(operation: () => unknown): string {
  try {
    return ToolReturnTag.Success + JSON.stringify(operation());
  } catch (error) {
    const message = error instanceof Error && !(error as NodeJS.ErrnoException).code
      ? error.message : "Không lưu hoặc đọc được lịch trên Pi.";
    return ToolReturnTag.Error + message;
  }
}

export function addReminderTools(tools: LLMTool[]): void {
  if (!remindersEnabled) return;
  tools.push({
    type: "function",
    function: {
      name: "createReminder",
      description: `Lưu lịch và tự nhắc bằng giọng nói/màn hình Pi, múi giờ ${reminderTimezone}. Chỉ gọi khi người dùng thực sự muốn lưu. Nếu ngày, giờ hay sáng/tối còn mơ hồ thì hỏi rõ. Một buổi mỗi khung giờ; cùng giờ nhiều thứ thì gộp vào weekdays. Sau khi thành công xác nhận tên lịch và giờ.`,
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "Tên việc hoặc môn học để đọc lên lúc nhắc" },
          date: { type: "string", description: "Ngày bắt đầu: today, tomorrow hoặc YYYY-MM-DD. Bắt buộc cho lịch một lần khi có giờ cố định." },
          time: { type: "string", description: "Giờ địa phương 24h, HH:MM. Bỏ qua nếu dùng afterMinutes." },
          afterMinutes: { type: "integer", description: "Số phút từ bây giờ cho lịch một lần, thay cho ngày giờ cố định" },
          repeat: { type: "string", description: "Một lần, mỗi ngày hoặc theo thứ hằng tuần", enum: ["once", "daily", "weekly"] },
          weekdays: { type: "array", description: "Các thứ với repeat=weekly, từ 1 là thứ Hai đến 7 là Chủ nhật", items: { type: "integer" } },
        },
        required: ["title", "repeat"],
      },
    },
    func: async (args) => {
      const text = requested();
      const previous = foldMemoryText(previousPersonalUserText());
      const followsUp = dateOrTime.test(text) && asksForReminder(previous) && !noChange.test(previous);
      if (noChange.test(text) || (!asksForReminder(text) && !followsUp)) {
        return ToolReturnTag.Error + "Cần một yêu cầu đặt lịch hoặc nhắc việc từ người dùng.";
      }
      return result(() => reminderStore.create(args));
    },
  }, {
    type: "function",
    function: {
      name: "listReminders",
      description: "Xem lịch nhắc và thời khóa biểu đã lưu. Với một ngày cụ thể truyền fromDate. Với tuần hoặc khoảng ngày truyền thêm days. Kết quả có mã để hủy lịch.",
      parameters: {
        type: "object",
        properties: {
          fromDate: { type: "string", description: "today, tomorrow hoặc YYYY-MM-DD. Bỏ qua để xem các lịch sắp đến." },
          days: { type: "integer", description: "Số ngày tính từ fromDate, mặc định 1, tối đa 31" },
        },
      },
    },
    func: async ({ fromDate, days }) => activePersonalUserText()
      ? result(() => reminderStore.list(fromDate, days))
      : ToolReturnTag.Error + "Lượt này không có quyền tra cứu lịch.",
  }, {
    type: "function",
    function: {
      name: "cancelReminder",
      description: "Chỉ hủy lịch khi người dùng yêu cầu. Tra mã bằng listReminders nếu cần, và hỏi lại khi có nhiều lịch trùng mô tả. Hủy lịch lặp sẽ dừng tất cả lần nhắc sau.",
      parameters: {
        type: "object",
        properties: { id: { type: "string", description: "Mã của lịch cần hủy" } },
        required: ["id"],
      },
    },
    func: async ({ id }) => {
      const text = requested();
      if (noChange.test(text) || !scheduleWords.test(text) || !/\b(?:huy|xoa|bo|dung|dung lai|cancel|delete)\b/.test(text)) {
        return ToolReturnTag.Error + "Cần một yêu cầu hủy lịch từ người dùng.";
      }
      return result(() => reminderStore.cancel(id));
    },
  });
}
