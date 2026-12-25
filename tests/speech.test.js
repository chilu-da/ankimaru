import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeSpeech, splitSentences, startRecognition, supported, SILENCE_MS} from '../src/speech.js';

const settle = () => new Promise(resolve => setImmediate(resolve));
function make() {
  let t=0, seq=0; const queue = new Map(), instances=[], events=[], handlers=new Map();
  class Rec {
    constructor() { instances.push(this); this.startCount=0; this.stopCount=0; this.abortCount=0; }
    start(){ this.startCount++; }
    stop(){ this.stopCount++; }
    abort(){ this.abortCount++; }
  }
  const env = {SpeechRecognition:Rec,isSecureContext:true,performance:{now:()=>t},
    setTimeout:(fn,ms)=>{const id=++seq;queue.set(id,{fn,at:t+ms}); return id;},
    clearTimeout:(id)=>queue.delete(id),
    document:{visibilityState:'visible',addEventListener:(k,v)=>handlers.set(k,v),removeEventListener:(k)=>handlers.delete(k)}
  };
  const tick=(ms)=>{const end=t+ms; while(true){const next=[...queue].filter(([,task])=>task.at<=end)
      .sort((a,b)=>a[1].at-b[1].at || a[0]-b[0])[0]; if(!next)break;
    queue.delete(next[0]); t=next[1].at; next[1].fn();} t=end;};
  const start=(target='春です。次です。')=>startRecognition({target,onReady:()=>events.push('ready'),
    onProgress:p=>events.push(p),onComplete:()=>events.push('complete'),onFail:r=>events.push(r),
    onError:m=>events.push({error:m})},env);
  const run=()=>instances.at(-1);
  const row=(text,final=true)=>Object.assign([].concat(text).map(transcript=>({transcript})), {isFinal:final});
  const results=(...entries)=>run().onresult?.({results:entries});
  return {env,instances,events,handlers,start,run,row,results,tick,queue};
}

test('splits Japanese punctuation, quotes and line breaks, not a decimal',()=>{
  assert.deepEqual(splitSentences('「気温は3.5度です。」\r\n次です！最後です。\n  '),
    ['「気温は3.5度です。」','次です！','最後です。']);
  assert.deepEqual(splitSentences('…\n\n'),[]);
});
test('NFKC, Kana, numeric spellings and case normalize without dropping meaningful parts',()=>{
  assert.equal(normalizeSpeech('ＡＢＣ １２.５％、ｶﾀｶﾅ 三十五個。'),normalizeSpeech('abc 12点5パーセント・かたかな35個'));
  assert.equal(normalizeSpeech('二千二十六年'),normalizeSpeech('2026年'));
  assert.notEqual(normalizeSpeech('ここ'),normalizeSpeech('そこ'));
  assert.notEqual(normalizeSpeech('ある'),normalizeSpeech('ない'));
});
test('prefixed API supported, insecure context not supported',()=>{
  assert.equal(supported({webkitSpeechRecognition:class{}}),true);
  assert.equal(supported({SpeechRecognition:class{},isSecureContext:false}),false);
});
test('interim mismatch and interim match are both unscored; final advances; repeated finals not counted twice',()=>{
  const h=make(); h.start(); h.run().onstart();
  h.results(h.row('夏ですね',false)); h.results(h.row('春です。',false));
  assert.deepEqual(h.events,['ready']);
  h.results(h.row('春です。')); h.results(h.row('春です。'));
  assert.deepEqual(h.events,['ready',50]);
  h.results(h.row('春です。'),h.row('次です。')); assert.deepEqual(h.events,['ready',50,100,'complete']);
  assert.equal(h.run().abortCount,1); assert.equal(h.queue.size,0);
});
test('a final insert, omission, repetition, or substitution fails and resets to zero',()=>{
 for (const wrong of ['夏です','次です。','春です。春です','春です。次です。余分。']) {
   const h=make();h.start();h.run().onstart();h.results(h.row(wrong));
   assert.deepEqual(h.events,['ready',0,'mismatch']);
 }
});
test('keeps N-best valid prefixes for the next final; never consumes arbitrary skips',()=>{
 const h=make();h.start('さくらです。');h.run().onstart();
 h.results(h.row(['違う','さ','さく']));h.results(h.row(['違う','さ','さく']),h.row('くらです'));
 assert.equal(h.events.at(-1),'complete');
});
test('silence threshold applies after speech, not on waiting to start',()=>{
 const h=make();h.start();h.run().onstart();h.tick(5000);assert.equal(h.run().stopCount,0);
 h.run().onspeechstart();h.results(h.row('春です'));h.run().onspeechend();h.tick(SILENCE_MS-100);
 assert.equal(h.run().stopCount,0);h.tick(200);assert.equal(h.run().stopCount,1);h.run().onend();
 assert.deepEqual(h.events,['ready',50,0,'silence']);
});
test('speaking resumes within threshold; a long live utterance with no server callbacks does not count as silence',()=>{
 const h=make();h.start();h.run().onstart();h.run().onspeechstart();h.tick(8000);
 h.run().onspeechend();h.tick(2500);h.run().onspeechstart();h.tick(8000);assert.equal(h.run().stopCount,0);
 h.results(h.row('春です次です'));assert.equal(h.events.at(-1),'complete');
});
test('allow the correct final transcript after input was stopped at the pause; no false failure',()=>{
 const h=make();h.start();h.run().onstart();h.run().onspeechstart();h.results(h.row('春です次です',false));h.run().onspeechend();
 h.tick(3200);assert.equal(h.run().stopCount,1);h.results(h.row('春です次です'));assert.deepEqual(h.events,['ready',100,'complete']);
});
test('unresolved interim/service disconnect is an error, not a miss',()=>{
 const h=make();h.start();h.run().onstart();h.run().onspeechstart();h.results(h.row('春です'),h.row('つ',false));h.run().onspeechend();
 h.tick(3200);h.run().onend();assert.match(h.events.at(-1).error,/結果/);assert.ok(!h.events.includes('silence'));
});
test('capture, permission, network and no-input errors never count as misses',()=>{
 for(const e of ['audio-capture','not-allowed','network','no-speech','aborted']) {
   const h=make();h.start();h.run().onstart();h.run().onerror({error:e});
   assert.equal(typeof h.events.at(-1).error,'string');assert.ok(!h.events.includes(0));
 }
 const h=make();h.start();h.run().onstart();h.tick(19000);assert.match(h.events.at(-1).error,/聞き取れ/);
});
test('a mobile service ending after a final segment can reconnect without losing checked words',()=>{
 const h=make();h.start();h.run().onstart();h.run().onspeechstart();h.results(h.row('春です'));
 const stale=h.run().onresult;h.run().onend();h.tick(1);assert.equal(h.instances.length,2);
 h.run().onstart();stale({results:[h.row('うそ')]});h.results(h.row('次です'));assert.deepEqual(h.events,['ready',50,100,'complete']);
});
test('aborted attempts and captured stale events cannot alter later state',()=>{
 const h=make();const stop=h.start();h.run().onstart();const stale=h.run().onresult;stop();stop();
 h.start();h.run().onstart();stale({results:[h.row('うそ')]});h.results(h.row('春です次です'));
 assert.deepEqual(h.events,['ready','ready',100,'complete']);
});
test('backgrounding the page releases microphone and is not scored',()=>{
 const h=make();h.start();h.run().onstart();h.env.document.visibilityState='hidden';h.handlers.get('visibilitychange')();
 assert.match(h.events.at(-1).error,/非表示/);assert.equal(h.run().abortCount,1);assert.equal(h.queue.size,0);
});
test('report no-result if pronunciation never arrives; do not block indefinitely',()=>{
 const h=make();h.start();h.run().onstart();h.run().onspeechstart();h.run().onspeechend();h.tick(9500);
 assert.match(h.events.at(-1).error,/結果/);
});
test('meter detects gap even if speechend was not sent; closes capture stream',async()=>{
 const h=make();let loud=true,stopCount=0,closed=0;
 h.env.navigator={permissions:{query:async()=>({state:'granted'})},mediaDevices:{getUserMedia:async()=>({active:true,getTracks:()=>[{stop:()=>stopCount++}],getAudioTracks:()=>[]})}};
 h.env.AudioContext=class{state='running';createMediaStreamSource(){return {connect(){},disconnect(){}};}
   createAnalyser(){return {fftSize:1024,getByteTimeDomainData(a){a.fill(loud?148:128);},disconnect(){}};}
   close(){closed++;return Promise.resolve();}};
 h.start();h.run().onstart(); await settle();h.tick(200);h.results(h.row('春です'));loud=false;
 h.tick(3200);assert.equal(h.run().stopCount,1);h.run().onend();
 assert.equal(h.events.at(-1),'silence');assert.equal(stopCount,1);assert.equal(closed,1);assert.equal(h.queue.size,0);
});
test('stop tracks granted after user leaves before permission prompt resolves',async()=>{
 const h=make();let unlock,stopCount=0;
 h.env.AudioContext=class{};h.env.navigator={permissions:{query:async()=>({state:'granted'})},mediaDevices:{getUserMedia:()=>new Promise(r=>unlock=r)}};
 const stop=h.start();h.run().onstart();await settle();stop();
 unlock({getTracks:()=>[{stop:()=>stopCount++}]});await Promise.resolve(); assert.equal(stopCount,1);
});


test('permission diagnosis distinguishes positive denial, service refusal, and an unknown mic state',async()=>{
 for(const [state,expected,unexpected] of [
   ['denied',/アクセスがブロック/,/許可されています/],
   ['granted',/マイクは許可されています/,/ブロック/],
   ['prompt',/開始できませんでした/,/ブロック|マイクは許可されています/],
   ['reject',/開始できませんでした/,/ブロック|マイクは許可されています/],
   ['unsupported',/開始できませんでした/,/ブロック|マイクは許可されています/]
 ]) {
  const h=make();h.env.navigator={userAgent:'iPhone',permissions:state==='unsupported'?undefined:{
   query:async({name})=>{assert.equal(name,'microphone');if(state==='reject')throw Error();return {state};}
  }};
  h.start();h.run().onerror({error:'not-allowed'});await settle();
  assert.match(h.events.at(-1).error,expected);assert.doesNotMatch(h.events.at(-1).error,unexpected);
  assert.deepEqual(h.events.map(e=>typeof e),['object']);assert.equal(h.run().abortCount,1);assert.equal(h.queue.size,0);
  h.start();h.run().onerror({error:'service-not-allowed'});assert.match(h.events.at(-1).error,/音声認識サービス/);
  assert.doesNotMatch(h.events.at(-1).error,/ブロック/);
 }
});
test('initial permission dialog can stay open; iOS uses one recorder and still times pauses',async()=>{
 for(const device of [{userAgent:'Mozilla iPhone'},{userAgent:'Macintosh',platform:'MacIntel', maxTouchPoints:5}]) {
  const h=make();let captures=0;
  h.env.navigator={...device,permissions:{query:async()=>({state:'granted'})},mediaDevices:{getUserMedia:()=>{captures++;}}};
  h.env.AudioContext=class{};
  h.start();assert.equal(h.run().startCount,1);
  h.tick(45000);assert.deepEqual(h.events,[]);h.run().onstart();await settle();assert.equal(captures,0);
  h.run().onspeechstart();h.results(h.row('春です'));h.run().onspeechend();h.tick(3200);h.run().onend();
  assert.deepEqual(h.events,['ready',50,0,'silence']);
 }
});
test('optional meter never requests permission on desktop when permission is unknown or prompt',async()=>{
 for(const state of ['prompt','denied',undefined]) {
  const h=make();let captures=0;h.env.AudioContext=class{};
  h.env.navigator={permissions:state?{query:async()=>({state})}:undefined,mediaDevices:{getUserMedia:()=>{captures++;}}};
  h.start();h.run().onstart();await settle();assert.equal(captures,0);h.results(h.row('春です次です'));assert.equal(h.events.at(-1),'complete');
 }
});
test('slow or stale permission queries cannot overwrite a newer completed attempt',async()=>{
 for(const cancelled of [true,false]) {
  const h=make();let resolve;h.env.navigator={permissions:{query:()=>new Promise(r=>resolve=r)}};
  const stop=h.start();h.run().onerror({error:'not-allowed'});
  if(cancelled)stop();
  h.tick(1000);
  if(!cancelled)assert.match(h.events.at(-1).error,/開始できませんでした/);
  const previous=h.events.length;h.start();h.run().onstart();h.results(h.row('春です次です'));resolve({state:'denied'});await settle();
  assert.deepEqual(h.events.slice(previous),['ready',100,'complete']);
 }
});
test('sync NotAllowedError after a granted mic is a speech error, not a denied microphone',async()=>{
 const h=make();h.env.navigator={permissions:{query:async()=>({state:'granted'})}};
 h.env.SpeechRecognition.prototype.start=function(){throw Object.assign(new Error(),{name:'NotAllowedError'});};
 h.start();await settle();assert.match(h.events.at(-1).error,/マイクは許可されています/);
});
