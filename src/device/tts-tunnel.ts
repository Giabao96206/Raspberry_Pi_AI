import { ChildProcess, spawn } from "child_process";
import http from "http";
import net from "net";

export interface TtsTunnelConfig {
  target: string;
  codex: string;
  localPort: number;
  remotePort: number;
  endpoint: string;
  timeoutMs: number;
}

export function ttsTunnelConfig(env: Record<string, string | undefined>): TtsTunnelConfig | undefined {
  if (env.TTS_SSH_TUNNEL_ENABLED !== "true") return;
  const target = env.TTS_SSH_TARGET || "";
  if (!/^[a-z_][a-z0-9_-]*@ccarenv_[A-Za-z0-9_=-]+$/.test(target)) {
    throw new Error("TTS_SSH_TARGET không hợp lệ; cần agent@ccarenv_...");
  }
  const port = (raw: string | undefined, fallback: number) => {
    const value = Number(raw || fallback);
    if (!Number.isInteger(value) || value < 1 || value > 65535) {
      throw new Error("Cổng SSH TTS không hợp lệ");
    }
    return value;
  };
  const localPort = port(env.TTS_SSH_LOCAL_PORT, 17860);
  const remotePort = port(env.TTS_SSH_REMOTE_PORT, 7860);
  if (localPort === port(env.WHISPLAY_WEB_PORT, 17880)) {
    throw new Error(`Cổng tunnel TTS ${localPort} trùng cổng web Bot; hãy dùng hai cổng khác nhau.`);
  }
  const endpoint = env.TTS_LINK || `http://127.0.0.1:${localPort}/api/tts`;
  const url = new URL(endpoint);
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || Number(url.port || 80) !== localPort) {
    throw new Error("TTS_LINK phải trỏ tới http://127.0.0.1:<cổng tunnel>/api/tts");
  }
  return {
    target, localPort, remotePort, endpoint,
    codex: env.TTS_SSH_CODEX_BIN || "codex",
    timeoutMs: Math.max(1000, Math.min(60000, Number(env.TTS_SSH_START_TIMEOUT_MS) || 20000)),
  };
}

const shellQuote = (value: string) => "'" + value.replace(/'/g, "'\\''") + "'";

export function ttsSshArgs(config: TtsTunnelConfig): string[] {
  return [
    "-N", "-L", `127.0.0.1:${config.localPort}:127.0.0.1:${config.remotePort}`,
    "-o", "ExitOnForwardFailure=yes",
    "-o", "ServerAliveInterval=30",
    "-o", "ServerAliveCountMax=3",
    "-o", "BatchMode=yes",
    "-o", "ConnectTimeout=15",
    "-o", `ProxyCommand=${shellQuote(config.codex)} tcp-tunnel --environment-id %n`,
    config.target,
  ];
}

function portOpen(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const socket = net.createConnection({ host: "127.0.0.1", port });
    const done = (value: boolean) => { socket.destroy(); resolve(value); };
    socket.setTimeout(500);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

function httpReady(endpoint: string): Promise<boolean> {
  return new Promise(resolve => {
    // A POST-only API may return GET 404/405. Probe without synthesizing audio.
    const req = http.get(endpoint, res => {
      resolve((res.statusCode || 500) < 500);
      res.destroy();
    });
    req.setTimeout(1000, () => req.destroy());
    req.once("error", () => resolve(false));
  });
}

export class TtsTunnel {
  private child?: ChildProcess;
  private starting?: Promise<void>;
  private generation = 0;

  constructor(readonly config: TtsTunnelConfig, private deps = { spawn, portOpen, httpReady }) {}

  ensureReady(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return Promise.reject(new Error("Đã hủy TTS"));
    if (!this.starting) {
      this.starting = this.ensure().finally(() => { this.starting = undefined; });
    }
    const ready = this.starting;
    if (!signal) return ready;
    // Cancel only this caller's wait: other speech chunks share the same SSH.
    return new Promise((resolve, reject) => {
      const abort = () => reject(new Error("Đã hủy TTS"));
      signal.addEventListener("abort", abort, { once: true });
      ready.then(() => {
        signal.removeEventListener("abort", abort);
        resolve();
      }, error => {
        signal.removeEventListener("abort", abort);
        reject(error);
      });
    });
  }

  private async ensure(): Promise<void> {
    const generation = this.generation;
    const checkStopped = () => {
      if (generation !== this.generation) throw new Error("Tunnel TTS đã dừng");
    };
    const ready = await this.deps.httpReady(this.config.endpoint);
    checkStopped();
    if (ready && this.child) return;
    const occupied = await this.deps.portOpen(this.config.localPort);
    checkStopped();
    if (occupied) {
      if (!this.child) {
        throw new Error(`Cổng ${this.config.localPort} đang có tiến trình khác. Hãy đóng tunnel chạy tay hoặc chọn cổng TTS khác; Bot không dừng tiến trình này.`);
      }
      this.child.kill("SIGTERM");
      throw new Error("Tunnel TTS mất kết nối; đang đóng để lần gọi sau kết nối lại.");
    }
    let failure = "";
    const child = this.deps.spawn("ssh", ttsSshArgs(this.config), { stdio: ["ignore", "ignore", "pipe"] });
    this.child = child;
    child.stderr?.on("data", chunk => { failure = (failure + chunk.toString()).slice(-700); });
    child.once("error", error => { failure = error.message; });
    child.once("exit", () => { if (this.child === child) this.child = undefined; });
    const deadline = Date.now() + this.config.timeoutMs;
    while (Date.now() < deadline) {
      checkStopped();
      if (child.exitCode !== null || child.signalCode !== null || !child.pid) {
        throw new Error("SSH TTS không khởi động: " + (failure.trim() || "kiểm tra Codex login và SSH host key"));
      }
      if (await this.deps.httpReady(this.config.endpoint)) {
        checkStopped();
        console.log(`[TTS Tunnel] Sẵn sàng tại 127.0.0.1:${this.config.localPort}`);
        return;
      }
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    if (this.child === child) { child.kill("SIGTERM"); this.child = undefined; }
    throw new Error("Hết thời gian chờ SSH TTS. Tunnel không tự chạy ứng dụng TTS: server từ xa phải đang nghe ở 7860.");
  }

  async stop(): Promise<void> {
    this.generation++;
    const child = this.child;
    this.child = undefined;
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    await new Promise<void>(resolve => {
      const timer = setTimeout(() => { child.kill("SIGKILL"); resolve(); }, 1500);
      child.once("exit", () => { clearTimeout(timer); resolve(); });
      child.kill("SIGTERM");
    });
  }
}

const managers = new Map<string, TtsTunnel>();
export function getTtsTunnel(env: Record<string, string | undefined>): TtsTunnel | undefined {
  const config = ttsTunnelConfig(env);
  if (!config) return;
  const key = JSON.stringify(config);
  let manager = managers.get(key);
  if (!manager) { manager = new TtsTunnel(config); managers.set(key, manager); }
  return manager;
}

process.once("exit", () => { for (const manager of managers.values()) void manager.stop(); });
