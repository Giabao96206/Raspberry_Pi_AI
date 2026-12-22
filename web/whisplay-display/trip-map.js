(() => {
  const $ = id => document.getElementById(id);
  const number = new Intl.NumberFormat('vi-VN', {maximumFractionDigits:1}), money = new Intl.NumberFormat('vi-VN', {style:'currency',currency:'VND',maximumFractionDigits:0});
  const points = {from:null,to:null}, markers = {}, fees = new Map();
  let map, routeLayers = [], plan = null, selectedRoute = 0, pick = 'from', busy = false, revision = 0;
  const searches = {from:0,to:0};
  function status(text, error = false) { $('tripStatus').textContent = text; $('tripStatus').dataset.error = String(error); }
  function updateButton() { $('planButton').disabled = busy || !map || !points.from || !points.to; $('planButton').textContent = busy ? 'Đang tìm đường xe máy…' : 'So sánh tuyến đường ↗'; }
  async function api(path, body) {
    const response = await fetch('/api/travel/' + path, {cache:'no-store',signal:AbortSignal.timeout(55000),...(body ? {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : {})});
    const data = await response.json(); if (!response.ok) throw new Error(data.error || `Lỗi dịch vụ (${response.status})`); return data;
  }
  function resetRoutes() {
    revision++; plan = null; fees.clear(); $('routeResults').hidden = true;
    for (const line of routeLayers) line.remove(); routeLayers = [];
  }
  function setPick(value) { pick = value; $('pickFrom').setAttribute('aria-pressed',String(value==='from')); $('pickTo').setAttribute('aria-pressed',String(value==='to')); }
  function mark(side, point) {
    if (markers[side]) markers[side].remove();
    markers[side] = L.marker([point.lat,point.lon], {icon:L.divIcon({className:`place-pin ${side==='to'?'pin-b':''}`,html:side==='from'?'A':'B',iconSize:[34,34],iconAnchor:[17,17]})}).addTo(map);
    // Provider labels are plain text, never HTML.
    const label = document.createElement('span'); label.textContent = point.label; markers[side].bindPopup(label);
  }
  function choose(side, point, center = true) {
    resetRoutes(); searches[side]++; points[side] = point; $(side+'Input').value = point.label;
    $(side+'Selected').textContent = `Đã chọn: ${point.lat.toFixed(5)}, ${point.lon.toFixed(5)}`;
    $(side+'Places').replaceChildren(); mark(side,point);
    if (center) map.setView([point.lat,point.lon],14);
    setPick(side==='from'?'to':'from'); updateButton(); status(points.from&&points.to?'Đã chọn A và B. Nhấn “So sánh tuyến đường”.':'Đã chọn '+(side==='from'?'A. Chọn tiếp điểm B.':'B. Chọn tiếp điểm A.'));
  }
  async function search(side) {
    const input = $(side+'Input'), query = input.value.trim(), token = ++searches[side];
    if (query.length<2) { status('Nhập tên địa điểm kèm thành phố, hoặc vĩ độ, kinh độ.',true); return; }
    const button = document.querySelector(`[data-search="${side}"]`); button.disabled = true;
    status('Đang tìm địa điểm…');
    try {
      const {places} = await api('places',{query});
      if (token !== searches[side]) return;
      const choices = $(side+'Places'); choices.replaceChildren();
      if (!places.length) { status('Chưa tìm thấy. Thử tên đầy đủ + thành phố hoặc chọn trực tiếp trên bản đồ.',true); return; }
      if (places.length===1) { choose(side,places[0]); return; }
      for (const p of places) { const b = document.createElement('button'); b.type='button'; b.textContent=p.label; b.addEventListener('click',()=>choose(side,p)); choices.append(b); }
      status(`Có ${places.length} địa điểm. Chọn đúng điểm ${side==='from'?'A':'B'} trong danh sách.`);
    } catch (e) { if(token===searches[side]) status(e.message || 'Chưa tìm được địa điểm.',true); }
    finally { button.disabled = false; }
  }
  function assumptions() {
    return {litresPer100Km:Number($('consumption').value),fuelPriceVnd:Number($('fuelPrice').value)};
  }
  function estimate(route, index) {
    const a = assumptions(), fuel = Math.round(route.km*a.litresPer100Km/100*a.fuelPriceVnd);
    return {fuel,total:fuel+(fees.get(index)??0)};
  }
  function select(index, fit = true) {
    selectedRoute=index;
    routeLayers.forEach((line,i)=>line.setStyle({color:i===index?'#087d69':'#697f89',weight:i===index?7:5,opacity:i===index?1:.5}));
    const line = routeLayers[index];
    if(line){ line.bringToFront(); if(fit) map.fitBounds(line.getBounds(),{padding:[45,65],maxZoom:16}); }
    document.querySelectorAll('.route-card').forEach(c=>c.classList.toggle('active',Number(c.dataset.index)===index));
    document.querySelectorAll('.route-select').forEach(c=>c.setAttribute('aria-pressed',String(Number(c.closest('.route-card').dataset.index)===index)));
  }
  function renderCards() {
    if(!plan) return;
    const cards = $('routeCards'); cards.replaceChildren();
    const sorted = plan.routes.map((route,index)=>({route,index,...estimate(route,index)})).sort((a,b)=>a.total-b.total||a.route.seconds-b.route.seconds);
    sorted.forEach(({route:r,index,fuel,total},rank)=>{
      const card=document.createElement('article');card.className='route-card';card.dataset.index=index;
      const button=document.createElement('button');button.type='button';button.className='route-select';button.setAttribute('aria-label',`Chọn tuyến ${index+1}`);
      const top=document.createElement('span');top.className='route-top';const title=document.createElement('strong');title.textContent=`Tuyến ${index+1}`;top.append(title);
      const badge=document.createElement('small');badge.textContent=sorted.length===1?'Chỉ có 1 tuyến':rank===0?'Ước tính thấp nhất':'Phương án khác';top.append(badge);button.append(top);
      const price=document.createElement('span');price.className='route-price';price.textContent='≈ '+money.format(total)+' ';const desc=document.createElement('small');desc.textContent=fees.has(index)?'xăng + phí đã nhập':'tiền xăng';price.append(desc);button.append(price);
      const metrics=document.createElement('span');metrics.className='route-metrics';const distance=document.createElement('span');distance.textContent=number.format(r.km)+' km';const time=document.createElement('span');const mins=Math.max(1,Math.round(r.seconds/60));time.textContent=mins>=60?`${Math.floor(mins/60)} giờ ${mins%60} phút`:`${mins} phút`;metrics.append(distance,time);button.append(metrics);
      const roads=document.createElement('p');roads.className='route-roads';roads.textContent=r.roads.length?r.roads.slice(0,4).join(' → '):'Chọn tuyến để xem đường trên bản đồ';button.append(roads);button.addEventListener('click',()=>select(index));card.append(button);
      const flags=document.createElement('p');flags.className='route-flags';flags.textContent=[r.hasToll===true?'Có đường thu phí · chưa có giá':r.hasToll===null?'Chưa rõ đường thu phí':'Không thấy đoạn thu phí trong dữ liệu',r.hasFerry===true?'Có phà · chưa có giá':r.hasFerry===null?'Chưa rõ phà':null].filter(Boolean).join(' · ');card.append(flags);
      const label=document.createElement('label');label.className='extra-fee';label.textContent='Phí khác đã biết (đ)';const fee=document.createElement('input');fee.type='number';fee.min='0';fee.max='10000000';fee.step='100';fee.placeholder='Chưa biết';fee.setAttribute('aria-label',`Phí khác tuyến ${index+1}`);fee.value=fees.has(index)?String(fees.get(index)):'';fee.addEventListener('change',()=>{if(!fee.validity.valid){fee.reportValidity();return;}if(fee.value==='')fees.delete(index);else fees.set(index,Number(fee.value));renderCards();});label.append(fee);card.append(label);cards.append(card);
    });
    $('routeCount').textContent=plan.routes.length+' tuyến'; select(selectedRoute,false);
  }
  function showPlan(value) {
    resetRoutes(); plan=value;
    points.from=plan.from;points.to=plan.to;
    for(const side of ['from','to']) {$(side+'Input').value=points[side].label;$(side+'Places').replaceChildren();$(side+'Selected').textContent=`Đã chọn: ${points[side].lat.toFixed(5)}, ${points[side].lon.toFixed(5)}`;mark(side,points[side]);}
    $('consumption').value=plan.litresPer100Km;$('fuelPrice').value=plan.fuelPriceVnd;
    routeLayers=plan.routes.map((r,index)=>L.polyline(r.coordinates.map(p=>[p[1],p[0]]),{color:'#697f89',weight:5}).addTo(map).on('click',()=>{select(index,false);}));
    selectedRoute=0;$('tripNotes').replaceChildren();for(const note of plan.notes){const p=document.createElement('p');p.textContent=note;$('tripNotes').append(p);}
    $('routeResults').hidden=false;renderCards();select(0);updateButton();
    status(plan.routes.length>1?'Chọn một tuyến để xem trên bản đồ. Phí chưa nhập không được coi là đã xác nhận bằng 0.':'Chỉ tìm được 1 tuyến để tham khảo; chưa đủ để so sánh nhiều lựa chọn.');
  }
  async function submit(e) {
    e.preventDefault(); if(busy||!points.from||!points.to||!$('tripForm').reportValidity())return;
    busy=true;updateButton();status('Đang tìm các tuyến xe máy, ưu tiên ít phí và loại cao tốc…');const token=++revision;
    try {const p=await api('plan',{from:points.from,to:points.to,...assumptions()});if(token===revision)showPlan(p);}
    catch(e){if(token===revision)status(e.message||'Chưa tìm được tuyến.',true);}
    finally{busy=false;updateButton();}
  }
  document.querySelectorAll('[data-search]').forEach(b=>b.addEventListener('click',()=>search(b.dataset.search)));
  for(const side of ['from','to']) {
    $(side+'Input').addEventListener('input',()=>{searches[side]++;points[side]=null;$(side+'Selected').textContent='';$(side+'Places').replaceChildren();if(markers[side]){markers[side].remove();delete markers[side];}resetRoutes();updateButton();});
    $(side+'Input').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();search(side);}});
  }
  for(const id of ['consumption','fuelPrice']) $(id).addEventListener('input',()=>{if($(id).validity.valid&&$('consumption').value&&$('fuelPrice').value)renderCards();});
  $('pickFrom').addEventListener('click',()=>setPick('from'));$('pickTo').addEventListener('click',()=>setPick('to'));$('tripForm').addEventListener('submit',submit);
  (async()=>{
    try {
      const config=await api('config');
      map=L.map('tripMap',{zoomControl:true}).setView([16.047,108.22],12);
      const tiles=L.tileLayer(config.tileUrl,{maxZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>'}).addTo(map);
      tiles.on('tileerror',()=>{$('mapNotice').hidden=false;});
      map.on('click',e=>choose(pick,{lat:e.latlng.lat,lon:e.latlng.lng,label:`${e.latlng.lat.toFixed(6)}, ${e.latlng.lng.toFixed(6)}`},false));
      new ResizeObserver(()=>map.invalidateSize()).observe($('tripMap'));
      const query=new URLSearchParams(location.search);
      if(query.has('id')) showPlan(await api('plans/'+encodeURIComponent(query.get('id'))));
      else for(const side of ['from','to']) if(query.has(side))$(side+'Input').value=query.get(side).slice(0,200);
      updateButton();
    }catch(e){status(e.message||'Chưa khởi tạo được bản đồ.',true);}
  })();
})();
