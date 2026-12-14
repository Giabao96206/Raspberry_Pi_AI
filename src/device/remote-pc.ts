import { spawn } from "child_process";
import { readFile } from "fs/promises";
import { sign } from "crypto";
import path from "path";

export const remoteReadChecks = ["capabilities", "system", "disks", "processes", "apps", "packages"] as const;
export const remoteActions = ["open_app", "open_url", "close_app", "install_package", "lock", "reboot", "poweroff", "file_write", "file_delete", "terminal", "terminal_admin"] as const;
export const routineRemoteActions = ["open_app", "open_url", "close_app", "install_package", "file_write", "file_delete"] as const;
export function isRoutineRemoteAction(action: unknown): boolean { return (routineRemoteActions as readonly unknown[]).includes(action); }
export type RemoteAction = typeof remoteActions[number];
export type RemotePlan = Readonly<{ action: RemoteAction; target?: string; desktopSid?: string; details?: Readonly<Record<string, string>>; description: string }>;
const jobIds: string[] = [];
export function remotePcEnabled(): boolean { return process.env.REMOTE_PC_ENABLED === "true"; }
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** Fixed SSH endpoint and role keys, never a shell or model-provided command. */
export async function remoteRpc(role: "reader" | "operator", request: unknown, isCurrent = () => true): Promise<any> {
  if (!remotePcEnabled()) throw new Error("Remote PC control is disabled");
  const host = process.env.REMOTE_PC_HOST || "";
  const user = process.env.REMOTE_PC_USER || "";
  if (!/^[a-zA-Z0-9.-]+$/.test(host) || !/^[a-zA-Z0-9_-]+$/.test(user)) throw new Error("Invalid configured SSH destination");
  const key = process.env[role === "reader" ? "REMOTE_PC_READER_KEY" : "REMOTE_PC_OPERATOR_KEY"];
  const known = process.env.REMOTE_PC_KNOWN_HOSTS;
  if (!key || !known) throw new Error("Remote SSH role keys are not configured");
  const input = JSON.stringify(request);
  if (Buffer.byteLength(input) > 200000) throw new Error("Remote request too large");
  if (!isCurrent()) throw new Error("Remote request is no longer current");
  return new Promise((resolve, reject) => {
    const child = spawn("/usr/bin/ssh", ["-F", "/dev/null", "-T", "-i", path.resolve(key),
      "-o", "IdentitiesOnly=yes", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes",
      "-o", `UserKnownHostsFile=${path.resolve(known)}`, "-o", "GlobalKnownHostsFile=/dev/null",
      "-o", "ClearAllForwardings=yes", "-o", "ConnectTimeout=6", `${user}@${host}`, "vira-rpc"],
    { env: { PATH: "/usr/bin:/bin", LANG: "C.UTF-8" }, stdio: ["pipe", "pipe", "pipe"] });
    let output = "", error = "", finished = false;
    child.stdout.setEncoding("utf8"); child.stderr.setEncoding("utf8");
    const timer = setTimeout(() => { child.kill("SIGKILL"); finish(new Error("Remote PC request timed out; changes are never retried automatically")); }, role === "operator" ? 40000 : 25000);
    function finish(reason?: Error, value?: unknown) {
      if (finished) return; finished = true; clearTimeout(timer);
      reason ? reject(reason) : resolve(value);
    }
    child.stdout.on("data", data => {
      output += data.toString("utf8");
      if (Buffer.byteLength(output) > (role === "reader" && (request as any)?.action === "file_read" ? 1600000 : 200000)) { child.kill("SIGKILL"); finish(new Error("Remote output limit exceeded")); }
    });
    child.stderr.on("data", data => { if (error.length < 2000) error += data.toString("utf8"); });
    child.on("error", () => finish(new Error("Cannot launch the configured SSH client")));
    child.stdin.on("error", () => {});
    child.on("close", code => {
      if (finished) return;
      try {
        const result = JSON.parse(output.trim().replace(/^\uFEFF/, ""));
        if (!result.ok) throw new Error(String(result.error || "Remote PC refused request").slice(0, 1000));
        if (code !== 0) throw new Error("SSH closed without a verified success result");
        finish(undefined, result.result);
      } catch (cause) {
        finish(new Error(output.trim().startsWith("{") && cause instanceof Error ? cause.message :
          /Permission denied/.test(error) ? "SSH role key was refused by Windows" : "No verified response from the PC; check Tailscale, SSH and the pinned host key"));
      }
    });
    child.stdin.end(input + "\n");
  });
}
export async function readRemotePc(check: unknown, query?: unknown): Promise<any> {
  if (!(remoteReadChecks as readonly unknown[]).includes(check)) throw new Error("Unsupported PC check");
  if (query !== undefined && (typeof query !== "string" || query.length > 100 || /[\x00-\x1f\x7f]/.test(query))) throw new Error("Invalid search text");
  return remoteRpc("reader", { action: check, ...(query ? { query } : {}) });
}
export async function prepareRemotePlan(action: unknown, target?: unknown): Promise<RemotePlan> {
  if (!(remoteActions as readonly unknown[]).includes(action)) throw new Error("Unsupported PC action; arbitrary terminal commands are not accepted");
  if (target !== undefined && (typeof target !== "string" || /[\x00-\x1f\x7f]/.test(target))) throw new Error("Invalid target");
  const value = target as string | undefined;
  const caps = await readRemotePc("capabilities");
  let description: string;
  if (action === "reboot" || action === "poweroff") {
    if (value) throw new Error("Power action does not take a target");
    description = `${action === "reboot" ? "khởi động lại" : "tắt"} laptop Windows sau 10 giây; công việc chưa lưu có thể bị gián đoạn`;
  } else {
    if (!caps.desktop?.sid) throw new Error("Chưa bật kết nối màn hình laptop. Mở C:\\Users\\Public\\ViraRemote\\Start-Desktop.cmd trên Windows trước.");
    if (caps.desktop.fileApiVersion !== 2) throw new Error("Mở lại Vira Desktop để nạp bộ xử lý Windows mới trước khi thực hiện thao tác.");
    switch (action) {
      case "open_app": {
        if (!value || value.length > 512 || /["\x00-\x1f\x7f]/.test(value)) throw new Error("Choose an exact AppID returned by the apps check");
        // Query by ID on Windows; do not rely on a truncated first page of apps.
        const catalog = await readRemotePc("apps", value.slice(0, 100));
        const app = catalog.apps?.find((entry: any) => entry.AppID === value);
        if (!app || typeof app.Name !== "string") throw new Error("Ứng dụng chưa có trong danh mục Windows; tra apps theo tên trước");
        description = `mở ứng dụng “${app.Name.replace(/[\x00-\x1f\x7f]/g, " ").slice(0, 160)}” trên laptop`; break;
      }
      case "open_url": {
        const url = new URL(value || "");
        if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || (value?.length || 0) > 1200) throw new Error("Only HTTP(S) addresses without credentials are supported");
        description = `mở địa chỉ ${url.href} bằng trình duyệt trên laptop`; break;
      }
      case "close_app":
        if (!["notepad", "calculator", "edge"].includes(value || "")) throw new Error("Close supports notepad, calculator or edge; unsaved-work dialogs are left open");
        description = `yêu cầu đóng cửa sổ ${value} trên laptop; không ép tắt hoặc bỏ qua hộp thoại lưu dữ liệu`; break;
      case "install_package":
        if (!value || !/^[A-Za-z0-9][A-Za-z0-9._+-]{1,127}$/.test(value)) throw new Error("Exact winget package ID is required");
        description = `cài gói ${value} từ kho winget trên laptop cho tài khoản Windows hiện tại, chấp nhận điều khoản của gói; không tự cấp quyền Admin`; break;
      case "lock":
        if (value) throw new Error("Lock does not take a target");
        description = "khóa màn hình laptop Windows"; break;
      default: throw new Error("Unsupported PC action");
    }
    description += ` (tài khoản ${String(caps.desktop.account).replace(/[\x00-\x1f\x7f]/g, " ")})`;
  }
  return Object.freeze({ action: action as RemoteAction, ...(value ? { target: value } : {}),
    ...(caps.desktop?.sid ? { desktopSid: caps.desktop.sid } : {}), description });
}
export type RemoteWorkInput = { action?: unknown; path?: unknown; content?: unknown; sha256?: unknown; command?: unknown; cwd?: unknown };
export function validateWorkPath(value: unknown): string {
  if (typeof value !== "string" || !/^[a-z]:[\\/]/i.test(value) || value.length > 1000 || /[\x00-\x1f"*?<>|]/.test(value) || value.slice(2).includes(":")) throw new Error("An absolute local Windows path is required");
  return value;
}
export async function prepareRemoteWorkPlan(input: RemoteWorkInput): Promise<RemotePlan> {
  if (!["file_write", "file_delete", "terminal", "terminal_admin"].includes(String(input.action))) throw new Error("Unsupported file/terminal action");
  const caps = await readRemotePc("capabilities");
  const action = input.action as RemoteAction;
  const details: Record<string, string> = {};
  let description: string;
  if (action === "terminal" || action === "terminal_admin") {
    if (typeof input.command !== "string" || !input.command.trim() || input.command.length > 6000 || input.command.includes("\0")) throw new Error("Command must contain 1-6000 characters");
    details.cwd = validateWorkPath(input.cwd); details.command = input.command;
    description = `chạy lệnh PowerShell ${action === "terminal_admin" ? "VỚI QUYỀN ADMIN" : "bằng tài khoản desktop, không nâng quyền"} tại ${details.cwd}: ${details.command}. Lệnh có thể sửa hoặc xóa dữ liệu và cấu hình; giới hạn chờ 20 giây, không tự thử lại`;
  } else {
    details.path = validateWorkPath(input.path);
    if (typeof input.sha256 !== "string" || !(action === "file_write" && input.sha256 === "new") && !/^[0-9a-f]{64}$/.test(input.sha256)) throw new Error("Exact SHA256 from a fresh file read required, or new when creating a file");
    details.sha256 = input.sha256;
    if (action === "file_write") {
      if (typeof input.content !== "string" || Buffer.byteLength(input.content) > 48000) throw new Error("UTF-8 text content limit is 48000 bytes");
      details.content = input.content; description = `ghi nội dung vào tệp ${details.path}, giữ bản sao nếu tệp đã tồn tại`;
    } else description = `đưa tệp ${details.path} vào Thùng rác`;
  }
  if (action !== "terminal_admin" && !caps.desktop?.sid) throw new Error("Start Vira Desktop on the Windows screen first");
  if (action !== "terminal_admin" && caps.desktop?.fileApiVersion !== 2) throw new Error("Mở lại Vira Desktop để nạp bộ xử lý file/terminal mới.");
  return Object.freeze({ action, details: Object.freeze(details), desktopSid: caps.desktop?.sid, description });
}
export async function readRemoteFile(operation: unknown, file: unknown): Promise<any> {
  if (!["list", "read", "stat"].includes(String(operation))) throw new Error("Unsupported file read operation");
  return remoteRpc("reader", { action: "file_read", operation, path: validateWorkPath(file) });
}
/** Called only by the local broker after human consent or the owner-granted routine policy. */
export async function executeRemotePlan(plan: RemotePlan, id: string, isCurrent: () => boolean, authorization: "human_confirmed" | "policy_routine" = "human_confirmed"): Promise<string> {
  if (authorization === "policy_routine" && !isRoutineRemoteAction(plan.action)) throw new Error("This action requires human confirmation");
  if (!uuid.test(id)) throw new Error("Invalid approval identifier");
  const key = process.env.REMOTE_PC_APPROVAL_KEY;
  if (!key) throw new Error("Approval signing key is missing");
  const privateKey = await readFile(path.resolve(key));
  if (!isCurrent()) throw new Error("Approval is no longer current");
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(JSON.stringify({ id, authorization, action: plan.action, target: plan.target, details: plan.details, desktopSid: plan.desktopSid, issuedAt: now, expiresAt: now + 110 })).toString("base64");
  const signature = sign("sha256", Buffer.from(payload, "ascii"), privateKey).toString("base64");
  const result = await remoteRpc("operator", { payload, signature }, isCurrent);
  if (result.status === "terminal_result") {
    jobIds.unshift(id); jobIds.splice(16);
    try { const { summarizeRemoteData } = await import("../cloud-api/remote-file-analysis");
      return await summarizeRemoteData("Giải thích kết quả lệnh terminal vừa xác nhận", result);
    } catch { return `Lệnh đã trả kết quả; chưa phân tích được. Mã tác vụ ${id}; hãy kiểm tra tiến độ, không tự chạy lại.`; }
  }
  if (result.status === "queued") {
    jobIds.unshift(id); jobIds.splice(16);
    return `Laptop đã nhận yêu cầu, đang chờ bộ kết nối màn hình thực hiện. Mã tác vụ ${id}. Chưa xác nhận hoàn tất; có thể hỏi kiểm tra tiến độ.`;
  }
  if (result.status === "power_request_accepted") return "Windows đã nhận yêu cầu nguồn điện đã xác nhận, dự kiến thực hiện sau 10 giây.";
  throw new Error("PC did not acknowledge the approved action");
}
export async function remoteJobStatus(id?: unknown): Promise<any> {
  const selected = id === undefined ? jobIds[0] : id;
  if (typeof selected !== "string" || !uuid.test(selected)) throw new Error("No recent task, or invalid task ID");
  return { id: selected, ...await remoteRpc("reader", { action: "result", id: selected }) };
}
