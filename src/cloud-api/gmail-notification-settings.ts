import fs from "fs";
import path from "path";
import { memoryDir } from "../utils/dir";

/** Local owner preference; contains no mailbox content or OAuth credentials. */
export class GmailNotificationSettings {
  private override?: boolean;
  private listeners = new Set<() => void>();
  constructor(private file = path.join(memoryDir, "gmail-notification-settings.json"),
    private defaultEnabled = () => process.env.GMAIL_NOTIFICATIONS_ENABLED === "true") {
    try { const saved = JSON.parse(fs.readFileSync(file, "utf8")); if (typeof saved.enabled === "boolean") this.override = saved.enabled; } catch { /* Use .env until first choice. */ }
  }
  enabled(): boolean { return this.override ?? this.defaultEnabled(); }
  snapshot() { return { enabled: this.enabled(), gmailAllowed: process.env.GMAIL_ENABLED !== "false" }; }
  setEnabled(enabled: boolean): void {
    if (typeof enabled !== "boolean") throw new Error("enabled phải là true hoặc false");
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const temp = this.file + ".tmp";
    fs.writeFileSync(temp, JSON.stringify({ version: 1, enabled }), { mode: 0o600 });
    fs.chmodSync(temp, 0o600); fs.renameSync(temp, this.file);
    const changed = this.enabled() !== enabled;
    this.override = enabled;
    if (changed) for (const listener of this.listeners) listener();
  }
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener); return () => { this.listeners.delete(listener); };
  }
}
export const gmailNotificationSettings = new GmailNotificationSettings();
