import Router from "@koa/router";
import { documentStore, documentLinks } from "./store";
import { documentsConnected, googleDocumentsExporter } from "../cloud-api/google-documents";
import { webDisplayIsPrivate } from "../device/web-auth";

export function registerDocumentRoutes(router: Router): void {
  router.use("/api/documents", async (ctx, next) => {
    ctx.set("Cache-Control", "no-store");
    if (process.env.DOCUMENTS_ENABLED === "false" || !webDisplayIsPrivate()) { ctx.status = 403; return; }
    await next();
  });
  // Match the full prefix too: router.use(path) is not a wildcard on every router version.
  const allowed = () => process.env.DOCUMENTS_ENABLED !== "false" && webDisplayIsPrivate();
  router.get("/api/documents", async ctx => {
    if (!allowed()) { ctx.status = 403; return; }
    ctx.body = { documents: (await documentStore.list()).map(documentLinks), google_connected: await documentsConnected() };
  });
  router.get("/api/documents/:id", async ctx => {
    if (!allowed()) { ctx.status = 403; return; }
    try { ctx.body = { ...documentLinks(await documentStore.meta(ctx.params.id)), spec: await documentStore.spec(ctx.params.id) }; }
    catch { ctx.status = 404; }
  });
  router.get("/api/documents/:id/files/:file", async ctx => {
    if (!allowed()) { ctx.status = 403; return; }
    try {
      const result = await documentStore.artifact(ctx.params.id, ctx.params.file);
      ctx.set("Cache-Control", "no-store"); ctx.set("X-Content-Type-Options", "nosniff");
      ctx.set("Content-Security-Policy", "sandbox; default-src 'none'");
      if (ctx.params.file === "document.docx") ctx.attachment("Vira-document.docx");
      ctx.type = result.mime; ctx.body = result.body;
    } catch { ctx.status = 404; }
  });
  router.post("/api/documents/:id/google", async ctx => {
    if (!allowed()) { ctx.status = 403; return; }
    const origin = ctx.get("Origin"), localOrigin = `${ctx.protocol}://${ctx.host}`;
    if (!ctx.is("application/json") || (origin && origin !== localOrigin) || ctx.get("Sec-Fetch-Site") === "cross-site") { ctx.status = 403; return; }
    try { ctx.body = documentLinks(await googleDocumentsExporter.publish(ctx.params.id, () => true)); }
    catch (error) { ctx.status = 400; ctx.body = { error: error instanceof Error ? error.message : "Chưa xuất được Google Docs." }; }
  });
}
