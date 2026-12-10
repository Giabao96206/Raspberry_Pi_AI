import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type Koa from "koa";

const cookieName = "whisplay_session";
const digest = (text: string) => createHash("sha256").update(text).digest();

export function webDisplayIsPrivate(): boolean {
  return !["true", "1"].includes(process.env.WHISPLAY_WEB_ENABLED?.toLowerCase() || "") ||
    Boolean(process.env.WHISPLAY_WEB_PASSWORD) ||
    ["127.0.0.1", "::1", "localhost"].includes(process.env.WHISPLAY_WEB_HOST || "");
}

export function createWebAuth(password: string) {
  const credentials = digest(`whisplay:${password}`);
  const session = randomBytes(32).toString("base64url");
  const sessionDigest = digest(session);

  function hasSession(req: IncomingMessage): boolean {
    const entry = req.headers.cookie?.split(";").map(item => item.trim())
      .find(item => item.startsWith(`${cookieName}=`));
    return Boolean(entry && timingSafeEqual(digest(entry.slice(cookieName.length + 1)), sessionDigest));
  }

  function hasBasicAuth(req: IncomingMessage): boolean {
    const header = /^Basic ([A-Za-z0-9+/=]+)$/i.exec(req.headers.authorization || "");
    if (!header) return false;
    return timingSafeEqual(digest(Buffer.from(header[1], "base64").toString("utf8")), credentials);
  }

  const middleware: Koa.Middleware = async (ctx, next) => {
    if (hasSession(ctx.req)) return await next();
    if (!hasBasicAuth(ctx.req)) {
      ctx.set("WWW-Authenticate", 'Basic realm="Whisplay", charset="UTF-8"');
      ctx.status = 401;
      ctx.body = "Đăng nhập để mở Whisplay.";
      return;
    }
    ctx.cookies.set(cookieName, session, { httpOnly: true, sameSite: "strict", secure: ctx.secure, path: "/" });
    await next();
  };

  function canUpgrade(req: IncomingMessage): boolean {
    if (req.headers.origin) {
      try {
        if (new URL(req.headers.origin).host !== req.headers.host) return false;
      } catch {
        return false;
      }
    }
    return hasSession(req) || hasBasicAuth(req);
  }

  return { middleware, canUpgrade };
}
