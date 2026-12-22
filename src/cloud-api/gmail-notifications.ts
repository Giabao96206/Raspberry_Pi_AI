import { gmailPubSubConfig, GmailStreamingPull } from "./gmail-pubsub";
import fs from "fs";
import path from "path";
import { createHash } from "crypto";
import { gmailAccountUrl, gmailGet, GmailError } from "./gmail-read";
import { memoryDir } from "../utils/dir";
import { webDisplayIsPrivate } from "../device/web-auth";
import { foldMemoryText, isGuestMessage } from "../config/personal-facts";
import { gmailNotificationSettings } from "./gmail-notification-settings";

type State = { version: 1; account: string; historyId: string; pending: string[]; seen: string[] };
type Request = <T>(url: URL, signal: AbortSignal) => Promise<T>;
type Profile = { emailAddress: string; historyId: string };
type History = { historyId: string; nextPageToken?: string; history?: { messagesAdded?: { message: { id: string } }[] }[] };
const validId = (id: unknown): id is string => typeof id === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(id);

/** Read-only Gmail history polling; persists only IDs and an account hash. */
export class GmailInboxMonitor {
  private state?: State;
  private synced = false;
  private queue: Promise<unknown> = Promise.resolve();
  private controller = new AbortController();
  constructor(private file = path.join(memoryDir, "gmail-notifications.json"), private request: Request = gmailGet,
    private allowed = webDisplayIsPrivate) {
    try {
      const saved = JSON.parse(fs.readFileSync(file, "utf8"));
      if (saved.version === 1 && typeof saved.account === "string" && validId(saved.historyId) &&
          Array.isArray(saved.pending) && Array.isArray(saved.seen)) {
        this.state = {...saved, pending: saved.pending.filter(validId), seen: saved.seen.filter(validId)};
      }
    } catch { /* First use starts from the current mailbox cursor. */ }
  }
  private serial<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation);
    this.queue = result.catch(() => {});
    return result;
  }
  private save(state: State): void {
    fs.mkdirSync(path.dirname(this.file), {recursive: true, mode: 0o700});
    const temporary = `${this.file}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(state), {mode: 0o600});
    fs.chmodSync(temporary, 0o600);
    fs.renameSync(temporary, this.file);
    this.state = state;
  }
  private signal(): AbortSignal {
    return AbortSignal.any([this.controller.signal, AbortSignal.timeout(15_000)]);
  }
  accountHash(): string | undefined { return this.state?.account; }
  stop(): void { this.controller.abort(); }
  poll(): Promise<void> {
    return this.serial(async () => {
      if (!this.allowed() || this.controller.signal.aborted) return;
      const signal = this.signal();
      this.synced = false;
      const profile = await this.request<Profile>(new URL(`${gmailAccountUrl}/profile`), signal);
      if (!profile.emailAddress || !validId(profile.historyId)) throw new Error("Invalid Gmail profile cursor");
      const account = createHash("sha256").update(profile.emailAddress.toLowerCase()).digest("hex");
      if (!this.state || this.state.account !== account) {
        this.save({version: 1, account, historyId: profile.historyId, pending: [], seen: []});
        this.synced = true;
        return; // Existing unread messages are not new-mail notifications.
      }
      const current = this.state;
      const pending = new Set(current.pending);
      const seen = new Set(current.seen);
      let pageToken: string | undefined;
      let cursor = current.historyId;
      try {
        let pages = 0;
        do {
          if (++pages > 20) throw new Error("Gmail history page limit reached; cursor retained");
          const url = new URL(`${gmailAccountUrl}/history`);
          url.searchParams.set("startHistoryId", current.historyId);
          url.searchParams.set("historyTypes", "messageAdded");
          url.searchParams.set("maxResults", "500");
          if (pageToken) url.searchParams.set("pageToken", pageToken);
          const result = await this.request<History>(url, signal);
          for (const row of result.history || []) for (const item of row.messagesAdded || []) {
            const id = item.message?.id;
            if (validId(id) && !seen.has(id)) pending.add(id);
          }
          if (pending.size > 5000) throw new Error("Gmail pending queue full; cursor retained");
          if (validId(result.historyId)) cursor = result.historyId;
          pageToken = result.nextPageToken;
        } while (pageToken);
      } catch (error) {
        if (!(error instanceof GmailError) || error.status !== 404) throw error;
        console.warn("[GmailNotify] History expired; tracking resumes from the current mailbox cursor.");
        cursor = profile.historyId;
      }
      if (signal.aborted) return;
      this.save({...current, historyId: cursor, pending: [...pending]});
      this.synced = true;
    });
  }
  takeNext(canNotify: () => boolean): Promise<string | undefined> {
    return this.serial(async () => {
      if (!this.allowed() || !canNotify() || !this.synced || !this.state || this.controller.signal.aborted) return;
      while (this.state.pending.length) {
        const id = this.state.pending[0];
        let unread = false;
        try {
          const url = new URL(`${gmailAccountUrl}/messages/${encodeURIComponent(id)}`);
          url.searchParams.set("format", "minimal");
          const item = await this.request<{labelIds?: string[]}>(url, this.signal());
          unread = Boolean(item.labelIds?.includes("INBOX") && item.labelIds.includes("UNREAD"));
        } catch (error) {
          if (!(error instanceof GmailError) || error.status !== 404) throw error;
        }
        if (!this.allowed() || !canNotify() || this.controller.signal.aborted) return;
        const current = this.state;
        // Claim durably before announcing: a restart must not announce twice.
        this.save({...current, pending: current.pending.slice(1), seen: [...current.seen, id].slice(-2000)});
        if (unread) return id;
      }
    });
  }
}

export type GmailConsent = "accept" | "decline" | "other";
export function gmailConsent(text: string): GmailConsent {
  if (isGuestMessage(text)) return "decline";
  const words = foldMemoryText(text).replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
  if (/^(?:khong|khong doc|khong can|khong doc dau|khong thoi|thoi|bo qua|de sau|dung|huy|thoi khong doc)(?: nhe| nha| a| di)?$/.test(words)) return "decline";
  if (/^(?:co|vang|uh|u|ok|okay|dong y|doc|doc di|doc no di|doc thu|doc mail|doc email|doc thu di|doc mail di|doc email di|co doc di|co doc giup toi|doc giup toi|doc giup minh|u doc di|uh doc di|vang doc di|ok doc di|doc cho toi|doc no)(?: nhe| nha| a)?$/.test(words)) return "accept";
  return "other";
}

export function startGmailNotifications(canNotify: () => boolean, announce: (id: string) => void): () => void {
  let stop = () => {};
  const refresh = () => {
    stop();
    stop = gmailNotificationSettings.enabled() && process.env.GMAIL_ENABLED !== "false"
      ? runGmailNotifications(canNotify, announce) : () => {};
  };
  const unsubscribe = gmailNotificationSettings.subscribe(refresh);
  refresh();
  return () => { unsubscribe(); stop(); };
}

function runGmailNotifications(canNotify: () => boolean, announce: (id: string) => void): () => void {
  const seconds = (value: string | undefined, fallback: number, min: number, max: number) => {
    const number = Number(value || fallback);
    return (Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback) * 1000;
  };
  const interval = seconds(process.env.GMAIL_POLL_INTERVAL_SEC, 30, 10, 600);
  const backupInterval = seconds(process.env.GMAIL_FALLBACK_POLL_INTERVAL_SEC, 300, 30, 3600);
  const monitor = new GmailInboxMonitor();
  let push: GmailStreamingPull | undefined;
  let nextPoll = Date.now() + 3000, lastSync = 0, nextNotice = 0, warningAt = 0, busy = false, stopped = false;
  let syncPromise: Promise<void> | undefined;
  let syncAgain = false;
  const synchronize = (): Promise<void> => {
    if (stopped || !webDisplayIsPrivate()) return Promise.reject(new Error("Gmail sync is paused"));
    syncAgain = true;
    if (syncPromise) return syncPromise;
    // An event received during history.list requests another pass before ACK.
    // Otherwise its arrival could be newer than the response being awaited.
    syncPromise = (async () => {
      do {
        syncAgain = false;
        await monitor.poll();
        if (stopped || !webDisplayIsPrivate()) throw new Error("Gmail sync stopped");
      } while (syncAgain);
      lastSync = Date.now();
      nextPoll = lastSync + (push?.healthy ? backupInterval : interval);
    })().finally(() => { syncPromise = undefined; });
    return syncPromise;
  };
  const tick = async () => {
    if (busy || stopped) return;
    busy = true;
    try {
      if (Date.now() >= nextPoll || (push && !push.healthy && Date.now() >= lastSync + interval)) {
        // Also back off failed fallback requests, rather than retrying every second.
        nextPoll = Date.now() + interval;
        lastSync = Date.now();
        await synchronize();
      }
      await push?.maintain();
      if (push?.healthy) nextPoll = lastSync + backupInterval;
      if (!stopped && Date.now() >= nextNotice && canNotify()) {
        const id = await monitor.takeNext(() => !stopped && canNotify());
        if (id && !stopped && canNotify()) {
          nextNotice = Date.now() + 30_000;
          announce(id);
        }
      }
    } catch {
      if (Date.now() >= warningAt) {
        console.warn("[GmailNotify] Cannot check Gmail; verify network, OAuth and web privacy settings. Retrying later.");
        warningAt = Date.now() + 300_000;
      }
    } finally { busy = false; }
  };
  if (process.env.GMAIL_NOTIFICATION_TRANSPORT === "pubsub") {
    try {
      push = new GmailStreamingPull(gmailPubSubConfig(), () => monitor.accountHash(), async () => {
        await synchronize();
        void tick();
      });
    } catch {
      console.warn("[GmailPush] Pub/Sub is not configured. Run node scripts/setup-gmail-pubsub.cjs; polling remains active.");
    }
  }
  const timer = setInterval(() => void tick(), 1000);
  timer.unref();
  return () => {
    stopped = true; clearInterval(timer); monitor.stop();
    void push?.stop().catch(() => {});
  };
}
