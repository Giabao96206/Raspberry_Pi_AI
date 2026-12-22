// Trusted bootstrap inside an opaque sandbox. Generated code runs only in its worker.
(() => {
  let worker,watchdog,sequence=0,initialized=false;
  const send=data=>parent.postMessage({type:'simulation-runtime',...data},'*');
  const fail=message=>{clearTimeout(watchdog);worker?.terminate();worker=null;send({error:String(message).slice(0,250)});};
  const workerMain=function(){
    const reply=self.postMessage.bind(self);self.postMessage=undefined;
    self.Worker=self.SharedWorker=self.fetch=self.XMLHttpRequest=self.WebSocket=self.importScripts=undefined;
    let ctx,draw,memory={};
    self.onmessage=e=>{try{const m=e.data;
      if(m.type==='init'){ctx=m.canvas.getContext('2d');draw=new Function('ctx','state',m.source);reply({ready:true});return;}
      if(m.type==='draw'){if(m.reset)memory={};const s=m.state;ctx.canvas.width=s.width;ctx.canvas.height=s.height;ctx.fillStyle='#222';ctx.fillRect(0,0,s.width,s.height);draw(ctx,{...s,memory});reply({done:m.id});}
    }catch(error){reply({error:error.message||'Lỗi trong mô phỏng'});}};
  };
  window.addEventListener('message',e=>{
    if(e.source!==parent||!e.data||e.data.type!=='simulation-control')return;
    const m=e.data;
    if(m.action==='init'){
      try{if(worker)return;if(!HTMLCanvasElement.prototype.transferControlToOffscreen)throw Error('Trình duyệt chưa hỗ trợ OffscreenCanvas. Hãy dùng Chrome/Edge mới.');
        worker=new Worker(URL.createObjectURL(new Blob(['('+workerMain.toString()+')()'],{type:'application/javascript'})));
        const canvas=document.getElementById('canvas').transferControlToOffscreen();
        worker.onmessage=ev=>{if(ev.data.error){fail(ev.data.error);return;}if(ev.data.ready&&!initialized){initialized=true;clearTimeout(watchdog);send({ready:true});}else if(initialized&&ev.data.done===sequence){clearTimeout(watchdog);send({done:sequence});}};
        worker.onerror=()=>fail('Mã mô phỏng không chạy được. Hãy nhờ VIRA tạo lại.');
        watchdog=setTimeout(()=>fail('Khởi tạo mô phỏng quá lâu.'),2500);
        worker.postMessage({type:'init',source:simulationSource,canvas},[canvas]);
      }catch(error){fail(error.message);}
    }else if(m.action==='draw'&&worker){
      watchdog=setTimeout(()=>fail('Mô phỏng tính quá lâu nên đã dừng. Hãy giảm tham số hoặc tạo lại.'),1500);
      worker.postMessage({type:'draw',id:++sequence,state:m.state,reset:m.reset});
    }else if(m.action==='stop'){worker?.terminate();worker=null;clearTimeout(watchdog);}
  });
  window.addEventListener('pagehide',()=>{worker?.terminate();clearTimeout(watchdog)});
  send({loaded:true});
})();
