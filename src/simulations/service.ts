import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
export type Simulation = {id:string;title:string;description:string;code:string;parameters:{key:string;label:string;min:number;max:number;step:number;value:number}[];createdAt:number};
const events = new EventEmitter();
export const onSimulation = (fn:(event:unknown)=>void) => {events.on("change",fn);return ()=>{events.off("change",fn);};};
export class SimulationStore {
  private items = new Map<string,Simulation>();
  save(value:any):Simulation {
    if(typeof value?.title!=="string" || !value.title.trim() || typeof value?.code!=="string" || !value.code.trim() || value.code.length>32000 || !Array.isArray(value.parameters) || value.parameters.length>6) throw new Error("Mô phỏng sinh ra chưa hợp lệ.");
    const keys = new Set<string>();
    const parameters=value.parameters.map((p:any)=>{
      if(!/^[a-zA-Z][a-zA-Z0-9_]{0,24}$/.test(p.key)||keys.has(p.key)||![p.min,p.max,p.step,p.value].every(Number.isFinite)||p.min>=p.max||p.step<=0||p.value<p.min||p.value>p.max||Math.abs(p.min)>10000||Math.abs(p.max)>10000)throw new Error("Tham số mô phỏng không hợp lệ.");
      keys.add(p.key);return {key:p.key,label:String(p.label||p.key).slice(0,80),min:p.min,max:p.max,step:p.step,value:p.value};
    });
    const result:Simulation={id:randomUUID(),title:value.title.slice(0,100),description:String(value.description||"").slice(0,1200),code:value.code,parameters,createdAt:Date.now()};
    this.items.set(result.id,result);while(this.items.size>12)this.items.delete(this.items.keys().next().value!);return result;
  }
  get(id:string):Simulation {const s=this.items.get(id);if(!s||Date.now()-s.createdAt>3600000){this.items.delete(id);throw new Error("Mô phỏng đã hết hạn. Hãy nhờ VIRA tạo lại.");}return s;}
  list(){return [...this.items.values()].filter(s=>Date.now()-s.createdAt<=3600000).map(simulationMeta);}
  open(id:string){const meta=simulationMeta(this.get(id));events.emit("change",{action:"open",...meta});return meta;}
  close(){events.emit("change",{action:"close"});}
}
export const simulationMeta=({id,title,description,parameters}:Simulation)=>({id,title,description,parameters,url:`/simulation.html?id=${id}`});
export const simulationStore=new SimulationStore();
