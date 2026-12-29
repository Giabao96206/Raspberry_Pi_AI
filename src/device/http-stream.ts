import type Koa from "koa";
import { Readable } from "stream";

/** A browser closing an image stream is normal; upstream faults remain visible. */
export function setHttpStream(ctx: Pick<Koa.Context, "req" | "res" | "body" | "onerror">, stream: Readable, cancel = () => {}): void {
  let disconnected = false, upstreamFailed = false;
  const report = ctx.onerror.bind(ctx);
  stream.on("error", () => { if (!disconnected) upstreamFailed = true; });
  ctx.onerror = error => {
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    if (disconnected && !upstreamFailed && ["ERR_STREAM_PREMATURE_CLOSE", "ABORT_ERR", "ECONNRESET"].includes(code || "")) return;
    report(error);
  };
  ctx.res.once("close", () => { disconnected = true; cancel(); stream.destroy(); });
  ctx.req.socket.setNoDelay(true);
  ctx.body = stream;
}
