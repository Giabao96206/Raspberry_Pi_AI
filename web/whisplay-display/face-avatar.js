const stage = document.getElementById('faceStage');
const toggle = document.getElementById('displayModeToggle');
const label = document.getElementById('displayModeLabel');
const caption = document.getElementById('faceState');
const talk = document.getElementById('faceTalk');
const unread = toggle.querySelector('.face-unread');
const transcript = document.getElementById('faceTranscript');
const question = document.getElementById('faceQuestion'), answer = document.getElementById('faceAnswer');
let speech = null, activeTurn = null, mouthEnergy = 0;
function turnText(turn) {
  activeTurn = turn || null;
  const scroller=transcript.querySelector('.face-transcript-scroll');
  const follow=scroller.scrollHeight-scroller.scrollTop-scroller.clientHeight<40;
  const q=turn?.question||'', a=turn?.answer||'VIRA đang xử lý…';
  if(question.textContent!==q)question.textContent=q;
  if(answer.textContent!==a)answer.textContent=a;
  if(follow)scroller.scrollTop=scroller.scrollHeight;
  transcript.hidden = !turn;
}
function speechEvent(event = {}) {
  if(event.phase === 'snapshot') {
    turnText(event.turn);speech=event.playback ? {...event.playback,clock:performance.now()-(event.playback.elapsedMs||0)} : null;
  } else if(event.phase === 'turn') turnText(event.turn);
  else if(event.phase === 'start') {speech={...event,clock:performance.now()-(Math.abs(Date.now()-event.startedAt)<1500?Math.max(0,Date.now()-event.startedAt):0)};if(event.turn)turnText(event.turn);}
  else if(event.phase === 'end') {if(speech?.id===event.id)speech=null;}
  else if(event.phase === 'stop'||event.phase === 'clear') {speech=null;mouthEnergy=0;turnText(null);}
  receive(window.viraFaceState || {status:'idle'});
}
function voiceEnergy() {
  if(!speech)return 0;
  if(speech.browser)return typeof window.viraAudioEnergy==='function'?window.viraAudioEnergy():0;
  const elapsed=performance.now()-speech.clock;
  if(elapsed<0||elapsed>speech.durationMs)return 0;
  return speech.levels?.[Math.floor(elapsed/(speech.stepMs||20))]||0;
}
window.addEventListener('vira-speech-visual',e=>speechEvent(e.detail));
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let openedChat = false;
let mode = 'face', state = 'idle', emoji = '', draw = () => {}, held = false;
function release() {
  if (!held) return; held = false;
  window.dispatchEvent(new CustomEvent('vira-face-button', {detail:'release'}));
}
function setMode(next) {
  release(); mode = next;
  document.body.classList.toggle('face-mode', mode === 'face');
  stage.hidden = mode !== 'face';
  label.textContent = mode === 'face' ? 'Trò chuyện' : 'Khuôn mặt AI';
  toggle.setAttribute('aria-pressed', String(mode !== 'face'));
  window.dispatchEvent(new CustomEvent('vira-mode-changed', {detail:mode}));
  if (mode !== 'face') {
    if (!openedChat) { openedChat = true; requestAnimationFrame(() => { const thread=document.getElementById('chatThread');if(thread)thread.scrollTop=thread.scrollHeight; }); }
    unread.hidden = true; window.dispatchEvent(new Event('vira-chat-connected')); }
  else draw();
}
toggle.addEventListener('click', () => setMode(mode === 'face' ? 'chat' : 'face'));
window.addEventListener('vira-display-mode', event => {
  if (['face','chat'].includes(event.detail)) setMode(event.detail);
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && mode !== 'face' && !document.querySelector('dialog[open], [popover]:popover-open')) setMode('face');
});
window.addEventListener('vira-chat-changed', () => { if (mode === 'face') unread.hidden = false; });
function receive(data = {}) {
  const raw = String(data.status || 'idle').toLowerCase(); emoji = data.emoji || '';
  state = ['thinking','recognizing','searching'].includes(raw) ? 'thinking'
    : ['listening','wake_listening','recording'].includes(raw) ? 'listening'
    : ['answering','speaking'].includes(raw) ? 'answering'
    : raw === 'music' ? 'music'
    : raw === 'sleep' || (raw === 'idle' && /😴|💤/.test(emoji)) ? 'sleep'
    : ['error','offline'].includes(raw) ? 'error' : 'idle';
  if(speech)state='answering';
  stage.dataset.expression = state;
  const text = raw === 'offline' ? 'Đang kết nối lại…' : raw === 'starting' ? 'Đang kết nối…' : ({idle:'Mình ở đây, nghe bạn nói.',thinking:'Để mình nghĩ một chút…',listening:'Mình đang nghe bạn.',answering:'Mình đang trả lời bạn.',music:'Cùng nghe nhạc nhé.',sleep:'Gọi “Alo VIRA” để đánh thức mình.',error:'Mình cần kiểm tra một chút.'})[state];
  if (caption.textContent !== text) caption.textContent = text;
  talk.disabled = ['offline','starting'].includes(raw);
  draw();
}
window.addEventListener('vira-face-state', e => receive(e.detail));
receive(window.viraFaceState || {status:'starting'});
if(window.viraSpeechVisual)speechEvent(window.viraSpeechVisual);
talk.addEventListener('pointerdown', e => {
  if (e.button !== 0 || talk.disabled) return; e.preventDefault(); held = true;
  talk.setPointerCapture(e.pointerId);
  window.dispatchEvent(new CustomEvent('vira-face-button', {detail:'press'}));
});
for (const event of ['pointerup','pointercancel','lostpointercapture']) talk.addEventListener(event, release);
talk.addEventListener('keydown', e => {if ([' ','Enter'].includes(e.key) && !e.repeat && !held && !talk.disabled) {e.preventDefault();held=true;window.dispatchEvent(new CustomEvent('vira-face-button',{detail:'press'}));}});
talk.addEventListener('keyup', e => {if ([' ','Enter'].includes(e.key)) {e.preventDefault();release();}});
window.addEventListener('blur', release);
document.addEventListener('visibilitychange', () => { if (document.hidden) release(); else draw(); });

try {
  const T = await import('./vendor/three.module.min.js');
  const mount = document.getElementById('faceCanvas');
  const renderer = new T.WebGLRenderer({alpha:true,antialias:true,powerPreference:'low-power'});
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.25;
  mount.append(renderer.domElement);
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(37,1,.1,30); camera.position.set(0,.05,5.9);
  scene.add(new T.HemisphereLight(0xc8efff,0x283039,2));
  for (const [color,intensity,x,y,z] of [[0xffffff,4,-3,4,5],[0x68e7dc,2,4,1,3],[0xa69bff,4,1,2,-3]]) {
    const light = new T.DirectionalLight(color,intensity); light.position.set(x,y,z); scene.add(light);
  }
  const head = new T.Group(); scene.add(head);
  const pearl = new T.MeshStandardMaterial({color:0xd6e5dc,metalness:.2,roughness:.34});
  const dark = new T.MeshStandardMaterial({color:0x06121d,metalness:.32,roughness:.23});
  const trim = new T.MeshStandardMaterial({color:0x506a78,metalness:.72,roughness:.3});
  const glow = new T.MeshBasicMaterial({color:0x8affda,toneMapped:false});
  const glint = new T.MeshBasicMaterial({color:0xe9fffb});
  function sphere(parent,material,x,y,z,sx,sy,sz) {
    const mesh = new T.Mesh(new T.SphereGeometry(1,48,32),material);mesh.position.set(x,y,z);mesh.scale.set(sx,sy,sz);parent.add(mesh);return mesh;
  }
  sphere(head,pearl,0,0,0,1.32,1.19,.83);
  sphere(head,trim,0,.02,.54,1.21,.94,.39);
  sphere(head,dark,0,.03,.68,1.15,.87,.32);
  // Small side pods, inset ear lights and an antenna make the silhouette readable in 3D.
  for (const sign of [-1,1]) {
    sphere(head,trim,sign*1.27,-.02,-.03,.2,.42,.4);
    sphere(head,pearl,sign*1.36,0,.01,.14,.32,.28);
    sphere(head,glow,sign*1.42,.04,.12,.045,.15,.1);
    sphere(head,glow,sign*.74,-.28,.91,.11,.025,.018);
  }
  const stem = new T.Mesh(new T.CylinderGeometry(.035,.045,.3,16),trim);stem.position.set(0,1.23,-.1);head.add(stem);
  const tip = sphere(head,glow,0,1.41,-.1,.09,.09,.09);
  const eyeGroups=[],eyes=[],pupils=[],brows=[];
  for (const sign of [-1,1]) {
    const group = new T.Group();group.position.set(sign*.43,.2,.96);head.add(group);eyeGroups.push(group);
    eyes.push(sphere(group,glow,0,0,0,.185,.25,.062));
    pupils.push(sphere(group,dark,0,0,.055,.071,.12,.025));
    sphere(group,glint,-.035,.07,.078,.028,.04,.012);
    const brow = new T.Mesh(new T.CapsuleGeometry(.022,.29,4,12),glow);brow.rotation.z=Math.PI/2;brow.position.set(sign*.43,.61,.88);head.add(brow);brows.push(brow);
  }
  const mouthPoints=[];
  for(let i=0;i<=24;i++){const x=-.27+i*.54/24;mouthPoints.push(new T.Vector3(x,-.31-.12*(1-(x/.27)**2),1.002));}
  const mouth=new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3(mouthPoints),32,.021,8,false),glow);head.add(mouth);
  const speakingMouth=sphere(head,dark,0,-.38,1.005,.17,.08,.025);speakingMouth.visible=false;
  const mouthRim=sphere(head,glow,0,-.38,.99,.2,.1,.025);mouthRim.visible=false;
  // A quiet halo sits behind the head; no heavy postprocessing or downloaded models.
  const halo=new T.Mesh(new T.TorusGeometry(1.65,.009,8,100),new T.MeshBasicMaterial({color:0x537b79,transparent:true,opacity:.22}));halo.position.z=-.9;scene.add(halo);
  let contextLost=false,pointerX=0,pointerY=0,raf=0,last=0,nextBlink=3,blinkStart=-10;
  let gazeX=0,gazeY=0,nextGaze=0,targetGazeX=0,targetGazeY=0;
  stage.addEventListener('pointermove',e=>{const rect=mount.getBoundingClientRect();pointerX=Math.max(-.5,Math.min(.5,(e.clientX-rect.left)/Math.max(1,rect.width)-.5))*.22;pointerY=Math.max(-.5,Math.min(.5,(e.clientY-rect.top)/Math.max(1,rect.height)-.5))*.12;});
  stage.addEventListener('pointerleave',()=>{pointerX=0;pointerY=0;});
  function resize() {
    if(stage.hidden)return;
    const w=mount.clientWidth,h=mount.clientHeight;if(!w||!h)return;
    renderer.setPixelRatio(Math.min(devicePixelRatio||1,1.5,1400/Math.max(w,h)));
    renderer.setSize(w,h);camera.aspect=w/h;
    camera.position.z=Math.max(5.9,1.82/(Math.tan(37*Math.PI/360)*camera.aspect));camera.updateProjectionMatrix();draw();
  }
  function frame(now) {
    raf=0;if(stage.hidden||document.hidden||contextLost)return;
    if(now-last<33){raf=requestAnimationFrame(frame);return;}last=now;
    const t=now/1000,moving=!reduced.matches;
    if(t>nextGaze){nextGaze=t+1.8+Math.random()*3;targetGazeX=(Math.random()-.5)*.045;targetGazeY=(Math.random()-.5)*.025;}
    gazeX+=(targetGazeX-gazeX)*.07;gazeY+=(targetGazeY-gazeY)*.07;
    const energy=voiceEnergy();mouthEnergy+=(energy-mouthEnergy)*(energy>mouthEnergy?.65:.4);
    stage.dataset.speaking=String(Boolean(speech));
    stage.dataset.mouthEnergy=mouthEnergy.toFixed(3);
    if(t>nextBlink){blinkStart=t;nextBlink=t+4+Math.random()*3;}
    const blink=moving?Math.max(.08,1-Math.max(0,1-Math.abs(t-blinkStart-.09)/.09)):1;
    const thinking=state==='thinking',sleep=state==='sleep',speaking=Boolean(speech);
    const happy=/😊|😄|😁|🥰|❤️|🎉/.test(emoji),sad=/😢|😭|😔|😞/.test(emoji)||state==='error';
    const targetX=(thinking?-.09:0)+(moving?Math.sin(t*.8)*.025+pointerY+mouthEnergy*Math.sin(t*2.8)*.028:0);
    const targetY=(thinking?.2:0)+(moving?Math.sin(t*.5)*.05+pointerX+gazeX*.7:0);
    head.rotation.x+=(targetX-head.rotation.x)*.08;head.rotation.y+=(targetY-head.rotation.y)*.08;
    head.rotation.z+=( (thinking?-.09:sad?.06:0)-head.rotation.z)*.08;
    head.position.y=moving?Math.sin(t*1.2)*.045:0;
    glow.color.set(state==='error'?0xffbf86:thinking?0xa9b7ff:0x8affda);
    if(state==='listening' && moving) glow.color.multiplyScalar(.9+Math.sin(t*4)*.1);
    eyes.forEach((eye,i)=>{
      const openness=sleep?.06:thinking?(i?.68:.9):happy?.65:state==='listening'?1.18:1;
      eyeGroups[i].scale.y+=(openness*blink-eyeGroups[i].scale.y)*.4;
      pupils[i].position.x=thinking?.035:(moving?pointerX*.18+gazeX:0);
      pupils[i].position.y=thinking?.065:(moving?gazeY:0);
      brows[i].rotation.z=Math.PI/2+(thinking?(i?.22:-.25):sad?(i?-.23:.23):happy?(i?.1:-.1):0);
      brows[i].position.y=thinking?.64:happy?.61:.59;
    });
    mouth.visible=!speaking;mouth.scale.y=sad?-.55:sleep?.15:1;mouth.position.y=sad?-.63:sleep?-.32:0;
    speakingMouth.visible=mouthRim.visible=speaking;
    const opening=Math.max(.025,mouthEnergy*1.6);
    speakingMouth.scale.x=.17*(1-mouthEnergy*.25);mouthRim.scale.x=.2*(1-mouthEnergy*.25);
    speakingMouth.scale.y=.08*opening;mouthRim.scale.y=.1*opening;
    tip.scale.setScalar(.09*(state==='thinking'&&moving?1+Math.sin(t*3)*.12:1));
    renderer.render(scene,camera);raf=requestAnimationFrame(frame);
  }
  draw=()=>{if(!raf&&!stage.hidden&&!document.hidden)raf=requestAnimationFrame(frame);};
  new ResizeObserver(resize).observe(mount);
  window.addEventListener('resize',resize);
  renderer.domElement.addEventListener('webglcontextlost',e=>{e.preventDefault();contextLost=true;stage.classList.remove('has-3d');});
  renderer.domElement.addEventListener('webglcontextrestored',()=>{contextLost=false;stage.classList.add('has-3d');resize();});
  stage.classList.add('has-3d');stage.dataset.renderer='webgl';resize();
  window.addEventListener('pageshow',resize);
  window.addEventListener('pagehide',event=>{release();cancelAnimationFrame(raf);raf=0;if(event.persisted)return;renderer.dispose();scene.traverse(o=>{o.geometry?.dispose();});for(const material of [pearl,dark,trim,glow,glint,halo.material])material.dispose();});
} catch (error) {
  stage.dataset.renderer='fallback';
  // Keep controls and an expressive lightweight face usable without WebGL.
  console.warn('[VIRA face] Using lightweight face:',error.message);
}
