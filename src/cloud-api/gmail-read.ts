import { formatMailSender } from "../utils/mail-sender";
import fs from "fs";
import path from "path";
import { activePersonalUserText } from "../config/local-memory";
import { foldMemoryText } from "../config/personal-facts";
import { memoryDir } from "../utils/dir";
import { LLMTool, ToolReturnTag } from "../type";
import { gmailFetch as proxyFetch } from "./gmail-fetch";
import { webDisplayIsPrivate } from "../device/web-auth";

export const gmailToolName = "readGmail";
const enabled = process.env.GMAIL_ENABLED?.toLowerCase() !== "false";
const mailClientPath = path.resolve(process.env.GMAIL_CLIENT_FILE || path.join(memoryDir, "gmail-client.json"));
const mailTokenPath = path.resolve(process.env.GMAIL_TOKEN_FILE || path.join(memoryDir, "gmail-token.json"));
export const gmailAccountUrl = "https://gmail.googleapis.com/gmail/v1/users/me";
const gmailUrl = `${gmailAccountUrl}/messages`;
const readonlyScope = "https://www.googleapis.com/auth/gmail.readonly";
export const sendScope = "https://www.googleapis.com/auth/gmail.send";

type MimePart = {
  filename?: string;
  mimeType?: string;
  headers?: { name: string; value: string }[];
  body?: { data?: string };
  parts?: MimePart[];
};
type GmailMessage = { id: string; snippet?: string; payload?: MimePart };

export class GmailError extends Error {
  constructor(message: string, public readonly status?: number) { super(message); }
}

let cachedToken: { value: string; refreshToken: string; expires: number; scopes: string[] } | undefined;

function scopesOf(scope: unknown): string[] {
  return typeof scope === "string" ? scope.trim().split(/\s+/).filter(Boolean) : [];
}

function savedGrant(requiredScope: string): { scope: string; refresh_token: string } {
  let saved;
  try {
    saved = JSON.parse(fs.readFileSync(mailTokenPath, "utf8"));
  } catch {
    throw new GmailError("Gmail chưa được kết nối với Pi. Hãy chạy bước cấp quyền Gmail.");
  }
  const scopes = scopesOf(saved?.scope);
  if (typeof saved?.refresh_token !== "string" || !saved.refresh_token ||
      !scopes.includes(requiredScope) || scopes.some(scope => scope !== readonlyScope && scope !== sendScope)) {
    throw new GmailError(requiredScope === sendScope
      ? "Pi chưa có quyền gửi Gmail. Hãy chạy lại node scripts/authorize-gmail.cjs để cấp thêm quyền gửi."
      : "Thiếu quyền đọc Gmail. Hãy kết nối lại tài khoản.");
  }
  return saved;
}

export function checkGmailSendAccess(): void {
  if (!webDisplayIsPrivate()) {
    throw new GmailError("Hãy đặt mật khẩu giao diện web trên LAN hoặc giới hạn web ở localhost trước khi dùng Gmail.");
  }
  savedGrant(sendScope);
}

export async function accessToken(signal: AbortSignal, requiredScope = readonlyScope): Promise<string> {
  const saved = savedGrant(requiredScope);
  if (cachedToken?.refreshToken === saved.refresh_token && Date.now() < cachedToken.expires &&
      cachedToken.scopes.includes(requiredScope)) return cachedToken.value;
  let installed;
  try {
    installed = JSON.parse(fs.readFileSync(mailClientPath, "utf8")).installed;
  } catch {}
  if (!installed?.client_id || !installed.client_secret) {
    throw new GmailError("Thiếu tệp OAuth Desktop app của Gmail trên Pi.");
  }
  const response = await proxyFetch("https://oauth2.googleapis.com/token", {
    method: "POST", signal, redirect: "error",
    body: new URLSearchParams({
      client_id: installed.client_id, client_secret: installed.client_secret,
      refresh_token: saved.refresh_token, grant_type: "refresh_token",
    }),
  });
  if (!response.ok) {
    throw new GmailError(response.status === 400 || response.status === 401
      ? "Quyền Gmail hết hạn hoặc đã bị thu hồi. Hãy kết nối lại tài khoản."
      : "Google chưa cấp được phiên Gmail. Hãy thử lại sau.");
  }
  const token = await response.json() as { access_token?: string; expires_in?: number; scope?: string };
  const scopes = scopesOf(token.scope ?? saved.scope);
  if (!token.access_token || !scopes.includes(requiredScope) ||
      scopes.some(scope => scope !== readonlyScope && scope !== sendScope)) {
    throw new GmailError("Phiên Google thiếu quyền Gmail cần thiết. Hãy cấp quyền lại.");
  }
  cachedToken = {
    value: token.access_token,
    refreshToken: saved.refresh_token,
    scopes,
    expires: Date.now() + Math.max(0, (Number(token.expires_in) - 60) * 1000),
  };
  return cachedToken.value;
}

export async function gmailGet<T>(url: URL, signal: AbortSignal): Promise<T> {
  const token = await accessToken(signal);
  const response = await proxyFetch(url, {
    signal, redirect: "error", headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    if (response.status === 401) cachedToken = undefined;
    throw new GmailError(response.status === 401 || response.status === 403
      ? "Google từ chối quyền đọc Gmail. Kiểm tra Gmail API và quyền của tài khoản đã kết nối."
      : "Không đọc được thư từ Gmail. Hãy thử lại sau.", response.status);
  }
  return await response.json() as T;
}

function header(part: MimePart | undefined, name: string): string {
  return part?.headers?.find(entry => entry.name.toLowerCase() === name)?.value || "";
}

function bodyParts(part: MimePart | undefined): { plain: string; html: string } {
  if (!part || part.filename || /^attachment\b/i.test(header(part, "content-disposition"))) return { plain: "", html: "" };
  if (part.parts?.length) {
    const parts = part.parts.map(bodyParts);
    return {
      plain: parts.map(item => item.plain).filter(Boolean).join("\n"),
      html: parts.map(item => item.html).filter(Boolean).join("\n"),
    };
  }
  if (!part.body?.data || !/^(?:text\/plain|text\/html)$/.test(part.mimeType || "")) return { plain: "", html: "" };
  const raw = Buffer.from(part.body.data.slice(0, 32_768), "base64url");
  const charset = /charset=["']?([\w-]+)/i.exec(header(part, "content-type"))?.[1] || "utf-8";
  let text = raw.toString("utf8");
  try { text = new TextDecoder(charset).decode(raw); } catch {}
  return part.mimeType === "text/plain" ? { plain: text, html: "" } : { plain: "", html: text };
}

function htmlText(html: string): string {
  return html.replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<br\b[^>]*>|<\/(?:p|div|li|tr|h[1-6])\s*>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(?:nbsp|quot|apos|lt|gt|amp|#\d{1,7}|#x[\da-f]{1,6});/gi, match => {
      const entity = match.slice(1, -1).toLowerCase();
      if (entity.startsWith("#")) {
        const code = entity.startsWith("#x") ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
      }
      const entities: Record<string, string> = { nbsp: " ", quot: '"', apos: "'", lt: "<", gt: ">", amp: "&" };
      return entities[entity];
    });
}

function describe(message: GmailMessage, includeBody: boolean) {
  const snippet = htmlText(message.snippet || "").trim();
  const parts = includeBody ? bodyParts(message.payload) : undefined;
  const text = (parts?.plain.trim() || htmlText(parts?.html || "").trim() || snippet).replace(/\n\s*\n\s*\n/g, "\n\n");
  return {
    from: header(message.payload, "from").slice(0, 240),
    subject: header(message.payload, "subject").slice(0, 240),
    date: header(message.payload, "date").slice(0, 100),
    text: text.slice(0, includeBody ? 4800 : 400),
    truncated: includeBody && text.length > 4800,
  };
}

/** Fetch only From; do not download subject, snippet or body before consent. */
export async function readGmailSender(id: string, signal: AbortSignal): Promise<string> {
  const url = new URL(`${gmailUrl}/${encodeURIComponent(id)}`);
  url.searchParams.set("format", "metadata");
  url.searchParams.set("metadataHeaders", "From");
  url.searchParams.set("fields", "payload(headers)");
  const message = await gmailGet<Pick<GmailMessage, "payload">>(url, signal);
  return formatMailSender(header(message.payload, "from"));
}

export async function readGmailMessage(id: string, includeBody: boolean, signal: AbortSignal) {
  const detail = new URL(`${gmailUrl}/${encodeURIComponent(id)}`);
  detail.searchParams.set("format", includeBody ? "full" : "metadata");
  if (!includeBody) {
    for (const name of ["From", "Subject", "Date"]) detail.searchParams.append("metadataHeaders", name);
  }
  return describe(await gmailGet<GmailMessage>(detail, signal), includeBody);
}

export async function readMailbox(query: string, limit: number, includeBody: boolean) {
  const signal = AbortSignal.timeout(12_000);
  const url = new URL(gmailUrl);
  url.searchParams.set("q", query || "in:inbox");
  url.searchParams.set("maxResults", String(limit));
  const list = await gmailGet<{ messages?: { id: string }[] }>(url, signal);
  return await Promise.all((list.messages || []).slice(0, limit).map(({ id }) =>
    readGmailMessage(id, includeBody, signal)));
}

export function addGmailTool(tools: LLMTool[]): void {
  if (!enabled || process.env.LLM_SERVER?.toLowerCase() !== "openai") return;
  tools.push({
    type: "function",
    function: {
      name: gmailToolName,
      description: "Tìm, đọc hoặc tóm tắt thư Gmail của người dùng khi họ yêu cầu rõ ràng. Dùng cú pháp Gmail, ví dụ in:inbox is:unread hoặc from:... . Khi chỉ xem danh sách chọn includeBody=false. Nếu yêu cầu còn kèm hành động, chỉ đọc và tóm tắt email trong lượt này.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Từ khóa hoặc truy vấn Gmail, mặc định in:inbox" },
          limit: { type: "integer", description: "Số thư, từ 1 đến 4, mặc định 3" },
          includeBody: { type: "boolean", description: "Đọc nội dung thư để tóm tắt, mặc định true" },
        },
      },
    },
    func: async ({ query, limit, includeBody }) => {
      const request = foldMemoryText(activePersonalUserText());
      if (!/\b(?:gmail|mail|email|thu|hop thu)\b/.test(request) ||
          !/\b(?:doc|xem|kiem tra|tim|tom tat|lieu|nao|bao nhieu|liet ke|search|read|summarize|check)\b/.test(request)) {
        return ToolReturnTag.Error + "Hãy yêu cầu rõ bạn muốn đọc, tìm hoặc tóm tắt thư nào.";
      }
      if (!fs.existsSync(mailClientPath) || !fs.existsSync(mailTokenPath)) {
        return ToolReturnTag.Error + "Gmail chưa được kết nối với Pi. Cần cấp quyền chỉ đọc bằng bước cấu hình Gmail.";
      }
      if (!webDisplayIsPrivate()) {
        return ToolReturnTag.Error + "Giao diện web đang mở trong mạng mà chưa có mật khẩu. Hãy đặt WHISPLAY_WEB_PASSWORD hoặc giới hạn web ở localhost để đọc thư riêng.";
      }
      const filter = typeof query === "string" ? query.trim().slice(0, 500) : "";
      const count = Number.isInteger(limit) ? Math.max(1, Math.min(4, limit)) : 3;
      try {
        return ToolReturnTag.Success + JSON.stringify(await readMailbox(filter, count, includeBody !== false));
      } catch (error) {
        return ToolReturnTag.Error + (error instanceof GmailError
          ? error.message : "Không kết nối được Gmail. Hãy kiểm tra mạng và thử lại.");
      }
    },
  });
}
