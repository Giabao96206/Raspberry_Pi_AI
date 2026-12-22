const {test,after}=require('node:test');
const assert=require('node:assert/strict');
require('ts-node/register');
const {handGamesService,handGames}=require('../src/device/hand-games');
const {addHandGamesTools}=require('../src/config/hand-games-tools');
const {registerHandGamesRoutes}=require('../src/device/hand-games-routes');
const Koa=require('koa'),Router=require('@koa/router'),bodyParser=require('koa-bodyparser');
const http=require('node:http');
test('Bot lists real games and dispatches selected game without shell parameters',async()=>{
 const tools=[];addHandGamesTools(tools);const tool=tools[0];
 assert.equal(JSON.parse(await tool.func({action:'list'})).games.length,6);
 const start=handGamesService.start,stop=handGamesService.stop,old=process.env.WHISPLAY_WEB_ENABLED;
 let chosen,stopped=false;
 handGamesService.start=async game=>{assert(handGames.some(g=>g.id===game));chosen=game;return {running:true,url:'/hand-games/'};};
 handGamesService.stop=async()=>{stopped=true;};process.env.WHISPLAY_WEB_ENABLED='true';
 try{
 assert.match(await tool.func({action:'start',game:'bricks'}),/hand-games/);assert.equal(chosen,'bricks');
 assert.match(await tool.func({action:'start',game:'shell-command'}),/Error/i);
 await tool.func({action:'stop'});assert(stopped);
 process.env.WHISPLAY_WEB_ENABLED='false';assert.match(await tool.func({action:'start',game:'catch'}),/WHISPLAY_WEB_ENABLED/);
 }finally{handGamesService.start=start;handGamesService.stop=stop;if(old===undefined)delete process.env.WHISPLAY_WEB_ENABLED;else process.env.WHISPLAY_WEB_ENABLED=old;}
});
test('same-origin game routes forward only allowed paths and serialize actions',async()=>{
 const originals={status:handGamesService.status,isRunning:handGamesService.isRunning,stop:handGamesService.stop,fetch:global.fetch};
 let running=true,forwarded=[];
 handGamesService.status=async()=>({running});handGamesService.isRunning=()=>running;
 handGamesService.stop=async()=>{running=false;};
 global.fetch=async(url,options)=>{forwarded.push({url,options});return new Response(url.endsWith('frame.jpg')?Buffer.from([255,216,255]):'<html>game</html>',{headers:{'content-type':url.endsWith('frame.jpg')?'image/jpeg':'text/html'}});};
 const app=new Koa(),router=new Router();app.use(bodyParser());registerHandGamesRoutes(router);app.use(router.routes());
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 const request=(path,body)=>new Promise((resolve,reject)=>{const req=http.request({host:'127.0.0.1',port:server.address().port,path,method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:{}},res=>{let chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>resolve({status:res.statusCode,body:Buffer.concat(chunks)}));});req.on('error',reject);req.end(body?JSON.stringify(body):undefined);});
 try{
 assert.equal((await request('/hand-games/')).status,200);
 assert.equal((await request('/hand-games/frame.jpg')).body[0],255);
 await request('/hand-games/camera.jpg');assert.equal(forwarded.at(-1).url,'http://127.0.0.1:17890/camera.jpg');
 await request('/hand-games/action',{action:'start',value:3});
 assert.equal(forwarded.at(-1).url,'http://127.0.0.1:17890/action');assert.equal(JSON.parse(forwarded.at(-1).options.body).value,3);
 assert.equal((await request('/hand-games/arbitrary')).status,404);
 await request('/api/hand-games/stop',{});assert.equal((await request('/hand-games/')).status,503);
 }finally{global.fetch=originals.fetch;Object.assign(handGamesService,{status:originals.status,isRunning:originals.isRunning,stop:originals.stop});await new Promise(r=>server.close(r));}
});
