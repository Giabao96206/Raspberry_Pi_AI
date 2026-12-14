import { unlink } from "fs/promises";
import type { ChatFlowContext } from "./types";
import { display, onButtonPressed, onButtonReleased, onButtonDoubleClick } from "../../device/display";
import { playWakeupChime, recordAudio, recordFileFormat, stopRecording } from "../../device/audio";
import { waitForWakeMicrophone } from "../../device/vietnamese-wakeword";
import { readGmailMessage, readGmailSender } from "../../cloud-api/gmail-read";
import { gmailConsent, GmailConsent } from "../../cloud-api/gmail-notifications";
import { webDisplayIsPrivate } from "../../device/web-auth";
import { submitTextInput } from "./text-input";

/** A separate, transient flow: email never goes through chat history or tools. */
export function runGmailNotification(ctx: ChatFlowContext): void {
  const id = ctx.pendingGmailMessageId;
  ctx.pendingGmailMessageId = undefined;
  if (!id || !webDisplayIsPrivate()) { ctx.transitionTo("sleep"); return; }
  const messageId = id;
  ctx.answerId++;
  const answerId = ctx.answerId;
  const abort = new AbortController();
  let phase: "announcing" | "waiting" | "reading" = "announcing";
  let timer: NodeJS.Timeout | undefined;
  const isCurrent = () => ctx.currentFlowName === "gmail_notification" && ctx.answerId === answerId && !abort.signal.aborted;
  const finish = () => {
    if (!isCurrent()) return;
    ctx.answerDisplayText = "";
    display({text: ""});
    ctx.transitionTo("sleep");
  };
  const cancel = () => {
    abort.abort(); clearTimeout(timer);
    ctx.handleGmailNotificationReply = undefined;
    ctx.cancelGmailNotification = undefined;
    ctx.answerDisplayText = "";
    stopRecording(); ctx.streamResponser.stop();
  };
  ctx.cancelGmailNotification = cancel;
  ctx.endWakeSession();
  ctx.resetToolCallDisplay();
  ctx.answerDisplayText = "";
  onButtonDoubleClick(null);
  onButtonPressed(() => { if (isCurrent()) ctx.transitionTo("listening"); });
  onButtonReleased(() => {});

  async function say(text: string): Promise<void> {
    if (!isCurrent()) return;
    ctx.answerDisplayText = "";
    display({status: "answering", text, emoji: "📧", RGB: "#00c8a3", image: "", camera_mode: false});
    await ctx.streamExternalReply(text, "📧");
    await ctx.streamResponser.getPlayEndPromise();
  }
  async function respond(choice: GmailConsent): Promise<void> {
    if (!isCurrent() || phase !== "waiting") return;
    phase = "reading";
    clearTimeout(timer); ctx.handleGmailNotificationReply = undefined;
    stopRecording();
    try {
      if (choice === "decline") { await say("Được, mình chưa đọc thư."); finish(); return; }
      if (!webDisplayIsPrivate()) { finish(); return; }
      display({status: "thinking", text: "Đang lấy thư vừa báo…", RGB: "#ff6800"});
      // Exact message ID from the notice; never substitute a newer email.
      const mail = await readGmailMessage(messageId, true, AbortSignal.any([abort.signal, AbortSignal.timeout(12_000)]));
      if (!isCurrent() || !webDisplayIsPrivate()) { finish(); return; }
      await say(`Thư từ ${mail.from || "người gửi không rõ"}. Tiêu đề: ${mail.subject || "không có tiêu đề"}. ${mail.text || "Thư không có nội dung văn bản để đọc."}${mail.truncated ? " Đây là phần đầu của một thư dài." : ""}`);
      finish();
    } catch {
      if (isCurrent()) { await say("Mình chưa đọc được thư này. Bạn có thể yêu cầu đọc Gmail lại sau nhé."); finish(); }
    }
  }
  const handleReply = (text: string): boolean => {
    if (!isCurrent() || phase !== "waiting") return false;
    const choice = gmailConsent(text);
    if (choice === "other") return false;
    void respond(choice).catch(finish);
    return true;
  };
  const begin = async () => {
    await waitForWakeMicrophone();
    if (!isCurrent()) return;
    let sender = "";
    try {
      sender = await readGmailSender(messageId, AbortSignal.any([abort.signal, AbortSignal.timeout(5000)]));
    } catch { /* A header failure must not prevent the generic new-mail notice. */ }
    if (!isCurrent()) return;
    if (!webDisplayIsPrivate()) { finish(); return; }
    await playWakeupChime();
    if (!isCurrent()) return;
    await say(sender ? `Bạn có thư mới từ ${sender}. Bạn có muốn mình đọc không?`
      : "Bạn có email mới. Bạn có muốn mình đọc không?");
    if (!isCurrent()) return;
    phase = "waiting";
    ctx.handleGmailNotificationReply = handleReply;
    display({status: "listening", text: 'Nói “Có, đọc đi” hoặc “Không”.', RGB: "#00ff00"});
    const configured = Number(process.env.GMAIL_REPLY_TIMEOUT_SEC || 10);
    const seconds = Number.isFinite(configured) ? Math.max(5, Math.min(30, configured)) : 10;
    // Covers both capture and ASR. No response means no read, then idle.
    timer = setTimeout(finish, seconds * 1000);
    const recording = `${ctx.recordingsDir}/gmail-confirm-${Date.now()}.${recordFileFormat}`;
    try {
      await recordAudio(recording, seconds, 2, true);
      if (!isCurrent() || phase !== "waiting") return;
      const text = await ctx.recognizeAudio(recording, true);
      if (!isCurrent() || phase !== "waiting") return;
      if (!text.trim()) { finish(); return; }
      if (!handleReply(text)) submitTextInput(ctx, text);
    } catch { if (isCurrent() && phase === "waiting") finish(); }
    finally { await unlink(recording).catch(() => {}); }
  };
  void begin().catch(finish);
}
