import fs from "fs";
import path from "path";
import { chatHistoryDir } from "./dir";

/** The full USB archive replaces provider rolling snapshots when configured. */
export function writeChatHistorySnapshot(fileName: string, messages: unknown): void {
  if (process.env.MEMORY_ENABLED === "true" && process.env.MEMORY_ARCHIVE_DIR) return;
  try { fs.writeFileSync(path.join(chatHistoryDir, fileName), JSON.stringify(messages, null, 2)); }
  catch { console.warn("[History] Không ghi được lịch sử hội thoại."); }
}
