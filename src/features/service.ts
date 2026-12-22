import { randomUUID } from "crypto";
import { isDeepStrictEqual } from "util";
import { FeatureStore, featureStore } from "./store";
import { runFeatureCode } from "./sandbox";
import { boundedJson, FeatureDefinition, FeatureHost, SavedFeature, validateFeature } from "./types";

export type FeatureJob = { id: string; feature: string; revision: string; state: "running" | "completed" | "failed" | "stopped";
  startedAt: number; finishedAt?: number; result?: unknown; error?: string };
export type FeatureNotification = { jobId: string; text: string };
type RunningJob = { value: FeatureJob; abort: AbortController; notifications: number; lastNotificationAt: number };
export type ToolBridge = (name: string, args: any, isCurrent: () => boolean) => Promise<unknown>;

/** Mock-only verification never contacts hardware or runs side effects. */
export async function testFeature(feature: FeatureDefinition): Promise<void> {
  for (let index = 0; index < feature.tests.length; index++) {
    const test = feature.tests[index], fixtures = [...(test.fixtures || [])], files = new Map<string, string>();
    const host: FeatureHost = async (method, args: any) => {
      if (method === "call") {
        const fixture = fixtures.shift();
        if (!fixture || fixture.tool !== args.name || !isDeepStrictEqual(fixture.args, args.args)) throw new Error("Thiếu fixture đúng thứ tự cho API mô phỏng.");
        return fixture.result;
      }
      if (method === "workspace.write") { files.set(args.name, args.content); return { file: args.name, bytes: Buffer.byteLength(args.content) }; }
      if (method === "workspace.read") { if (!files.has(args.name)) throw new Error("Mock file chưa tồn tại."); return files.get(args.name); }
      if (method === "sleep" || method === "notify") return null;
      throw new Error("Mock API chưa được hỗ trợ.");
    };
    const result = await runFeatureCode(feature, test.input, host, { timeoutMs: 4000, maxCalls: 64 });
    if (!isDeepStrictEqual(result, test.expected) || fixtures.length) throw new Error(`Ca kiểm tra ${index + 1} thất bại: kết quả không khớp hoặc fixture chưa được dùng.`);
  }
}

export class FeatureService {
  private jobs = new Map<string, RunningJob>();
  private events: FeatureNotification[] = [];
  private installing = false;
  private bridge?: ToolBridge;
  constructor(readonly store = featureStore) {}
  setToolBridge(bridge: ToolBridge) { this.bridge = bridge; }
  activeCount() { return [...this.jobs.values()].filter(job => job.value.state === "running").length; }
  nextNotification() { return this.events.shift(); }
  async install(
    generate: (failure?: string, previousAttempt?: unknown) => Promise<unknown>, isCurrent: () => boolean,
  ): Promise<SavedFeature> {
    if (this.installing) throw new Error("Đang tạo một tính năng khác; hãy chờ hoặc ngắt yêu cầu hiện tại.");
    this.installing = true;
    try {
      let failure: string | undefined, previousAttempt: unknown;
      for (let attempt = 0; attempt < 2; attempt++) {
        if (!isCurrent()) throw new Error("Yêu cầu tạo code đã bị thay thế.");
        const definition = await generate(failure, previousAttempt);
        previousAttempt = definition;
        if (!isCurrent()) throw new Error("Yêu cầu tạo code đã bị thay thế.");
        try {
          const feature = validateFeature(definition);
          await testFeature(feature);
          if (!isCurrent()) throw new Error("Yêu cầu tạo code đã bị thay thế.");
          return await this.store.save(feature, isCurrent);
        } catch (error) {
          failure = error instanceof Error ? error.message.slice(0, 1200) : "Code không qua kiểm tra.";
        }
      }
      throw new Error(`Chưa lưu tính năng vì hai lần thử không đạt: ${failure}`);
    } finally { this.installing = false; }
  }
  async start(name: string, input: unknown, seconds = 30, isCurrent: () => boolean): Promise<FeatureJob> {
    boundedJson(input);
    if (!Number.isFinite(seconds) || seconds < 1 || seconds > 3600) throw new Error("Thời gian chạy phải trong 1–3600 giây.");
    if (this.activeCount() >= 2 || [...this.jobs.values()].some(job => job.value.feature === name && job.value.state === "running")) throw new Error("Tính năng đang chạy hoặc đã đạt giới hạn hai tác vụ.");
    const feature = await this.store.load(name);
    if (!isCurrent()) throw new Error("Yêu cầu chạy code đã bị thay thế.");
    // Recheck after asynchronous loading; parallel tool calls share the limit.
    if (this.activeCount() >= 2 || [...this.jobs.values()].some(job => job.value.feature === name && job.value.state === "running")) throw new Error("Tính năng đang chạy hoặc đã đạt giới hạn hai tác vụ.");
    for (const [id, job] of this.jobs) if (this.jobs.size >= 64 && job.value.state !== "running") this.jobs.delete(id);
    const job: RunningJob = { value: { id: randomUUID(), feature: name, revision: feature.revision, state: "running", startedAt: Date.now() },
      abort: new AbortController(), notifications: 0, lastNotificationAt: 0 };
    this.jobs.set(job.value.id, job);
    const active = () => job.value.state === "running" && !job.abort.signal.aborted;
    const lastCalls = new Map<string, number>();
    const host: FeatureHost = async (method, args: any) => {
      if (!active()) throw new Error("Tác vụ đã dừng.");
      if (method === "sleep") {
        if (!Number.isFinite(args.ms) || args.ms < 50 || args.ms > 60000) throw new Error("sleep cần 50–60000 ms.");
        await new Promise<void>((resolve, reject) => {
          const done = () => { clearTimeout(timer); job.abort.signal.removeEventListener("abort", canceled); resolve(); };
          const canceled = () => { clearTimeout(timer); job.abort.signal.removeEventListener("abort", canceled); reject(new Error("Tác vụ đã dừng.")); };
          const timer = setTimeout(done, args.ms); job.abort.signal.addEventListener("abort", canceled, { once: true });
        });
        return null;
      }
      if (method === "workspace.read") return this.store.readArtifact(name, args.name);
      if (method === "workspace.write") return this.store.writeArtifact(name, args.name, args.content);
      if (method === "notify") {
        if (typeof args.text !== "string" || !args.text.trim() || args.text.length > 600 || ++job.notifications > 8 || Date.now() - job.lastNotificationAt < 5000) throw new Error("Thông báo cần 1–600 ký tự, cách nhau 5 giây, tối đa tám lần mỗi tác vụ.");
        job.lastNotificationAt = Date.now();
        this.events.push({ jobId: job.value.id, text: args.text }); this.events = this.events.slice(-32); return null;
      }
      if (method === "call" && this.bridge) {
        const key = args.name;
        const minimum = ["runSystemCheck", "readEnvironment", "getDeviceFeatures"].includes(args.name) ? 2000 : 500;
        if (Date.now() - (lastCalls.get(key) || 0) < minimum) throw new Error("Gọi API quá nhanh; hãy dùng api.sleep giữa các lần lấy mẫu.");
        lastCalls.set(key, Date.now());
        return this.bridge(args.name, args.args, active);
      }
      throw new Error("API chưa được kết nối.");
    };
    void runFeatureCode(feature, input, host, { timeoutMs: seconds * 1000, signal: job.abort.signal, maxCalls: 4096 })
      .then(result => { if (active()) { job.value.result = result; job.value.state = "completed"; } })
      .catch(error => { if (active()) { job.value.error = String(error.message).slice(0, 1200); job.value.state = "failed"; } })
      .finally(() => {
        job.value.finishedAt = Date.now(); job.abort.abort();
        if (job.value.finishedAt - job.value.startedAt > 3000 && !job.notifications && job.value.state !== "stopped") {
          this.events.push({ jobId: job.value.id, text: job.value.state === "completed"
            ? `Tính năng ${name} đã chạy xong. Bạn có thể yêu cầu mình đọc kết quả.`
            : `Tính năng ${name} đã dừng vì lỗi. Bạn có thể yêu cầu mình kiểm tra kết quả tác vụ.` });
          this.events = this.events.slice(-32);
        }
      });
    return { ...job.value };
  }
  status(id?: string) {
    if (id) { const job = this.jobs.get(id); if (!job) throw new Error("Không tìm thấy tác vụ; tác vụ không tự chạy lại sau khi bot khởi động lại."); return { ...job.value }; }
    return [...this.jobs.values()].map(job => ({ ...job.value }));
  }
  stop(id: string): boolean {
    const job = this.jobs.get(id);
    if (!job || job.value.state !== "running") return false;
    job.value.state = "stopped"; job.value.finishedAt = Date.now(); job.abort.abort();
    this.events = this.events.filter(event => event.jobId !== id); return true;
  }
  close() { for (const id of this.jobs.keys()) this.stop(id); }
}
export const featureService = new FeatureService();
