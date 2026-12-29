import { latestMjpeg } from "./latest-mjpeg";
import { setHttpStream } from "./http-stream";
import Router from "@koa/router";
import { handGamesService } from "./hand-games";

/** Registered behind the existing chatbot web authentication. */
export function registerHandGamesRoutes(router: Router): void {
  router.get("/api/hand-games/status", async ctx => { ctx.body = await handGamesService.status(); });
  router.post("/api/hand-games/stop", async ctx => { await handGamesService.stop(); ctx.body = { ok: true }; });
  router.all(/^\/hand-games\/(?:frame\.jpg|camera\.jpg|frame\.mjpg|camera\.mjpg|status|action)?$/, async ctx => {
    if (!handGamesService.isRunning()) { ctx.status = 503; ctx.body = "Hãy nhờ Bot mở một trò chơi trước."; return; }
    const route = ctx.path.slice("/hand-games".length);
    if ((ctx.method === "POST" && route !== "/action") || !["GET", "POST"].includes(ctx.method)) { ctx.status = 405; return; }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2500);
    const onClose = () => controller.abort();
    ctx.res.once("close", onClose);
    let response: Response;
    try {
      response = await fetch("http://127.0.0.1:17890" + route, {
        signal: controller.signal,
        ...(ctx.method === "POST" ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(ctx.request.body) } : {}),
      });
    } catch (error) {
      ctx.res.removeListener("close", onClose);
      controller.abort();
      throw error;
    } finally { clearTimeout(timeout); }
    ctx.status = response.status;
    ctx.set("Content-Type", response.headers.get("content-type") || "application/octet-stream");
    ctx.set("Cache-Control", "no-store");
    if (route.endsWith(".mjpg") && response.ok && response.body) {
      ctx.set("X-Accel-Buffering", "no");
      const stream = latestMjpeg(response.body);
      stream.once("close", () => { controller.abort(); ctx.res.removeListener("close", onClose); });
      setHttpStream(ctx, stream, () => controller.abort());
    } else {
      // Keep the finite-response timeout through body consumption as well.
      const bodyTimeout = setTimeout(() => controller.abort(), 2500);
      try { ctx.body = Buffer.from(await response.arrayBuffer()); }
      finally { clearTimeout(bodyTimeout); ctx.res.removeListener("close", onClose); }
    }
  });
}
