import { display } from "../../device/display";
import { stopRecording } from "../../device/audio";
import { pauseMusicForConversation } from "../../device/music-player";
import { resetCameraModeControl } from "./camera-mode";
import type { ChatFlowContext } from "./types";

/** A typed message replaces the current interaction from any chat state. */
export function submitTextInput(ctx: ChatFlowContext, value: string): void {
  const text = value.trim();
  if (!text) return;
  if (ctx.handleDeviceTaskReply?.(text)) return;
  if (ctx.handleSystemConfirmationReply?.(text)) return;
  if (ctx.handleGmailNotificationReply?.(text)) return;
  // Invalidate old LLM/ASR callbacks before stopping their audio/recording.
  ctx.answerId++;
  ctx.streamResponser.stop();
  pauseMusicForConversation();
  stopRecording();
  resetCameraModeControl();
  ctx.endWakeSession();
  ctx.enterMusicAfterAnswer = false;
  ctx.musicDisplayText = "";
  ctx.isFromWakeListening = false;
  if (ctx.pendingApprovalRequest) {
    const request = ctx.pendingApprovalRequest;
    ctx.pendingApprovalRequest = null;
    request.respond(false);
  }
  ctx.asrText = text;
  display({ status: "recognizing", text, camera_mode: false,
    approval_mode: false, text_input_enabled: true });
  ctx.transitionTo("answer");
}
