#!/usr/bin/env node
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");

require("dotenv").config({ quiet: true });

const scopes = ["https://www.googleapis.com/auth/gmail.readonly"];
const sendEnabled = process.env.GMAIL_SEND_ENABLED?.toLowerCase() === "true";
if (sendEnabled) scopes.push("https://www.googleapis.com/auth/gmail.send");
const scope = scopes.join(" ");
const memoryDir = path.resolve(process.env.MEMORY_DIR || "data/memory");
const clientFile = path.resolve(process.env.GMAIL_CLIENT_FILE || path.join(memoryDir, "gmail-client.json"));
const tokenFile = path.resolve(process.env.GMAIL_TOKEN_FILE || path.join(memoryDir, "gmail-token.json"));
const { gmailFetch } = require("../dist/cloud-api/gmail-fetch");
const port = Number(process.env.GMAIL_OAUTH_PORT || "8765");

async function main() {
  if (clientFile === tokenFile) throw new Error("Tệp OAuth client và tệp token phải khác nhau.");
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error("GMAIL_OAUTH_PORT phải từ 1024 đến 65535.");
  }

  let client;
  try {
    const credentials = JSON.parse(await fs.readFile(clientFile, "utf8"));
    client = credentials.installed;
    if (!client?.client_id || !client?.client_secret) throw new Error("Missing desktop OAuth client");
  } catch {
    throw new Error(`Cần tệp OAuth loại Desktop app tại ${clientFile}`);
  }

  const redirect = `http://127.0.0.1:${port}/oauth/callback`;
  const verifier = crypto.randomBytes(48).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  const state = crypto.randomBytes(32).toString("base64url");
  const authorization = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authorization.search = new URLSearchParams({
    client_id: client.client_id,
    redirect_uri: redirect,
    response_type: "code",
    scope,
    access_type: "offline",
    prompt: "consent",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
  });

  let finish;
  const codePromise = new Promise(resolve => { finish = resolve; });
  let received = false;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, redirect);
    if (url.pathname === "/") {
      res.writeHead(302, { Location: authorization.toString(), "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" }).end();
      return;
    }
    if (url.pathname !== "/oauth/callback" || url.searchParams.get("state") !== state || received) {
      res.writeHead(404).end();
      return;
    }
    received = true;
    const code = url.searchParams.get("code");
    res.writeHead(code ? 200 : 400, { "Content-Type": "text/plain; charset=utf-8", "Referrer-Policy": "no-referrer" })
      .end(code ? "Đã nhận yêu cầu. Xem kết quả trên terminal của Pi." : "Bạn chưa cấp quyền Gmail cho Pi.");
    finish(code);
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  const timer = setTimeout(() => finish(null), 5 * 60_000);
  let code;
  try {
    console.log("Mở liên kết này trên máy có truy cập được cổng loopback của script:");
    console.log(authorization.toString());
    code = await codePromise;
  } finally {
    clearTimeout(timer);
    server.close();
  }
  if (!code) throw new Error("Chưa nhận được quyền Gmail.");

  const response = await gmailFetch("https://oauth2.googleapis.com/token", {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000),
    body: new URLSearchParams({
      client_id: client.client_id,
      client_secret: client.client_secret,
      code,
      redirect_uri: redirect,
      code_verifier: verifier,
      grant_type: "authorization_code",
    }),
  });
  if (!response.ok) throw new Error(`Google từ chối cấp token, mã HTTP ${response.status}.`);
  const token = await response.json();
  const granted = new Set(typeof token.scope === "string" ? token.scope.trim().split(/\s+/) : []);
  if (!token.refresh_token || granted.size !== scopes.length || !scopes.every(value => granted.has(value))) {
    throw new Error("Google chưa cấp đầy đủ quyền Gmail đã yêu cầu. Hãy chọn các quyền trên màn hình đồng ý.");
  }

  await fs.mkdir(path.dirname(tokenFile), { recursive: true, mode: 0o700 });
  const temporary = `${tokenFile}.${process.pid}.tmp`;
  try {
    await fs.writeFile(temporary, JSON.stringify({ scope, refresh_token: token.refresh_token }) + "\n", {
      mode: 0o600, flag: "wx",
    });
    await fs.rename(temporary, tokenFile);
  } finally {
    await fs.rm(temporary, { force: true });
  }
  console.log(sendEnabled ? "Đã kết nối quyền đọc và gửi Gmail cho Pi." : "Đã kết nối quyền đọc Gmail cho Pi.");
}

main().catch(error => {
  console.error(`[Gmail] ${error.message}`);
  process.exitCode = 1;
});
