import Router from "@koa/router";
import { GmailNotificationSettings, gmailNotificationSettings } from "../cloud-api/gmail-notification-settings";

export function registerGmailNotificationRoutes(router: Router, settings: GmailNotificationSettings = gmailNotificationSettings): void {
  router.get("/api/settings/gmail-notifications", ctx => {
    ctx.set("Cache-Control", "no-store"); ctx.body = settings.snapshot();
  });
  router.post("/api/settings/gmail-notifications", ctx => {
    const origin = ctx.get("Origin");
    if (origin) {
      try { if (new URL(origin).host !== ctx.host) { ctx.status = 403; return; } }
      catch { ctx.status = 403; return; }
    }
    const enabled = (ctx.request.body as any)?.enabled;
    if (typeof enabled !== "boolean") { ctx.status = 400; ctx.body = { error: "enabled phải là true hoặc false" }; return; }
    settings.setEnabled(enabled);
    ctx.body = settings.snapshot();
  });
}
