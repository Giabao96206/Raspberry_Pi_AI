process.env.MEMORY_ARCHIVE_DIR = '';
process.env.WHISPLAY_WEB_ENABLED = 'true';
process.env.WHISPLAY_WEB_PASSWORD = 'travel-test-only';
const {test}=require('node:test'), assert=require('node:assert/strict');
const Koa=require('koa'),Router=require('@koa/router'),bodyParser=require('koa-bodyparser');
const {once}=require('node:events');
const {TravelPlanner,decodeShape,onTravelMap}=require('../dist/maps/travel');
const {registerTravelRoutes}=require('../dist/maps/routes');
const {createWebAuth}=require('../dist/device/web-auth');
const shape='_p~iF~ps|U_ulLnnqC_mqNvxq`@';
const from={lat:16,lon:108,label:'A'},to={lat:16.1,lon:108.1,label:'B'};
function trip(km,tail='',flags={}){return {summary:{length:km,time:km*120,has_highway:false,has_toll:false,has_ferry:false,...flags},legs:[{shape:shape+tail,maneuvers:[{street_names:['Đường thử']}]}]};}
const json=value=>new Response(JSON.stringify(value),{headers:{'content-type':'application/json'}});
test('Polyline6 coordinates, malformed shapes, invalid input and same-point rejection',async()=>{
 assert.deepEqual(decodeShape(shape),[[-12.02,3.85],[-12.095,4.07],[-12.6453,4.3252]]);
 for(const bad of ['', 'x', '\x00','~~~~~~~~~~~~'])assert.throws(()=>decodeShape(bad));
 const p=new TravelPlanner(async()=>{throw Error('Unexpected external call')},0);
 for(const q of ['',null,'a','a'.repeat(201),'91, 108'])await assert.rejects(p.search(q));
 await assert.rejects(p.plan({from,to:from}));
 await assert.rejects(p.plan({from,to,litresPer100Km:0}));
 await assert.rejects(p.plan({from:{lat:'',lon:108},to}));
 assert.equal((await p.search('16.01, 108.02'))[0].lat,16.01);
});
test('Photon ambiguity retained; identical concurrent searches coalesced and cached',async()=>{
 let calls=0;const p=new TravelPlanner(async u=>{calls++;assert.match(u.href,/photon/);assert.equal(u.searchParams.get('q'),'Đà Nẵng');return json({features:[1,2].map(n=>({geometry:{type:'Point',coordinates:[108+n/100,16]},properties:{name:'Cầu '+n,city:'Đà Nẵng'}}))});},0);
 const [a,b]=await Promise.all([p.search('Đà Nẵng'),p.search('Đà Nẵng')]);assert.equal(calls,1);assert.deepEqual(a,b);assert.equal(a.length,2);await p.search('Đà Nẵng');assert.equal(calls,1);
});
test('Motor scooter request excludes highways, ranks fuel candidates, preserves unknown toll and geometry',async()=>{
 const requests=[];const p=new TravelPlanner(async(u,opt)=>{const b=JSON.parse(opt.body);requests.push(b);return json(b.costing_options.motor_scooter.shortest?{trip:trip(9,'????',{has_toll:undefined})}:{trip:trip(12),alternates:[{trip:trip(10,'??')},{trip:trip(1,'??????',{has_highway:true})}]});},0);
 const result=await p.plan({from,to,litresPer100Km:2,fuelPriceVnd:25000});
 assert.equal(requests.length,2);for(const b of requests){assert.equal(b.costing,'motor_scooter');assert.equal(b.costing_options.motor_scooter.exclude_highways,true);assert.equal(b.costing_options.motor_scooter.use_tolls,0);}
 assert.deepEqual(result.routes.map(r=>r.km),[9,10,12]);assert.equal(result.routes[0].fuelCostVnd,4500);assert.equal(result.routes[0].fuelLitres,.18);assert.equal(result.routes[0].hasToll,null);assert(result.routes[0].coordinates.length>=3);assert.equal(p.get(result.id).id,result.id);assert.equal(p.get('not-a-plan'),undefined);assert(result.notes.some(n=>n.includes('chưa phải tổng')));
});
test('No auto/car fallback, failed shortest request reports partial comparison, challenge responses rejected',async()=>{
 const p=new TravelPlanner(async(u,opt)=>{const b=JSON.parse(opt.body);return b.costing_options.motor_scooter.shortest?new Response('unavailable',{status:503}):json({trip:trip(12)});},0);
 const result=await p.plan({from,to});assert.equal(result.routes.length,1);assert(result.notes.some(n=>n.includes('Chưa lấy được')));
 const bad=new TravelPlanner(async()=>json({trip:trip(12,'',{has_highway:true})}),0);await assert.rejects(bad.plan({from,to}),/không có cao tốc/);
 const challenge=new TravelPlanner(async()=>new Response('<html>challenge</html>',{headers:{'content-type':'text/html'}}),0);await assert.rejects(challenge.search('Đà Nẵng'),/JSON/);
});
test('HTTP routes share authentication, reject foreign origins/non-json and never expose plans publicly',async()=>{
 let calls=0;const planner=new TravelPlanner(async()=>{calls++;return json({features:[]})},0);
 const app=new Koa(),router=new Router();app.use(createWebAuth('travel-test-only').middleware);app.use(bodyParser());registerTravelRoutes(router,planner);app.use(router.routes());
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');const base=`http://127.0.0.1:${server.address().port}`;
 const headers={Authorization:'Basic '+Buffer.from('whisplay:travel-test-only').toString('base64'),'Content-Type':'application/json'};
 try{
  assert.equal((await fetch(base+'/api/travel/config')).status,401);
  const config=await fetch(base+'/api/travel/config',{headers});assert.equal(config.status,200);assert.equal(config.headers.get('cache-control'),'no-store');assert.equal((await config.json()).vehicle,'motor_scooter');
  const post=(body,extra={})=>fetch(base+'/api/travel/places',{method:'POST',headers:{...headers,...extra},body:JSON.stringify(body)});
  assert.equal((await post({query:'Đà Nẵng'},{Origin:'https://foreign.test'})).status,403);assert.equal((await post({query:'Đà Nẵng'},{'Content-Type':'text/plain'})).status,403);assert.equal(calls,0);
  assert.equal((await post({query:'Đà Nẵng'},{Origin:base})).status,200);assert.equal(calls,1);
  assert.equal((await fetch(base+'/api/travel/plans/unknown',{headers})).status,404);
  assert.equal((await fetch(base+'/api/travel/plan',{method:'POST',headers,body:'{}'})).status,400);
  process.env.WHISPLAY_WEB_PASSWORD='';process.env.WHISPLAY_WEB_HOST='0.0.0.0';assert.equal((await fetch(base+'/api/travel/config',{headers})).status,403);
 }finally{process.env.WHISPLAY_WEB_PASSWORD='travel-test-only';delete process.env.WHISPLAY_WEB_HOST;server.closeAllConnections();await new Promise(r=>server.close(r));}
});
test('Bot tool opens local map and asks selection for ambiguous names without calculating a guessed route',async()=>{
 const travel=require('../dist/maps/travel'), {addTravelTools}=require('../dist/config/travel-tools');
 const tools=[];addTravelTools(tools);const tool=tools[0];const events=[];const off=onTravelMap(url=>events.push(url));
 const original=travel.travelPlanner.search,originalPlan=travel.travelPlanner.plan;let plans=0;
 travel.travelPlanner.search=async()=>[from,to];travel.travelPlanner.plan=async()=>{plans++;throw Error('Must not plan ambiguity');};
 try{
  const result=JSON.parse(await tool.func({action:'plan',from:'Cầu, Đà Nẵng',to:'Trường, Đà Nẵng'}));assert.equal(result.needs_selection,true);assert.equal(plans,0);assert.match(events[0],/^\/trip-map.html\?from=/);
  assert.match(await tool.func({action:'open'}),/success/);assert.equal(events[1],'/trip-map.html');
  process.env.TRAVEL_MAP_ENABLED='false';assert.match(await tool.func({action:'open'}),/error/);assert.equal(events.length,2);
 }finally{off();travel.travelPlanner.search=original;travel.travelPlanner.plan=originalPlan;delete process.env.TRAVEL_MAP_ENABLED;}
});
