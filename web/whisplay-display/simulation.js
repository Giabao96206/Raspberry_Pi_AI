(() => {
  const $=id=>document.getElementById(id),frame=$('simulationSandbox');
  let ready=false,playing=true,waiting=false,failed=false,hostVisible=true,time=0,count=0,last=0,raf=0,reset=true,params={};
  const status=(text,error=false)=>{$('simulationStatus').textContent=text;$('simulationStatus').dataset.error=String(error)};
  const send=data=>frame.contentWindow?.postMessage({type:'simulation-control',...data},'*');
  const update=()=>{$('simulationPlay').textContent=playing?'Tạm dừng':'Chạy';$('simulationTime').textContent=time.toLocaleString('vi-VN',{maximumFractionDigits:1})+' giây';};
  function fail(message){failed=true;playing=false;cancelAnimationFrame(raf);send({action:'stop'});status(message,true);for(const id of ['simulationPlay','simulationStep','simulationReset'])$(id).disabled=true;}
  function draw(delta=0){
    if(!ready||waiting||failed)return;
    const r=frame.getBoundingClientRect();time+=delta;count++;
    send({action:'draw',reset,state:{width:Math.max(1,Math.min(1400,Math.round(r.width))),height:Math.max(1,Math.min(900,Math.round(r.height))),time,delta,frame:count,step:Math.floor(time*2+1e-6),params}});
    reset=false;waiting=true;update();
  }
  function tick(now){raf=0;if(!playing||failed||document.hidden)return;
    if(!waiting&&now-last>=50){const dt=last?Math.min(.1,(now-last)/1000):0;last=now;draw(dt*Number($('simulationSpeed').value));}
    raf=requestAnimationFrame(tick);
  }
  function play(value){playing=value;last=0;update();cancelAnimationFrame(raf);if(value&&ready&&!failed)raf=requestAnimationFrame(tick);}
  function restart(){if(failed)return;time=0;count=0;reset=true;if(!waiting)draw();else pendingReset=true;}
  let pendingReset=false;
  const startup=setTimeout(()=>fail('Chưa khởi tạo được mô phỏng. Thử tải lại hoặc nhờ VIRA tạo lại.'),10000);
  window.addEventListener('message',e=>{
    if(e.source===parent&&parent!==window&&e.origin===location.origin&&e.data?.type==='simulation-visibility'){hostVisible=Boolean(e.data.visible);if(!hostVisible)play(false);return;}
    if(e.source!==frame.contentWindow||e.data?.type!=='simulation-runtime')return;
    const m=e.data;
    if(m.error){clearTimeout(startup);fail('Mô phỏng đã dừng: '+m.error);return;}
    if(m.loaded)send({action:'init'});
    if(m.ready){clearTimeout(startup);ready=true;for(const id of ['simulationPlay','simulationStep','simulationReset'])$(id).disabled=false;status('');draw();play(hostVisible&&!document.hidden);}
    if(m.done){waiting=false;if(pendingReset){pendingReset=false;restart();}}
  });
  $('simulationPlay').addEventListener('click',()=>play(!playing));
  $('simulationStep').addEventListener('click',()=>{play(false);if(!waiting)draw(.5);});
  $('simulationReset').addEventListener('click',restart);
  $('simulationSpeed').addEventListener('input',()=>{$('simulationSpeedValue').textContent=$('simulationSpeed').value+'×';});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)play(false)});
  window.addEventListener('pagehide',()=>{clearTimeout(startup);cancelAnimationFrame(raf);send({action:'stop'});});
  new ResizeObserver(()=>{if(ready&&!playing&&!waiting)draw();}).observe(frame);
  (async()=>{try{
    const id=new URLSearchParams(location.search).get('id');if(!/^[a-f0-9-]{36}$/.test(id||''))throw Error('Thiếu mô phỏng. Hãy nhờ VIRA tạo một mô phỏng trong chat.');
    const r=await fetch('/api/simulations/'+id,{cache:'no-store'});if(!r.ok)throw Error('Mô phỏng không còn trong phiên. Hãy nhờ VIRA tạo lại.');const data=await r.json();
    $('simulationTitle').textContent=data.title;$('simulationDescription').textContent=data.description;
    for(const p of data.parameters){params[p.key]=p.value;const label=document.createElement('label');label.className='parameter';const row=document.createElement('span'),name=document.createElement('span'),value=document.createElement('output'),input=document.createElement('input');name.textContent=p.label;value.textContent=p.value;row.append(name,value);input.type='range';input.min=p.min;input.max=p.max;input.step=p.step;input.value=p.value;input.setAttribute('aria-label',p.label);input.addEventListener('input',()=>{params[p.key]=Number(input.value);value.textContent=input.value;restart();});label.append(row,input);$('simulationParameters').append(label);}
    frame.src='/api/simulations/'+id+'/run';
  }catch(e){clearTimeout(startup);fail(e.message);}})();
})();
