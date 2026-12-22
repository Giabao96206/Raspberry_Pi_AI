import { isGmailReadRequest, isZaloOnlyRequest, mentionsZaloChannel } from "./gmail-intent";
import { activePersonalUserText } from "../config/local-memory";
import { foldMemoryText } from "../config/personal-facts";
import { accessToken, checkGmailSendAccess, gmailAccountUrl, GmailError, gmailGet, sendScope } from "./gmail-read";
import { gmailFetch as proxyFetch } from "./gmail-fetch";

export const gmailSendName = "sendGmail";
export const gmailDraftToolName = "prepareGmailDraft";
export const gmailSendEnabled = process.env.GMAIL_ENABLED?.toLowerCase() !== "false" &&
  process.env.GMAIL_SEND_ENABLED?.toLowerCase() === "true";

type Draft = { to: string; subject: string; body: string };
type DraftResult = Partial<Draft> & { action?: "new" | "update" | "unrelated" | "cancel"; question?: string };
type ConversationSource = { question: string; answer: string };
type DraftContext = {
  initialRequest: string;
  recentTurns: { request: string; reply: string }[];
  draft: Partial<Draft>;
};
export type GmailComposer = (
  request: string, source?: ConversationSource, draftContext?: DraftContext,
) => Promise<DraftResult>;
type Pending = { expires: number; context: DraftContext; shortConfirmation: boolean; source?: ConversationSource };
let pending: Pending | undefined;
const lifetime = 5 * 60_000;
const mailWord = "(?:gmail|e[ -]?mail|mail|thu)";
const mentionsMail = new RegExp(`\\b${mailWord}\\b`);
const explicitConfirmation = new RegExp(
  `^(?:(?:xac nhan|dong y) )?gui (?:${mailWord}|ban nhap)(?: nay| do)?(?: di| nhe| luon)?$`,
);
const shortConfirmation = /^(?:(?:xac nhan|dong y) )?gui(?: no| cai nay| cai do)?(?: di| nhe| luon)?$/;
const newDraftRequest = new RegExp(
  `\\b(?:soan(?: thao)?|viet|gui|tao|chuan bi) (?:(?:giup|gium|ho|cho|minh|toi|em|anh|chi|ban|mot|1|cai|buc|nhap) ){0,8}${mailWord}\\b`,
);
const referenceToConversation = /\b(?:(?:thong tin|noi dung|cau tra loi|phan giai thich|ban tom tat|phan tom tat) (?:nay|do|tren|vua roi|vua noi)|nhung gi (?:ban )?vua noi)\b/;

function preview(draft: Partial<Draft>): string {
  if (!draft.to) {
    return `Mình soạn trước nội dung nhé.\nTiêu đề: ${draft.subject}\nNội dung: ${draft.body}\nKhi muốn gửi, bạn cho mình địa chỉ email của người nhận.`;
  }
  return `Bản nháp Gmail đang chờ gửi.\nNgười nhận: ${draft.to}\nTiêu đề: ${draft.subject}\nNội dung: ${draft.body}\nNếu đúng, hãy nói “Gửi email này”. Để bỏ qua, nói “Hủy bản nháp”.`;
}

function readyToSend(draft?: Partial<Draft>): draft is Draft {
  return Boolean(draft?.to && draft.subject && draft.body);
}

function validAddress(address: string): boolean {
  if (address.length > 254) return false;
  const [local, domain, extra] = address.split("@");
  const atom = /^[a-z0-9!#$%&'*+/=?^_\x60{|}~-]+$/i;
  return extra === undefined && local.length <= 64 && local.split(".").every(part => atom.test(part)) &&
    !!domain && domain.includes(".") &&
    domain.split(".").every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
}

function recipientOnlyAddress(request: string, words: string): string | undefined {
  const addresses = request.match(/[a-z0-9!#$%&'*+/=?^_\x60{|}~.-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi);
  if (addresses?.length !== 1 || !validAddress(addresses[0])) return;
  const [before, after] = words.split(foldMemoryText(addresses[0]));
  if (after === undefined || !/^(?:(?:cho (?:toi|minh)|nhe|di|luon)(?: |$))*$/.test(after.trim())) return;
  const prefix = before.replace(/[:\s]+$/, "");
  // The address is the only payload. ASR can transcribe the optional mailbox label differently.
  if (!prefix || /^(?:gui (?:cho|den|toi)|(?:nguoi nhan|dia chi)(?: la)?)(?: dia chi)?(?: [a-z]+)?$/.test(prefix)) {
    return addresses[0];
  }
}

function keepDraft(
  draft: Partial<Draft>, request: string, reply: string, previous?: DraftContext, source?: ConversationSource,
): string {
  const recentTurns = [...(previous?.recentTurns ?? []), { request: request.slice(0, 2000), reply: reply.slice(0, 350) }]
    .slice(-4);
  pending = {
    expires: Date.now() + lifetime,
    context: { initialRequest: previous?.initialRequest ?? request.slice(0, 3000), recentTurns, draft },
    shortConfirmation: readyToSend(draft),
    source,
  };
  return reply;
}

// RFC 2047 encoded words are limited to 75 characters, including the wrapper.
function encodeSubject(subject: string): string {
  const words: string[] = [];
  let chunk = "";
  const push = () => words.push(`=?UTF-8?B?${Buffer.from(chunk).toString("base64")}?=`);
  for (const character of subject) {
    if (Buffer.byteLength(chunk + character) > 45) {
      push();
      chunk = "";
    }
    chunk += character;
  }
  push();
  return words.join("\r\n ");
}

async function deliver(draft: Draft): Promise<string> {
  checkGmailSendAccess();
  const signal = AbortSignal.timeout(15_000);
  const token = await accessToken(signal, sendScope);
  const profile = await gmailGet<{ emailAddress?: string }>(new URL(`${gmailAccountUrl}/profile`), signal);
  const from = profile.emailAddress;
  if (typeof from !== "string" || !validAddress(from)) {
    throw new GmailError("Không xác định được địa chỉ Gmail của người gửi.");
  }
  const body = Buffer.from(draft.body.replace(/\r?\n/g, "\r\n")).toString("base64");
  const mime = [
    `From: ${from}`,
    `To: ${draft.to}`,
    `Subject: ${encodeSubject(draft.subject)}`,
    `Date: ${new Date().toUTCString()}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    body.match(/.{1,76}/g)?.join("\r\n") || "",
    "",
  ].join("\r\n");
  if (!activePersonalUserText()) return "Lượt xác nhận đã kết thúc trước khi gửi.";

  let response: Response;
  const uncertain = "Chưa xác định được Gmail đã gửi thư hay chưa. Bạn kiểm tra mục Thư đã gửi trước khi thử lại.";
  try {
    response = await proxyFetch(`${gmailAccountUrl}/messages/send`, {
      method: "POST", signal, redirect: "error",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ raw: Buffer.from(mime).toString("base64url") }),
    });
  } catch {
    return uncertain;
  }
  if (response.ok) return `Đã gửi email đến ${draft.to}.`;
  if (response.status >= 500 || response.status === 408) return uncertain;
  return response.status === 401 || response.status === 403
    ? "Google từ chối quyền gửi thư. Hãy cấp lại quyền Gmail trên Pi."
    : "Gmail từ chối gửi thư. Bạn kiểm tra lại nội dung và địa chỉ người nhận nhé.";
}

export async function handleGmailSendTurn(
  compose: GmailComposer,
  { previousExchange, requestedByModel = false, deferToPlanner = false }: { previousExchange?: ConversationSource; requestedByModel?: boolean; deferToPlanner?: boolean } = {},
): Promise<string | undefined> {
  if (!gmailSendEnabled) return;
  const request = activePersonalUserText();
  if (!request) return;
  const words = foldMemoryText(request).trim().replace(/^ro ?bot oi[,!.\s]+/, "")
    .replace(/[.!…]+$/u, "").replace(/\s+/g, " ");
  if (pending && pending.expires <= Date.now()) pending = undefined;
  const current = pending;
  const staged = current?.context.draft;
  // An old draft must not consume a request for another channel. When both
  // channels are mentioned, let the main model choose using the conversation.
  if (mentionsZaloChannel(request) && (!requestedByModel || isZaloOnlyRequest(request))) {
    if (current) current.shortConfirmation = false;
    return;
  }
  if (isGmailReadRequest(request)) {
    if (current) current.shortConfirmation = false;
    return; // A read request must never call the composer or create a draft.
  }
  if (words.endsWith("?") && explicitConfirmation.test(words.replace(/\?+$/, ""))) {
    return current ? "Bản nháp Gmail vẫn đang chờ. Bạn có thể nói “Đọc lại bản nháp”." : undefined;
  }
  if (explicitConfirmation.test(words) || (current?.shortConfirmation && shortConfirmation.test(words))) {
    if (!current) return "Chưa có bản nháp Gmail đang chờ gửi. Hãy nói “Soạn email cho” kèm địa chỉ và nội dung.";
    if (!readyToSend(staged)) {
      return staged?.body && !staged.to
        ? "Mình giữ nội dung bản nháp rồi. Bạn cho mình địa chỉ email của người nhận để chuẩn bị gửi nhé."
        : "Bản nháp vẫn thiếu nội dung để gửi. Bạn muốn viết gì trong thư?";
    }
    pending = undefined;
    try {
      return await deliver(staged);
    } catch (error) {
      if (!(error instanceof GmailError)) {
        const code = (error as { cause?: { code?: string }; code?: string }).cause?.code || (error as { code?: string }).code || "NETWORK_ERROR";
        console.warn(`[GmailSend] Pre-send check failed (${/^[A-Z_0-9]+$/.test(code) ? code : "NETWORK_ERROR"}); no send request was made.`);
      }
      return error instanceof GmailError ? error.message : "Chưa kết nối được máy chủ Gmail để chuẩn bị gửi; mình chưa gọi lệnh gửi thư. Bạn thử soạn lại sau khi kết nối ổn định nhé.";
    }
  }
  if (/^(?:huy|dung gui|khong gui) (?:ban nhap|gmail|email|mail|thu)(?: nay| do)?$/.test(words)) {
    pending = undefined;
    return current ? "Đã hủy bản nháp Gmail." : "Hiện chưa có bản nháp Gmail đang chờ.";
  }
  if (/^(?:doc lai|xem lai|cho (?:minh|toi) xem lai) (?:ban nhap|email)(?: nay)?$/.test(words)) {
    if (!current || !staged?.body || !staged.subject) return "Hiện chưa có bản nháp Gmail hoàn chỉnh để đọc lại.";
    current.shortConfirmation = readyToSend(staged);
    return preview(staged);
  }
  if (readyToSend(staged) && shortConfirmation.test(words)) {
    return "Bản nháp Gmail vẫn đang chờ. Để gửi, bạn hãy nói “Gửi email này”.";
  }
  // Another channel has an active task. The main model resolves follow-ups
  // against that task and can explicitly choose prepareGmailDraft if intended.
  if (deferToPlanner && !requestedByModel) return;
  const refersToConversation = referenceToConversation.test(words);
  const recipient = recipientOnlyAddress(request, words);
  const forwardsConversation = refersToConversation && /\bgui\b/.test(words) &&
    (mentionsMail.test(words) || request.includes("@"));
  const newRequest = (newDraftRequest.test(words) || forwardsConversation || (recipient && /^gui /.test(words)) ||
    /\bgui (?:cho|den|toi) [^\s@]+@[^\s@]+/.test(words)) &&
    !/\b(?:dung|khong|da|vua) (?:soan|viet|gui|tao|chuan bi)\b/.test(words);
  if (!newRequest && !current && !requestedByModel) return;
  if (current && !requestedByModel &&
      /^(?:ok|okay|u|uh|roi|u roi|duoc|dung roi|minh nghe roi|cho (?:minh )?(?:ti|chut))$/.test(words)) return;

  try {
    if (recipient && (current || !previousExchange)) {
      checkGmailSendAccess();
      const draft = { ...current?.context.draft, to: recipient };
      const reply = draft.subject && draft.body ? preview(draft) :
        "Mình đã ghi địa chỉ người nhận. Bạn muốn viết gì trong thư?";
      return keepDraft(draft, request, reply, current?.context, current?.source);
    }
    const usePreviousExchange = refersToConversation || (!current && (recipient || requestedByModel));
    const source = usePreviousExchange ? previousExchange ?? current?.source : current?.source;
    if (refersToConversation && !source && !current) {
      return "Mình chưa thấy nội dung bạn muốn gửi trong cuộc trò chuyện này. Bạn cho mình biết nội dung cần gửi nhé.";
    }
    if (!current) checkGmailSendAccess();
    const proposed = await compose(request.slice(0, 5000), source, current?.context);
    if (!activePersonalUserText()) return "";
    if (proposed.action === "unrelated") {
      if (current) current.shortConfirmation = false;
      if (recipient) return keepDraft({ to: recipient }, request, "Bạn muốn mình viết gì trong thư?");
      return newRequest || requestedByModel ? "Bạn muốn mình viết gì trong thư?" : undefined;
    }
    if (proposed.action === "cancel") {
      pending = undefined;
      return current ? "Đã hủy bản nháp Gmail." : "Hiện chưa có bản nháp Gmail đang chờ.";
    }

    pending = undefined;
    checkGmailSendAccess();
    const previous = proposed.action === "new" ? undefined : current?.context;
    const to = recipient ?? (typeof proposed.to === "string" ? proposed.to.trim() : previous?.draft.to ?? "");
    const subject = typeof proposed.subject === "string" ? proposed.subject.trim() : previous?.draft.subject ?? "";
    const body = typeof proposed.body === "string" ? proposed.body.trim() : previous?.draft.body ?? "";
    if (subject.length > 180 || /[\x00-\x1f\x7f]/.test(subject) ||
        body.length > 3000 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(body)) {
      return "Bạn thử soạn lại email ngắn hơn, với tiêu đề trên một dòng nhé.";
    }
    const draft = { to: validAddress(to) ? to : undefined, subject, body };
    const question = typeof proposed.question === "string" ? proposed.question.trim().slice(0, 300) : "";
    const reply = subject && body ? preview(draft) :
      question || "Bạn muốn mình viết gì trong thư?";
    return keepDraft(draft, request, reply, previous, source);
  } catch (error) {
    // A failed interpretation must not enable a shorthand send of the previous draft.
    if (pending) pending.shortConfirmation = false;
    return error instanceof GmailError ? error.message : "Mình chưa soạn được email. Bạn thử lại nhé.";
  }
}
