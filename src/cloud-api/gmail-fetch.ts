import { Agent } from "undici";
import { proxyFetch } from "./proxy-fetch";

// On this Pi's new network IPv6 is unreachable; Happy Eyeballs abandons the
// slower working IPv4 connection. Scope the fix to Gmail, keep TLS/DNS intact.
const ipv4 = new Agent({ connect: { family: 4, autoSelectFamily: false } });
export function gmailFetch(input: string | URL | Request, options: RequestInit = {}): Promise<Response> {
  const proxy = ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "ALL_PROXY", "all_proxy"].some(key => Boolean(process.env[key]));
  if (proxy || process.env.GMAIL_FORCE_IPV4 === "false") return proxyFetch(input, options);
  return proxyFetch(input, { ...options, dispatcher: ipv4 } as RequestInit);
}
