export type PersonalFact = { key: string; content: string };

export function foldMemoryText(text: string): string {
  return text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d");
}

const ignoredSearchWords = new Set(
  "ban minh toi em anh chi robot nho khong ve gi nao do mot la cua cho hay voi trong nhung cac co tung da noi ke truoc lan hom luc lai lich su remember previous time".split(" "),
);

export function memorySearchTokens(text: string): string[] {
  const words = foldMemoryText(text).match(/[a-z0-9]+/g) || [];
  return [...new Set(words.filter(word => word.length > 1 && !ignoredSearchWords.has(word)))].slice(0, 16);
}

const firstPerson = "(?:mình|tôi|tớ|em|tao)";
const statements = [
  { key: "name", label: "Tên", pattern: new RegExp(`^(?:${firstPerson}\\s+tên(?:\\s+là)?|tên\\s+${firstPerson}\\s+là|${firstPerson}\\s+đổi tên thành)\\s+(.+)$`, "iu") },
  { key: "address", label: "Cách gọi", pattern: /^(?:hãy |cứ )?gọi (?:mình|tôi|tớ|em) là (.+)$/iu },
  { key: "job", label: "Công việc", pattern: new RegExp(`^${firstPerson}\\s+(?:(?:đang |hiện )?làm(?: việc)?(?: nghề| công việc)?|là(?= giáo viên| bác sĩ| sinh viên| học sinh| kỹ sư| lập trình viên| nhân viên| y tá| điều dưỡng| kế toán| tài xế| công nhân| nhà thiết kế))\\s+(.+)$`, "iu") },
  { key: "location", label: "Nơi sống", pattern: new RegExp(`^${firstPerson}\\s+(?:đang\\s+)?(?:sống|ở)\\s+(?:tại\\s+|ở\\s+)?(.+)$`, "iu") },
];

const preference = new RegExp(`^(?:${firstPerson}\\s+)?(?:(rất thích|thích|ưa thích)|(không còn thích|không thích|ghét))\\s+(.+)$`, "iu");
const recallIntent = /\b(?:nho|hom truoc|lan truoc|luc truoc|da noi|da ke|da ban|da thao luan|tung noi|tung ke|tung ban|lich su|previous|last time|remember)\b/;
const uncertain = /^(?:gia su|neu|thu xem|hinh nhu|co le)\b|\b(?:khong|chua|ha|dung khong|phai khong)$/;
const secret = /\b(?:mat khau|ma otp|ma pin|ma xac thuc|api key|access token|so the)\b/;
const nonDurableJob = /^(?:gi|viec|bai|thu|mot viec|xong|roi|duoc|sai|theo|o nha|tu xa)\b/;
const unknownPreference = /^(?:gi|ai|cai gi|thu gi|mon gi|nhac gi|the loai gi)$/;

export function isGuestMessage(text: string): boolean {
  return /\b(?:khong phai chu thiet bi|khong phai chu may|dang dung (?:nho|may cua)|la (?:ban|anh|chi|em) cua)\b/.test(foldMemoryText(text));
}

export function isHistoryRecall(text: string): boolean {
  return recallIntent.test(foldMemoryText(text));
}

export function extractPersonalFacts(text: string): PersonalFact[] {
  const facts = new Map<string, PersonalFact>();
  if (/^[“"'‘>]/u.test(text.trim())) return [];
  const clauses = text.normalize("NFC").slice(0, 2400)
    .replace(/\s+và\s+(?=(?:mình|tôi|tớ|em|tao)\s)/giu, "; ");
  for (const match of clauses.matchAll(/[^.!?;\n,]+([.!?;\n,]|$)/gu)) {
    if (match[1] === "?") continue;
    const sentence = match[0].replace(/[.!?;\n,]$/u, "").trim();
    const explicit = /^(?:hãy |bạn )?nhớ(?: giúp (?:mình|tôi))?(?: rằng| là)?\s+(.+)$/iu.exec(sentence);
    const claim = (explicit?.[1] || sentence).trim().replace(/\s+(?:ạ|nhé|nha)$/iu, "");
    const folded = foldMemoryText(claim);
    if (claim.length > 180 || secret.test(folded)) continue;
    if (uncertain.test(folded) && !/^(?:(?:minh|toi|to|em|tao) )?khong (?:con )?thich /u.test(folded)) continue;

    const statement = statements.find(item => item.pattern.test(claim));
    if (statement) {
      const info = statement.pattern.exec(claim)![1].trim();
      const plausibleName = /^(?:\p{L}[\p{L}\p{M}'’-]*)(?: \p{L}[\p{L}\p{M}'’-]*){0,4}$/u.test(info);
      if ((statement.key === "name" || statement.key === "address") && !plausibleName) continue;
      if (statement.key === "location" && /^(?:nhà|đây|đó|trường|văn phòng)$/iu.test(info)) continue;
      if (statement.key === "job" && nonDurableJob.test(foldMemoryText(info))) continue;
      facts.set(statement.key, { key: statement.key, content: `${statement.label}: ${info}` });
      continue;
    }

    const like = preference.exec(claim);
    if (like && (explicit || new RegExp(`^${firstPerson}\\s`, "iu").test(claim))) {
      const topic = like[3].trim();
      const normalizedTopic = foldMemoryText(topic);
      if (unknownPreference.test(normalizedTopic)) continue;
      const key = `preference:${normalizedTopic}`;
      facts.set(key, { key, content: `${like[2] ? "Không thích" : "Thích"}: ${topic}` });
    } else if (explicit && new RegExp(`^${firstPerson}\\s`, "iu").test(claim)) {
      const key = `saved:${folded}`;
      facts.set(key, { key, content: claim });
    }
  }
  return [...facts.values()];
}
