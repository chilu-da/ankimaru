export function fresh(text=''){ return {text, sentences:[], view:'edit', stage:0, percent:0, active:'idle', message:'', attempt:0}; }
export function reducer(state, ev) {
 switch(ev.type){
 case 'text': return {...state,text:ev.text};
 case 'prepare': return ev.sentences.length?{...state,sentences:ev.sentences,stage:0,view:'learn',percent:0,active:'idle',message:'',attempt:state.attempt+1}:state;
 case 'edit': return {...fresh(state.text),attempt:state.attempt+1};
 case 'review': return {...state,view:'learn',percent:0,active:'idle',message:'',attempt:state.attempt+1};
 case 'check': return {...state,view:'check',percent:0,active:'starting',message:'',attempt:ev.attempt};
 default:break;
 }
 if(state.view!=='check'||ev.attempt!==state.attempt||!['starting','listening'].includes(state.active))return state;
 switch(ev.type){
 case 'ready':return {...state,active:'listening'};
 case 'progress':return {...state,percent:Math.min(99,Math.max(0,Math.floor(ev.percent||0)))};
 case 'fail':return {...state,active:'failed',percent:0,message:ev.reason==='silence'?'声が途切れました。最初の一文から読み直してください。':'原稿と異なる言葉を認識しました。最初の一文から読み直してください。'};
 case 'problem':return {...state,active:'error',message:ev.message};
 case 'passed':return state.stage+1===state.sentences.length?{...state,view:'done',active:'idle',percent:100,message:''}:{...state,stage:state.stage+1,view:'learn',active:'idle',percent:0,message:''};
 default:return state;
 }
}
