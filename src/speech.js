// Native recognition only. Microphone samples are measured in a short in-memory buffer,
// never encoded, saved, or sent by this application. Browser speech services may be remote.
export const SILENCE_MS = 3000;
const EMPTY_LIMIT = 18000;
const FLUSH_LIMIT = 6000;

const digits = '〇一二三四五六七八九';
function numberForm(text) {
  if (!/[十百千]/u.test(text)) return [...text].map(c => digits.indexOf(c)).join('');
  let sum = 0, digit = null, prev = 10000;
  for (const c of text) {
    const unit = ({十:10, 百:100, 千:1000})[c];
    if (!unit) {
      if (digit !== null) return text;
      digit = digits.indexOf(c); continue;
    }
    if (unit >= prev) return text;
    prev = unit; sum += (digit ?? 1) * unit; digit = null;
  }
  return String(sum + (digit ?? 0));
}

export function normalizeSpeech(value) {
  return String(value ?? '').normalize('NFKC').toLocaleLowerCase('ja')
    .replace(/[ァ-ヶ]/gu, c => String.fromCodePoint(c.codePointAt(0) - 96))
    .replace(/零/gu, '〇').replace(/[〇一二三四五六七八九十百千]+/gu, numberForm)
    .replace(/%/gu, 'ぱーせんと').replace(/(?<=\d)[.点](?=\d)/gu, 'てん')
    .replace(/[\p{White_Space}\p{P}\p{Cf}]/gu, '');
}

export function splitSentences(text) {
  // Break explicitly supplied lines; the Unicode sentence iterator preserves punctuation,
  // closing quotes, and embedded decimal points.
  const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('ja', {granularity:'sentence'}) : null;
  return String(text ?? '').replace(/\r\n?/gu, '\n').split(/\n+/u).flatMap(line =>
    segmenter ? [...segmenter.segment(line)].map(s => s.segment) :
      line.match(/[^。！？!?]+[。！？!?]*[」』）】”’]*|[。！？!?]+/gu) || []
  ).map(s => s.trim()).filter(s => /[\p{L}\p{N}]/u.test(s));
}

export function supported(scope = globalThis) {
  return typeof (scope.SpeechRecognition || scope.webkitSpeechRecognition) === 'function' && scope.isSecureContext !== false;
}

const messages = {
  'service-not-allowed':'このブラウザーの音声認識サービスを利用できません。',
  'audio-capture':'マイクを使用できません。接続先とマイクの設定を確認してください。',
  network:'音声認識サービスに接続できませんでした。接続を確認して、もう一度お試しください。',
  'language-not-supported':'このブラウザーの音声認識は日本語に対応していません。',
  'no-speech':'音声を聞き取れませんでした。マイクを確認して、もう一度お試しください。',
  noResult:'音声認識の結果を受け取れませんでした。もう一度お試しください。',
  interrupted:'音声認識が中断されました。もう一度お試しください。',
  unsupported:'このブラウザーでは音声認識を使えません。対応するブラウザーで開いてください。',
  hidden:'画面が非表示になったため、マイクを停止しました。',
};

function appleMobile(env) {
  const n = env.navigator;
  return /iPhone|iPad|iPod/.test(n?.userAgent || '') ||
    (n?.platform === 'MacIntel' && n?.maxTouchPoints > 1);
}

// A speech recognition error is not a microphone permission result. Querying the
// Permissions API never prompts for capture. Some browsers do not support this name.
async function micPermission(env) {
  try { return (await env.navigator?.permissions?.query({name:'microphone'}))?.state || 'unknown'; }
  catch { return 'unknown'; }
}
function accessMessage(code, state, env) {
  if (code === 'not-allowed' && state === 'denied')
    return 'マイクへのアクセスがブロックされています。ブラウザーのこのサイトの設定で許可してください。';
  const help = appleMobile(env) ? 'Safariで開き、iPhone・iPadの設定でSiriまたは音声入力が使えるか確認してください。' : 'ブラウザーの音声認識の設定を確認してください。';
  if (code === 'service-not-allowed') return messages[code] + help;
  if (state === 'granted') return 'マイクは許可されていますが、音声認識を開始できませんでした。' + help;
  return '音声認識を開始できませんでした。' + (appleMobile(env) ? 'このサイトのマイク設定を確認してください。許可済みの場合は、' + help : 'このサイトのマイク設定とブラウザーの音声認識の設定を確認してください。');
}

// Keep all viable positions (not just the longest hypothesis) across alternatives.
// Results must include every word in order: no edit distance or skipped prefixes.
function advance(target, positions, alternatives) {
  const next = new Set();
  for (const pos of positions) for (const part of alternatives) {
    if (target.startsWith(part, pos)) next.add(pos + part.length);
  }
  return next;
}

/**
 * Starts synchronously inside the initiating click (important on mobile).
 * target: the entire cumulative passage for THIS attempt.
 * Returns an idempotent disposer. Optional second parameter injects a fake environment in tests.
 */
export function startRecognition({
  target, onReady = () => {}, onProgress = () => {}, onComplete = () => {},
  onFail = () => {}, onError = () => {},
}, env = globalThis) {
  const wanted = normalizeSpeech(Array.isArray(target) ? target.join('') : target);
  const create = env.SpeechRecognition || env.webkitSpeechRecognition;
  const now = () => env.performance?.now?.() ?? Date.now();
  const later = (cb, delay) => env.setTimeout(cb, delay);
  const cancel = handle => { if (handle != null) env.clearTimeout(handle); };

  let cancelled = false, diagnoseTimer;
  let alive = true, current = null, gap = null, flushing = false, meterTimer, startTimer,
    flushTimer, idleTimer, restartTimer, sampleTimer, stream, context, source, analyser, heardSpeech = false,
    ready = false, audioMeterLive = false, meterRequested = false, positions = new Set([0]), reported = 0;
  let evidence = 0; // number of nonempty, final segments already judged
  let silenceEvidence = 0; // evidence present when we stopped listening
  let unresolvedAtCut = false;
  let digitizedVoice = false;
  const seen = () => alive && !flushing;
  const doc = env.document;
  const changedVisibility = () => {
    if (doc?.visibilityState === 'hidden') error(messages.hidden);
  };
  function dispose() {
    if (!alive) return;
    alive = false;
    for (const id of [meterTimer,startTimer,flushTimer,idleTimer,restartTimer,sampleTimer]) cancel(id);
    doc?.removeEventListener?.('visibilitychange', changedVisibility);
    const rec = current?.rec; current = null;
    if (rec) {
      for (const k of ['onstart','onresult','onerror','onnomatch','onend','onspeechstart','onspeechend','onsoundend']) rec[k] = null;
      try { rec.abort(); } catch {}
    }
    try { source?.disconnect(); analyser?.disconnect(); } catch {}
    stream?.getTracks().forEach(t => t.stop());
    try { context?.close()?.catch?.(() => {}); } catch {}
  }
  function error(message) { if (alive) { dispose(); onError(message); } }
  function accessError(code) {
    if (!alive) return;
    // Stop capture now. Only the explanation is asynchronous; onend and late
    // permission replies must not overwrite the result of a later attempt.
    dispose();
    if (code === 'service-not-allowed') { onError(accessMessage(code, 'unknown', env)); return; }
    let done = false;
    const report = state => {
      if (done || cancelled) return;
      done = true; cancel(diagnoseTimer); onError(accessMessage(code, state, env));
    };
    if (!env.navigator?.permissions?.query) { report('unknown'); return; }
    diagnoseTimer = later(() => report('unknown'), 600);
    micPermission(env).then(report);
  }
  function fail(type) { if (alive) { dispose(); onProgress(0); onFail(type); } }
  function finish() { if (alive) { dispose(); onProgress(100); onComplete(); } }
  function voiced() {
    if (!seen()) return;
    if (gap != null && now() - gap >= SILENCE_MS) { cut(); return; }
    heardSpeech = true; gap = null; cancel(idleTimer);
  }
  function quiet() {
    if (seen() && heardSpeech && gap == null) gap = now();
  }
  function concludeCut() {
    // Lack of a final result is an engine failure, not evidence of an incorrect answer.
    if (!evidence || (unresolvedAtCut && evidence === silenceEvidence)) error(messages.noResult);
    else fail('silence');
  }
  function cut() {
    if (!seen()) return;
    flushing = true;
    silenceEvidence = evidence;
    unresolvedAtCut = Boolean(current?.pending);
    cancel(restartTimer); cancel(idleTimer);
    // Stop input, then let the service return already-spoken words. An exact final
    // result still succeeds, even if service latency exceeded the silence threshold.
    if (!current) { concludeCut(); return; }
    try { current.rec.stop(); }
    catch { error(messages.interrupted); return; }
    if (alive) flushTimer = later(() => error(messages.noResult), FLUSH_LIMIT);
  }
  function pollGap() {
    if (!seen()) return;
    if (gap != null && now() - gap >= SILENCE_MS) cut();
    if (seen()) meterTimer = later(pollGap, 80);
  }
  async function prepareMeter() {
    if (meterRequested) return;
    meterRequested = true;
    const Ctx = env.AudioContext || env.webkitAudioContext;
    const media = env.navigator?.mediaDevices;
    // iOS may interrupt native recognition when a second microphone client
    // opens. Speech-boundary events already drive the same silence clock.
    if (!Ctx || !media?.getUserMedia || !alive || appleMobile(env)) return;
    if (await micPermission(env) !== 'granted' || !alive) return;
    let acquired;
    try {
      acquired = await media.getUserMedia({audio:{echoCancellation:true, noiseSuppression:true}, video:false});
      if (!alive) { acquired.getTracks().forEach(t => t.stop()); return; }
      stream = acquired;
      context = new Ctx();
      if (context.state === 'suspended') await context.resume();
      if (!alive || context.state !== 'running') return;
      source = context.createMediaStreamSource(stream);
      analyser = context.createAnalyser(); analyser.fftSize = 1024;
      source.connect(analyser); // No connection to speakers.
      const samples = new Uint8Array(analyser.fftSize);
      let lastLoud = null, loudTicks = 0, floor = .005;
      const meter = () => {
        if (!seen()) return;
        if (context.state !== 'running' || !stream.active || stream.getAudioTracks?.().some(t => t.muted || t.readyState === 'ended')) {
          // Suspended/muted hardware does not establish that the user stopped speaking.
          audioMeterLive = false; digitizedVoice = false; gap = null; return;
        }
        try { analyser.getByteTimeDomainData(samples); }
        catch { audioMeterLive = false; return; }
        let sum = 0;
        for (const n of samples) { const x=(n-128)/128; sum += x*x; }
        const rms = Math.sqrt(sum / samples.length);
        const loud = rms > Math.max(.012, Math.min(.06, floor * 2.8));
        if (loud) {
          loudTicks++; if (loudTicks >= 2) { digitizedVoice = true; voiced(); lastLoud = now(); }
        } else {
          loudTicks = 0; floor += .04 * (Math.min(rms,.025) - floor);
          if (digitizedVoice && lastLoud != null && gap == null) gap = lastLoud;
        }
        audioMeterLive = digitizedVoice;
        if (seen()) sampleTimer = later(meter, 50);
      };
      // One timer shared by this one live meter; callbacks stop rescheduling on disposal.
      stream.getAudioTracks?.().forEach(track => track.addEventListener?.('ended', () => {
        audioMeterLive = false; digitizedVoice = false; gap = null; cancel(sampleTimer);
      }, {once:true}));
      meter();
    } catch {
      // Some platforms don't permit simultaneous access by the recognizer and analyser.
      // In that case, use the recognizer's speech-boundary events, not transcript timing.
      audioMeterLive = false;
      if (acquired && !stream) acquired.getTracks().forEach(t => t.stop());
    }
  }
  function listen() {
    if (!seen()) return;
    let rec;
    try { rec = new create(); }
    catch { error(messages.unsupported); return; }
    const run = {rec, finalCount:0, pending:false, localFinal:false};
    current = run;
    const active = () => alive && current === run;
    rec.lang = 'ja-JP'; rec.interimResults = true; rec.continuous = true; rec.maxAlternatives = 3;
    rec.onstart = () => {
      if (!active()) return;
      cancel(startTimer);
      if (!ready) {
        ready = true; onReady();
        if (!alive) return;
        idleTimer = later(() => { if (!heardSpeech) error(messages['no-speech']); }, EMPTY_LIMIT);
        void prepareMeter();
        pollGap();
      }
    };
    rec.onspeechstart = () => { if (active()) voiced(); };
    rec.onspeechend = () => { if (active() && !audioMeterLive && !flushing) { heardSpeech = true; cancel(idleTimer); quiet(); } };
    rec.onsoundend = () => { if (active() && !audioMeterLive) quiet(); };
    rec.onnomatch = () => { if (active()) error(messages.noResult); };
    rec.onerror = event => {
      if (!active()) return;
      if (['not-allowed','service-not-allowed'].includes(event.error)) { accessError(event.error); return; }
      if (event.error === 'no-speech' && flushing) { concludeCut(); return; }
      error(messages[event.error] || messages.interrupted);
    };
    rec.onresult = event => {
      if (!active()) return;
      let confirmedNow = false;
      run.pending = false;
      const rows = event.results;
      for (let i = run.finalCount; i < rows.length; i++) {
        const row = rows[i];
        if (!row.isFinal) { run.pending = true; break; }
        run.finalCount = i + 1;
        const words = Array.from(row, alt => normalizeSpeech(alt.transcript)).filter(Boolean);
        if (!words.length) continue;
        heardSpeech = true; cancel(idleTimer);
        positions = advance(wanted, positions, words);
        if (!positions.size) { fail('mismatch'); return; }
        confirmedNow = true; evidence++; run.localFinal = true;
      }
      if (positions.has(wanted.length) && !run.pending) { finish(); return; }
      if (!confirmedNow) return;
      const p = Math.min(99, Math.floor(100 * Math.min(...positions) / wanted.length));
      if (p !== reported) { reported = p; onProgress(p); }
    };
    rec.onend = () => {
      if (!active()) return;
      current = null;
      if (flushing) { concludeCut(); return; }
      // 'end' means the service disconnected, not that the speaker paused. Some
      // mobile engines end after each segment even with continuous=true.
      if (run.pending || (!run.localFinal && !evidence)) { error(messages.noResult); return; }
      if (!run.localFinal) {
        if (gap != null) {
          if (now()-gap >= SILENCE_MS) cut();
          else restartTimer = later(cut, SILENCE_MS - (now()-gap));
        } else error(messages.interrupted);
        return;
      }
      // Resume capture with a new recognizer, retaining verified prefix and silence clock.
      restartTimer = later(listen, 0);
    };
    try {
      // Initial OS/site consent can take as long as the user needs. Cancel is
      // always available. Only a silently hung in-session restart has a timeout.
      if (ready) startTimer = later(() => error(messages.interrupted), 20000);
      rec.start();
    } catch (e) {
      if (e?.name === 'NotAllowedError' || e?.name === 'SecurityError') accessError('not-allowed');
      else error(messages.interrupted);
    }
  }
  if (!wanted || !supported(env)) {
    queueMicrotask(() => error(!wanted ? '読み上げる文章を入力してください。' : messages.unsupported));
  } else {
    doc?.addEventListener?.('visibilitychange', changedVisibility);
    listen();
  }
  return () => { cancelled = true; cancel(diagnoseTimer); dispose(); };
}
