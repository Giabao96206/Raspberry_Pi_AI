import { LLMTool } from "../type";

const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g,"d").toLowerCase();
const groups: Record<string, { names: RegExp; intent: RegExp }> = {
  simulation: {names:/simulation/i,intent:/\b(mo phong|minh hoa dong|backtracking|hoat anh|nguyen ly|thuat toan)\b/},
  mail: { names:/gmail/i, intent:/\b(gmail|email|mail|thu den|hop thu|soan thu|gui thu)\b/ },
  zalo: { names:/zalo/i, intent:/\bzalo\b/ },
  web: { names:/web|website/i, intent:/\b(tim kiem|tim tin|tim thong tin|tren mang|tra cuu|tin tuc|tin moi|thoi tiet|gia xang|gia vang|lich nghi|google|bing|trang web|http|nguon)\b/ },
  memory: { names:/memory|archive|mempalace/i, intent:/\b(nho|truoc day|hom truoc|lan truoc|lich su|so thich|thoi quen|du an|ky uc)\b/ },
  documents: { names:/document/i, intent:/\b(tai lieu|bao cao|bieu do|word|excel|thoi khoa bieu|van ban|pdf)\b/ },
  games: { names:/arcade|rps|game/i, intent:/\b(game|choi|ve bang tay|oan tu ti)\b/ },
  travel: { names:/travel/i, intent:/\b(lo trinh|duong di|xe may|ban do|di tu|tien xang)\b/ },
  reminders: { names:/remind/i, intent:/\b(nhac|hen|bao thuc|lich hen)\b/ },
  remote: { names:/remote/i, intent:/\b(laptop|windows|may tinh|pc|file|tep|thu muc|documents|ung dung)\b/ },
  motion: {names:/robot|motor/i,intent:/\b(robot|tien \d|di tien|lui|re|banh xe|dong co)\b/},
  environment: {names:/environment/i,intent:/\b(nhiet do|ap suat|do cao|cam bien|bmp180)\b/},
  media: {names:/music|song|volume|audio/i,intent:/\b(nhac|bai hat|am luong|loa)\b/},
  camera: {names:/camera|vision|photo|capture/i,intent:/\b(camera|chup|nhin|nhan dien|anh nay)\b/},
  images: {names:/image/i,intent:/\b(ve anh|tao anh|hinh anh|buc tranh)\b/},
  device: { names:/device|oled|system|harness|led|battery|brightness|backlight|button/i, intent:/\b(robot|pi|thiet bi|cam bien|oled|den|led|pin|phan cung|he thong)\b/ },
  generated: { names:/generated/i, intent:/\b(tinh nang|tu viet|lap trinh|code|tu dong)\b/ },
};
export const toolCategories = [...Object.keys(groups), "extensions"];
export function toolCategory(name: string): string {
  return Object.entries(groups).find(([, g]) => g.names.test(name))?.[0] || "extensions";
}
export function toolInCategory(name: string, category: string): boolean {
  return toolCategory(name) === category || (category === "camera" && ["getDeviceFeatures", "controlDeviceFeature"].includes(name));
}
export function relevantToolNames(tools: Array<Pick<LLMTool,"function">>, query: string, previous = ""): Set<string> {
  const current = fold(query);
  const followup = query.length < 100 && /^(co\b|khong\b|ok\b|duoc\b|uh\b|gui\b|mo\b|doi\b|tiep\b|lam\b|cai do|no\b|den do)/.test(current);
  const text = current + (followup ? " " + fold(previous) : "");
  const selected = new Set(Object.entries(groups).filter(([, g]) => g.intent.test(text)).map(([k])=>k));
  return new Set(tools.filter(t => [...selected].some(category => toolInCategory(t.function.name, category)) || t.function.name === "endConversation").map(t=>t.function.name));
}
export const discoverTools: LLMTool = { type:"function", function:{
  name:"discoverBotTools",
  description:"Nạp công cụ khi chưa có công cụ phù hợp; phải tra trước khi nói không có khả năng. Nhóm: simulation (mô phỏng động trên web), mail (Gmail), zalo, web (tìm/đọc trang và đính kèm), memory (ký ức USB đầy đủ), documents (tài liệu), games (camera bàn tay), travel (lộ trình), reminders (nhắc việc), remote (PC/file), motion (bánh xe/robot), environment (nhiệt độ/áp suất), media (nhạc/âm lượng), camera (mở/tắt xem trực tiếp, chụp/nhận diện), images (tạo ảnh), device (phần cứng/OLED/hệ thống), generated (tạo tính năng), extensions (plugin khác). Chỉ nạp định nghĩa, không thực hiện hành động.",
  parameters:{type:"object",properties:{category:{type:"string",description:"Nhóm cần dùng",enum:toolCategories}},required:["category"]},
},func:async()=>""};
