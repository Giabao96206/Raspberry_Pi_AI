import { unlink } from "fs/promises";
import { deviceTasks } from "../../config/device-features";
import { display, onButtonPressed, onButtonReleased, onButtonDoubleClick } from "../../device/display";
import { recordAudio, recordFileFormat, stopRecording } from "../../device/audio";
import { waitForWakeMicrophone } from "../../device/vietnamese-wakeword";
import { submitTextInput } from "./text-input";
import type { ChatFlowContext } from "./types";

export function taskReviewChoice(text: string): "stop" | "continue" | "other" {
  const value = text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase().replace(/[.,!?]/g, "").replace(/\s+/g, " ").trim();
  if (["co", "co tat di", "tat", "tat di", "dung", "dung di", "huy", "dung theo doi", "tat tac vu"].includes(value)) return "stop";
  if (["khong", "khong tat", "dung tat", "tiep tuc", "tiep tuc theo doi", "cu theo doi tiep"].includes(value)) return "continue";
  return "other";
}

export function runDeviceTaskEvent(ctx: ChatFlowContext): void {
  const pending = ctx.pendingDeviceTaskEvent;
  ctx.pendingDeviceTaskEvent = undefined;
  if (!pending || !deviceTasks.eventCurrent(pending)) { ctx.transitionTo("sleep"); return; }
  const event = pending;
  ctx.answerId++;
  const id = ctx.answerId;
  let cancelled = false, waiting = false, deciding = false;
  let timer: NodeJS.Timeout | undefined;
  const current = () => !cancelled && ctx.answerId === id && ctx.currentFlowName === "device_task_event";
  const finish = () => { if (current()) ctx.transitionTo("sleep"); };
  ctx.cancelDeviceTaskEvent = () => {
    cancelled = true; clearTimeout(timer); stopRecording(); ctx.streamResponser.stop();
    // An unanswered review must not leave a paused task occupying a slot.
    if (event.type === "review" && !deciding) deviceTasks.review(event, true);
    ctx.cancelDeviceTaskEvent = undefined; ctx.handleDeviceTaskReply = undefined;
  };
  ctx.endWakeSession(); ctx.resetToolCallDisplay();
  onButtonDoubleClick(null); onButtonReleased(() => {});
  onButtonPressed(() => { if (current()) ctx.transitionTo("listening"); });

  async function say(text: string) {
    if (!current()) return;
    ctx.answerDisplayText = "";
    display({ status: "answering", text, emoji: "🔔", RGB: "#ffb000", image: "", camera_mode: false });
    await ctx.streamExternalReply(text, "🔔");
    await ctx.streamResponser.getPlayEndPromise();
  }
  async function choose(stop: boolean) {
    if (!current() || !waiting || deciding) return;
    deciding = true; waiting = false; clearTimeout(timer);
    ctx.handleDeviceTaskReply = undefined; stopRecording();
    if (!deviceTasks.eventCurrent(event)) { finish(); return; }
    deviceTasks.review(event, stop);
    await say(stop ? `Mình đã dừng tác vụ ${event.title}.` : `Mình tiếp tục theo dõi tác vụ ${event.title}.`);
    finish();
  }
  const handle = (text: string): boolean => {
    if (!current() || !waiting) return false;
    const choice = taskReviewChoice(text); if (choice === "other") return false;
    void choose(choice === "stop").catch(finish); return true;
  };
  async function begin() {
    await waitForWakeMicrophone(); if (!current()) return;
    if (event.type !== "review") {
      const age = Math.floor((Date.now() - event.at) / 1000);
      const when = age > 15 ? `Cách đây khoảng ${age} giây, ` : "";
      const text = event.type === "match"
        ? `${when}tác vụ ${event.title} ghi nhận ${Number(event.value?.toFixed(2))} ${event.unit}, đạt điều kiện bạn đặt.${event.actionResult ? ` ${event.actionResult}` : ""}`
        : event.type === "error" ? `Mình đã dừng tác vụ ${event.title} vì không đọc được dữ liệu hợp lệ hoặc không thực hiện được tính năng. Đây không phải kết luận rằng không có vật đến gần.`
          : `Tác vụ ${event.title} đã dừng theo thời hạn bạn đặt.`;
      await say(text); finish(); return;
    }
    await say(`Mình chưa ghi nhận sự kiện mới ở tác vụ ${event.title} trong ${event.quietSeconds} giây. Mình đang tạm dừng theo dõi để chờ bạn. Bạn muốn tắt tác vụ này không? Nói “Tắt đi” hoặc “Tiếp tục”. Nếu không trả lời, mình sẽ dừng tác vụ.`);
    if (!current()) return;
    waiting = true; ctx.handleDeviceTaskReply = handle;
    display({ status: "listening", text: 'Nói “Tắt đi” hoặc “Tiếp tục”.', RGB: "#00ff00" });
    timer = setTimeout(() => { void choose(true).catch(finish); }, 15_000);
    const recording = `${ctx.recordingsDir}/task-review-${Date.now()}.${recordFileFormat}`;
    try {
      await recordAudio(recording, 15, 2, true);
      if (!current() || !waiting) return;
      const text = await ctx.recognizeAudio(recording, true);
      if (!current() || !waiting) return;
      if (!text.trim()) { await choose(true); return; }
      if (!handle(text)) submitTextInput(ctx, text);
    } catch { if (current() && waiting) await choose(true); }
    finally { await unlink(recording).catch(() => {}); }
  }
  void begin().catch(finish);
}
