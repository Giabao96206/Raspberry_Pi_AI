import { featureService } from "../features/service";
import { robotNavigationService } from "../device/robot-navigation";

/** Only the launcher receives state; no prompts, keys or conversation payloads. */
export function startRuntimeLifecycle(flow: () => string): () => void {
  if (!process.send || process.env.VIRA_SUPERVISED !== "true") return () => {};
  let checking = false;
  const report = async () => {
    if (!process.connected) return;
    if (checking) return;
    checking = true;
    // Never start navigation just to report lifecycle state. An already-active
    // worker is polled so a finished plan cannot postpone reload forever.
    if (robotNavigationService.hasActiveActivity()) await robotNavigationService.getStatus().catch(() => {});
    try { process.send!({ type: "vira-runtime", ready: true,
      busy: !["sleep", "image", "wake_listening"].includes(flow()) || featureService.activeCount() > 0 || robotNavigationService.hasActiveActivity() }); }
    catch { /* The supervisor may already be exiting. */ }
    finally { checking = false; }
  };
  report();
  const timer = setInterval(report, 500); timer.unref();
  const stop = () => { clearInterval(timer); featureService.close(); };
  process.once("SIGINT", stop); process.once("SIGTERM", stop);
  return stop;
}
