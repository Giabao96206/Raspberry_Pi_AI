const {test} = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const {EventEmitter} = require('node:events');
const {PassThrough} = require('node:stream');
const cp = require('node:child_process');
let duckCalls=[],spawns=[],display=[],restores=0,release=()=>Promise.resolve();
cp.spawn=(command,args)=>{
  const child=new EventEmitter();
  child.stdin=new PassThrough();child.stdout=new PassThrough();child.stderr=new PassThrough();
  child.pid=10000+spawns.length;child.signals=[];child.kill=signal=>{child.signals.push(signal);if(!['SIGSTOP','SIGCONT'].includes(signal))setImmediate(()=>child.emit('exit',0,signal));return true;};
  spawns.push({command,args,child});return child;
};
function stub(id,exports) {
  const file=require.resolve(id);
  require.cache[file]={id:file,filename:file,loaded:true,exports};
}
stub('../dist/device/music-ducker',{MusicDucker:class{clear(){}restoreBeforeStop(){}async set(pid,percent,current){if(current())duckCalls.push({pid,percent});return current()}async restore(current){return current()}}});
stub('../dist/device/audio',{releaseAudioPlayer:()=>release(),restoreAudioPlayer:()=>restores++});
stub('../dist/device/display',{display:status=>display.push(status)});
stub('../dist/device/web-audio-bridge',{webAudioBridge:{isAvailable:()=>false}});
let registered;
stub('../dist/plugin/registry',{pluginRegistry:{register:plugin=>{registered=plugin;}}});
const {findApiMusic}=require('../dist/cloud-api/music-api');
const {getLocalMusicPlayer}=require('../dist/device/music-player');
const {registerApiMusicToolsPlugin}=require('../dist/plugin/builtin/api-music-tools');
const tick=()=>new Promise(resolve=>setImmediate(resolve));

test('LAN API music search and deferred player',async t=>{
  const queries=[];
  let lyricMode='available';
  const server=http.createServer((req,res)=>{
    const url=new URL(req.url,'http://localhost');
    queries.push(url);
    res.setHeader('Content-Type','application/json');
    const q=url.searchParams.get('q');
    if(url.pathname==='/api/lyric') {
      if(lyricMode==='missing'){res.writeHead(404);res.end('{}');return;}
      const send=()=>res.end(JSON.stringify({err:0,data:{sentences:[
        {words:[{data:'Câu đầu tiên.',startTime:1000,endTime:2000}]},
        {words:[{data:'Câu tiếp theo.',startTime:3000,endTime:4000}]},
      ]}}));
      if(lyricMode==='slow')setTimeout(send,150).unref();else send();
      return;
    }
    if(q==='http-error'){res.writeHead(503);res.end('{}');return;}
    if(q==='api-error'){res.end(JSON.stringify({err:-1,msg:'API unavailable'}));return;}
    if(q==='slow'){setTimeout(()=>res.end(JSON.stringify({err:0,data:{songs:[]}})),500).unref();return;}
    if(url.pathname==='/api/search') {
      let songs=q==='empty'?[]:[
        {encodeId:'cover',title:'Nơi Này Có Anh (cover)',duration:200},
        {encodeId:q==='vip'?'vip':'original',title:'Nơi Này Có Anh',artistsNames:'Sơn Tùng M-TP',duration:q==='duration'?0:262},
      ];
      if(q==='vip'||q==='duration')songs=songs.slice(1);
      res.end(JSON.stringify({err:0,data:{songs}}));return;
    }
    if(url.pathname==='/api/song') {
      res.end(JSON.stringify({err:0,data:url.searchParams.get('id')==='vip'?{'128':'VIP','320':'VIP'}:{'128':'https://cdn.example/song.mp3','320':'VIP'}}));return;
    }
    if(url.pathname==='/api/info-song'){res.end(JSON.stringify({err:0,data:{duration:180}}));return;}
    res.writeHead(404);res.end('{}');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);}));
  const env={MUSIC_API_URL:`http://127.0.0.1:${server.address().port}`,ALSA_OUTPUT_DEVICE:'test-output'};
  const player=getLocalMusicPlayer(env);
  t.after(()=>{player.onPlaybackEnd(null);player.onTrackChange(null);player.stop();});
  registerApiMusicToolsPlugin();
  const tools=registered.activate({env}).getTools();
  const play=tools.find(t=>t.function.name==='playApiMusic').func;
  const stop=tools.find(t=>t.function.name==='stopApiMusic').func;

  await t.test('search uses q and exact title/artist wins; VIP 320 falls back to 128',async()=>{
    const track=await findApiMusic({...env,MUSIC_API_QUALITY:'320'},'Noi Nay Co Anh','Son Tung');
    assert.equal(queries[0].pathname,'/api/search');
    assert.equal(queries[0].searchParams.get('q'),'Noi Nay Co Anh Son Tung');
    const url=new URL(track.url);
    assert.equal(url.pathname,'/api/song/stream');
    assert.equal(url.searchParams.get('id'),'original');
    assert.equal(url.searchParams.get('quality'),'128');
    assert.equal(track.durationMs,262000);
  });
  await t.test('missing duration comes from info-song',async()=>{
    const track=await findApiMusic(env,'duration');
    assert.equal(track.durationMs,180000);
  });
  await t.test('empty searches, unavailable streams and API errors are actionable',async()=>{
    await assert.rejects(findApiMusic(env,'empty'),/Không tìm thấy/);
    await assert.rejects(findApiMusic(env,'vip'),/không có nguồn phát/);
    await assert.rejects(findApiMusic(env,'http-error'),/HTTP 503/);
    await assert.rejects(findApiMusic(env,'api-error'),/API unavailable/);
    await assert.rejects(findApiMusic({...env,MUSIC_API_TIMEOUT_MS:'50'},'slow'));
  });
  await t.test('tool prepares only; music state starts FFmpeg with configured ALSA output',async()=>{
    assert.match(await play({song_name:'Noi Nay Co Anh'}),/^\[success\]/);
    assert.equal(spawns.length,0,'no playback during LLM tool execution');
    player.startPendingPlayback();await tick();
    assert.equal(spawns.length,1);
    assert.equal(spawns[0].command,'ffmpeg');
    const args=spawns[0].args;
    assert.deepEqual(args.slice(-3),['-f','alsa','test-output']);
    assert.equal(args[args.indexOf('-progress')+1],'pipe:1');
    assert.equal(new URL(args[args.indexOf('-i')+1]).pathname,'/api/song/stream');
    assert.ok(args.includes('-re'));assert.ok(args.includes('-nostdin'));
    assert.equal(player.isMusicPlaying(),true);
    assert.ok(display.some(s=>s.music_progress===0&&s.music_duration_ms===262000));
    await stop();await tick();assert.equal(player.isMusicPlaying(),false);
    assert.ok(restores>0);
  });
  await t.test('lyrics use decoder positions, handle fragmented messages and clear when stopped',async()=>{
    await play({song_name:'Noi Nay Co Anh'});player.startPendingPlayback();await tick();
    for(let i=0;i<100&&!player.getCurrentTrack().lyrics;i++)await new Promise(r=>setTimeout(r,5));
    const child=spawns.at(-1).child;
    child.stdout.write('out_time_us=1');await tick();
    assert.notEqual(display.at(-1).text,'Câu đầu tiên.');
    child.stdout.write('500000\n');
    assert.equal(display.at(-1).text,'Câu đầu tiên.');
    assert.equal(display.at(-1).music_progress,1500/262000);
    child.stdout.write('out_time_us=3200000\n');assert.equal(display.at(-1).text,'Câu tiếp theo.');
    child.stdout.write('out_time_us=1600000\n');assert.equal(display.at(-1).text,'Câu đầu tiên.');
    await stop();assert.equal(display.at(-1).text,'');
    const count=display.length;child.stdout.write('out_time_us=3500000\n');
    assert.equal(display.length,count,'stale frames cannot restore old lyrics');
    await tick();
  });
  await t.test('missing or cancelled lyric download does not block or revive music',async()=>{
    lyricMode='missing';await play({song_name:'Noi Nay Co Anh'});player.startPendingPlayback();await tick();
    assert.equal(player.isMusicPlaying(),true);await stop();await tick();
    lyricMode='slow';await play({song_name:'Noi Nay Co Anh'});player.startPendingPlayback();await tick();
    await stop();const count=display.length;await new Promise(r=>setTimeout(r,180));
    assert.equal(display.length,count);assert.equal(player.isMusicPlaying(),false);lyricMode='available';
  });
  await t.test('an old player exiting cannot stop its replacement',async()=>{
    await play({song_name:'Noi Nay Co Anh'});player.startPendingPlayback();await tick();
    const old=spawns.at(-1).child;
    await play({song_name:'Noi Nay Co Anh'});player.startPendingPlayback();await tick();
    old.emit('exit',0);
    assert.equal(player.isMusicPlaying(),true);
    await stop();await tick();
  });
  await t.test('stopping during ALSA release prevents late playback',async()=>{
    let done;release=()=>new Promise(resolve=>{done=resolve;});
    await play({song_name:'Noi Nay Co Anh'});
    const before=spawns.length;player.startPendingPlayback();
    await stop();done();await tick();
    assert.equal(spawns.length,before);release=()=>Promise.resolve();
  });
  await t.test('late search results and aborted tool calls never queue music',async()=>{
    const generation=player.beginRemoteSearch();player.stop();
    assert.equal(player.prepareRemoteTrack({url:'http://test',title:'stale',durationMs:1},generation),false);
    const pending=play({song_name:'slow'});await tick();await stop();
    assert.match(await pending,/^\[error\]/);
    const before=spawns.length;player.startPendingPlayback();await tick();assert.equal(spawns.length,before);
  });
  await t.test('natural end and spawn failure clear progress and restore TTS',async()=>{
    let ended=0;player.onPlaybackEnd(()=>ended++);
    await play({song_name:'Noi Nay Co Anh'});player.startPendingPlayback();await tick();
    spawns.at(-1).child.stdout.write('progress=end\n');
    assert.equal(player.isMusicPlaying(),true,'wait for process/audio output to finish');
    spawns.at(-1).child.emit('exit',0);assert.equal(ended,1);assert.equal(player.isMusicPlaying(),false);
    await play({song_name:'Noi Nay Co Anh'});player.startPendingPlayback();await tick();
    spawns.at(-1).child.emit('error',new Error('missing player'));assert.equal(ended,2);
    assert.equal(player.isMusicPlaying(),false);
    assert.ok(display.some(s=>s.music_progress===-1));
    player.onPlaybackEnd(null);
  });
  await t.test('a decoder crash is retried and cannot masquerade as a completed song',async()=>{
    let ended=0;player.onPlaybackEnd(()=>ended++);
    await play({song_name:'Noi Nay Co Anh'});player.startPendingPlayback();await tick();
    const child=spawns.at(-1).child;
    child.stderr.write('decoder aborted');child.emit('exit',null,'SIGABRT');
    assert.equal(ended,0);assert.equal(player.isMusicPlaying(),true);
    await stop();const count=spawns.length;
    await new Promise(r=>setTimeout(r,1050));assert.equal(spawns.length,count);
    player.onPlaybackEnd(null);
  });
  await t.test('conversation pause on default sink keeps song/position and resumes the same decoder',async()=>{
    const p=getLocalMusicPlayer({...env,ALSA_OUTPUT_DEVICE:'default'});
    const gen=p.beginRemoteSearch();p.prepareRemoteTrack({url:'http://example.test/audio',title:'Paused song',durationMs:300000},gen);
    p.startPendingPlayback();await tick();const child=spawns.at(-1).child;child.stdout.write('out_time_us=12000000\n');
    const count=spawns.length;p.pauseForConversation();assert.equal(p.hasPausedMusic(),true);assert.equal(p.isMusicPlaying(),false);assert.equal(p.getCurrentTrack().title,'Paused song');assert(child.signals.includes('SIGSTOP'));
    await p.talkOverMusic();assert.equal(p.isMusicPlaying(),true);assert.equal(p.hasPausedMusic(),true);assert(duckCalls.some(c=>c.percent===60));
    const n=display.length;child.stdout.write('out_time_us=14000000\n');assert.equal(display.length,n,'music lyrics cannot overwrite spoken reply');
    p.startPendingPlayback();await tick();assert.equal(p.isMusicPlaying(),true);assert.equal(spawns.length,count);assert(child.signals.includes('SIGCONT'));
    p.pauseForConversation();p.stop();await tick();p.startPendingPlayback();await tick();assert.equal(p.hasPausedMusic(),false);assert.equal(p.isMusicPlaying(),false);assert.equal(spawns.length,count);
    // A newer question must invalidate an in-flight resume while TTS releases.
    const next=p.beginRemoteSearch();p.prepareRemoteTrack({url:'http://example.test/audio',title:'Next',durationMs:300000},next);p.startPendingPlayback();await tick();
    p.pauseForConversation();let done;release=()=>new Promise(resolve=>done=resolve);p.startPendingPlayback();p.pauseForConversation();done();await tick();assert.equal(p.hasPausedMusic(),true);assert.equal(p.isMusicPlaying(),false);release=()=>Promise.resolve();p.stop();await tick();
    // Restore this test's original singleton for the remaining legacy checks.
    getLocalMusicPlayer(env);
  });

});
