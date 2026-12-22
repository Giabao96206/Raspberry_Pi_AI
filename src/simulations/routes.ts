import Router from "@koa/router";
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { webDisplayIsPrivate } from "../device/web-auth";
import { simulationStore, SimulationStore, simulationMeta } from "./service";
export function registerSimulationRoutes(router:Router,store:SimulationStore=simulationStore):void{
  router.use(async(ctx,next)=>{if(!ctx.path.startsWith("/api/simulations")){await next();return;}
    ctx.set("Cache-Control","no-store");ctx.set("X-Content-Type-Options","nosniff");
    if(!webDisplayIsPrivate()||process.env.SIMULATIONS_ENABLED==="false"){ctx.status=403;return;}
    try{await next()}catch{ctx.status=404;ctx.body={error:"Mô phỏng không còn trong phiên. Hãy nhờ VIRA tạo lại."};}
  });
  router.get('/api/simulations',ctx=>{ctx.body={simulations:store.list()}});
  router.get('/api/simulations/:id',ctx=>{ctx.body=simulationMeta(store.get(ctx.params.id))});
  router.get('/api/simulations/:id/run',ctx=>{
    const sim=store.get(ctx.params.id),nonce=randomBytes(18).toString('base64');
    const runtime=fs.readFileSync(path.resolve(__dirname,'../../web/whisplay-display/simulation-runtime.js'),'utf8');
    const code=JSON.stringify(sim.code).replace(/</g,'\\u003c');
    ctx.set('Content-Security-Policy',`sandbox allow-scripts; default-src 'none'; frame-ancestors 'self'; script-src 'nonce-${nonce}' 'unsafe-eval'; style-src 'unsafe-inline'; worker-src blob:; connect-src 'none'; img-src 'none'; media-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`);
    ctx.type='html';ctx.body=`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#222}canvas{display:block;width:100%;height:100%}</style></head><body><canvas id="canvas"></canvas><script nonce="${nonce}">const simulationSource=${code};\n${runtime}</script></body></html>`;
  });
}
