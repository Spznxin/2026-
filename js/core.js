(function(){
'use strict';

const RATIOS = { '3:2':1.5, '4:3':4/3, '16:9':16/9, '3:4':0.75, '9:16':9/16, '1:1':1 };
const MAX_IMG = 2200;

const ua = navigator.userAgent;
const INAPP_RULES = [
  { re: /MicroMessenger/i, name: '微信' },
  { re: /BytedanceWebview|aweme|musical_ly/i, name: '抖音' },
  { re: /xhs|Xiaohongshu/i, name: '小红书' },
  { re: /QQ\//i, name: 'QQ' },
  { re: /Weibo/i, name: '微博' },
  { re: /baiduboxapp/i, name: '百度 App' }
];
const detectedInApp = INAPP_RULES.find(r => r.re.test(ua)) || null;
const isWeChat = /MicroMessenger/i.test(ua);
const isMobile = /Android|iPhone|iPad|iPod|MicroMessenger|QQ\/|BytedanceWebview|xhs/i.test(ua) ||
  (navigator.maxTouchPoints > 1 && /Macintosh/.test(ua));

let audioCtx = null;
let noiseBuf = null;
let synthTimer = null, synthStep = 0, synthNextTime = 0, synthDest = null;
let activeAudioNodes = [];

const SYNTH_TRACKS = {
  retro120: {
    name: '复古律动 · 120 BPM',
    bpm: 120,
    bass: [55, 55, 65.41, 55, 73.42, 73.42, 65.41, 49.0],
    chords: [
      [220, 261.63, 329.63],
      [174.61, 220, 261.63],
      [196, 246.94, 293.66],
      [164.81, 196, 246.94]
    ],
    hatPattern: [0,0,1,0, 0,0,1,1, 0,0,1,0, 0,1,1,0],
    clapSteps: [4, 12],
    kickSteps: [0, 4, 8, 12]
  },
  vlog128: {
    name: '轻快电子 · 128 BPM',
    bpm: 128,
    bass: [65.41, 65.41, 73.42, 82.41, 87.31, 87.31, 73.42, 65.41],
    chords: [
      [261.63, 329.63, 392.0],
      [293.66, 349.23, 440.0],
      [220.0, 261.63, 329.63],
      [196.0, 246.94, 293.66]
    ],
    hatPattern: [1,0,1,0, 1,0,1,0, 1,0,1,1, 1,0,1,0],
    clapSteps: [4, 12],
    kickSteps: [0, 6, 8, 14]
  },
  chill96: {
    name: '胶片慢摇 · 96 BPM',
    bpm: 96,
    bass: [55, 55, 55, 82.41, 65.41, 65.41, 73.42, 98.0],
    chords: [
      [220, 261.63, 329.63],
      [220, 261.63, 329.63],
      [196, 246.94, 293.66],
      [174.61, 220, 261.63]
    ],
    hatPattern: [1,0,1,0, 1,0,1,0, 1,0,1,0, 1,0,1,0],
    clapSteps: [4, 12],
    kickSteps: [0, 8, 10]
  },
  cinema88: {
    name: '电影片尾 · 88 BPM',
    bpm: 88,
    bass: [65.41, 65.41, 49.0, 49.0, 55.0, 55.0, 58.27, 49.0],
    chords: [
      [261.63, 329.63, 392.0, 493.88],
      [196.0, 246.94, 293.66, 392.0],
      [220.0, 261.63, 329.63, 392.0],
      [174.61, 220.0, 261.63, 349.23]
    ],
    hatPattern: [0,0,1,0, 0,0,1,0, 0,0,1,0, 0,0,1,0],
    clapSteps: [8],
    kickSteps: [0, 6, 12]
  },
  dreamy105: {
    name: '手账温暖 · 105 BPM',
    bpm: 105,
    bass: [73.42, 73.42, 82.41, 82.41, 65.41, 65.41, 55.0, 61.74],
    chords: [
      [293.66, 369.99, 440.0],
      [329.63, 392.0, 493.88],
      [261.63, 329.63, 392.0],
      [220.0, 277.18, 329.63]
    ],
    hatPattern: [1,0,0,1, 1,0,1,0, 1,0,0,1, 1,0,1,0],
    clapSteps: [4, 12],
    kickSteps: [0, 8, 11]
  }
};

function clamp(v, a, b){ return Math.max(a, Math.min(b, v)); }
function fmt(t){ if (!isFinite(t) || t < 0) t = 0; return t.toFixed(1) + 's'; }
function pad2(n){ return n < 10 ? '0' + n : '' + n; }
function escapeHtml(s){
  return String(s).replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
}
function lerp(a, b, t){ return a + (b - a) * t; }
function easeOutCubic(t){ return 1 - Math.pow(1 - clamp(t, 0, 1), 3); }
function easeInOutCubic(t){ t = clamp(t, 0, 1); return t < 0.5 ? 4*t*t*t : 1 - Math.pow(-2*t+2, 3)/2; }
function easeOutBack(t){ const c1=1.70158, c3=c1+1; t = clamp(t,0,1); return 1 + c3*Math.pow(t-1,3) + c1*Math.pow(t-1,2); }

function toast(msg, kind){
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.className = 'toast show' + (kind ? ' ' + kind : '');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { el.className = 'toast'; }, 3000);
}

function copyTextSafe(text){
  if (navigator.clipboard && navigator.clipboard.writeText){
    navigator.clipboard.writeText(text).then(() => toast('工具链接已复制，快去分享吧', 'ok')).catch(() => fallbackCopy(text));
  } else fallbackCopy(text);
}
function fallbackCopy(text){
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.cssText = 'position:fixed;left:-9999px;top:0';
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand('copy'); toast('工具链接已复制', 'ok'); }
  catch(e){ toast('复制失败，请手动复制地址栏网址', 'err'); }
  ta.remove();
}

function srcSize(el){
  if (!el) return [0, 0];
  if (el.tagName === 'VIDEO') return [el.videoWidth || 0, el.videoHeight || 0];
  if (el.tagName === 'CANVAS') return [el.width || 0, el.height || 0];
  return [el.naturalWidth || 0, el.naturalHeight || 0];
}

function calcSize(ratioKey, base){
  const r = RATIOS[ratioKey] || 1.5;
  const b = base || 1080;
  if (r >= 1) return { W: Math.round(b * r / 2) * 2, H: b };
  return { W: b, H: Math.round(b / r / 2) * 2 };
}

function roundRectPath(g, x, y, w, h, r){
  const rad = Math.min(r, w / 2, h / 2);
  g.beginPath();
  g.moveTo(x + rad, y);
  g.arcTo(x + w, y, x + w, y + h, rad);
  g.arcTo(x + w, y + h, x, y + h, rad);
  g.arcTo(x, y + h, x, y, rad);
  g.arcTo(x, y, x + w, y, rad);
  g.closePath();
}

function drawCoverIn(g, el, x, y, w, h, scaleExtra){
  const [sw, sh] = srcSize(el);
  if (!sw || !sh) return;
  const sr = sw / sh, dr = w / h;
  let dw, dh;
  if (sr > dr){ dh = h; dw = h * sr; } else { dw = w; dh = w / sr; }
  const sc = scaleExtra || 1;
  dw *= sc; dh *= sc;
  g.save();
  g.beginPath(); g.rect(x, y, w, h); g.clip();
  try { g.drawImage(el, x + (w - dw)/2, y + (h - dh)/2, dw, dh); } catch(e){}
  g.restore();
}

function drawCoverRounded(g, el, x, y, w, h, radius, scaleExtra){
  const [sw, sh] = srcSize(el);
  if (!sw || !sh) return;
  const sr = sw / sh, dr = w / h;
  let dw, dh;
  if (sr > dr){ dh = h; dw = h * sr; } else { dw = w; dh = w / sr; }
  const sc = scaleExtra || 1;
  dw *= sc; dh *= sc;
  g.save();
  roundRectPath(g, x, y, w, h, radius);
  g.clip();
  try { g.drawImage(el, x + (w - dw)/2, y + (h - dh)/2, dw, dh); } catch(e){}
  g.restore();
}

function once(el, ev){
  return new Promise(res => { const h = () => { el.removeEventListener(ev, h); res(); }; el.addEventListener(ev, h); });
}
function seekTo(v, t){
  return new Promise(res => {
    if (v.readyState >= 2 && Math.abs(v.currentTime - t) < 0.03) return res();
    let done = false;
    const h = () => { if (done) return; done = true; v.removeEventListener('seeked', h); res(); };
    v.addEventListener('seeked', h);
    try { v.currentTime = Math.max(0, t); } catch(e){ h(); }
    setTimeout(() => { if (!done){ done = true; v.removeEventListener('seeked', h); res(); } }, 2200);
  });
}
function waitFrame(v){
  return new Promise(res => {
    if (typeof v.requestVideoFrameCallback === 'function'){
      let done = false;
      v.requestVideoFrameCallback(() => { done = true; res(); });
      setTimeout(() => { if (!done) res(); }, 200);
    } else setTimeout(res, 80);
  });
}
function grabThumb(el, maxW){
  try {
    const [sw, sh] = srcSize(el);
    if (!sw || !sh) return '';
    const w = maxW || 180, h = Math.max(1, Math.round(w * sh / sw));
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    c.getContext('2d').drawImage(el, 0, 0, w, h);
    return c.toDataURL('image/jpeg', 0.76);
  } catch(e){ return ''; }
}

async function loadMediaFile(file){
  const url = URL.createObjectURL(file);
  const isVideo = file.type.startsWith('video/') || /\.(mp4|mov|m4v|webm)$/i.test(file.name || '');
  const host = document.getElementById('mediahost');

  if (isVideo){
    const v = document.createElement('video');
    v.src = url; v.muted = true; v.playsInline = true; v.preload = 'auto';
    v.style.cssText = 'width:1px;height:1px;opacity:0';
    host.appendChild(v);
    if (v.readyState < 1) await once(v, 'loadedmetadata');
    if (!v.duration || !isFinite(v.duration)) await once(v, 'loadeddata').catch(()=>{});
    const dur = isFinite(v.duration) ? v.duration : 0;
    if (!dur) throw new Error('无法读取视频时长');
    await seekTo(v, Math.min(dur * 0.15, Math.max(0, dur - 0.2)));
    await waitFrame(v);
    return {
      type: 'video', name: file.name, url, el: v, dur,
      inPoint: Math.max(0, Math.min(dur * 0.18, dur - Math.min(dur, 1.8))),
      thumb: grabThumb(v)
    };
  } else {
    const img = new Image();
    img.src = url;
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; });
    let el = img;
    const iw = img.naturalWidth, ih = img.naturalHeight, big = Math.max(iw, ih);
    if (big > MAX_IMG){
      const k = MAX_IMG / big;
      const c = document.createElement('canvas');
      c.width = Math.max(2, Math.round(iw * k)); c.height = Math.max(2, Math.round(ih * k));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      el = c; img.src = '';
      try { URL.revokeObjectURL(url); } catch(e){}
    }
    return {
      type: 'image', name: file.name, url: el === img ? url : null, el,
      dur: 0, inPoint: 0, thumb: grabThumb(el)
    };
  }
}

function disposeMediaItem(s){
  if (!s) return;
  try { if (s.el && s.el.tagName === 'VIDEO'){ s.el.pause(); s.el.remove(); } } catch(e){}
  try { if (s.url) URL.revokeObjectURL(s.url); } catch(e){}
}

/* ========== Web Audio API 合成器与 BPM 分析 ========== */
function ensureAudioCtx(){
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === 'suspended') audioCtx.resume();
  if (!noiseBuf){
    const len = audioCtx.sampleRate * 0.25;
    noiseBuf = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  }
  return audioCtx;
}

function trigKick(ac, dest, time){
  const osc = ac.createOscillator(), g = ac.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(148, time);
  osc.frequency.exponentialRampToValueAtTime(42, time + 0.11);
  g.gain.setValueAtTime(0.65, time);
  g.gain.exponentialRampToValueAtTime(0.001, time + 0.22);
  osc.connect(g); g.connect(dest);
  osc.start(time); osc.stop(time + 0.23);
}
function trigClap(ac, dest, time){
  const src = ac.createBufferSource(); src.buffer = noiseBuf;
  const flt = ac.createBiquadFilter();
  flt.type = 'bandpass'; flt.frequency.setValueAtTime(1350, time); flt.Q.setValueAtTime(1.4, time);
  const g = ac.createGain();
  g.gain.setValueAtTime(0.3, time);
  g.gain.exponentialRampToValueAtTime(0.001, time + 0.13);
  src.connect(flt); flt.connect(g); g.connect(dest);
  src.start(time); src.stop(time + 0.14);
}
function trigHat(ac, dest, time, accent){
  const src = ac.createBufferSource(); src.buffer = noiseBuf;
  const flt = ac.createBiquadFilter();
  flt.type = 'highpass'; flt.frequency.setValueAtTime(7200, time);
  const g = ac.createGain();
  g.gain.setValueAtTime(accent ? 0.13 : 0.075, time);
  g.gain.exponentialRampToValueAtTime(0.001, time + 0.05);
  src.connect(flt); flt.connect(g); g.connect(dest);
  src.start(time); src.stop(time + 0.06);
}
function trigBass(ac, dest, time, freq, dur){
  const osc = ac.createOscillator(), flt = ac.createBiquadFilter(), g = ac.createGain();
  osc.type = 'sawtooth'; osc.frequency.setValueAtTime(freq, time);
  flt.type = 'lowpass'; flt.frequency.setValueAtTime(520, time);
  flt.frequency.exponentialRampToValueAtTime(160, time + dur);
  g.gain.setValueAtTime(0.22, time);
  g.gain.exponentialRampToValueAtTime(0.001, time + dur);
  osc.connect(flt); flt.connect(g); g.connect(dest);
  osc.start(time); osc.stop(time + dur + 0.02);
}
function trigPad(ac, dest, time, notes, dur){
  notes.forEach(freq => {
    const osc = ac.createOscillator(), flt = ac.createBiquadFilter(), g = ac.createGain();
    osc.type = 'triangle'; osc.frequency.setValueAtTime(freq, time);
    flt.type = 'lowpass'; flt.frequency.setValueAtTime(1150, time);
    g.gain.setValueAtTime(0.001, time);
    g.gain.linearRampToValueAtTime(0.06, time + 0.06);
    g.gain.exponentialRampToValueAtTime(0.001, time + dur);
    osc.connect(flt); flt.connect(g); g.connect(dest);
    osc.start(time); osc.stop(time + dur + 0.03);
  });
}

function startSynth(trackKey, bpmOverride, extraDest){
  stopSynth();
  const cfg = SYNTH_TRACKS[trackKey];
  if (!cfg) return;
  const ac = ensureAudioCtx();
  const master = ac.createGain();
  master.gain.value = 0.82;
  master.connect(ac.destination);
  if (extraDest) master.connect(extraDest);
  synthDest = master;

  const bpm = bpmOverride || cfg.bpm;
  const stepDur = (60 / bpm) / 4;
  synthStep = 0;
  synthNextTime = ac.currentTime + 0.03;

  function schedule(){
    while (synthNextTime < ac.currentTime + 0.14){
      const s = synthStep % 16;
      const bar = Math.floor(synthStep / 16) % 4;
      if (cfg.kickSteps.includes(s)) trigKick(ac, master, synthNextTime);
      if (cfg.clapSteps.includes(s)) trigClap(ac, master, synthNextTime);
      if (cfg.hatPattern[s]) trigHat(ac, master, synthNextTime, s % 4 === 2);
      if (s % 2 === 0){
        const bIdx = Math.floor(s / 2) % cfg.bass.length;
        trigBass(ac, master, synthNextTime, cfg.bass[bIdx], stepDur * 1.8);
      }
      if (s === 0){
        trigPad(ac, master, synthNextTime, cfg.chords[bar], stepDur * 15);
      }
      synthNextTime += stepDur;
      synthStep++;
    }
  }
  schedule();
  synthTimer = setInterval(schedule, 35);
}

function stopSynth(){
  if (synthTimer){ clearInterval(synthTimer); synthTimer = null; }
  if (synthDest){ try { synthDest.disconnect(); } catch(e){} synthDest = null; }
}

function playBuffer(buffer, offset, dur, loop, extraDest){
  const ac = ensureAudioCtx();
  const src = ac.createBufferSource();
  src.buffer = buffer;
  src.loop = !!loop;
  const gain = ac.createGain();
  gain.gain.value = 0.92;
  src.connect(gain);
  gain.connect(ac.destination);
  if (extraDest) gain.connect(extraDest);
  const off = clamp(offset || 0, 0, Math.max(0, buffer.duration - 0.1));
  if (dur && !loop) src.start(0, off, dur);
  else src.start(0, off);
  activeAudioNodes.push(src);
  src.onended = () => { activeAudioNodes = activeAudioNodes.filter(n => n !== src); };
  return { src, gain };
}

function stopAllAudio(){
  stopSynth();
  activeAudioNodes.forEach(n => { try { n.stop(); n.disconnect(); } catch(e){} });
  activeAudioNodes = [];
}

function playMetronomeClick(strong){
  try {
    const ac = ensureAudioCtx();
    const t = ac.currentTime;
    const osc = ac.createOscillator(), g = ac.createGain();
    osc.type = strong ? 'sine' : 'triangle';
    osc.frequency.setValueAtTime(strong ? 160 : 980, t);
    if (strong) osc.frequency.exponentialRampToValueAtTime(50, t + 0.07);
    g.gain.setValueAtTime(strong ? 0.3 : 0.11, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.07);
    osc.connect(g); g.connect(ac.destination);
    osc.start(t); osc.stop(t + 0.08);
  } catch(e){}
}

async function decodeAudioFile(file){
  const ab = await file.arrayBuffer();
  const ac = ensureAudioCtx();
  return await ac.decodeAudioData(ab.slice(0));
}

function analyzeAudioBpmAndOffset(buffer){
  const data = buffer.getChannelData(0);
  const sr = buffer.sampleRate;
  const hop = Math.floor(sr * 0.01);
  const maxFrames = Math.min(Math.floor(data.length / hop), 4500);
  if (maxFrames < 150) return { bpm: 120, startOffset: 0 };

  const env = new Float32Array(maxFrames);
  let maxEnv = 0;
  for (let i = 0; i < maxFrames; i++){
    let sum = 0;
    const base = i * hop;
    for (let j = 0; j < hop; j += 4){
      const v = data[base + j];
      sum += v * v;
    }
    const rms = Math.sqrt(sum / (hop / 4));
    env[i] = rms;
    if (rms > maxEnv) maxEnv = rms;
  }

  const onset = new Float32Array(maxFrames);
  for (let i = 1; i < maxFrames; i++) onset[i] = Math.max(0, env[i] - env[i - 1]);

  let bestBpm = 120, bestScore = -1;
  for (let bpm = 70; bpm <= 175; bpm++){
    const lag = Math.round((60 / bpm) / 0.01);
    let score = 0;
    for (let i = 0; i < maxFrames - lag; i++) score += onset[i] * onset[i + lag];
    const weight = (bpm >= 95 && bpm <= 140) ? 1.12 : 1.0;
    const total = score * weight;
    if (total > bestScore){ bestScore = total; bestBpm = bpm; }
  }

  let startFrame = 0;
  const thresh = maxEnv * 0.28;
  for (let i = 2; i < Math.min(maxFrames, 1500); i++){
    if (env[i] >= thresh && onset[i] >= onset[i - 1] && onset[i] >= onset[i + 1]){
      startFrame = i; break;
    }
  }
  const startOffset = Math.round(startFrame * 0.01 * 20) / 20;
  return { bpm: bestBpm, startOffset };
}

function drawWaveform(wcv, bgmBuffer, bgmOffset, totalDuration, bpm){
  if (!wcv || !bgmBuffer) return;
  const g = wcv.getContext('2d');
  const W = wcv.width, H = wcv.height;
  g.clearRect(0, 0, W, H);
  g.fillStyle = '#0d1016'; g.fillRect(0, 0, W, H);

  const data = bgmBuffer.getChannelData(0);
  const dur = bgmBuffer.duration;
  const winDur = Math.min(dur, Math.max((totalDuration || 8) * 1.4, 14));
  const viewStart = clamp(bgmOffset - 1.5, 0, Math.max(0, dur - winDur));
  const viewEnd = Math.min(dur, viewStart + winDur);

  const xStart = ((bgmOffset - viewStart) / (viewEnd - viewStart)) * W;
  const xEnd = ((bgmOffset + Math.max(totalDuration || 4, 4) - viewStart) / (viewEnd - viewStart)) * W;
  g.fillStyle = 'rgba(79,124,255,0.16)';
  g.fillRect(Math.max(0, xStart), 0, Math.max(0, xEnd - Math.max(0, xStart)), H);

  const sr = bgmBuffer.sampleRate;
  const s0 = Math.floor(viewStart * sr), s1 = Math.floor(viewEnd * sr);
  const step = Math.max(1, Math.floor((s1 - s0) / W));
  g.fillStyle = '#607dc2';
  for (let x = 0; x < W; x++){
    let maxV = 0;
    const base = s0 + x * step;
    for (let j = 0; j < step; j += Math.max(1, Math.floor(step / 14))){
      const v = Math.abs(data[base + j] || 0);
      if (v > maxV) maxV = v;
    }
    const bh = Math.max(2, maxV * (H - 8));
    g.fillRect(x, (H - bh) / 2, 1, bh);
  }

  const beatInt = 60 / (bpm || 120);
  g.strokeStyle = 'rgba(255,214,102,0.52)';
  g.lineWidth = 1;
  for (let bt = bgmOffset; bt <= viewEnd; bt += beatInt){
    const bx = ((bt - viewStart) / (viewEnd - viewStart)) * W;
    if (bx >= 0 && bx <= W){ g.beginPath(); g.moveTo(bx, 0); g.lineTo(bx, H); g.stroke(); }
  }
  g.strokeStyle = '#ff6b6b'; g.lineWidth = 2;
  g.beginPath(); g.moveTo(xStart, 0); g.lineTo(xStart, H); g.stroke();
}

/* ========== 通用视频与图片导出弹窗 ========== */
function pickMime(){
  const list = ['video/mp4;codecs=avc1.42001E','video/mp4','video/webm;codecs=vp9','video/webm;codecs=vp8','video/webm'];
  for (const m of list){
    try { if (window.MediaRecorder && MediaRecorder.isTypeSupported(m)) return m; } catch(e){}
  }
  return '';
}

function canRecordCanvas(cv){
  return !!(window.MediaRecorder && cv && cv.captureStream);
}

function showExportVideoModal(blob, mime, filePrefix, extraTip){
  const ext = /mp4/.test(mime) ? 'mp4' : 'webm';
  const url = URL.createObjectURL(blob);
  const stamp = new Date().toISOString().slice(0,19).replace(/[-:T]/g,'').slice(0,14);
  const fname = `${filePrefix}_${stamp}.${ext}`;
  const mb = (blob.size / 1048576).toFixed(1);

  const v = document.getElementById('resV');
  const img = document.getElementById('resImg');
  img.classList.add('hidden');
  v.classList.remove('hidden');
  v.src = url; v.load();

  document.getElementById('resTitle').textContent = `视频已生成（30fps · ${mb} MB · ${ext.toUpperCase()}）`;
  const dl = document.getElementById('resDl');
  dl.href = url; dl.download = fname;
  document.getElementById('wxTip').classList.toggle('hidden', !isWeChat);
  document.getElementById('resTip').innerHTML = extraTip || (isMobile
    ? '<b>存到相册</b>：点上方按钮下载，或长按视频选择「存储到“照片”」。'
    : '<b>已自动下载</b>。视频采用 30fps 稳定封装并已完成音画混流。');
  document.getElementById('resMask').classList.remove('hidden');

  if (!isMobile){
    const a = document.createElement('a'); a.href = url; a.download = fname;
    document.body.appendChild(a); a.click(); a.remove();
  }
  setTimeout(() => { try { URL.revokeObjectURL(url); } catch(e){} }, 180000);
  toast(`视频已导出（${mb} MB）`, 'ok');
}

function showExportImageModal(canvas, filePrefix){
  const url = canvas.toDataURL('image/png');
  const stamp = new Date().toISOString().slice(0,19).replace(/[-:T]/g,'').slice(0,14);
  const fname = `${filePrefix}_${stamp}.png`;

  const v = document.getElementById('resV');
  const img = document.getElementById('resImg');
  v.pause(); v.classList.add('hidden');
  img.classList.remove('hidden');
  img.src = url;

  document.getElementById('resTitle').textContent = `高清专辑排版图已生成（${canvas.width}×${canvas.height} PNG）`;
  const dl = document.getElementById('resDl');
  dl.href = url; dl.download = fname;
  document.getElementById('wxTip').classList.toggle('hidden', !isWeChat);
  document.getElementById('resTip').innerHTML = '<b>已自动下载 PNG</b>。也可右键或长按图片保存并分享到朋友圈/小红书/抖音。';
  document.getElementById('resMask').classList.remove('hidden');

  if (!isMobile){
    const a = document.createElement('a'); a.href = url; a.download = fname;
    document.body.appendChild(a); a.click(); a.remove();
  }
  toast('高清排版图已导出', 'ok');
}

function flashLamp(el){
  if (!el) return;
  el.classList.add('hit');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove('hit'), 110);
}

/* ========== 导出给全局命名空间 ========== */
window.StudioCore = {
  RATIOS, SYNTH_TRACKS, detectedInApp, isWeChat, isMobile,
  clamp, fmt, pad2, escapeHtml, lerp, easeOutCubic, easeInOutCubic, easeOutBack,
  toast, copyTextSafe, srcSize, calcSize, roundRectPath, drawCoverIn, drawCoverRounded,
  once, seekTo, waitFrame, grabThumb, loadMediaFile, disposeMediaItem,
  ensureAudioCtx, startSynth, stopSynth, playBuffer, stopAllAudio, playMetronomeClick,
  decodeAudioFile, analyzeAudioBpmAndOffset, drawWaveform,
  pickMime, canRecordCanvas, showExportVideoModal, showExportImageModal, flashLamp
};
})();
