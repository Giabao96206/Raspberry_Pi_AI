const {test}=require('node:test');
const assert=require('node:assert/strict');
const {parseMusicLyrics,lyricAtPosition,ffmpegPosition}=require('../dist/device/music-lyrics');

test('parses timed API words into sorted lyric lines and ignores malformed entries',()=>{
  const lines=parseMusicLyrics({sentences:[
    {words:[{data:'  Câu thứ hai ',startTime:3000,endTime:4000}]},
    {words:[{data:'Câu',startTime:1000,endTime:1200},{data:'đầu tiên.',startTime:1200,endTime:2000},
      {data:'invalid',startTime:-5,endTime:1},null]},
    null,{words:'bad'},{words:[{data:'empty timestamp',startTime:NaN,endTime:4}]},
  ]});
  assert.deepEqual(lines,[{startMs:1000,endMs:2000,text:'Câu đầu tiên.'},{startMs:3000,endMs:4000,text:'Câu thứ hai'}]);
  for(const value of [null,{},[],{sentences:5}])assert.deepEqual(parseMusicLyrics(value),[]);
});

test('selects the actual current phrase, clears long gaps, and follows backward seeks',()=>{
  const lines=[{startMs:1000,endMs:2000,text:'one'},{startMs:5000,endMs:6000,text:'two'}];
  assert.equal(lyricAtPosition(lines,999),undefined);
  assert.equal(lyricAtPosition(lines,1000).text,'one');
  assert.equal(lyricAtPosition(lines,2500).text,'one');
  assert.equal(lyricAtPosition(lines,4000),undefined);
  assert.equal(lyricAtPosition(lines,5000).text,'two');
  assert.equal(lyricAtPosition(lines,1500).text,'one');
  assert.equal(lyricAtPosition(lines,8000),undefined);
  assert.equal(lyricAtPosition([],1500),undefined);
});

test('FFmpeg progress timestamps use microseconds, including its legacy ms key',()=>{
  assert.equal(ffmpegPosition('out_time_us=22810000'),22810);
  assert.equal(ffmpegPosition('out_time_ms=22810000'),22810);
  assert.equal(ffmpegPosition('out_time_us=0'),0);
  for(const text of ['progress=end','out_time_us=N/A','out_time_us=-1','out_time_us=999999999999999999999']) {
    assert.equal(ffmpegPosition(text),undefined);
  }
});
