import { execFile } from "child_process";
import { mkdtemp, writeFile, rm } from "fs/promises";
import os from "os";
import path from "path";

export function redactRemoteText(text: string): string {
  return text.replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g, "[khóa riêng đã ẩn]")
    .replace(/\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9_]{20,}|AIza[A-Za-z0-9_-]{25,})\b/g, "[khóa bí mật đã ẩn]")
    .replace(/((?:api[_-]?key|password|passwd|pass_win|client_secret|access_token|refresh_token|authorization)\s*["']?\s*[:=]\s*)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;\r\n]+)/gi, "$1[bí mật đã ẩn]");
}
function run(file: string, args: string[], input?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(file, args, { timeout: 8000, maxBuffer: 3000000, env: { PATH: "/usr/bin:/bin", LANG: "C.UTF-8" } }, (error, stdout) => error ? reject(new Error("Không trích xuất được nội dung; định dạng chưa hỗ trợ hoặc tệp bị lỗi/mã hóa.")) : resolve(stdout));
    child.stdin?.on("error", () => {}); child.stdin?.end(input);
  });
}
export async function extractRemoteFile(file: any): Promise<{ text: string; truncated: boolean; sensitive: boolean }> {
  if (typeof file?.data !== "string" || file.data.length > 1400000) throw new Error("File response exceeds limit");
  let result: { text: string; truncated: boolean };
  if (file.extension === ".pdf") {
    const directory = await mkdtemp(path.join(os.tmpdir(), "vira-file-"));
    try {
      const local = path.join(directory, "document.pdf");
      await writeFile(local, Buffer.from(file.data, "base64"), { mode: 0o600 });
      const text = await run("/usr/bin/pdftotext", ["-f", "1", "-l", "30", "-enc", "UTF-8", local, "-"]);
      result = { text: text.slice(0, 24000), truncated: true };
      if (!text.trim()) throw new Error("PDF không có lớp chữ; cần OCR để đọc bản scan.");
    } finally { await rm(directory, { recursive: true, force: true }); }
  } else {
    result = JSON.parse(await run("/usr/bin/python3", [path.resolve(__dirname, "../../python/extract_remote_file.py")], JSON.stringify({ data: file.data, extension: file.extension })));
  }
  const redacted = redactRemoteText(result.text);
  return { ...result, text: redacted, sensitive: redacted !== result.text };
}
