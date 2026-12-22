import { LLMTool,ToolReturnTag } from "../type";
import { currentDeviceAction } from "./device-features";
import { activePersonalUserText } from "./local-memory";
import { generateSimulation } from "../cloud-api/simulation-generation";
import { simulationStore } from "../simulations/service";
export function addSimulationTools(tools:LLMTool[]):void {
  tools.push({type:"function",function:{name:"animatedSimulation",description:"Tạo MÔ PHỎNG ĐỘNG tương tác rồi hiển thị trong cửa sổ lớn trên WEB VIRA: thuật toán Backtracking/N-Queens, chuyển động tròn/số pi, nguyên lý toán/vật lý... ChatGPT sinh code Canvas chạy trong worker cách ly. Có chạy/dừng, từng bước, tốc độ, tham số, thu gọn/đóng. create cần instruction mô tả rõ chủ đề và dữ liệu người dùng; không trả code vào lời thoại. list/open để mở lại, close để đóng. Đây là mô phỏng minh họa, không điều khiển/đo phần cứng. Chỉ nói đã gửi đến web khi tool thành công; không khẳng định mô phỏng chính xác nếu chưa xem/chạy. Phân biệt mô phỏng chuyển động với điều khiển robot thật.",parameters:{type:"object",properties:{action:{type:"string",description:"Thao tác",enum:["create","list","open","close"]},instruction:{type:"string",description:"Chủ đề cần mô phỏng, yêu cầu tương tác và tham số; tối đa 3000 ký tự"},id:{type:"string",description:"ID từ list/create để mở lại"}},required:["action"]}},func:async p=>{
    let timer:ReturnType<typeof setInterval>|undefined;
    try{
      if(process.env.SIMULATIONS_ENABLED==="false"||process.env.WHISPLAY_WEB_ENABLED!=="true")throw new Error("Cần bật mô phỏng và web VIRA.");
      const active=currentDeviceAction();if(!activePersonalUserText())throw new Error("Cần yêu cầu trực tiếp của chủ thiết bị.");
      if(p.action==="list")return `${ToolReturnTag.Success}${JSON.stringify(simulationStore.list())}`;
      if(p.action==="close"){simulationStore.close();return `${ToolReturnTag.Success}Đã gửi yêu cầu đóng mô phỏng.`;}
      if(p.action==="open")return `${ToolReturnTag.Success}${JSON.stringify(simulationStore.open(p.id))}`;
      if(p.action!=="create"||typeof p.instruction!=="string"||!p.instruction.trim()||p.instruction.length>3000)throw new Error("Cần mô tả mô phỏng từ 1–3000 ký tự.");
      const abort=new AbortController();timer=setInterval(()=>{if(!active())abort.abort()},150);
      const value=await generateSimulation(p.instruction,abort.signal);
      if(!active()||abort.signal.aborted)throw new Error("Yêu cầu đã bị ngắt; chưa mở mô phỏng.");
      const result=simulationStore.save(value);return `${ToolReturnTag.Success}${JSON.stringify({...simulationStore.open(result.id),status:"generated",notice:"Code đã tạo, cần xem trên web để kiểm tra hành vi. Được lưu tạm trong phiên Bot."})}`;
    }catch(e){return `${ToolReturnTag.Error}${e instanceof Error?e.message:"Không tạo được mô phỏng."}`;}finally{if(timer)clearInterval(timer);}
  }});
}
