import { execFile } from "child_process";
import { access, readFile, readdir } from "fs/promises";
import { constants } from "fs";
import os from "os";
import path from "path";
import dns from "dns/promises";
import https from "https";

// This is a permission catalogue, not a mapping from questions to answers.
// Models compose checks; neither their prose nor tool output is executable.
export const systemChecks = {
  system: "OS, kernel, architecture, board model, uptime and application runtime. No arguments.",
  memory: "Actual RAM and swap in bytes, from /proc/meminfo. No arguments.",
  cpu: "CPU model, cores, load averages and utilization sampled over 200 ms. No arguments.",
  temperature: "Actual thermal-zone temperatures in degrees Celsius. No arguments.",
  storage: "Filesystem capacity and available bytes. Optional argument: /, /home, /tmp or /boot.",
  network: "Current interfaces, addresses and routes. No arguments. Connected Wi-Fi alone is not proof of Internet access.",
  connectivity: "Live DNS and TLS-verified HTTPS probe. Optional hostname: www.google.com or www.cloudflare.com. No arbitrary URLs.",
  bluetooth: "Connected Bluetooth devices, or device details with one MAC-address argument. Paired does not mean connected or selected for audio.",
  audio: "Actual PulseAudio/PipeWire sinks and ALSA playback devices. No arguments. Correlate active sinks with Bluetooth info.",
  services: "Service states and resource counters, excluding logs, environment and command lines. Optional argument: a service unit name.",
  processes: "Process IDs, executable names, CPU and RAM usage; excludes command-line arguments. No arguments.",
  pressure: "Linux CPU, memory and IO pressure statistics. No arguments.",
  usb: "USB devices. No arguments.",
  throttling: "Raspberry Pi voltage/throttling flags and CPU clock. No arguments.",
  hardware: "Connected hardware inventory: I2C adapters/kernel devices, video nodes, USB, serial, SPI and GPIO chips. Passive inventory, no arguments. GPIO wiring alone cannot identify a component.",
  i2c: "Probe approved I2C header bus under the OLED/sensor lock; optional decimal bus number (default 1). Other buses are listed passively. UU means driver-claimed, not absent. Addresses do not prove chip models.",
  camera: "Enumerate CSI/ribbon sensors with rpicam/libcamera plus V4L2 devices, without capturing images. Detection is not an image-quality test. No arguments.",
  wifi: "Scan nearby Wi-Fi SSIDs, bands, signals and security, and list saved connection UUIDs without passwords. No arguments.",
  lan: "Read local IPv4/IPv6 addresses, subnets, routes and known neighbors. Cache entries are not a full live host scan. No arguments.",
  lan_scan: "Bounded ping discovery on the directly connected private /24 through /30 LAN only, up to 254 hosts. No port scans; not all devices respond. No arguments.",
} as const;

export type SystemCheck = keyof typeof systemChecks;
export const inspectionEnabled = (): boolean => process.env.SYSTEM_INSPECTION_ENABLED === "true";
export const controlEnabled = (): boolean => inspectionEnabled() && process.env.SYSTEM_CONTROL_ENABLED === "true";

const executableDirs = ["/usr/bin", "/usr/sbin", "/bin", "/sbin"];
export async function systemExecutable(name: string): Promise<string | undefined> {
  // Callers supply constant program names, never model-supplied executable paths.
  if (!/^[a-z][a-z0-9-]*$/.test(name)) return undefined;
  for (const directory of executableDirs) {
    const file = path.join(directory, name);
    try { await access(file, constants.X_OK); return file; } catch { /* try next */ }
  }
}

export function systemCommandEnvironment(): NodeJS.ProcessEnv {
  const runtime = `/run/user/${process.getuid?.() ?? 1000}`;
  return { PATH: executableDirs.join(":"), LANG: "C.UTF-8", LC_ALL: "C.UTF-8",
    HOME: os.homedir(), XDG_RUNTIME_DIR: runtime, DBUS_SESSION_BUS_ADDRESS: `unix:path=${runtime}/bus` };
}

export type CommandObservation = { available: boolean; exitCode: number | null; output: string; error?: string };
export async function runSystemExecutable(program: string, args: string[], beforeSpawn?: () => boolean,
  options?: { timeoutMs?: number; env?: NodeJS.ProcessEnv }): Promise<CommandObservation> {
  const file = await systemExecutable(program);
  if (!file) return { available: false, exitCode: null, output: "", error: `${program} is not installed` };
  if (beforeSpawn && !beforeSpawn()) return { available: true, exitCode: null, output: "", error: "Approval no longer current" };
  return new Promise(resolve => {
    execFile(file, args, { cwd: "/", env: { ...systemCommandEnvironment(), ...options?.env }, shell: false,
      timeout: options?.timeoutMs || 5000, maxBuffer: 96 * 1024, killSignal: "SIGKILL" }, (error, stdout, stderr) => {
      const clean = (text: string) => text.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "").slice(0, 60_000);
      resolve({ available: true, exitCode: error ? typeof error.code === "number" ? error.code : null : 0,
        output: clean(stdout), ...(error ? { error: clean(stderr).slice(0, 1200) || (error.killed ? "Check exceeded time/output limit" : "Command failed") } : {}) });
    });
  });
}

export async function runSystemWorker(worker: "system_inspection.py" | "system_network.py", args: string[],
  beforeSpawn?: () => boolean): Promise<CommandObservation> {
  const env: NodeJS.ProcessEnv = {
    SYSTEM_I2C_SCAN_BUSES: process.env.SYSTEM_I2C_SCAN_BUSES ?? "1",
    SYSTEM_CONTROL_USE_SUDO: process.env.SYSTEM_CONTROL_USE_SUDO ?? "true",
  };
  if (process.env.WHISPLAY_I2C_LOCK_PATH) env.WHISPLAY_I2C_LOCK_PATH = process.env.WHISPLAY_I2C_LOCK_PATH;
  if (worker === "system_network.py" && process.env.TTS_SERVER === "http" && process.env.TTS_LINK) {
    const url = new URL(process.env.TTS_LINK);
    url.username = ""; url.password = ""; url.search = ""; url.hash = ""; url.pathname = "/health";
    env.SYSTEM_NETWORK_TTS_HEALTH_URL = url.toString();
  }
  return runSystemExecutable("python3", [path.resolve(__dirname, "../../python", worker), ...args], beforeSpawn,
    { timeoutMs: worker === "system_network.py" ? 65000 : args[0] === "lan_scan" ? 35000 : 23000, env });
}

const unitPattern = /^[A-Za-z0-9][A-Za-z0-9_.@:-]{0,95}\.service$/;
export const validServiceUnit = (value: string): boolean => unitPattern.test(value);

async function memory() {
  const data = await readFile("/proc/meminfo", "utf8");
  const value = (key: string) => Number(data.match(new RegExp(`^${key}:\\s+(\\d+)`, "m"))?.[1] ?? NaN) * 1024;
  const total = value("MemTotal"), available = value("MemAvailable");
  if (!Number.isFinite(total) || !Number.isFinite(available)) throw new Error("RAM counters unavailable");
  return { unit: "bytes", total, available, used: total - available, free: value("MemFree"),
    cached: value("Cached"), swapTotal: value("SwapTotal"), swapFree: value("SwapFree"),
    applicationPid: process.pid, applicationMemory: process.memoryUsage(),
    definition: "used = MemTotal - MemAvailable; available includes reclaimable caches. applicationMemory describes the running chatbot process." };
}

async function temperatures() {
  const zones = (await readdir("/sys/class/thermal")).filter(name => /^thermal_zone\d+$/.test(name));
  return Promise.all(zones.map(async zone => {
    const root = `/sys/class/thermal/${zone}`;
    try {
      const [kind, raw] = await Promise.all([readFile(`${root}/type`, "utf8"), readFile(`${root}/temp`, "utf8")]);
      const celsius = Number(raw.trim()) / 1000;
      return Number.isFinite(celsius) ? { zone, type: kind.trim(), celsius } : { zone, error: "Invalid sensor value" };
    } catch { return { zone, error: "Sensor unavailable" }; }
  }));
}

async function cpu() {
  const before = os.cpus();
  await new Promise(resolve => setTimeout(resolve, 200));
  const after = os.cpus();
  const totals = (cores: os.CpuInfo[]) => cores.reduce((sum, core) => {
    sum.idle += core.times.idle;
    sum.total += Object.values(core.times).reduce((a, b) => a + b, 0); return sum;
  }, { total: 0, idle: 0 });
  const a = totals(before), b = totals(after), elapsed = b.total - a.total;
  return { model: after[0]?.model, cores: after.length, loadAverage: os.loadavg(), sampleMs: 200,
    utilizationPercent: elapsed > 0 ? Math.round(1000 * (1 - (b.idle - a.idle) / elapsed)) / 10 : null };
}

async function connectivity(host: string) {
  const started = Date.now();
  // A single deadline covers DNS and HTTPS. Resolve first, then pin the TLS
  // connection to that address while retaining hostname/SNI verification.
  const signal = AbortSignal.timeout(5000);
  const address = await Promise.race([
    dns.lookup(host), new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(new Error("DNS timed out")), { once: true })),
  ]);
  return new Promise(resolve => {
    const req = https.request({ hostname: host, method: "HEAD", path: "/", port: 443,
      agent: false, signal, family: address.family,
      lookup: (_host, _options, done) => done(null, address.address, address.family) }, res => {
      res.resume();
      resolve({ host, dns: true, address: address.address, https: true, statusCode: res.statusCode,
        latencyMs: Date.now() - started, note: "Verified HTTPS to this host; redirects are not followed." });
    });
    req.on("error", (error: NodeJS.ErrnoException) => resolve({ host, dns: true, address: address.address, https: false,
      error: error.code || "HTTPS_FAILED", latencyMs: Date.now() - started }));
    req.end();
  });
}

let activeChecks = 0;
export async function inspectSystem(check: unknown, args: unknown = []): Promise<Record<string, unknown>> {
  if (!inspectionEnabled()) throw new Error("System inspection is disabled");
  if (typeof check !== "string" || !Object.hasOwnProperty.call(systemChecks, check)) throw new Error("Unknown check. Read getSystemCapabilities first.");
  if (!Array.isArray(args) || args.length > 1 || args.some(arg => typeof arg !== "string" || arg.length > 100)) throw new Error("Expected at most one short string argument");
  const target = args[0] as string | undefined;
  if (target !== undefined) {
    const valid = check === "storage" ? ["/", "/home", "/tmp", "/boot"].includes(target)
      : check === "services" ? validServiceUnit(target)
      : check === "bluetooth" ? /^(?:[0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(target)
      : check === "i2c" ? /^\d{1,3}$/.test(target) && (process.env.SYSTEM_I2C_SCAN_BUSES ?? "1").split(",").map(bus => bus.trim()).includes(target)
      : check === "connectivity" ? ["www.google.com", "www.cloudflare.com"].includes(target) : false;
    if (!valid) throw new Error("Argument is outside this check's permission policy");
  }
  if (activeChecks >= 3) throw new Error("System checks are busy; retry after the current checks finish");
  activeChecks++;
  try {
    let data: unknown;
    switch (check as SystemCheck) {
      case "system": data = { platform: os.platform(), release: os.release(), architecture: os.arch(), uptimeSeconds: os.uptime(), node: process.version,
        applicationPid: process.pid, applicationUptimeSeconds: process.uptime(),
        board: await readFile("/sys/firmware/devicetree/base/model", "utf8").then(text => text.replace(/\0/g, "").trim()).catch(() => "Unavailable"),
        os: await readFile("/etc/os-release", "utf8").then(text => text.match(/^PRETTY_NAME=(.*)$/m)?.[1]?.replace(/^"|"$/g, "")).catch(() => "Unavailable") }; break;
      case "memory": data = await memory(); break;
      case "cpu": data = await cpu(); break;
      case "temperature": data = await temperatures(); break;
      case "storage": data = await runSystemExecutable("df", ["--block-size=1", "--output=source,fstype,size,used,avail,pcent,target", "--", target || "/"]); break;
      case "network": data = { interfaces: os.networkInterfaces(), routes: await runSystemExecutable("ip", ["-json", "route", "show"]) }; break;
      case "connectivity": data = await connectivity(target || "www.google.com"); break;
      case "bluetooth": data = target ? await runSystemExecutable("bluetoothctl", ["info", target]) : {
        controller: await runSystemExecutable("bluetoothctl", ["show"]), connected: await runSystemExecutable("bluetoothctl", ["devices", "Connected"]),
        note: "Use info <MAC> and audio sinks to establish actual connection and playback; a known device alone is not evidence." }; break;
      case "audio": {
        const pulse = await runSystemExecutable("pactl", ["info"]);
        pulse.output = pulse.output.split("\n").filter(line => /^(Server Name|Server Version|Default Sink|Default Source):/.test(line)).join("\n");
        const pipewire = await runSystemExecutable("wpctl", ["status"]);
        // Drop cookie/user details, video inventory and persisted default-node
        // preferences, which may refer to a speaker that is no longer connected.
        pipewire.output = pipewire.output.match(/(?:^|\n)(Audio\n[\s\S]*?)(?=\nVideo\n|\nSettings\n|$)/)?.[1] || "";
        const route = process.env.ALSA_OUTPUT_DEVICE || "default";
        data = { pulseInfo: pulse, sinks: await runSystemExecutable("pactl", ["list", "short", "sinks"]),
          playbackStreams: await runSystemExecutable("pactl", ["list", "short", "sink-inputs"]), pipewire,
          alsa: await runSystemExecutable("aplay", ["-l"]),
          appPlayback: /^(?:plug)?hw:/.test(route) ? "Direct ALSA hardware; may bypass PulseAudio/PipeWire default sink"
            : route === "pulse" ? "PulseAudio ALSA route" : "ALSA default/custom route; default sink alone does not prove app playback" };
        break;
      }
      case "services": data = target ? await runSystemExecutable("systemctl", ["--no-pager", "show", target,
        "--property=Id,LoadState,ActiveState,SubState,UnitFileState,MemoryCurrent,CPUUsageNSec,NRestarts,Result,TasksCurrent"])
        : await runSystemExecutable("systemctl", ["--no-pager", "--plain", "list-units", "--type=service", "--all", "--no-legend"]); break;
      case "processes": data = await runSystemExecutable("ps", ["-eo", "pid,ppid,comm,pcpu,pmem,rss", "--sort=-pcpu"]); break;
      case "pressure": data = Object.fromEntries(await Promise.all(["cpu", "memory", "io"].map(async name => [name,
        await readFile(`/proc/pressure/${name}`, "utf8").catch(() => "Unavailable")]))); break;
      case "usb": data = await runSystemExecutable("lsusb", []); break;
      case "throttling": data = { throttling: await runSystemExecutable("vcgencmd", ["get_throttled"]), clock: await runSystemExecutable("vcgencmd", ["measure_clock", "arm"]) }; break;
      case "hardware": case "i2c": case "camera": case "wifi": case "lan": case "lan_scan": {
        const result = await runSystemWorker("system_inspection.py", [check, ...(target ? [target] : [])]);
        try { data = JSON.parse(result.output); } catch { data = result; }
        break;
      }
    }
    return { check, measuredAt: new Date().toISOString(), data };
  } finally { activeChecks--; }
}
