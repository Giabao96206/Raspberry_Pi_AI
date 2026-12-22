(() => {
  const dialog=document.getElementById('simulationDialog'),frame=document.getElementById('simulationFrame'),restore=document.getElementById('simulationRestore');
  function pause(){frame.contentWindow?.postMessage({type:'simulation-visibility',visible:false},location.origin);}
  function open(data){if(!/^[a-f0-9-]{36}$/.test(data?.id||''))return;const url='/simulation.html?id='+data.id;if(frame.getAttribute('src')!==url)frame.src=url;document.getElementById('simulationPanelTitle').textContent=data.title||'Mô phỏng động';restore.hidden=true;if(!dialog.open)dialog.showModal();}
  document.getElementById('simulationMinimize').addEventListener('click',()=>{pause();dialog.close();restore.hidden=false;});
  restore.addEventListener('click',()=>{restore.hidden=true;dialog.showModal();frame.contentWindow?.postMessage({type:'simulation-visibility',visible:true},location.origin);});
  function close(){pause();dialog.close();frame.removeAttribute('src');restore.hidden=true;}
  document.getElementById('simulationClose').addEventListener('click',close);
  dialog.addEventListener('cancel',e=>{e.preventDefault();close();});
  window.addEventListener('vira-simulation',e=>{if(e.detail?.action==='close')close();else if(e.detail?.action==='open')open(e.detail);});
  const openLibrary=async()=>{
    const button=document.getElementById('simulationLibraryOpen');button.disabled=true;
    try{const r=await fetch('/api/simulations',{cache:'no-store'});if(!r.ok)throw Error();const {simulations}=await r.json();
      if(simulations.length)open(simulations[simulations.length-1]);else{document.getElementById('simulationPanelTitle').textContent='Chưa có mô phỏng · Hãy nhờ VIRA mô phỏng một chủ đề';frame.removeAttribute('src');dialog.showModal();}
    }catch{document.getElementById('simulationPanelTitle').textContent='Chưa mở được mô phỏng. Hãy thử lại.';dialog.showModal();}finally{button.disabled=false;}
  };
  document.getElementById('simulationLibraryOpen').addEventListener('click',openLibrary);
  document.querySelectorAll('[data-simulation-open]').forEach(button=>button.addEventListener('click',openLibrary));
})();
