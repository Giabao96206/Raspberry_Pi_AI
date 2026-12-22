import Router from "@koa/router";
import { handGamesService } from "./hand-games";

/** Registered behind the existing chatbot web authentication. */
export function registerHandGamesRoutes(router: Router): void {
  router.get("/api/hand-games/status", async ctx => { ctx.body = await handGamesService.status(); });
  router.post("/api/hand-games/stop", async ctx => { await handGamesService.stop(); ctx.body = { ok: true }; });
  router.all(/^\/hand-games\/(?:frame\.jpg|camera\.jpg|status|action)?$/, async ctx => {
    if (!handGamesService.isRunning()) { ctx.status = 503; ctx.body = "Hãy nhờ Bot mở một trò chơi trước."; return; }
    const route = ctx.path.slice("/hand-games".length);
    if ((ctx.method === "POST" && route !== "/action") || !["GET", "POST"].includes(ctx.method)) { ctx.status = 405; return; }
    const response = await fetch("http://127.0.0.1:17890" + route, {
      signal: AbortSignal.timeout(2500),
      ...(ctx.method === "POST" ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(ctx.request.body) } : {}),
    });
    ctx.status = response.status;
    ctx.set("Content-Type", response.headers.get("content-type") || "application/octet-stream");
    ctx.set("Cache-Control", "no-store");
    ctx.body = Buffer.from(await response.arrayBuffer());
  });
}
