import fs from "fs";
import path from "path";
import { createHash } from "crypto";
import { EventEmitter } from "events";
import { accessToken, gmailAccountUrl, GmailError } from "./gmail-read";
import { proxyFetch } from "./proxy-fetch";
import { memoryDir } from "../utils/dir";
import { webDisplayIsPrivate } from "../device/web-auth";

export interface GmailPubSubConfig {
  topic: string;
  subscription: string;
  projectId: string;
  credentialsFile?: string;
}
export function gmailPubSubConfig(): GmailPubSubConfig {
  const topic = process.env.GMAIL_PUBSUB_TOPIC || "";
  const subscription = process.env.GMAIL_PUBSUB_SUBSCRIPTION || "";
  const match = /^projects\/([a-z][a-z0-9-]+)\/topics\/([A-Za-z][\w.~+%-]{2,254})$/.exec(topic);
  const sub = /^projects\/([a-z][a-z0-9-]+)\/subscriptions\/([A-Za-z][\w.~+%-]{2,254})$/.exec(subscription);
  if (!match || !sub || match[1] !== sub[1]) throw new Error("Set full Gmail Pub/Sub topic and subscription names in the same project");
  const defaultCredentials = path.join(memoryDir, "gmail-pubsub-credentials.json");
  const credentialsFile = process.env.GMAIL_PUBSUB_CREDENTIALS_FILE ||
    (fs.existsSync(defaultCredentials) ? defaultCredentials : undefined);
  if (credentialsFile && !fs.existsSync(credentialsFile)) throw new Error("Gmail Pub/Sub credentials file is missing");
  return {topic, subscription, projectId: match[1], credentialsFile};
}

export async function renewGmailWatch(topic: string, signal: AbortSignal): Promise<{expiration: string; historyId: string}> {
  const response = await proxyFetch(`${gmailAccountUrl}/watch`, {
    method: "POST", redirect: "error", signal,
    headers: {Authorization: `Bearer ${await accessToken(signal)}`, "Content-Type": "application/json"},
    body: JSON.stringify({topicName: topic, labelIds: ["INBOX"], labelFilterBehavior: "INCLUDE"}),
  });
  if (!response.ok) throw new GmailError("Cannot register Gmail watch; verify the OAuth project, topic and Gmail publisher permission", response.status);
  return await response.json() as {expiration: string; historyId: string};
}

export interface GmailPushMessage {data: Buffer; ack(): void; nack(): void;}
export interface GmailPushTransport {subscription: EventEmitter; close(): Promise<void>;}
export function createGmailPushTransport(config: GmailPubSubConfig): GmailPushTransport {
  // Load gRPC only for push mode; polling-only setups keep their original footprint.
  const {PubSub} = require("@google-cloud/pubsub") as typeof import("@google-cloud/pubsub");
  const client = new PubSub({projectId: config.projectId, keyFilename: config.credentialsFile});
  const subscription = client.subscription(config.subscription, {
    flowControl: {maxMessages: 10, maxBytes: 1024 * 1024, allowExcessMessages: false},
    streamingOptions: {maxStreams: 1},
  });
  return {subscription, close: async () => {
    try { await subscription.close(); } finally { await client.close(); }
  }};
}

interface PushDependencies {
  transport?: (config: GmailPubSubConfig) => GmailPushTransport;
  watch?: typeof renewGmailWatch;
  allowed?: () => boolean;
  now?: () => number;
}
/** Pub/Sub carries only a hint. Always sync the durable Gmail cursor before ACK. */
export class GmailStreamingPull {
  private stream?: GmailPushTransport;
  private maintenance?: Promise<void>;
  private controller = new AbortController();
  private watchAccount?: string;
  private expiration = 0;
  private renewAt = 0;
  private retryAt = 0;
  private now: () => number;
  private allowed: () => boolean;
  constructor(private config: GmailPubSubConfig, private accountHash: () => string | undefined,
    private synchronize: () => Promise<void>, private dependencies: PushDependencies = {}) {
    this.now = dependencies.now || Date.now;
    this.allowed = dependencies.allowed || webDisplayIsPrivate;
  }
  get healthy(): boolean {
    return Boolean(!this.controller.signal.aborted && this.stream && this.expiration > this.now() &&
      this.watchAccount === this.accountHash() && this.allowed());
  }
  private receive = async (message: GmailPushMessage): Promise<void> => {
    if (this.controller.signal.aborted) { message.nack(); return; }
    let payload: {emailAddress: string; historyId: string | number};
    try {
      if (!message.data || message.data.length > 4096) throw new Error("Invalid push payload size");
      payload = JSON.parse(message.data.toString("utf8"));
      // Gmail's real Pub/Sub payload can encode historyId as a JSON number,
      // even though the API/docs also show strings. Reject unsafe numbers;
      // this value is only a trigger, never a replacement for our saved cursor.
      const historyId = typeof payload.historyId === "number" && Number.isSafeInteger(payload.historyId) && payload.historyId >= 0
        ? String(payload.historyId) : payload.historyId;
      if (typeof payload.emailAddress !== "string" || !payload.emailAddress.trim() ||
          typeof historyId !== "string" || !/^\d{1,64}$/.test(historyId)) throw new Error("Invalid Gmail push payload");
    } catch { message.ack(); return; } // Poison messages must not redeliver forever.
    if (!this.allowed()) { message.nack(); return; }
    const account = this.accountHash();
    if (!account) { message.nack(); return; }
    const incoming = createHash("sha256").update(payload.emailAddress.trim().toLowerCase()).digest("hex");
    if (incoming !== account) { message.ack(); return; }
    try {
      await this.synchronize();
      if (this.controller.signal.aborted || !this.allowed()) message.nack();
      else message.ack();
    } catch { message.nack(); }
  };
  maintain(): Promise<void> {
    if (this.maintenance) return this.maintenance;
    this.maintenance = this.refresh().finally(() => { this.maintenance = undefined; });
    return this.maintenance;
  }
  private async closeStream(): Promise<void> {
    const stream = this.stream;
    this.stream = undefined;
    if (stream) {
      // Keep the error listener until close completes so late gRPC errors are handled.
      try { await stream.close(); } catch { /* Fallback polling remains active. */ }
      stream.subscription.removeAllListeners();
    }
  }
  private async refresh(): Promise<void> {
    if (this.controller.signal.aborted) return;
    if (!this.allowed()) { await this.closeStream(); return; }
    const account = this.accountHash();
    if (!account || this.now() < this.retryAt) return;
    try {
      if (!this.stream) {
        const stream = (this.dependencies.transport || createGmailPushTransport)(this.config);
        this.stream = stream;
        stream.subscription.on("error", () => {
          if (this.stream !== stream || this.controller.signal.aborted) return;
          this.retryAt = this.now() + 30_000;
          void this.closeStream();
          console.warn("[GmailPush] StreamingPull unavailable; using fallback polling, reconnecting shortly.");
        });
        stream.subscription.on("message", (message: GmailPushMessage) => {
          void this.receive(message).catch(() => { message.nack(); });
        });
      }
      if (this.watchAccount !== account || this.now() >= this.renewAt) {
        const watch = await (this.dependencies.watch || renewGmailWatch)(this.config.topic,
          AbortSignal.any([this.controller.signal, AbortSignal.timeout(15_000)]));
        const expiration = Number(watch.expiration);
        if (!Number.isFinite(expiration) || expiration <= this.now() + 60_000 || !/^\d+$/.test(watch.historyId)) {
          throw new Error("Invalid Gmail watch response");
        }
        if (this.controller.signal.aborted) return;
        this.watchAccount = account;
        this.expiration = expiration;
        // Renew at least daily, and before the server's expiration when shorter.
        this.renewAt = Math.min(this.now() + 24 * 60 * 60_000, expiration - 60_000);
        console.log("[GmailPush] Gmail watch active; receiving Inbox changes via StreamingPull.");
      }
    } catch {
      if (!this.controller.signal.aborted) {
        this.retryAt = this.now() + 60_000;
        await this.closeStream();
        console.warn("[GmailPush] Setup or renewal failed; check Pub/Sub credentials, topic and IAM. Fallback polling is active.");
      }
    }
  }
  async stop(): Promise<void> {
    this.controller.abort();
    await this.closeStream();
    await this.maintenance;
  }
}
