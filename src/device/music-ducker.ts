import { execFile, execFileSync } from "child_process";
type SinkInput = { index: number; properties?: Record<string, string>; volume?: Record<string, { value: number }> };
type Runner = (args: string[]) => Promise<string>;
const run: Runner = args => new Promise((resolve, reject) => {
  const env = Object.fromEntries(["PATH", "HOME", "USER", "LOGNAME", "XDG_RUNTIME_DIR", "PULSE_SERVER", "PULSE_COOKIE", "DBUS_SESSION_BUS_ADDRESS"].filter(k => process.env[k]).map(k => [k, process.env[k]]));
  execFile("pactl", args, { timeout: 1500, maxBuffer: 1024*1024, env }, (error, output) => error ? reject(new Error("Music stream control unavailable")) : resolve(output));
});
/** Only touches the native music child's stream, never the default sink or TTS. */
const runSync = (args: string[]): string => execFileSync("pactl", args, { encoding: "utf8", timeout: 1500, maxBuffer: 1024*1024 });
export class MusicDucker {
  private saved?: { pid: number; index: number; values: number[] };
  private tail: Promise<unknown> = Promise.resolve();
  constructor(private command: Runner = run, private syncCommand: (args: string[]) => string = runSync) {}
  clear(): void { this.saved = undefined; }
  restoreBeforeStop(pid: number): void {
    const saved = this.saved;
    if (!saved || saved.pid !== pid) return;
    // Pulse stream-restore remembers a dying app's last volume. Restore before
    // terminating it so the next song does not inherit the ducked/muted level.
    try {
      const streams = JSON.parse(this.syncCommand(["-f", "json", "list", "sink-inputs"])) as SinkInput[];
      if (streams.some(s => s.index === saved.index && String(s.properties?.["application.process.id"]) === String(pid)))
        this.syncCommand(["set-sink-input-volume", String(saved.index), ...saved.values.map(String)]);
    } catch { /* Still terminate the old stream if Pulse became unavailable. */ }
    this.saved = undefined;
  }
  set(pid: number, percent: number, current: () => boolean): Promise<boolean> {
    return this.queue(async () => {
      if (!Number.isInteger(pid) || pid <= 0 || !Number.isFinite(percent) || percent < 0 || percent > 100 || !current()) return false;
      const streams = JSON.parse(await this.command(["-f", "json", "list", "sink-inputs"])) as SinkInput[];
      const input = streams.find(s => String(s.properties?.["application.process.id"]) === String(pid));
      if (!input || !Number.isInteger(input.index) || input.index < 0 || !current()) return false;
      if (!this.saved || this.saved.pid !== pid || this.saved.index !== input.index) {
        const values = Object.values(input.volume || {}).map(v => v.value);
        if (!values.length || values.some(v => !Number.isInteger(v) || v < 0 || v > 655360)) return false;
        this.saved = { pid, index: input.index, values };
      }
      await this.command(["set-sink-input-volume", String(input.index), ...this.saved.values.map(v => String(Math.round(v*percent/100)))]);
      return current();
    });
  }
  restore(current: () => boolean): Promise<boolean> {
    return this.queue(async () => {
      const saved = this.saved;
      if (!saved) return true;
      if (!current()) return false;
      const streams = JSON.parse(await this.command(["-f", "json", "list", "sink-inputs"])) as SinkInput[];
      if (!streams.some(s => s.index === saved.index && String(s.properties?.["application.process.id"]) === String(saved.pid))) { this.saved = undefined; return false; }
      if (!current()) return false;
      await this.command(["set-sink-input-volume", String(saved.index), ...saved.values.map(String)]);
      if (this.saved === saved) this.saved = undefined;
      return current();
    });
  }
  private queue(work: () => Promise<boolean>): Promise<boolean> {
    const pending = this.tail.then(work).catch(() => false);
    this.tail = pending; return pending;
  }
}
