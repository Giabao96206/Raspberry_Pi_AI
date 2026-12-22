import { unlink } from "fs/promises";
import type { ChatFlowContext } from "./types";
import { display, onButtonPressed, onButtonReleased, onButtonDoubleClick } from "../../device/display";
import { playWakeupChime, recordAudio, recordFileFormat, stopRecording } from "../../device/audio";
import { waitForWakeMicrophone } from "../../device/vietnamese-wakeword";
import { readGmailMessage, readGmailSender } from "../../cloud-api/gmail-read";
import { gmailConsent } from "../../cloud-api/gmail-notifications";
import { answerGmailNoticeQuestion, interpretGmailNoticeReply } from "../../cloud-api/gmail-notification-answer";
import type { GmailNoticeAction, GmailNoticeExchange } from "../../cloud-api/gmail-notification-answer";
import { webDisplayIsPrivate } from "../../device/web-auth";
import { submitTextInput } from "./text-input";

const followUpWindowMs = 120_000;

export type GmailNotificationContext = {
  messageId: string;
  expiresAt: number;
  sender?: string;
  previous?: GmailNoticeExchange;
};

export function resumeGmailNotification(ctx: ChatFlowContext): boolean {
  const recent = ctx.gmailNotificationContext;
  if (!recent) return false;
  if (recent.expiresAt <= Date.now() || !webDisplayIsPrivate()) {
    ctx.gmailNotificationContext = undefined;
    return false;
  }
  ctx.pendingGmailNotificationReply = ctx.asrText;
  ctx.transitionTo("gmail_notification");
  return true;
}

/** Mail questions stay in a transient flow without history writes or tool access. */
export function runGmailNotification(ctx: ChatFlowContext): void {
  const id = ctx.pendingGmailMessageId;
  const resumedReply = ctx.pendingGmailNotificationReply;
  ctx.pendingGmailMessageId = undefined;
  ctx.pendingGmailNotificationReply = undefined;
  if (id) ctx.gmailNotificationContext = { messageId: id, expiresAt: Date.now() + followUpWindowMs };
  const recent = ctx.gmailNotificationContext;
  if (!recent || !webDisplayIsPrivate()) {
    ctx.gmailNotificationContext = undefined;
    ctx.transitionTo("sleep");
    return;
  }
  const notice = recent;
  let answerId = ++ctx.answerId;
  const abort = new AbortController();
  let phase: "announcing" | "waiting" | "processing" = "announcing";
  let timer: NodeJS.Timeout | undefined;
  const isCurrent = () => ctx.currentFlowName === "gmail_notification" && ctx.answerId === answerId && !abort.signal.aborted;
  const isAnnouncing = () => isCurrent() && phase === "announcing";
  const finish = () => {
    if (!isCurrent()) return;
    ctx.answerDisplayText = "";
    display({text: ""});
    ctx.transitionTo("sleep");
  };
  ctx.cancelGmailNotification = () => {
    abort.abort();
    clearTimeout(timer);
    ctx.handleGmailNotificationReply = undefined;
    ctx.cancelGmailNotification = undefined;
    ctx.answerDisplayText = "";
    stopRecording();
    ctx.streamResponser.stop();
  };
  ctx.endWakeSession();
  ctx.resetToolCallDisplay();
  ctx.answerDisplayText = "";
  onButtonDoubleClick(null);
  onButtonPressed(() => { if (isCurrent()) ctx.transitionTo("listening"); });
  onButtonReleased(() => {});

  async function say(text: string): Promise<void> {
    if (!isCurrent()) return;
    const speechId = answerId;
    ctx.answerDisplayText = "";
    display({status: "answering", text, emoji: "📧", RGB: "#00c8a3", image: "", camera_mode: false});
    await ctx.streamExternalReply(text, "📧");
    if (isCurrent() && answerId === speechId) await ctx.streamResponser.getPlayEndPromise();
  }

  async function respond(request: string): Promise<void> {
    try {
      const consent = gmailConsent(request);
      let action: GmailNoticeAction;
      if (consent === "decline") action = "decline";
      else if (consent === "accept" && !notice.previous) action = "read";
      else {
        display({status: "thinking", text: "Đang xem bạn hỏi gì về thư vừa báo…", RGB: "#ff6800"});
        action = await interpretGmailNoticeReply(request, notice.sender || "", notice.previous?.request, abort.signal);
      }
      if (!isCurrent()) return;
      if (action === "unrelated") {
        ctx.gmailNotificationContext = undefined;
        submitTextInput(ctx, request);
        return;
      }
      if (action === "decline") {
        ctx.gmailNotificationContext = undefined;
        await say("Được, mình bỏ qua thư này.");
        finish();
        return;
      }
      if (!webDisplayIsPrivate()) { finish(); return; }
      display({status: "thinking", text: "Đang lấy thư vừa báo…", RGB: "#ff6800"});
      const includeBody = action !== "headers";
      const mail = await readGmailMessage(notice.messageId, includeBody, AbortSignal.any([abort.signal, AbortSignal.timeout(12_000)]));
      if (!isCurrent() || !webDisplayIsPrivate()) { finish(); return; }
      const reply = action === "read"
        ? `Thư từ ${mail.from || "người gửi không rõ"}. Tiêu đề: ${mail.subject || "không có tiêu đề"}. ${mail.text || "Thư không có nội dung văn bản để đọc."}${mail.truncated ? " Đây là phần đầu của một thư dài." : ""}`
        : await answerGmailNoticeQuestion(request, mail, includeBody, notice.previous, abort.signal);
      if (!isCurrent() || !webDisplayIsPrivate()) { finish(); return; }
      // Keep the short Q&A for follow-ups. A full body can be fetched again by ID.
      notice.previous = { request: request.slice(0, 500), answer: action === "read" ? "" : reply.slice(0, 1500) };
      notice.expiresAt = Date.now() + followUpWindowMs;
      await say(reply);
      finish();
    } catch {
      if (isCurrent()) { await say("Mình chưa xử lý được câu hỏi về thư này. Bạn thử lại nhé."); finish(); }
    }
  }

  const handleReply = (text: string): boolean => {
    if (!isCurrent() || phase === "processing" || !text.trim()) return false;
    phase = "processing";
    answerId = ++ctx.answerId;
    clearTimeout(timer);
    ctx.handleGmailNotificationReply = undefined;
    stopRecording();
    ctx.streamResponser.stop();
    void respond(text.trim()).catch(finish);
    return true;
  };
  ctx.handleGmailNotificationReply = handleReply;
  if (resumedReply) { handleReply(resumedReply); return; }

  const begin = async () => {
    await waitForWakeMicrophone();
    if (!isAnnouncing()) return;
    try {
      const sender = await readGmailSender(notice.messageId, AbortSignal.any([abort.signal, AbortSignal.timeout(5000)]));
      if (isAnnouncing()) notice.sender = sender;
    } catch { /* A header failure still permits the generic new-mail notice. */ }
    if (!isAnnouncing()) return;
    if (!webDisplayIsPrivate()) { finish(); return; }
    await playWakeupChime();
    if (!isAnnouncing()) return;
    await say(notice.sender ? `Bạn có thư mới từ ${notice.sender}. Bạn muốn mình đọc hay tóm tắt?`
      : "Bạn có email mới. Bạn muốn mình đọc hay tóm tắt?");
    if (!isAnnouncing()) return;
    phase = "waiting";
    notice.expiresAt = Date.now() + followUpWindowMs;
    display({status: "listening", text: "Bạn có thể yêu cầu đọc, tóm tắt hoặc hỏi về thư vừa báo.", RGB: "#00ff00"});
    const configured = Number(process.env.GMAIL_REPLY_TIMEOUT_SEC || 10);
    const seconds = Number.isFinite(configured) ? Math.max(5, Math.min(30, configured)) : 10;
    timer = setTimeout(finish, seconds * 1000);
    const recording = `${ctx.recordingsDir}/gmail-confirm-${Date.now()}.${recordFileFormat}`;
    try {
      await recordAudio(recording, seconds, 2, true);
      if (!isCurrent() || phase !== "waiting") return;
      const text = await ctx.recognizeAudio(recording, true);
      if (!isCurrent() || phase !== "waiting") return;
      if (!handleReply(text)) finish();
    } catch { if (isCurrent() && phase === "waiting") finish(); }
    finally { await unlink(recording).catch(() => {}); }
  };
  void begin().catch(finish);
}
