type ShutdownTask = (signal: AbortSignal) => Promise<void>;
const tasks = new Set<ShutdownTask>();
let pending: Promise<void> | undefined;
export const shutdownTimeoutMs = () => Math.max(5000, Math.min(90000, Number(process.env.MEMORY_SHUTDOWN_TIMEOUT_MS) || 45000));
export function registerShutdownTask(task: ShutdownTask): () => void { tasks.add(task); return () => { tasks.delete(task); }; }
export function runShutdownTasks(): Promise<void> {
  if (pending) return pending;
  pending = (async () => {
    // Let synchronous signal handlers cancel microphone, speech and model callbacks.
    await Promise.resolve();
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const deadline = new Promise<void>(resolve => { timer = setTimeout(() => { abort.abort(); console.warn("[Memory] Hết thời gian chốt; tác vụ còn lại sẽ tiếp tục lần bật sau."); resolve(); }, shutdownTimeoutMs()); });
    try { await Promise.race([Promise.allSettled([...tasks].map(task => task(abort.signal))).then(() => {}), deadline]); }
    finally { clearTimeout(timer!); }
  })();
  return pending;
}
