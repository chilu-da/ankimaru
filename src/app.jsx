import React,{useEffect,useReducer,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {CaretLeft, ArrowRight, Microphone, ArrowsClockwise, NotePencil, CheckCircle} from '@phosphor-icons/react';
import {Button} from './components/ui/button';
import {fresh,reducer} from './practice';
import {supported,splitSentences,startRecognition} from './speech';
import {normalizeDocument} from './text.js';

const storeKey='ankimaru.draft.v1';
function readDraft(){try{return localStorage.getItem(storeKey)||''}catch{return ''}}
function App(){
 const [s,send]=useReducer(reducer,undefined,()=>fresh(readDraft()));
 const [cacheError,setCacheError]=useState(false);
 const dispose=useRef(null),token=useRef(0),audio=useRef(null),title=useRef(null),first=useRef(true);
 const parts=React.useMemo(()=>splitSentences(normalizeDocument(s.text)),[s.text]);
 useEffect(()=>{try{if(s.text)localStorage.setItem(storeKey,s.text);else localStorage.removeItem(storeKey);setCacheError(false)}catch{setCacheError(true)}},[s.text]);
 useEffect(()=>{if(first.current){first.current=false;return}title.current?.focus({preventScroll:true});window.scrollTo(0,0)},[s.view,s.stage]);
 const stop=()=>{token.current+=1;const d=dispose.current;dispose.current=null;d?.()};
 useEffect(()=>()=>{token.current++;dispose.current?.()},[]);
 function quietStop(){if(dispose.current){const id=token.current;stop();send({type:'problem',attempt:id,message:'練習を中断しました。再開すると最初の一文から読み直します。'})}}
 useEffect(()=>{const hidden=()=>{if(document.hidden)quietStop()};document.addEventListener('visibilitychange',hidden);window.addEventListener('pagehide',quietStop);return()=>{document.removeEventListener('visibilitychange',hidden);window.removeEventListener('pagehide',quietStop)}},[]);
 function edit(){stop();send({type:'edit'})}
 function review(){stop();send({type:'review'})}
 function practice(){
  stop();const attempt=token.current;
  const started=(type,x={})=>{if(token.current===attempt)send({type,attempt,...x})};
  const finish=(fn)=>{if(token.current!==attempt)return;fn();stop()};
  if(!audio.current){audio.current=new Audio('/sounds/error.wav');audio.current.preload='auto'}
  // iOS allows subsequent playback of a media element that was activated by a gesture.
  // Play silently and pause on activation; use the existing CC0 effect on a real miss.
  const bell=audio.current;bell.muted=true;let priming;
  try{priming=bell.play();if(priming?.then)priming.then(()=>{if(bell.muted){bell.pause();bell.currentTime=0;bell.muted=false}}).catch(()=>{bell.muted=false})}catch{bell.muted=false}
  send({type:'check',attempt});
  if(!supported()){started('problem',{message:'このブラウザーでは音声認識を使えません。音声認識に対応したブラウザーで開いてください。'});return}
  try{
   const clean=startRecognition({target:s.sentences.slice(0,s.stage+1).join(''),onReady:()=>started('ready'),onProgress:percent=>started('progress',{percent}),onFail:reason=>finish(()=>{started('fail',{reason});try{bell.muted=false;bell.currentTime=0;bell.play()?.catch(()=>{})}catch{}}),onError:message=>finish(()=>started('problem',{message})),onComplete:()=>finish(()=>started('passed'))});
   if(token.current===attempt)dispose.current=clean;else clean?.();
  }catch{finish(()=>started('problem',{message:'音声認識を開始できませんでした。マイクを確認して、もう一度お試しください。'}))}
 }
 const heading=(v)=><h1 tabIndex={-1} ref={title}>{v}</h1>;
 const active=s.active==='listening'||s.active==='starting';
 return <div className="frame">
  <header className="mast"><span className="brand"><img src="/icon.svg" alt="" width="27" height="27"/>暗記丸</span>{s.view!=='edit'&&<Button variant="ghost" className="topbtn" onClick={s.view==='check'?review:edit}><CaretLeft aria-hidden/>{s.view==='check'?'一文を見直す':'原稿に戻る'}</Button>}</header>
  <main>
  {s.view==='edit'&&<>
   {heading('原稿')}<label className="sr-only" htmlFor="script">覚える原稿</label>
   <textarea id="script" placeholder="覚えたい文章を入力" value={s.text} onChange={e=>send({type:'text',text:e.target.value})} spellCheck={false} aria-describedby="split-hint"/>
   <div className="fieldinfo"><span id="split-hint">句点または改行で一文に区切ります。</span><span>{parts.length}文</span></div>
   {!cacheError&&<p className="draft-note">原稿はこの端末に保存されます。</p>}
   {cacheError&&<p role="status" className="error">この端末に原稿を保存できません。画面を閉じる前に原稿を控えてください。</p>}
   <div className="actions"><Button onClick={()=>send({type:'prepare',sentences:parts})} disabled={!parts.length}>覚え始める<ArrowRight aria-hidden/></Button></div>
  </>}
  {s.view==='learn'&&<>
   <div className="heading-line">{heading('覚える')}<span className="counter">{s.stage+1} / {s.sentences.length} 文</span></div>
   <div className="passage" lang="ja">{s.sentences[s.stage]}</div>
   <p className="explain">{s.stage===0?'この一文を覚えたら、原稿を見ずに読みます。':`覚えたら、最初の一文から${s.stage+1}文目まで続けて読みます。`}</p>
   <p className="note">読み間違い、または読み始めてから3秒の無音で、最初の一文に戻ります。</p>
   <div className="actions"><Button onClick={practice}><Microphone aria-hidden/>声で確かめる</Button></div>
   <p className="privacy">録音はこのアプリには保存しません。ブラウザーによっては音声認識サービスに音声が送られます。</p>
  </>}
  {s.view==='check'&&<>
   <div className="heading-line">{heading('確かめる')}<span className="counter">{s.stage===0?'1文目':`1〜${s.stage+1}文目`}</span></div>
   <div className="meter"><div className="meter-title"><span id="meterlabel">今回の範囲の達成率</span><strong>{s.percent}<small>%</small></strong></div>
   <progress aria-labelledby="meterlabel" value={s.percent} max="100">{s.percent}%</progress></div>
   <p className={'status '+(s.active==='failed'?'failure':'')} role="status" aria-live="polite">{s.message||(s.active==='starting'?'マイクを準備中です。':'聞き取り中です。最初の一文から読んでください。')}</p>
   {active?<Button variant="outline" onClick={quietStop}>中断する</Button>:<div className="actions"><Button onClick={practice}><ArrowsClockwise aria-hidden/>最初から読み直す</Button></div>}
  </>}
  {s.view==='done'&&<>
   <CheckCircle className="finish-mark" size={44} aria-hidden/>{heading('最後まで読めました')}
   <div className="meter"><div className="meter-title"><span id="total">全{s.sentences.length}文の達成率</span><strong>100<small>%</small></strong></div><progress aria-labelledby="total" max="100" value="100">100%</progress></div>
   <div className="actions"><Button onClick={()=>send({type:'prepare',sentences:s.sentences})}><ArrowsClockwise aria-hidden/>もう一度覚える</Button><Button variant="ghost" onClick={edit}><NotePencil aria-hidden/>原稿を編集</Button></div>
  </>}
  </main></div>
}
createRoot(document.getElementById('app')).render(<App/>);
