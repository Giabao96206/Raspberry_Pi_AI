import { unlink } from "fs/promises";
import { cancelSystemAction, executeConfirmedSystemAction, systemConfirmationChoice } from "../../config/system-tools";
import { display, onButtonDoubleClick, onButtonPressed, onButtonReleased } from "../../device/display";
import { recordAudio, recordFileFormat, stopRecording } from "../../device/audio";
import { waitForWakeMicrophone } from "../../device/vietnamese-wakeword";
import { submitTextInput } from "./text-input";
import type { ChatFlowContext } from "./types";

/** Human consent never passes through the model or tool-return channel. */
export function runSystemConfirmation(ctx: ChatFlowContext): void {
  const proposed = ctx.pendingSystemAction;
  if (!proposed) { ctx.transitionTo("sleep"); return; }
  const request = proposed;
  if (request.expiresAt <= Date.now()) { cancelSystemAction(request); ctx.pendingSystemAction = undefined; ctx.transitionTo("sleep"); return; }
  const answerId = ctx.answerId;
  const abort = new AbortController();
  let phase: "announcing" | "waiting" | "executing" | "finished" = "announcing";
  let timer: NodeJS.Timeout | undefined;
  const current = () => !abort.signal.aborted && ctx.currentFlowName === "system_confirmation" && ctx.answerId === answerId;
  const finish = () => { if (current()) ctx.transitionTo("sleep"); };
  ctx.cancelSystemConfirmation = () => {
    abort.abort(); clearTimeout(timer);
    cancelSystemAction(request);
    ctx.pendingSystemAction = undefined;
    ctx.handleSystemConfirmationReply = undefined;
    ctx.cancelSystemConfirmation = undefined;
    stopRecording(); ctx.streamResponser.stop();
  };
  ctx.endWakeSession(); ctx.resetToolCallDisplay();
  onButtonDoubleClick(null);
  // A button press interrupts/cancels; pressing to ask another question can
  // never accidentally approve a pending reboot.
  onButtonPressed(() => { if (current()) ctx.transitionTo("listening"); });
  onButtonReleased(() => {});

  async function say(text: string) {
    if (!current()) return;
    ctx.answerDisplayText = "";
    display({ status: "answering", text, emoji: "🔐", RGB: "#ffb000", image: "", camera_mode: false });
    await ctx.streamExternalReply(text, "🔐");
    await ctx.streamResponser.getPlayEndPromise();
  }
  async function decide(approved: boolean) {
    if (!current() || phase !== "waiting") return;
    phase = "executing";
    clearTimeout(timer);
    ctx.handleSystemConfirmationReply = undefined;
    stopRecording();
    if (!approved) {
      cancelSystemAction(request);
      await say("Mình đã hủy thao tác, hệ thống chưa bị thay đổi."); finish(); return;
    }
    if (request.expiresAt <= Date.now()) { cancelSystemAction(request); await say("Yêu cầu đã hết hạn. Mình chưa thực hiện thao tác."); finish(); return; }
    await say(`Mình sẽ ${request.description}.`);
    if (!current()) return;
    display({ status: "thinking", text: "Đang thực hiện thao tác đã xác nhận…", RGB: "#ff6800" });
    const result = await executeConfirmedSystemAction(request);
    if (!current()) return;
    phase = "finished";
    ctx.pendingSystemAction = undefined;
    await say(result); finish();
  }
  const handleReply = (text: string): boolean => {
    if (!current() || phase !== "waiting") return false;
    const choice = systemConfirmationChoice(text);
    if (choice === "other") return false;
    void decide(choice === "approve").catch(() => {
      cancelSystemAction(request); finish();
    });
    return true;
  };
  async function begin() {
    await waitForWakeMicrophone();
    if (!current()) return;
    await say(`Bạn muốn mình ${request.description}. Để đồng ý, nói hoặc gõ “Xác nhận thực hiện”. Nói “Hủy” để bỏ qua.`);
    if (!current()) return;
    if (request.expiresAt <= Date.now()) { finish(); return; }
    phase = "waiting";
    ctx.handleSystemConfirmationReply = handleReply;
    display({ status: "listening", text: 'Nói hoặc gõ “Xác nhận thực hiện” / “Hủy”. Nhấn nút để hủy và nói câu khác.', RGB: "#00ff00" });
    const configured = Number(process.env.SYSTEM_CONFIRMATION_TIMEOUT_SEC || 15);
    const seconds = Number.isFinite(configured) ? Math.max(5, Math.min(30, configured)) : 15;
    timer = setTimeout(() => { void decide(false).catch(finish); }, Math.min(seconds * 1000, request.expiresAt - Date.now()));
    const recording = `${ctx.recordingsDir}/system-confirm-${Date.now()}.${recordFileFormat}`;
    try {
      await recordAudio(recording, seconds, 2, true);
      if (!current() || phase !== "waiting") return;
      const text = await ctx.recognizeAudio(recording, true);
      if (!current() || phase !== "waiting") return;
      if (!text.trim()) { await decide(false); return; }
      if (!handleReply(text)) submitTextInput(ctx, text);
    } catch { if (current() && phase === "waiting") await decide(false); }
    finally { await unlink(recording).catch(() => {}); }
  }
  void begin().catch(() => { cancelSystemAction(request); finish(); });
}
