import { constants } from "fs";
import { lstat, mkdir, open, readdir, rename, unlink } from "fs/promises";
import path from "path";
import { randomUUID } from "crypto";
import { artifactName, boundedJson, FeatureDefinition, featureName, SavedFeature, sourceHash, validateFeature } from "./types";

export class FeatureStore {
  readonly root: string;
  constructor(root = path.resolve(process.env.GENERATED_FEATURES_DIR || "data/features")) { this.root = root; }

  private async directory(...parts: string[]): Promise<string> {
    let directory = this.root;
    for (const part of ["", ...parts]) {
      if (part) directory = path.join(directory, part);
      await mkdir(directory, { recursive: true, mode: 0o700 });
      const info = await lstat(directory);
      if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("Thư mục tính năng không được là liên kết.");
    }
    return directory;
  }
  private validName(name: string) { if (typeof name !== "string" || !featureName.test(name)) throw new Error("Tên tính năng không hợp lệ."); }
  private async readJson(file: string): Promise<any> {
    const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const info = await handle.stat();
      if (!info.isFile() || info.size > 600000) throw new Error("File tính năng không hợp lệ.");
      return JSON.parse(await handle.readFile("utf8"));
    } finally { await handle.close(); }
  }
  private async atomicJson(file: string, value: unknown) {
    const text = boundedJson(value, 600000);
    const temporary = file + "." + randomUUID() + ".tmp";
    const handle = await open(temporary, "wx", 0o600);
    try {
      await handle.writeFile(text); await handle.sync(); await handle.close();
      await rename(temporary, file);
    } catch (error) {
      await handle.close().catch(() => {}); await unlink(temporary).catch(() => {});
      throw error;
    }
  }
  async save(definition: FeatureDefinition, isCurrent = () => true): Promise<SavedFeature> {
    const valid = validateFeature(definition);
    const root = await this.directory();
    const existing = await readdir(root, { withFileTypes: true });
    if (!existing.some(entry => entry.name === valid.name) && existing.filter(entry => entry.isDirectory()).length >= 32) throw new Error("Đã đạt giới hạn 32 tính năng.");
    const directory = await this.directory(valid.name, "versions");
    if ((await readdir(directory)).filter(file => file.endsWith(".json")).length >= 20) throw new Error("Tính năng đã có 20 phiên bản; cần quản lý các bản lưu cũ trước khi tạo thêm.");
    const saved = { ...valid, revision: randomUUID(), sha256: sourceHash(valid.source), createdAt: Date.now() };
    if (!isCurrent()) throw new Error("Yêu cầu tạo tính năng đã bị thay thế.");
    await this.atomicJson(path.join(directory, saved.revision + ".json"), saved);
    if (!isCurrent()) throw new Error("Yêu cầu tạo tính năng đã bị thay thế; bản đang dùng chưa đổi.");
    await this.atomicJson(path.join(this.root, valid.name, "current.json"), { revision: saved.revision });
    await this.atomicJson(path.join(this.root, "reload.json"), { revision: saved.revision, at: Date.now() });
    return saved;
  }
  async load(name: string): Promise<SavedFeature> {
    this.validName(name);
    const directory = await this.directory(name, "versions");
    const pointer = await this.readJson(path.join(this.root, name, "current.json"));
    if (!/^[0-9a-f-]{36}$/.test(pointer.revision || "")) throw new Error("Tính năng chưa bật hoặc bản lưu không hợp lệ.");
    const saved = await this.readJson(path.join(directory, pointer.revision + ".json"));
    const valid = validateFeature(saved);
    if (valid.name !== name || saved.sha256 !== sourceHash(valid.source) || saved.revision !== pointer.revision) throw new Error("Code tính năng đã bị thay đổi ngoài bộ kiểm tra.");
    return { ...valid, revision: saved.revision, sha256: saved.sha256, createdAt: saved.createdAt };
  }
  async list(): Promise<Array<{ name: string; description: string; revision: string; permissions: string[] }>> {
    await this.directory();
    const result = [];
    for (const entry of await readdir(this.root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !featureName.test(entry.name)) continue;
      try { const saved = await this.load(entry.name); result.push({ name: saved.name, description: saved.description, revision: saved.revision, permissions: saved.permissions }); }
      catch { /* Disabled or invalid revisions never become executable tools. */ }
    }
    return result;
  }
  async revisions(name: string): Promise<Array<{ revision: string; createdAt: number }>> {
    this.validName(name);
    const directory = await this.directory(name, "versions");
    const result = [];
    for (const file of await readdir(directory)) {
      if (!/^[0-9a-f-]{36}\.json$/.test(file)) continue;
      const saved = await this.readJson(path.join(directory, file));
      result.push({ revision: saved.revision, createdAt: saved.createdAt });
    }
    return result.sort((a, b) => b.createdAt - a.createdAt).slice(0, 20);
  }
  async select(name: string, revision: string | null): Promise<void> {
    this.validName(name);
    const directory = await this.directory(name, "versions");
    if (revision !== null) {
      if (!/^[0-9a-f-]{36}$/.test(revision)) throw new Error("Phiên bản không hợp lệ.");
      const saved = await this.readJson(path.join(directory, revision + ".json"));
      if (saved.sha256 !== sourceHash(validateFeature(saved).source)) throw new Error("Phiên bản không qua kiểm tra toàn vẹn.");
    }
    await this.atomicJson(path.join(this.root, name, "current.json"), { revision });
    await this.atomicJson(path.join(this.root, "reload.json"), { at: Date.now(), revision });
  }
  async readArtifact(name: string, file: string): Promise<string> {
    this.validName(name);
    if (!artifactName.test(file)) throw new Error("File phải có tên đơn giản và đuôi txt/json/csv/svg.");
    const directory = await this.directory(name, "workspace");
    const handle = await open(path.join(directory, file), constants.O_RDONLY | constants.O_NOFOLLOW);
    try { const info = await handle.stat(); if (!info.isFile() || info.nlink !== 1 || info.size > 262144) throw new Error("File không hợp lệ hoặc quá lớn."); return await handle.readFile("utf8"); }
    finally { await handle.close(); }
  }
  async writeArtifact(name: string, file: string, content: string): Promise<{ file: string; bytes: number }> {
    this.validName(name);
    if (!artifactName.test(file) || typeof content !== "string" || Buffer.byteLength(content) > 262144) throw new Error("File không hợp lệ hoặc quá 256 KiB.");
    const directory = await this.directory(name, "workspace");
    const entries = await readdir(directory);
    if (!entries.includes(file) && entries.length >= 32) throw new Error("Mỗi tính năng lưu tối đa 32 file.");
    let used = 0;
    for (const entry of entries) if (entry !== file) used += (await lstat(path.join(directory, entry))).size;
    if (used + Buffer.byteLength(content) > 2 * 1024 * 1024) throw new Error("Workspace vượt 2 MiB.");
    const handle = await open(path.join(directory, file), constants.O_WRONLY | constants.O_CREAT | constants.O_NOFOLLOW, 0o600);
    try {
      const info = await handle.stat();
      if (!info.isFile() || info.nlink !== 1) throw new Error("Không ghi vào liên kết hoặc file đặc biệt.");
      await handle.truncate(0); await handle.writeFile(content);
    } finally { await handle.close(); }
    return { file, bytes: Buffer.byteLength(content) };
  }
}

export const featureStore = new FeatureStore();
