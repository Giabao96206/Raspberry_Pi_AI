import Router from "@koa/router";
import { TravelError, TravelPlanner, travelPlanner } from "./travel";
import { webDisplayIsPrivate } from "../device/web-auth";

/** Added to the existing authenticated web server; never controls robot motors. */
export function registerTravelRoutes(router: Router, planner: TravelPlanner = travelPlanner): void {
  router.use(async (ctx, next) => {
    if (!ctx.path.startsWith("/api/travel/")) { await next(); return; }
    ctx.set("Cache-Control", "no-store");
    if (process.env.TRAVEL_MAP_ENABLED === "false" || !webDisplayIsPrivate()) { ctx.status = 403; ctx.body = { error: "Cần bật bản đồ và dùng web riêng tư (mật khẩu hoặc localhost)." }; return; }
    if (!["GET", "HEAD"].includes(ctx.method)) {
      const origin = ctx.get("Origin");
      if (!ctx.is("application/json") || ctx.get("Sec-Fetch-Site") === "cross-site" || (origin && origin !== `${ctx.protocol}://${ctx.host}`)) { ctx.status = 403; ctx.body = { error: "Yêu cầu bản đồ khác nguồn bị từ chối." }; return; }
    }
    try { await next(); }
    catch (error) { ctx.status = error instanceof TravelError ? error.status : 503; ctx.body = { error: error instanceof TravelError ? error.message : "Dịch vụ bản đồ tạm thời chưa sẵn sàng." }; }
  });
  router.get("/api/travel/config", ctx => { ctx.body = { tileUrl: process.env.TRAVEL_TILE_URL || "https://tile.openstreetmap.org/{z}/{x}/{y}.png", vehicle: "motor_scooter", litresPer100Km: 2, fuelPriceVnd: 25000 }; });
  router.post("/api/travel/places", async ctx => { ctx.body = { places: await planner.search((ctx.request.body as any)?.query) }; });
  router.post("/api/travel/plan", async ctx => { ctx.body = await planner.plan(ctx.request.body); });
  router.get("/api/travel/plans/:id", ctx => {
    const plan = planner.get(ctx.params.id);
    if (!plan) { ctx.status = 404; ctx.body = { error: "Lộ trình đã hết hạn hoặc Bot đã khởi động lại. Hãy tìm lại tuyến." }; return; }
    ctx.body = plan;
  });
}
