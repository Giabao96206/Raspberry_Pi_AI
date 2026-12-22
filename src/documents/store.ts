import { constants } from "fs";
import { lstat, mkdir, open, readdir, rename, rm, writeFile } from "fs/promises";
import { execFile } from "child_process";
import path from "path";
import { randomUUID } from "crypto";
import { documentId, DocumentSpec, validateDocument } from "./types";

export type DocumentMeta = {
  id: string; title: string; createdAt: string;
  google?: { state: "publishing" | "published" | "failed" | "uncertain"; id?: string; url?: string; error?: string };
};
const artifacts: Record<string, { mime: string; max: number }> = {
  "document.docx": { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", max: 4 * 1024 * 1024 },
  "preview.png": { mime: "image/png", max: 3 * 1024 * 1024 },
  "screen.png": { mime: "image/png", max: 1024 * 1024 },
  "chart.png": { mime: "image/png", max: 3 * 1024 * 1024 },
};
export class DocumentStore {
  private active = 0;
  constructor(readonly root = path.resolve(process.env.DOCUMENTS_DIR || "data/documents")) {}
  async directory(id?: string): Promise<string> {
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    const base = await lstat(this.root);
    if (base.isSymbolicLink() || !base.isDirectory()) throw new Error("Thư mục tài liệu không hợp lệ.");
    if (!id) return this.root;
    if (!documentId.test(id)) throw new Error("Mã tài liệu không hợp lệ.");
    const target = path.join(this.root, id), info = await lstat(target);
    if (info.isSymbolicLink() || !info.isDirectory()) throw new Error("Thư mục tài liệu không hợp lệ.");
    return target;
  }
  private async read(id: string, file: string, max: number): Promise<Buffer> {
    const dir = await this.directory(id);
    const handle = await open(path.join(dir, file), constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const info = await handle.stat();
      if (!info.isFile() || info.nlink !== 1 || info.size > max) throw new Error("Tệp tài liệu không hợp lệ hoặc quá lớn.");
      return await handle.readFile();
    } finally { await handle.close(); }
  }
  async meta(id: string): Promise<DocumentMeta> {
    const meta = JSON.parse((await this.read(id, "meta.json", 10000)).toString());
    if (meta.id !== id || typeof meta.title !== "string" || typeof meta.createdAt !== "string") throw new Error("Thông tin tài liệu không hợp lệ.");
    return meta;
  }
  async spec(id: string): Promise<DocumentSpec> { return validateDocument(JSON.parse((await this.read(id, "spec.json", 60000)).toString())); }
  async saveMeta(meta: DocumentMeta): Promise<void> {
    const dir = await this.directory(meta.id), temp = path.join(dir, randomUUID() + ".tmp");
    try {
      await writeFile(temp, JSON.stringify(meta), { flag: "wx", mode: 0o600 });
      await rename(temp, path.join(dir, "meta.json"));
    } finally { await rm(temp, { force: true }); }
  }
  async artifact(id: string, file: string): Promise<{ body: Buffer; mime: string }> {
    const options = artifacts[file];
    if (!options) throw new Error("Loại tệp không được hỗ trợ.");
    await this.meta(id); // Do not serve partially rendered documents.
    return { body: await this.read(id, file, options.max), mime: options.mime };
  }
  async list(): Promise<DocumentMeta[]> {
    const dir = await this.directory(), result: DocumentMeta[] = [];
    for (const id of (await readdir(dir)).filter(id => documentId.test(id))) {
      try { result.push(await this.meta(id)); } catch { /* Incomplete output isn't a document. */ }
    }
    return result.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  async create(input: unknown, signal?: AbortSignal): Promise<DocumentMeta> {
    const spec = validateDocument(input);
    if (this.active >= 2) throw new Error("Đang tạo hai tài liệu, hãy chờ hoàn tất.");
    this.active++;
    let dir: string | undefined;
    try {
      const root = await this.directory();
      if ((await readdir(root)).filter(id => documentId.test(id)).length >= 100) throw new Error("Đã có 100 tài liệu; cần dọn các tài liệu cũ trước.");
      if (signal?.aborted) throw new Error("Yêu cầu đã bị ngắt.");
      const id = randomUUID(); dir = path.join(root, id);
      await mkdir(dir, { mode: 0o700 });
      await writeFile(path.join(dir, "spec.json"), JSON.stringify(spec), { flag: "wx", mode: 0o600 });
      await new Promise<void>((resolve, reject) => {
        const child = execFile("python3", [path.resolve(__dirname, "../../python/render_document.py"), dir!],
          { timeout: 25000, maxBuffer: 8192, signal }, (error, _stdout, stderr) => {
            if (error) reject(new Error(signal?.aborted ? "Yêu cầu tạo tài liệu đã bị ngắt." : stderr.trim().slice(0, 400) || "Tạo tài liệu thất bại hoặc quá thời gian."));
            else resolve();
          });
        child.stdin?.on("error", () => {});
        child.stdin?.end(JSON.stringify(spec));
      });
      if (signal?.aborted) throw new Error("Yêu cầu đã bị ngắt.");
      const meta: DocumentMeta = { id, title: spec.title, createdAt: new Date().toISOString() };
      await this.saveMeta(meta);
      return meta;
    } catch (error) {
      if (dir) await rm(dir, { recursive: true, force: true });
      throw error;
    } finally { this.active--; }
  }
}
export function documentLinks(meta: DocumentMeta) {
  return { ...meta, preview_url: `/documents.html?id=${meta.id}`, word_url: `/api/documents/${meta.id}/files/document.docx`, image_url: `/api/documents/${meta.id}/files/preview.png` };
}
export const documentStore = new DocumentStore();
