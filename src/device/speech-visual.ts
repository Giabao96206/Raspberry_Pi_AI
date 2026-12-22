import fs from "fs";
import { execFile } from "child_process";
import type { TTSResult } from "../type";

type VisualEvent = Record<string, unknown>;
const listeners = new Set<(event: VisualEvent) => void>();
let turn: {id:number;question:string;answer:string} | undefined;
let counter = 0, playback = 0;
let current: VisualEvent | undefined;
let textTimer: ReturnType<typeof setTimeout> | undefined;
const emit = (event: VisualEvent) => { for (const fn of listeners) { try { fn(event); } catch {} } };
export const onSpeechVisual = (fn: (event: VisualEvent) => void) => {listeners.add(fn);return () => {listeners.delete(fn);};};
export function speechVisualSnapshot(): VisualEvent {
  return {type:"speech_visual",phase:"snapshot",turn:turn || null,playback:current ? {...current,elapsedMs:Date.now()-Number(current.startedAt)} : null};
}
export function beginSpeechTurn(question:string): number {
  endSpeechTurn();turn={id:++counter,question,answer:""};emit({type:"speech_visual",phase:"turn",turn});return turn.id;
}
export function updateSpeechTurn(id:number, answer:string):void {
  if(turn?.id!==id)return;turn.answer=answer;
  if(!textTimer)textTimer=setTimeout(()=>{textTimer=undefined;if(turn?.id===id)emit({type:"speech_visual",phase:"turn",turn});},80);
}
export function endSpeechTurn(id?:number):void {
  if(id!==undefined&&turn?.id!==id)return;
  clearTimeout(textTimer);textTimer=undefined;turn=undefined;emit({type:"speech_visual",phase:"clear"});
}

/** RMS windows from PCM16 mono; values encode sound energy, never guessed phonemes. */
export function pcmEnvelope(pcm:Buffer,rate:number):number[] {
  const size=Math.max(1,Math.round(rate*.02)), levels:number[]=[];
  for(let start=0;start+1<pcm.length&&levels.length<15000;start+=size*2){
    let sum=0,n=0;for(let i=start;i+1<Math.min(pcm.length,start+size*2);i+=2){const v=pcm.readInt16LE(i)/32768;sum+=v*v;n++;}
    levels.push(Math.sqrt(sum/Math.max(1,n)));
  }
  const peak=Math.max(.03,...levels);
  return levels.map(v=>v<.008?0:Math.min(1,Math.sqrt(v/peak)));
}
export function wavEnvelope(data:Buffer):number[] | undefined {
  if(data.toString('ascii',0,4)!=='RIFF'||data.toString('ascii',8,12)!=='WAVE')return;
  let format=0,channels=0,rate=0,bits=0,pcm:Buffer|undefined;
  for(let p=12;p+8<=data.length;){const key=data.toString('ascii',p,p+4),size=data.readUInt32LE(p+4),start=p+8,len=Math.min(size,data.length-start);
    if(key==='fmt '&&len>=16){format=data.readUInt16LE(start);channels=data.readUInt16LE(start+2);rate=data.readUInt32LE(start+4);bits=data.readUInt16LE(start+14);if(format===65534&&len>=40)format=data.readUInt16LE(start+24);}
    if(key==='data')pcm=data.subarray(start,start+len);p=start+len+(len%2);
  }
  if(!pcm||![1,3].includes(format)||!channels||channels>16||rate<8000||rate>192000||![16,24,32].includes(bits)||format===3&&bits!==32)return;
  const stride=bits/8,frames=Math.min(Math.floor(pcm.length/stride/channels),rate*300),mono=Buffer.alloc(frames*2);
  for(let i=0;i<frames;i++){
    let v=0;for(let c=0;c<channels;c++){const p=(i*channels+c)*stride;v+=format===3?pcm.readFloatLE(p):bits===16?pcm.readInt16LE(p)/32768:bits===24?pcm.readIntLE(p,3)/8388608:pcm.readInt32LE(p)/2147483648;}
    v=Number.isFinite(v)?Math.max(-1,Math.min(1,v/channels)):0;mono.writeInt16LE(Math.round(v*32767),i*2);
  }
  return pcmEnvelope(mono,rate);
}
async function envelope(params:TTSResult):Promise<number[]> {
  let bytes=params.buffer;
  if(!bytes&&params.base64&&params.base64.length<24*1024*1024)bytes=Buffer.from(params.base64,'base64');
  if(!bytes&&params.filePath){if((await fs.promises.stat(params.filePath)).size>16*1024*1024)return [];bytes=await fs.promises.readFile(params.filePath);}
  if(!bytes||bytes.length>16*1024*1024)return [];
  const wav=wavEnvelope(bytes);if(wav)return wav;
  // Established local decoder handles MP3/other providers, with bounded output.
  return new Promise(resolve=>{const child=execFile('sox',['-t','mp3','-','-r','16000','-c','1','-b','16','-e','signed-integer','-t','raw','-'],{encoding:'buffer',timeout:5000,maxBuffer:10*1024*1024},(err,out)=>resolve(err?[]:pcmEnvelope(out,16000)));child.stdin?.on('error',()=>{});child.stdin?.end(bytes);});
}
export async function playWithSpeechVisual(params:TTSResult, play:()=>Promise<void>, browser:boolean):Promise<void>{
  const id=++playback;
  let levels:number[]=[];try{levels=await envelope(params);}catch{}
  if(id!==playback)return;
  current={id,levels,stepMs:20,durationMs:params.duration,browser,startedAt:Date.now()};
  emit({type:"speech_visual",phase:"start",...current,turn:turn||null});
  try{await play();}finally{if(id===playback){current=undefined;emit({type:"speech_visual",phase:"end",id});}}
}
export function stopSpeechVisual():void {playback++;current=undefined;emit({type:"speech_visual",phase:"stop"});endSpeechTurn();}
