import { foldMemoryText } from "../config/personal-facts";

export function mentionsZaloChannel(text: string): boolean {
  return /\bzalo\b|\bmy documents?\b/.test(foldMemoryText(text));
}

/** Mixed-channel requests stay with the conversational planner. */
export function isZaloOnlyRequest(text: string): boolean {
  return mentionsZaloChannel(text) &&
    !/\b(?:gmail|e[ -]?mail|mail|thu)\b|[^\s@]+@[^\s@]+\.[^\s@]+/i.test(foldMemoryText(text));
}

/** Mailbox reads take precedence over an unrelated draft left in RAM. */
export function isGmailReadRequest(text: string): boolean {
  if (isZaloOnlyRequest(text)) return false;
  const words = foldMemoryText(text).replace(/\s+/g, " ").trim();
  const explicitMail = /\b(?:gmail|e[ -]?mail|mail|hop thu)\b/.test(words) ||
    /(?:^|[^\p{L}])thư(?=$|[^\p{L}])/iu.test(text.normalize("NFC"));
  const plainMail = /^[\x00-\x7F]*$/.test(text) && /\b(?:doc thu|thu moi|thu chua doc|hop thu)\b/.test(words);
  if (!explicitMail && !plainMail) return false;
  // Explicit draft review is still handled by the drafting controller.
  if (/^(?:doc lai|xem lai|cho (?:minh|toi) xem lai) (?:ban nhap|email)(?: nay)?[.!?]*$/.test(words)) return false;
  const read = /\b(?:kiem tra|doc|xem|tim|tom tat|liet ke|search|read|summarize|check|co (?:thu|mail|email|gmail))\b/.exec(words);
  if (!read) return false;
  const compose = /\b(?:soan|viet|tao|chuan bi|gui|tra loi|phan hoi|chuyen tiep)\b/.exec(words);
  // "Soạn thư nhờ anh kiểm tra..." composes. "Kiểm tra thư anh gửi..." reads.
  return !compose || read.index < compose.index;
}
