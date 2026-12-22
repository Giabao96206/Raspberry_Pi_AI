import Router from "@koa/router";
import { archiveEnabled, archiveRequest, archiveStatus } from "./archive";
import { webDisplayIsPrivate } from "../device/web-auth";

export function registerMemoryRoutes(router: Router): void {
  router.use("/api/memory", async (ctx, next) => {
    ctx.set("Cache-Control", "no-store");
    if (!webDisplayIsPrivate()) { ctx.status = 403; ctx.body = {error:"Cần đặt mật khẩu web hoặc dùng localhost để xem ký ức cá nhân."}; return; }
    if (!archiveEnabled()) { ctx.status=503;ctx.body={error:"Kho ký ức USB chưa bật."};return; }
    if (!["GET","HEAD"].includes(ctx.method)) {
      const origin=ctx.get("Origin");
      try {if(origin && new URL(origin).host!==ctx.host){ctx.status=403;return;}}catch{ctx.status=403;return;}
    }
    try {await next();} catch {ctx.status=503;ctx.body={error:"Không đọc/ghi được kho USB. Kiểm tra USB và thử lại; không có dữ liệu được ghi thay vào ổ gốc."};}
  });
  router.get("/api/memory/chat", async ctx => {
    ctx.set("Cache-Control", "no-store");
    ctx.body = await archiveRequest({action:"chat", conversation_id:ctx.query.conversation_id || undefined, before:ctx.query.before || undefined});
  });
  router.get("/api/memory/status",async ctx=>{ctx.set("Cache-Control","no-store");ctx.body={...archiveStatus(),...await archiveRequest({action:"stats"})};});
  router.get("/api/memory/conversations",async ctx=>{ctx.set("Cache-Control","no-store");ctx.body=await archiveRequest({action:"conversations",query:String(ctx.query.q||""),from:ctx.query.from,to:ctx.query.to,offset:Number(ctx.query.offset||0)});});
  router.get("/api/memory/conversations/:id",async ctx=>{ctx.body=await archiveRequest({action:"conversation",id:ctx.params.id,offset:Number(ctx.query.offset||0)});});
  router.get("/api/memory/turns/:id",async ctx=>{ctx.body=await archiveRequest({action:"turn",id:ctx.params.id,offset:Number(ctx.query.offset||0)});});
  router.get("/api/memory/facts",async ctx=>{ctx.set("Cache-Control","no-store");ctx.body=await archiveRequest({action:"facts",offset:Number(ctx.query.offset||0)});});
  router.post("/api/memory/facts/:id",async ctx=>{const body=ctx.request.body as any;if(typeof body?.content!=="string"||body.content.length>4000){ctx.status=400;return;}ctx.body=await archiveRequest({action:"edit_fact",id:ctx.params.id,content:body.content});});
  router.delete("/api/memory/facts/:id",async ctx=>{ctx.body=await archiveRequest({action:"delete_fact",id:ctx.params.id});});
  router.delete("/api/memory/conversations/:id",async ctx=>{ctx.body=await archiveRequest({action:"delete_conversation",id:ctx.params.id});});
  router.post("/api/memory/turns/:id",async ctx=>{const b=ctx.request.body as any;if(typeof b?.user!=="string"||typeof b?.assistant!=="string"){ctx.status=400;return;}ctx.body=await archiveRequest({action:"edit_turn",id:ctx.params.id,user:b.user,assistant:b.assistant});});
}
