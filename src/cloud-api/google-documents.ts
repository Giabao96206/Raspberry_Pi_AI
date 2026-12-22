import fs from "fs/promises";
import path from "path";
import { randomUUID } from "crypto";
import { gmailFetch } from "./gmail-fetch";
import { documentStore, DocumentStore, DocumentMeta } from "../documents/store";

export const documentsScope = "https://www.googleapis.com/auth/drive.file";
export function documentsCredentialsFile(): string {
  return path.resolve(process.env.GOOGLE_DOCUMENTS_CREDENTIALS_FILE || path.join(process.env.MEMORY_DIR || "data/memory", "google-documents-credentials.json"));
}
export async function documentsConnected(): Promise<boolean> {
  if (process.env.GOOGLE_DOCUMENTS_ENABLED === "false") return false;
  try {
    const saved = JSON.parse(await fs.readFile(documentsCredentialsFile(), "utf8"));
    return Boolean(saved.client_id && saved.client_secret && saved.refresh_token && saved.scope === documentsScope);
  } catch { return false; }
}

/** One create request per artifact. Persist uncertainty before any network effect. */
export class GoogleDocumentsExporter {
  private active = new Set<string>();
  constructor(private store: DocumentStore = documentStore, private request = gmailFetch,
    private credentials = documentsCredentialsFile) {}
  async publish(id: string, isCurrent: () => boolean, signal = AbortSignal.timeout(30000)): Promise<DocumentMeta> {
    if (!isCurrent()) throw new Error("Yêu cầu đã bị ngắt.");
    if (this.active.has(id)) throw new Error("Tài liệu này đang được xuất lên Google Docs; không gửi lại.");
    this.active.add(id);
    try {
      let meta = await this.store.meta(id);
      if (meta.google?.state === "published") return meta;
      if (process.env.GOOGLE_DOCUMENTS_ENABLED === "false") throw new Error("Google Docs đang tắt trong cấu hình.");
      let saved;
      try { saved = JSON.parse(await fs.readFile(this.credentials(), "utf8")); } catch {}
      if (!saved?.client_id || !saved.client_secret || !saved.refresh_token || saved.scope !== documentsScope) throw new Error("Chưa kết nối Google Docs. Chạy node scripts/authorize-documents.cjs; bản Word vẫn có sẵn.");
      const refreshed = await this.request("https://oauth2.googleapis.com/token", { method: "POST", redirect: "error", signal,
        body: new URLSearchParams({ client_id: saved.client_id, client_secret: saved.client_secret, refresh_token: saved.refresh_token, grant_type: "refresh_token" }) });
      if (!refreshed.ok) throw new Error("Quyền Google Docs hết hạn hoặc Google từ chối kết nối. Hãy cấp quyền lại.");
      const token = await refreshed.json() as any;
      if (!token.access_token || (token.scope && !token.scope.split(/\s+/).includes(documentsScope))) throw new Error("Thiếu quyền tạo tài liệu Google Docs.");
      const headers = { Authorization: `Bearer ${token.access_token}` };
      // Recover an earlier uncertain upload by looking up its stable app property.
      if (["publishing", "uncertain"].includes(meta.google?.state || "")) {
        const url = new URL("https://www.googleapis.com/drive/v3/files");
        url.search = new URLSearchParams({ q: `trashed = false and appProperties has { key='viraDocumentId' and value='${meta.id}' }`, fields: "files(id,mimeType)", pageSize: "2" }).toString();
        const response = await this.request(url, { headers, signal, redirect: "error" });
        if (!response.ok) throw new Error("Chưa xác minh được lần xuất trước; không tạo lại để tránh trùng.");
        const found = await response.json() as any;
        if (found.files?.length === 1 && found.files[0].mimeType === "application/vnd.google-apps.document") {
          meta = this.published(meta, found.files[0].id); await this.store.saveMeta(meta); return meta;
        }
        throw new Error("Lần xuất trước chưa rõ kết quả; hãy kiểm tra Google Drive. Không tự tạo lại.");
      }
      const { body } = await this.store.artifact(id, "document.docx");
      if (!isCurrent() || signal.aborted) throw new Error("Yêu cầu đã bị ngắt.");
      const boundary = "vira_" + randomUUID();
      const metadata = { name: meta.title, mimeType: "application/vnd.google-apps.document", appProperties: { viraDocumentId: meta.id } };
      const multipart = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: application/vnd.openxmlformats-officedocument.wordprocessingml.document\r\n\r\n`), body, Buffer.from(`\r\n--${boundary}--\r\n`)]);
      meta.google = { state: "publishing" }; await this.store.saveMeta(meta);
      try {
        if (!isCurrent() || signal.aborted) { meta.google = { state: "failed", error: "Yêu cầu bị ngắt trước khi tải lên." }; await this.store.saveMeta(meta); throw new Error(meta.google.error); }
        const uploaded = await this.request("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,mimeType", {
          method: "POST", redirect: "error", signal, headers: { ...headers, "Content-Type": `multipart/related; boundary=${boundary}` }, body: multipart,
        });
        if (!uploaded.ok) {
          meta.google = { state: uploaded.status >= 500 || uploaded.status === 408 ? "uncertain" : "failed", error: `Google Drive trả HTTP ${uploaded.status}. Kiểm tra Drive API và quyền tài khoản.` };
          await this.store.saveMeta(meta); throw new Error(meta.google.error);
        }
        const result = await uploaded.json() as any;
        if (result.mimeType !== "application/vnd.google-apps.document") throw new Error("Google chưa xác nhận chuyển đổi sang Google Docs.");
        meta = this.published(meta, result.id); await this.store.saveMeta(meta); return meta;
      } catch (error) {
        if (meta.google?.state === "publishing") { meta.google = { state: "uncertain", error: "Chưa rõ kết quả tải lên; không tự gửi lại." }; await this.store.saveMeta(meta); }
        throw error;
      }
    } finally { this.active.delete(id); }
  }
  private published(meta: DocumentMeta, id: unknown): DocumentMeta {
    if (typeof id !== "string" || !/^[\w-]{5,200}$/.test(id)) throw new Error("Google trả mã tài liệu không hợp lệ.");
    return { ...meta, google: { state: "published", id, url: `https://docs.google.com/document/d/${id}/edit` } };
  }
}
export const googleDocumentsExporter = new GoogleDocumentsExporter();
