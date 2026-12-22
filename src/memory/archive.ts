import { execFile } from "child_process";
import path from "path";
import fs from "fs";
import { randomUUID } from "crypto";

export const archiveEnabled = () => process.env.MEMORY_ENABLED === "true" && Boolean(process.env.MEMORY_ARCHIVE_DIR);
let pending: Promise<unknown> = Promise.resolve();
let errorMessage = "";
const turnClosers = new Set<() => Promise<void>>();
const savedListeners = new Set<(id: string) => void>();
export function onArchivedTurnSaved(listener: (id: string) => void): () => void { savedListeners.add(listener); return () => { savedListeners.delete(listener); }; }
export async function flushArchiveTurns(): Promise<void> { await Promise.allSettled([...turnClosers].map(close => close())); await pending; }
function saved(result: any) { if (result?.conversation_id) for (const listener of savedListeners) listener(result.conversation_id); }

const changeListeners = new Set<(action: string) => void>();
export function onArchiveChanged(listener: (action: string) => void): () => void {
  changeListeners.add(listener);
  return () => { changeListeners.delete(listener); };
}

function notifyChanges(action: string): void {
  for (const listener of changeListeners) { try { listener(action); } catch {} }
}

export function archiveStatus() { return { enabled: archiveEnabled(), directory: process.env.MEMORY_ARCHIVE_DIR || "", error: errorMessage }; }
export function archiveRequest(request: Record<string, unknown>): Promise<any> {
  const run = () => new Promise<any>((resolve, reject) => {
    const directory = process.env.MEMORY_ARCHIVE_DIR;
    if (!directory) return reject(new Error("Kho ký ức USB chưa được thiết lập"));
    try {
      const config = JSON.parse(fs.readFileSync(path.join(directory, "archive.json"), "utf8"));
      if (config.mount && !fs.readFileSync("/proc/mounts", "utf8").split("\n").some(line => line.split(" ")[1]?.replace(/\\040/g," ") === config.mount)) throw new Error("USB ký ức chưa được gắn; không ghi thay lên ổ gốc");
    } catch (error) { return reject(error); }
    const child = execFile("python3", [path.resolve(__dirname, "../../python/memory_archive.py"), directory],
      { timeout: 30000, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } },
      (error, stdout) => {
        if (error) { errorMessage = "Không ghi/đọc được kho ký ức USB. Kiểm tra USB và dung lượng."; reject(new Error(errorMessage)); }
        else { try { const result = JSON.parse(stdout); errorMessage = "";
          if (["save", "delete_turn", "delete_conversation", "edit_turn"].includes(String(request.action))) {
            notifyChanges(String(request.action));
          }
          resolve(result); } catch { reject(new Error("Phản hồi kho ký ức không hợp lệ")); } }
      });
    child.stdin?.on("error", () => {}); child.stdin?.end(JSON.stringify(request));
  });
  const result = pending.then(run);
  pending = result.catch(() => {});
  return result;
}

/** Capture ordinary turns before generation; flush partial answers on replacement. */
export function trackArchiveTurn(user: string, current: () => boolean, guest: boolean) {
  const recording = archiveEnabled() && process.env.MEMORY_AUTO_SAVE !== "false";
  const id = randomUUID(); let assistant = "", finished = false, privateTurn = false;
  let last: string | undefined;
  const write = (status: string) => {
    if (!recording || privateTurn) return Promise.resolve();
    if (last === assistant && status === "streaming") return Promise.resolve();
    last = assistant;
    return archiveRequest({ action: "save", id, user, assistant, status, speaker: guest ? "guest" : "owner" });
  };
  const close = async (status: string) => {
    if (finished) return; finished = true; if (timer) clearInterval(timer);
    turnClosers.delete(flush); saved(await write(status));
  };
  const flush = () => close("interrupted");
  // Persist the human request before generation. Private tool turns are purged
  // before their returned mail/contact content can be appended.
  if (recording) void write("streaming").catch(() => {});
  const timer = recording ? setInterval(() => {
    if (finished) return;
    if (!current()) { void flush().catch(() => {}); }
    else if (assistant) void write("streaming").catch(() => {});
  }, 2000) : undefined;
  timer?.unref();
  if (recording) turnClosers.add(flush);
  return {
    id,
    append(text: string) { if (!finished) assistant += text; },
    private() { privateTurn = true; if (archiveEnabled()) void archiveRequest({action:"delete_turn",id}).then(() => notifyChanges("private")).catch(() => {}); },
    async finish() { await close("complete"); },
  };
}
