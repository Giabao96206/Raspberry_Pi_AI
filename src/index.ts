import { getTtsTunnel } from "./device/tts-tunnel";
import { registerShutdownTask } from "./core/shutdown";
import { flushArchiveTurns } from "./memory/archive";
import { startArchiveAnalysis } from "./memory/analysis";
import ChatFlow from "./core/ChatFlow";
import dotenv from "dotenv";
import { startBatteryStatus } from "./status/battery-status";
import { startWifiStatus } from "./status/wifi-status";
import { startVpnStatus } from "./status/vpn-status";
import { startRuntimeLifecycle } from "./core/runtime-lifecycle";

dotenv.config();

if (process.env.TTS_SERVER === "http") {
  try {
    const ttsTunnel = getTtsTunnel(process.env);
    if (ttsTunnel) {
      registerShutdownTask(() => ttsTunnel.stop());
      void ttsTunnel.ensureReady().catch(error => console.warn("[TTS Tunnel]", error.message));
    }
  } catch (error) {
    console.warn("[TTS Tunnel]", error instanceof Error ? error.message : error);
  }
}

startBatteryStatus();
startWifiStatus();
startVpnStatus();

const chat = new ChatFlow({
  enableCamera: process.env.ENABLE_CAMERA === "true",
});
startRuntimeLifecycle(() => chat.currentFlowName);

const archiveAnalysis = startArchiveAnalysis(() => ["sleep", "image"].includes(chat.currentFlowName));
registerShutdownTask(async signal => {
  await flushArchiveTurns();
  await archiveAnalysis?.shutdown(signal);
});
