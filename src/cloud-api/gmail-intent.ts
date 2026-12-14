import { foldMemoryText } from "../config/personal-facts";

/** Mailbox reads take precedence over an unrelated draft left in RAM. */
export function isGmailReadRequest(text: string): boolean {
  const words = foldMemoryText(text).replace(/\s+/g, " ").trim();
  if (!/\b(?:gmail|e[ -]?mail|mail|thu|hop thu)\b/.test(words)) return false;
  // Explicit draft review is still handled by the drafting controller.
  if (/^(?:doc lai|xem lai|cho (?:minh|toi) xem lai) (?:ban nhap|email)(?: nay)?[.!?]*$/.test(words)) return false;
  const read = /\b(?:kiem tra|doc|xem|tim|tom tat|liet ke|search|read|summarize|check|co (?:thu|mail|email|gmail))\b/.exec(words);
  if (!read) return false;
  const compose = /\b(?:soan|viet|tao|chuan bi|gui|tra loi|phan hoi|chuyen tiep)\b/.exec(words);
  // "Soạn thư nhờ anh kiểm tra..." composes. "Kiểm tra thư anh gửi..." reads.
  return !compose || read.index < compose.index;
}
