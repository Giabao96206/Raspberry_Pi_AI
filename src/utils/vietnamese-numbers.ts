const DIGITS = ["không", "một", "hai", "ba", "bốn", "năm", "sáu", "bảy", "tám", "chín"];
const GROUPS = ["", "nghìn", "triệu", "tỷ", "nghìn tỷ", "triệu tỷ"];
const readDigits = (text: string): string => [...text].map(digit => DIGITS[Number(digit)]).join(" ");

function readTriad(value: number, full: boolean): string {
  const hundreds = Math.floor(value / 100);
  const tens = Math.floor(value / 10) % 10;
  const ones = value % 10;
  const words: string[] = [];
  if (hundreds || full) words.push(DIGITS[hundreds], "trăm");
  if (tens >= 2) words.push(DIGITS[tens], "mươi");
  else if (tens === 1) words.push("mười");
  else if (ones && (hundreds || full)) words.push("linh");
  if (ones) words.push(ones === 1 && tens >= 2 ? "mốt" :
    ones === 5 && tens > 0 ? "lăm" : ones === 4 && tens >= 2 ? "tư" : DIGITS[ones]);
  return words.join(" ");
}

export function vietnameseInteger(input: string): string {
  const digits = input.replace(/^0+/, "") || "0";
  if (digits === "0") return DIGITS[0];
  if (digits.length > 18) return readDigits(digits);
  const groups = digits.match(/\d{1,3}(?=(?:\d{3})*$)/g)!;
  const words: string[] = [];
  for (let index = 0; index < groups.length; index++) {
    const value = Number(groups[index]);
    if (!value) continue;
    words.push(readTriad(value, words.length > 0 && value < 100));
    const unit = GROUPS[groups.length - index - 1];
    if (unit) words.push(unit);
  }
  return words.join(" ");
}

function readNumber(raw: string): string {
  const negative = raw.startsWith("-");
  let value = negative ? raw.slice(1) : raw;
  const dot = value.lastIndexOf(".");
  const comma = value.lastIndexOf(",");
  let integer = value;
  let fraction = "";
  if (dot >= 0 && comma >= 0) {
    const decimalAt = Math.max(dot, comma);
    integer = value.slice(0, decimalAt).replace(/[.,]/g, "");
    fraction = value.slice(decimalAt + 1);
  } else if (/^\d{1,3}(?:\.\d{3})+$/.test(value) || /^\d{1,3}(?:,\d{3}){2,}$/.test(value)) {
    integer = value.replace(/[.,]/g, "");
  } else if (dot >= 0 || comma >= 0) {
    const at = Math.max(dot, comma);
    integer = value.slice(0, at).replace(/[.,]/g, "");
    fraction = value.slice(at + 1);
  }
  const spoken = /^0\d+$/.test(value) ? readDigits(value) : vietnameseInteger(integer);
  return `${negative ? "âm " : ""}${spoken}${fraction ? ` phẩy ${readDigits(fraction)}` : ""}`;
}

/** Expand spoken quantities before symbol/Markdown cleanup; leave identifiers alone. */
export function normalizeVietnameseNumbers(source: string): string {
  const protectedValues: string[] = [];
  const protect = (value: string): string => {
    const token = `\uE000${String.fromCodePoint(0xe100 + protectedValues.length)}\uE001`;
    protectedValues.push(value);
    return token;
  };
  let text = source.replace(
    /https?:\/\/\S+|www\.\S+|[\w.+-]+@[\w.-]+\.[A-Za-z]+|\b(?:\d{1,3}\.){3}\d{1,3}\b|\b[vV]\d+(?:\.\d+)+\b|\b\p{L}[\p{L}\p{N}_-]*\d[\p{L}\p{N}_-]*\b/gu,
    protect,
  );
  const date = (day: string, month: string, year: string, original: string): string => {
    const parsed = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
    if (parsed.getUTCFullYear() !== Number(year) || parsed.getUTCMonth() !== Number(month) - 1 || parsed.getUTCDate() !== Number(day)) return protect(original);
    return `${vietnameseInteger(day)} tháng ${vietnameseInteger(month)} năm ${vietnameseInteger(year)}`;
  };
  text = text.replace(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g,
    (whole, year, month, day) => date(day, month, year, whole));
  text = text.replace(/\b(\d{1,2})([/-])(\d{1,2})\2(\d{4})\b/g,
    (whole, day, _separator, month, year) => date(day, month, year, whole));
  text = text.replace(/\b([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?\b/g,
    (_whole, hours, minutes, seconds) => `${vietnameseInteger(hours)} giờ${Number(minutes) ? ` ${vietnameseInteger(minutes)} phút` : ""}${Number(seconds) ? ` ${vietnameseInteger(seconds)} giây` : ""}`);
  text = text.replace(/((?:số điện thoại|điện thoại|sđt|hotline|mã\s*(?:otp|pin))(?:\s+là)?\s*[:：]?\s*)(\+?\d{2,15}(?:[ .-]\d{2,4}){0,3})/gi,
    (_whole, prefix, value) => `${prefix}${value.startsWith("+") ? "cộng " : ""}${readDigits(value.replace(/\D/g, ""))}`);
  text = text.replace(/(?<!\d)0\d{2,3}(?:[ .-]\d{2,4}){2,3}(?!\d)/g,
    value => readDigits(value.replace(/\D/g, "")));
  const units: Record<string, string> = {
    "đồng": "đồng", "vnđ": "đồng", "vnd": "đồng", "₫": "đồng", "đ": "đồng",
    "%": "phần trăm", "°c": "độ xê", "kg": "ki lô gam", "km": "ki lô mét",
    "cm": "xen ti mét", "mm": "mi li mét", "gb": "gi ga bai", "mb": "mê ga bai",
    "usd": "đô la Mỹ", "eur": "ơ rô",
  };
  text = text.replace(/(\d)\s*(đồng|vnđ|vnd|usd|eur|₫|đ|%|°c|kg|km|cm|mm|gb|mb)(?![\p{L}\p{N}_])/giu,
    (_whole, digit, unit) => `${digit} ${units[unit.toLowerCase()]}`);
  text = text.replace(/\b(\d+)\/(\d+)\b/g,
    (_whole, numerator, denominator) => `${vietnameseInteger(numerator)} phần ${vietnameseInteger(denominator)}`);
  text = text.replace(/(?<![\p{L}\p{N}_])(\d+(?:[.,]\d+)*)[–—-](\d+(?:[.,]\d+)*)(?![\p{L}\p{N}_])/gu,
    (_whole, from, to) => `${readNumber(from)} đến ${readNumber(to)}`);
  text = text.replace(/\b\d{1,3}(?:[ \u00a0]\d{3})+\b/g, value => value.replace(/\s/g, ""));
  text = text.replace(/(?<![\p{L}\p{N}_])-?\d+(?:[.,]\d+)*(?![\p{L}\p{N}_])/gu, readNumber);
  text = text.replace(/\uE000([^\uE001]+)\uE001/g,
    (_whole, token) => protectedValues[token.codePointAt(0)! - 0xe100]);
  return text.replace(/\s+/g, " ").trim();
}
