(function(){
'use strict';

const C = window.StudioCore;
const SMART_POS = [[0.04,0.46],[0.96,0.92],[0.04,0.08],[0.96,0.08],[0.04,0.92],[0.96,0.46]];
const SLOT_MIN = 12;
const NEST_DEPTH = 4;

const P = {
  ratio: '3:2', base: 1080, bpm: 120, beatsPerSeg: 2, zoomRatio: 0.55,
  loop: true, zoomTo: 0.20, margin: 0.05, corner: 'alt', border: 'none',
  stepFps: 8, jitter: 2, bitrate: 14, synthTrack: 'retro120', bgmOffset: 0, metro: false
};

let root, cv, ctx, fileInput;
let segs = [], SIZE = { W: 1620, H: 1080 };
let mode = 'idle', rafId = null, startTs = 0, playTime = 0, lastActiveK = -1;
let recorder = null, chunks = [], recMime = '';
let seq = 0, curIdx = -1, lastMetroBeat = -1;
let bgmName = '', bgmBuffer = null, bgmDur = 0, auditionObj = null;
let mounted = false;

const $ = s => root.querySelector(s);

function segDur(){ return (60 / P.bpm) * P.beatsPerSeg; }
function totalDur(){ return segs.length * segDur(); }

function getAutoNormPos(segIdx){
  if (P.corner === 'smart') return SMART_POS[segIdx % SMART_POS.length];
  if (P.corner === 'alt') return segIdx % 2 === 0 ? [0.04, 0.92] : [0.04, 0.08];
  if (P.corner === 'tl') return [0.04, 0.08];
  if (P.corner === 'tr') return [0.96, 0.08];
  if (P.corner === 'br') return [0.96, 0.92];
  return [0.04, 0.92];
}
function getSegNormPos(segIdx, list){
  const arr = list || segs;
  const s = arr[segIdx];
  if (s && s.posMode === 'custom') return [s.nx, s.ny];
  return getAutoNormPos(segIdx);
}
function insetRectIn(W, H, z, margin, nx, ny){
  const tw = W * z, th = H * z;
  const mx = W * margin, my = H * margin;
  const rx = mx + nx * Math.max(0, W - 2 * mx - tw);
  const ry = my + ny * Math.max(0, H - 2 * my - th);
  return { rx, ry, tw, th };
}
function drawDrosteRecursive(g, arr, idx, x, y, w, h, depth, loopEnabled, z, margin, borderStyle){
  const n = arr.length;
  if (!n || idx < 0 || idx >= n) return;
  C.drawCoverIn(g, arr[idx].el, x, y, w, h);
  if (depth <= 0) return;
  let prevIdx = idx - 1;
  if (prevIdx < 0){
    if (!loopEnabled || n < 2) return;
    prevIdx = n - 1;
  }
  const [nx, ny] = getSegNormPos(idx, arr);
  const { rx, ry, tw, th } = insetRectIn(w, h, z, margin, nx, ny);
  const ix = x + rx, iy = y + ry;
  // 3D 分层悬浮投影（让 4 层递归小窗呈现立体景深层次）
  g.save();
  g.shadowColor = 'rgba(0,0,0,0.58)';
  g.shadowBlur = Math.max(10, tw * 0.08);
  g.shadowOffsetY = Math.max(4, th * 0.03);
  g.fillStyle = '#000';
  g.fillRect(ix, iy, tw, th);
  g.restore();

  drawDrosteRecursive(g, arr, prevIdx, ix, iy, tw, th, depth - 1, loopEnabled, z, margin, borderStyle);
  if (borderStyle === 'white' || borderStyle === 'black'){
    g.save();
    g.strokeStyle = borderStyle === 'white' ? 'rgba(255,255,255,0.92)' : 'rgba(0,0,0,0.88)';
    g.lineWidth = Math.max(1.5, w * 0.003);
    g.strokeRect(ix, iy, tw, th);
    g.restore();
  }
}

function evalStopMotionTimeline(t, n, D, zoomRatio, loopEnabled, stepFps){
  if (!n) return { k: 0, ep: 1, inZoom: false, stepIdx: 0 };
  const total = n * D;
  const T = D * zoomRatio;
  const tEff = loopEnabled ? (((t % total) + total) % total) : C.clamp(t, 0, Math.max(0, total - 0.0001));
  let k = Math.floor(tEff / D);
  if (k < 0) k = 0;
  if (k >= n) k = n - 1;
  const u = Math.max(0, tEff - k * D);
  if (!loopEnabled && k === 0) return { k: 0, ep: 1, inZoom: false, stepIdx: 0 };
  if (u >= T || T <= 0.001) return { k, ep: 1, inZoom: false, stepIdx: 0 };
  const p = C.clamp(u / T, 0, 1);
  if (stepFps > 0){
    const steps = Math.max(3, Math.round(T * stepFps));
    const stepIdx = Math.min(steps - 1, Math.floor(p * steps));
    const q = stepIdx / steps;
    const ep = 1 - Math.pow(1 - q, 1.85);
    return { k, ep, inZoom: true, stepIdx: k * 100 + stepIdx };
  }
  return { k, ep: 1 - Math.pow(1 - p, 3), inZoom: true, stepIdx: Math.floor(t * 30) };
}

function jitterOf(stepIdx, jitterPx, W){
  if (!jitterPx) return [0, 0];
  const amp = jitterPx * (W / 720);
  const h = ((stepIdx + 17) * 2654435761) >>> 0;
  return [(((h & 0xffff) / 65535) - 0.5) * 2 * amp, ((((h >>> 16) & 0xffff) / 65535) - 0.5) * 2 * amp];
}

function drawSceneAt(g, arr, W, H, t, opts){
  const n = arr.length;
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  if (!n) return 0;
  const { k, ep, inZoom, stepIdx } = evalStopMotionTimeline(t, n, opts.segDur, opts.zoomRatio, opts.loop, opts.stepFps);
  const z = opts.zoomTo;
  const [nx, ny] = getSegNormPos(k, arr);
  const { rx, ry } = insetRectIn(W, H, z, opts.margin, nx, ny);
  const ax = rx / (1 - z), ay = ry / (1 - z);
  const S = Math.pow(1 / z, 1 - ep);
  let jx = 0, jy = 0;
  if (inZoom && opts.jitter > 0) [jx, jy] = jitterOf(stepIdx, opts.jitter, W);
  g.save();
  g.translate(ax + jx, ay + jy);
  g.scale(S, S);
  g.translate(-ax, -ay);
  drawDrosteRecursive(g, arr, k, 0, 0, W, H, NEST_DEPTH, opts.loop, z, opts.margin, opts.border);
  g.restore();
  return k;
}

function buildHTML(){
  return `
  <aside class="col left">
    <div class="colhead">
      <span>素材槽位 <span class="cnt" data-el="slotCnt">0 / 12</span></span>
      <div class="headActs">
        <button class="mini accentMini" data-el="btnLoadDemo">演示素材+音乐</button>
        <button class="mini danger" data-el="btnClearAll">清空</button>
      </div>
    </div>
    <div class="slots" data-el="slots"></div>
    <div class="leftFoot">
      <div style="display:flex;gap:6px">
        <button class="pickbtn" style="flex:1" data-el="btnAlbum">＋ 选图片 / 视频</button>
        <button class="mini goldMini" style="padding:0 11px;border-radius:9px" data-el="btnBgmLeft">🎵 传音乐</button>
      </div>
      <div class="dz" data-el="dz">
        <b>拖入图片、视频或音频</b>
        <span>建议 6~12 段，拖入 MP3/WAV 自动设为背景音乐</span>
      </div>
    </div>
  </aside>

  <section class="col mid">
    <div class="stage empty" data-el="stage">
      <canvas class="stageCv" data-el="cv" width="1620" height="1080"></canvas>
      <div class="stageEmpty" data-el="stageEmpty">
        <b>点左侧 + 放入照片或视频</b>
        至少 2 段即可预览 8fps 定格顿挫套娃转场<br>
        <button class="mini accentMini" data-el="btnStageDemo">🎬 加载演示素材 + 音乐体验</button>
      </div>
      <div class="stageBeat hidden" data-el="stageBeat"><span class="beatLamp" data-el="studioLamp"></span><span data-el="stageBeatTxt">120 BPM</span></div>
      <div class="dragHint hidden" data-el="dragHint">提示：在画布上直接拖动蓝框小窗，避开人脸</div>
    </div>

    <div class="transport">
      <button class="primary" data-el="btnPlay">预览</button>
      <div class="timelineWrap" data-el="timelineWrap">
        <div class="progress">
          <i data-el="bar"></i>
          <div class="ticks" data-el="ticks"></div>
          <div class="thumb" data-el="barThumb"></div>
        </div>
      </div>
      <span class="tc" data-el="tc">0.0s / 0.0s</span>
      <button class="accent" data-el="btnExport">一键导出</button>
    </div>
    <div class="statusbar" data-el="status">
      <span data-el="statusText">就绪</span>
      <span data-el="statusRight" style="font-variant-numeric:tabular-nums">1620×1080</span>
    </div>
  </section>

  <aside class="col right">
    <div class="sect cur" data-el="curBox">
      <h2>当前素材小窗位置</h2>
      <div class="curHead">
        <img class="curThumb" data-el="curThumb" alt="">
        <div class="curname" data-el="curName">-</div>
      </div>
      <div class="curActs">
        <button class="mini" data-el="btnMoveUp">↑ 上移</button>
        <button class="mini" data-el="btnMoveDown">↓ 下移</button>
        <button class="mini" data-el="btnPosAuto">恢复自动</button>
        <button class="mini danger" data-el="btnCurDel">删除</button>
      </div>
      <div class="posgrid6" data-el="posGrid">
        <button class="chip" data-pos="0.04,0.08">左上</button>
        <button class="chip" data-pos="0.04,0.46">中左</button>
        <button class="chip" data-pos="0.04,0.92">左下</button>
        <button class="chip" data-pos="0.96,0.08">右上</button>
        <button class="chip" data-pos="0.96,0.46">中右</button>
        <button class="chip" data-pos="0.96,0.92">右下</button>
      </div>
      <div class="slider-field hidden" data-el="inPointWrap">
        <div class="top"><label>视频入点</label><span class="val" data-el="vIn">0.00s</span></div>
        <input type="range" data-el="pIn" min="0" max="1" step="0.02" value="0">
      </div>
    </div>

    <div class="sect">
      <h2>
        <span>背景音乐与识拍</span>
        <button class="mini accentMini" data-el="btnBgm">上传音乐 / 视频</button>
      </h2>
      <div class="field">
        <label>内置合成 BGM</label>
        <div class="ctl"><select data-el="pSynthTrack">
          <option value="retro120" selected>复古律动 · 120 BPM（原片）</option>
          <option value="vlog128">轻快电子 · 128 BPM</option>
          <option value="chill96">胶片慢摇 · 96 BPM</option>
          <option value="none">关闭内置音乐</option>
        </select></div>
      </div>
      <div class="bgm hidden" data-el="bgmBox">
        <span class="nm" data-el="bgmName">-</span>
        <button data-el="btnAudition" style="color:#9eb6ff">试听</button>
        <button data-el="bgmClear">移除</button>
      </div>
      <div class="waveWrap hidden" data-el="waveWrap" title="左右拖动对齐首个重拍">
        <canvas data-el="waveCv" width="310" height="54"></canvas>
      </div>
      <div class="slider-field hidden" data-el="bgmOffWrap" style="margin-top:7px">
        <div class="top"><label>起播点（对齐重拍）</label><span class="val" data-el="vBgmOff">0.00s</span></div>
        <input type="range" data-el="pBgmOff" min="0" max="60" step="0.05" value="0">
      </div>
      <div class="recPanel hidden" data-el="recPanel">
        <div class="recHead">
          <span data-el="recSummary">测得 120 BPM</span>
          <span style="font-size:10px;color:var(--ok)">点击一键应用</span>
        </div>
        <div class="recCards" data-el="recCards"></div>
      </div>
    </div>

    <div class="sect">
      <h2>
        <span>定格顿挫质感</span>
        <button class="mini accentMini" data-el="btnOrigSnap">复刻原片顿挫</button>
      </h2>
      <div class="field">
        <label>抽帧帧率</label>
        <div class="ctl"><select data-el="pStep">
          <option value="6">6 fps（超糙定格）</option>
          <option value="8" selected>8 fps（原片顿挫·默认）</option>
          <option value="10">10 fps（轻快定格）</option>
          <option value="12">12 fps（细腻定格）</option>
          <option value="0">丝滑模式（不抽帧）</option>
        </select></div>
      </div>
      <div class="slider-field" style="margin-top:8px">
        <div class="top"><label>拉远占比（其余为硬停顿）</label><span class="val" data-el="vZoomRatio">55% 拉远 / 45% 定格</span></div>
        <input type="range" data-el="pZoomRatio" min="0.25" max="0.85" step="0.01" value="0.55">
      </div>
      <div class="slider-field">
        <div class="top"><label>小窗缩到多小</label><span class="val" data-el="vZoom">20%</span></div>
        <input type="range" data-el="pZoom" min="0.12" max="0.38" step="0.01" value="0.20">
      </div>
      <div class="slider-field">
        <div class="top"><label>拉远手摆错位</label><span class="val" data-el="vJit">2px</span></div>
        <input type="range" data-el="pJitter" min="0" max="5" step="0.5" value="2">
      </div>
      <div class="field">
        <label>小窗边框</label>
        <div class="chiprow" data-el="borderRow">
          <button class="chip on" data-border="none">无边框</button>
          <button class="chip" data-border="white">细白边</button>
          <button class="chip" data-border="black">细黑边</button>
        </div>
      </div>
    </div>

    <div class="sect">
      <h2>
        <span>速度与节拍</span>
        <button class="mini" data-el="btnTap">敲击测速</button>
      </h2>
      <div class="slider-field">
        <div class="top"><label>音乐速度 (BPM)</label><span class="val" data-el="vBpm">120 BPM · 1.00s/段</span></div>
        <input type="range" data-el="pBpm" min="70" max="175" step="1" value="120">
      </div>
      <div class="bpmNudge" data-el="bpmNudge">
        <button class="mini" data-nudge="-1">-1</button>
        <button class="mini" data-nudge="+1">+1</button>
        <button class="mini" data-nudge="half">÷2</button>
        <button class="mini" data-nudge="double">×2</button>
      </div>
      <div class="field">
        <label>每段占几拍</label>
        <div class="ctl"><select data-el="pBeats">
          <option value="1">1 拍（极速快剪）</option>
          <option value="2" selected>2 拍（原片节奏）</option>
          <option value="4">4 拍（舒缓叙事）</option>
        </select></div>
      </div>
      <div class="field" style="margin-top:7px">
        <label>首尾无缝循环</label>
        <label class="switch"><input type="checkbox" data-el="pLoop" checked><span></span></label>
      </div>
      <div class="field" style="margin-top:7px">
        <label>预览节拍提示音</label>
        <label class="switch"><input type="checkbox" data-el="pMetro"><span></span></label>
      </div>
    </div>

    <details class="adv">
      <summary>高级与导出参数</summary>
      <div class="advbody">
        <div class="field">
          <label>画幅比例</label>
          <div class="ctl"><select data-el="pRatio">
            <option value="3:2" selected>3:2 原片横版</option>
            <option value="4:3">4:3 复古</option>
            <option value="16:9">16:9 宽屏</option>
            <option value="3:4">3:4 竖版</option>
            <option value="9:16">9:16 抖音全屏</option>
            <option value="1:1">1:1 方形</option>
          </select></div>
        </div>
        <div class="field">
          <label>清晰度</label>
          <div class="ctl"><select data-el="pBase">
            <option value="720">720p</option>
            <option value="1080" selected>1080p</option>
            <option value="1440">1440p</option>
          </select></div>
        </div>
        <div class="field">
          <label>导出码率</label>
          <div class="ctl"><select data-el="pBitrate">
            <option value="8">8 Mbps</option>
            <option value="14" selected>14 Mbps</option>
            <option value="24">24 Mbps</option>
          </select></div>
        </div>
        <div class="field">
          <label>默认分布规律</label>
          <div class="ctl"><select data-el="pCorner">
            <option value="alt" selected>左下 / 左上交替（原片）</option>
            <option value="smart">错落交替（6位）</option>
            <option value="bl">固定左下</option>
            <option value="br">固定右下</option>
            <option value="tl">固定左上</option>
            <option value="tr">固定右上</option>
          </select></div>
        </div>
        <div class="slider-field" style="margin-top:8px">
          <div class="top"><label>安全边距</label><span class="val" data-el="vMargin">5%</span></div>
          <input type="range" data-el="pMargin" min="0" max="0.12" step="0.005" value="0.05">
        </div>
      </div>
    </details>
  </aside>`;
}

function el(name){ return root.querySelector(`[data-el="${name}"]`); }
function setStatus(msg, kind){
  el('statusText').textContent = msg;
  el('status').className = 'statusbar' + (kind ? ' ' + kind : '');
}
function applySize(){
  SIZE = C.calcSize(P.ratio, P.base);
  if (cv.width !== SIZE.W || cv.height !== SIZE.H){ cv.width = SIZE.W; cv.height = SIZE.H; }
}

function drawAt(t){
  const k = drawSceneAt(ctx, segs, SIZE.W, SIZE.H, t, {
    segDur: segDur(), zoomRatio: P.zoomRatio, zoomTo: P.zoomTo,
    margin: P.margin, loop: P.loop, stepFps: P.stepFps, border: P.border, jitter: P.jitter
  });
  if (k !== lastActiveK && mode !== 'idle'){
    lastActiveK = k;
    const s = segs[k];
    if (s && s.type === 'video'){
      try { s.el.currentTime = s.inPoint; const pr = s.el.play(); if (pr && pr.catch) pr.catch(()=>{}); } catch(e){}
    }
  }
}

function drawStatic(){
  applySize();
  if (!segs.length) return;
  const showIdx = (curIdx >= 0 && curIdx < segs.length) ? curIdx : segs.length - 1;
  const W = SIZE.W, H = SIZE.H;
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
  drawDrosteRecursive(ctx, segs, showIdx, 0, 0, W, H, NEST_DEPTH, P.loop, P.zoomTo, P.margin, P.border);

  const hasPrev = (showIdx > 0) || (P.loop && segs.length >= 2);
  if (mode === 'idle' && hasPrev){
    const [nx, ny] = getSegNormPos(showIdx, segs);
    const { rx, ry, tw, th } = insetRectIn(W, H, P.zoomTo, P.margin, nx, ny);
    ctx.save();
    ctx.strokeStyle = 'rgba(118,155,255,0.95)';
    ctx.lineWidth = Math.max(2, W * 0.0028);
    ctx.setLineDash([Math.max(6, W * 0.008), Math.max(4, W * 0.005)]);
    ctx.strokeRect(rx, ry, tw, th);
    ctx.setLineDash([]);
    const hs = Math.max(8, W * 0.011);
    ctx.fillStyle = '#4f7cff';
    [[rx,ry],[rx+tw,ry],[rx,ry+th],[rx+tw,ry+th]].forEach(([hx,hy]) => ctx.fillRect(hx-hs/2, hy-hs/2, hs, hs));
    ctx.restore();
  }
}

function renderSlots(){
  const box = el('slots'); box.innerHTML = '';
  const total = Math.max(SLOT_MIN, segs.length + 1);
  for (let i = 0; i < total; i++){
    const s = segs[i];
    const d = document.createElement('div');
    d.className = 'slot' + (s ? ' filled' : '') + (s && i === curIdx ? ' sel' : '');
    if (s){
      d.innerHTML =
        `<div class="snum">${C.pad2(i+1)}</div>` +
        (s.thumb ? `<img src="${s.thumb}" alt="">` : '') +
        `<div class="sdel">×</div>` +
        (s.posMode === 'custom' ? '<div class="spos">已微调</div>' : '') +
        `<div class="sdur">${s.type === 'image' ? '照片' : C.fmt(Math.min(s.dur, segDur()))}</div>`;
    } else {
      d.innerHTML = `<div class="snum">${C.pad2(i+1)}</div><div class="plus">+</div><div class="emptyTip">添加素材</div>`;
    }
    box.appendChild(d);
    d.addEventListener('click', e => {
      if (e.target.classList.contains('sdel')){ e.stopPropagation(); removeSeg(i); return; }
      if (s){ curIdx = i; renderSlots(); updateCur(); drawStatic(); }
      else fileInput.click();
    });
    if (s){
      d.draggable = true;
      d.addEventListener('dragstart', e => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', 'droste:' + i); });
      d.addEventListener('dragover', e => e.preventDefault());
      d.addEventListener('drop', e => {
        e.preventDefault(); e.stopPropagation();
        const from = e.dataTransfer.getData('text/plain');
        if (from && from.startsWith('droste:')){
          const fi = parseInt(from.slice(7), 10);
          if (fi !== i && segs[fi]){
            const m = segs.splice(fi, 1)[0]; segs.splice(i, 0, m);
            curIdx = i; renderSlots(); updateCur(); drawStatic();
          }
        }
      });
    }
  }
  el('slotCnt').textContent = `${segs.length} / ${Math.max(SLOT_MIN, segs.length)}`;
}

function removeSeg(i){
  if (i < 0 || !segs[i]) return;
  C.disposeMediaItem(segs[i]);
  segs.splice(i, 1);
  if (curIdx >= segs.length) curIdx = segs.length - 1;
  renderSlots(); applySize(); updateCur(); updateTop(); renderTicks(); drawStatic();
}

function clearAllSegs(silent){
  segs.forEach(C.disposeMediaItem);
  segs = []; curIdx = -1; playTime = 0;
  renderSlots(); updateCur(); updateTop(); renderTicks();
  if (!silent) setStatus('已清空素材');
}

function loadDemoAssets(silent){
  clearAllSegs(true);
  window.DemoAssets.getScenes().forEach(item => {
    segs.push({
      id: ++seq, type: 'image', name: item.name, url: null, el: item.canvas,
      dur: 0, inPoint: 0, posMode: 'auto', nx: 0.04, ny: 0.46, thumb: item.thumb
    });
  });
  if (!bgmBuffer && P.synthTrack === 'none'){ P.synthTrack = 'retro120'; el('pSynthTrack').value = 'retro120'; }
  curIdx = 0; playTime = 0;
  renderSlots(); applySize(); updateCur(); updateTop(); renderTicks(); drawStatic();
  if (!silent){
    setStatus('已载入 8 张演示素材 + 120 BPM 复古节奏音乐，点「预览」体验', 'ok');
    C.toast('已载入套娃演示素材 + 内置音乐', 'ok');
  }
}

async function addFiles(fileList){
  const okFile = f => f.type.startsWith('video/') || f.type.startsWith('image/') ||
    /\.(jpe?g|png|gif|webp|heic|heif|avif|bmp|mp4|mov|m4v|webm)$/i.test(f.name || '');
  const files = Array.from(fileList).filter(okFile);
  if (!files.length){ C.toast('没有可用的图片或视频', 'err'); return; }
  const before = segs.length;
  setStatus('正在导入素材…', 'busy');
  for (const f of files){
    try {
      const m = await C.loadMediaFile(f);
      segs.push(Object.assign(m, { id: ++seq, posMode: 'auto', nx: 0.04, ny: 0.46 }));
    } catch(e){ C.toast('无法读取：' + f.name, 'err'); }
  }
  if (curIdx < 0 && segs.length) curIdx = 0;
  renderSlots(); applySize(); updateCur(); updateTop(); renderTicks(); drawStatic();
  if (segs.length > before) setStatus(`已填入 ${segs.length - before} 段素材`, 'ok');
}

function updateCur(){
  const s = segs[curIdx], box = el('curBox');
  if (!s){ box.classList.remove('on'); return; }
  box.classList.add('on');
  el('curThumb').src = s.thumb || '';
  el('curName').innerHTML = `<span>${C.pad2(curIdx+1)}</span>${C.escapeHtml(s.name)}`;
  el('btnMoveUp').disabled = curIdx <= 0;
  el('btnMoveDown').disabled = curIdx >= segs.length - 1;
  const inWrap = el('inPointWrap'), inp = el('pIn');
  if (s.type === 'video' && s.dur > 0.4){
    inWrap.classList.remove('hidden');
    const maxIn = Math.max(0, s.dur - Math.min(segDur(), s.dur) - 0.02);
    inp.max = maxIn; inp.value = Math.min(s.inPoint, maxIn);
    el('vIn').textContent = parseFloat(inp.value).toFixed(2) + 's';
  } else inWrap.classList.add('hidden');
  updateCurPosChips();
}

function updateCurPosChips(){
  const s = segs[curIdx];
  el('posGrid').querySelectorAll('.chip').forEach(btn => {
    if (!s || s.posMode !== 'custom'){ btn.classList.remove('on'); return; }
    const [px, py] = btn.dataset.pos.split(',').map(Number);
    btn.classList.toggle('on', Math.abs(s.nx - px) < 0.06 && Math.abs(s.ny - py) < 0.06);
  });
}

function updateTop(){
  const T = totalDur(), D = segDur();
  if (root.classList.contains('active')){
    document.getElementById('topinfo').textContent = segs.length ? `无限套娃 · ${segs.length} 段 · 总 ${C.fmt(T)}` : '无限套娃 · 待导入素材';
  }
  el('tc').textContent = `${C.fmt(playTime)} / ${C.fmt(T)}`;
  el('statusRight').textContent = `${SIZE.W}×${SIZE.H}`;
  el('stageBeatTxt').textContent = `${P.bpm} BPM · ${P.stepFps ? P.stepFps + 'fps定格' : '丝滑'}`;
  el('btnPlay').disabled = segs.length === 0;
  el('btnExport').disabled = segs.length === 0 || !C.canRecordCanvas(cv);
  el('stageEmpty').classList.toggle('hidden', segs.length > 0);
  el('stage').classList.toggle('empty', segs.length === 0);
  el('stageBeat').classList.toggle('hidden', segs.length === 0);
  el('dragHint').classList.toggle('hidden', segs.length < 2 || mode !== 'idle');
  cv.classList.toggle('draggable', segs.length >= 2 && mode === 'idle');
  if (bgmBuffer) C.drawWaveform(el('waveCv'), bgmBuffer, P.bgmOffset, T, P.bpm);
}

function renderTicks(){
  const box = el('ticks'); box.innerHTML = '';
  if (segs.length < 2) return;
  for (let i = 1; i < segs.length; i++){
    const sp = document.createElement('span');
    sp.style.left = ((i / segs.length) * 100).toFixed(2) + '%';
    box.appendChild(sp);
  }
}

function syncLabels(){
  const zr = Math.round(P.zoomRatio * 100);
  el('vZoomRatio').textContent = `${zr}% 拉远 / ${100 - zr}% 定格`;
  el('vZoom').textContent = Math.round(P.zoomTo * 100) + '%';
  el('vJit').textContent = (P.jitter % 1 ? P.jitter.toFixed(1) : P.jitter) + 'px';
  el('vBpm').textContent = `${P.bpm} BPM · ${segDur().toFixed(2)}s/段`;
  el('vMargin').textContent = Math.round(P.margin * 100) + '%';
  el('vBgmOff').textContent = P.bgmOffset.toFixed(2) + 's';
  updateTop();
}

async function handleBgmUpload(file){
  C.stopAllAudio();
  setStatus('正在解码并分析音乐 BPM 与重拍…', 'busy');
  try {
    bgmBuffer = await C.decodeAudioFile(file);
    bgmName = file.name; bgmDur = bgmBuffer.duration;
    const analysis = C.analyzeAudioBpmAndOffset(bgmBuffer);
    P.bgmOffset = analysis.startOffset;
    el('bgmBox').classList.remove('hidden');
    el('bgmName').textContent = file.name;
    el('waveWrap').classList.remove('hidden');
    el('bgmOffWrap').classList.remove('hidden');
    el('pBgmOff').max = Math.max(1, bgmDur - 1).toFixed(2);
    el('pBgmOff').value = P.bgmOffset.toFixed(2);
    renderRecs(analysis.bpm, analysis.startOffset);
    syncLabels();
    setStatus(`识拍完成：${analysis.bpm} BPM，起播点 ${analysis.startOffset.toFixed(2)}s`, 'ok');
    C.toast(`测得 ${analysis.bpm} BPM，已生成 3 套推荐方案`, 'ok');
  } catch(e){
    setStatus('无法解析音轨，请尝试 MP3 / WAV / M4A / MP4', 'err');
    C.toast('音轨解析失败', 'err');
  }
}

function renderRecs(bpm, startOffset){
  let goldBeats = 2;
  const dur2 = (60 / bpm) * 2;
  if (dur2 < 0.72) goldBeats = 4; else if (dur2 > 1.55) goldBeats = 1;
  const fastBeats = Math.max(1, goldBeats === 4 ? 2 : 1);
  const slowBeats = Math.min(4, goldBeats === 1 ? 2 : 4);
  const plans = [
    { title: '⭐ 原片经典顿挫卡拍', bpm, beats: goldBeats, stepFps: 8, zoomRatio: 0.55, jitter: 2,
      desc: `每段 ${((60/bpm)*goldBeats).toFixed(2)}s（${goldBeats} 拍）· 8fps 抽帧 · 55%拉远 / 45%硬停顿` },
    { title: '🎞️ 双拍舒缓展示', bpm, beats: slowBeats, stepFps: 6, zoomRatio: 0.50, jitter: 2,
      desc: `每段 ${((60/bpm)*slowBeats).toFixed(2)}s（${slowBeats} 拍）· 6fps 复古定格` },
    { title: '⚡ 半拍高燃快闪', bpm, beats: fastBeats, stepFps: 10, zoomRatio: 0.60, jitter: 1.5,
      desc: `每段 ${((60/bpm)*fastBeats).toFixed(2)}s（${fastBeats} 拍）· 10fps 高密度切镜` }
  ];
  el('recSummary').textContent = `测得 ${bpm} BPM · 起播 ${startOffset.toFixed(2)}s`;
  const box = el('recCards'); box.innerHTML = '';
  plans.forEach((pl, idx) => {
    const btn = document.createElement('button');
    btn.className = 'recCard' + (idx === 0 ? ' applied' : '');
    btn.innerHTML = `<div class="rt"><span>${pl.title}</span><span style="font-size:10.5px;color:var(--accent2)">${pl.stepFps}fps</span></div><div class="rd">${pl.desc}</div>`;
    btn.addEventListener('click', () => {
      applyPlan(pl);
      box.querySelectorAll('.recCard').forEach(c => c.classList.toggle('applied', c === btn));
      C.toast('已应用：' + pl.title, 'ok');
    });
    box.appendChild(btn);
  });
  el('recPanel').classList.remove('hidden');
  applyPlan(plans[0]);
}

function applyPlan(pl){
  P.bpm = pl.bpm; P.beatsPerSeg = pl.beats; P.stepFps = pl.stepFps; P.zoomRatio = pl.zoomRatio; P.jitter = pl.jitter;
  el('pBpm').value = P.bpm; el('pBeats').value = P.beatsPerSeg; el('pStep').value = P.stepFps;
  el('pZoomRatio').value = P.zoomRatio; el('pJitter').value = P.jitter;
  syncLabels(); if (mode === 'idle') drawStatic();
}

async function startPlayback(record){
  if (mode !== 'idle' || !segs.length) return;
  C.stopAllAudio();
  mode = record ? 'recording' : 'playing';
  if (record) root.querySelector('.col.right').classList.add('locked');
  el('btnPlay').textContent = record ? '导出中' : '停止';
  el('btnPlay').disabled = record;
  el('btnExport').disabled = true;
  el('dragHint').classList.add('hidden');
  cv.classList.remove('draggable');

  try {
    setStatus('准备素材…', 'busy');
    lastActiveK = -1;
    for (let i = 0; i < segs.length; i++){
      const s = segs[i];
      if (s.type === 'video'){ s.el.pause(); await C.seekTo(s.el, s.inPoint); await C.waitFrame(s.el); }
    }
    applySize(); lastMetroBeat = -1;
    let recDest = null;
    if (record){
      const stream = cv.captureStream(30);
      if (bgmBuffer || P.synthTrack !== 'none'){
        const ac = C.ensureAudioCtx();
        recDest = ac.createMediaStreamDestination();
        recDest.stream.getAudioTracks().forEach(tr => stream.addTrack(tr));
      }
      recMime = C.pickMime();
      try { recorder = new MediaRecorder(stream, { mimeType: recMime, videoBitsPerSecond: P.bitrate * 1000000 }); }
      catch(e){ recorder = new MediaRecorder(stream); recMime = recorder.mimeType || 'video/webm'; }
      chunks = [];
      recorder.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
      recorder.onstop = () => {
        const mime = (recorder && recorder.mimeType) || recMime || 'video/webm';
        const blob = new Blob(chunks, { type: mime });
        recorder = null; chunks = []; cleanup(); drawStatic();
        if (blob.size){ C.showExportVideoModal(blob, mime, '套娃转场_2026'); setStatus('导出成功', 'ok'); }
        else setStatus('导出失败', 'err');
      };
    }

    drawAt(0);
    await new Promise(r => requestAnimationFrame(r));
    if (bgmBuffer) C.playBuffer(bgmBuffer, P.bgmOffset, null, true, recDest);
    else if (P.synthTrack !== 'none') C.startSynth(P.synthTrack, P.bpm, recDest);

    if (record){ recorder.start(1000); setStatus('正在导出视频（30fps 封装 + 音轨混流）…', 'busy'); }
    else setStatus('预览中…', 'busy');

    startTs = performance.now(); playTime = 0;
    rafId = requestAnimationFrame(loop);
  } catch(e){
    setStatus('出错：' + e.message, 'err'); C.toast('启动失败：' + e.message, 'err'); cleanup();
  }
}

function loop(){
  if (mode === 'idle') return;
  const T = totalDur(), t = (performance.now() - startTs) / 1000;
  playTime = Math.min(t, T);
  const beatIdx = Math.floor(t / (60 / P.bpm));
  if (beatIdx !== lastMetroBeat){
    lastMetroBeat = beatIdx;
    C.flashLamp(el('studioLamp'));
    if (mode === 'playing' && P.metro) C.playMetronomeClick(beatIdx % P.beatsPerSeg === 0);
  }
  drawAt(Math.min(t, T - 0.0005));
  const pct = T > 0 ? Math.min(100, (t / T) * 100) : 0;
  el('bar').style.width = pct.toFixed(2) + '%';
  el('barThumb').style.left = pct.toFixed(2) + '%';
  el('tc').textContent = `${C.fmt(playTime)} / ${C.fmt(T)}`;
  if (t >= T){ stop(); return; }
  rafId = requestAnimationFrame(loop);
}

function stop(){
  if (mode === 'idle'){ C.stopAllAudio(); return; }
  if (rafId){ cancelAnimationFrame(rafId); rafId = null; }
  C.stopAllAudio();
  segs.forEach(s => { if (s.type === 'video'){ try { s.el.pause(); } catch(e){} } });
  if (mode === 'recording' && recorder && recorder.state !== 'inactive'){
    try { recorder.stop(); } catch(e){}
    setStatus('正在封装视频…', 'busy');
  } else {
    cleanup(); setStatus('就绪'); drawStatic();
  }
}

function cleanup(){
  mode = 'idle';
  root.querySelector('.col.right').classList.remove('locked');
  el('btnPlay').textContent = '预览';
  el('btnPlay').disabled = segs.length === 0;
  el('btnExport').disabled = segs.length === 0 || !C.canRecordCanvas(cv);
  el('dragHint').classList.toggle('hidden', segs.length < 2);
  cv.classList.toggle('draggable', segs.length >= 2);
}

function mount(container){
  if (mounted) return;
  mounted = true;
  root = container;
  root.innerHTML = buildHTML();
  cv = el('cv'); ctx = cv.getContext('2d', { alpha: false });

  fileInput = document.createElement('input');
  fileInput.type = 'file'; fileInput.accept = 'video/*,image/*'; fileInput.multiple = true;
  fileInput.style.display = 'none'; root.appendChild(fileInput);
  fileInput.addEventListener('change', e => { addFiles(e.target.files); fileInput.value = ''; });

  const bgmInput = document.createElement('input');
  bgmInput.type = 'file'; bgmInput.accept = 'audio/*,video/*';
  bgmInput.style.display = 'none'; root.appendChild(bgmInput);
  bgmInput.addEventListener('change', e => { if (e.target.files[0]) handleBgmUpload(e.target.files[0]); bgmInput.value = ''; });

  el('btnAlbum').addEventListener('click', () => fileInput.click());
  el('dz').addEventListener('click', () => fileInput.click());
  el('btnBgm').addEventListener('click', () => bgmInput.click());
  el('btnBgmLeft').addEventListener('click', () => bgmInput.click());
  el('btnLoadDemo').addEventListener('click', () => loadDemoAssets(false));
  el('btnStageDemo').addEventListener('click', () => loadDemoAssets(false));
  el('btnClearAll').addEventListener('click', () => clearAllSegs(false));

  el('btnAudition').addEventListener('click', () => {
    if (!bgmBuffer) return;
    if (auditionObj){ C.stopAllAudio(); auditionObj = null; el('btnAudition').textContent = '试听'; return; }
    auditionObj = C.playBuffer(bgmBuffer, P.bgmOffset, 4.0, false);
    el('btnAudition').textContent = '停止';
    auditionObj.src.onended = () => { auditionObj = null; el('btnAudition').textContent = '试听'; };
  });
  el('bgmClear').addEventListener('click', () => {
    C.stopAllAudio(); bgmName = ''; bgmBuffer = null; P.bgmOffset = 0;
    ['bgmBox','waveWrap','bgmOffWrap','recPanel'].forEach(k => el(k).classList.add('hidden'));
    setStatus('已移除自定义音频');
  });

  const bind = (name, key, fn) => el(name).addEventListener('input', e => {
    P[key] = fn ? fn(e.target.value) : e.target.value;
    if (key === 'base' || key === 'ratio') applySize();
    syncLabels(); if (mode === 'idle') drawStatic();
  });
  bind('pStep','stepFps',v=>parseInt(v,10)); bind('pZoomRatio','zoomRatio',parseFloat);
  bind('pZoom','zoomTo',parseFloat); bind('pJitter','jitter',parseFloat);
  bind('pBpm','bpm',v=>parseInt(v,10)); bind('pBeats','beatsPerSeg',v=>parseInt(v,10));
  bind('pRatio','ratio'); bind('pBase','base',v=>parseInt(v,10));
  bind('pBitrate','bitrate',v=>parseInt(v,10)); bind('pCorner','corner');
  bind('pMargin','margin',parseFloat); bind('pBgmOff','bgmOffset',parseFloat);

  el('pSynthTrack').addEventListener('change', e => {
    P.synthTrack = e.target.value;
    const cfg = C.SYNTH_TRACKS[P.synthTrack];
    if (cfg && !bgmBuffer){ P.bpm = cfg.bpm; el('pBpm').value = P.bpm; syncLabels(); }
  });
  el('pLoop').addEventListener('change', e => { P.loop = e.target.checked; if (mode === 'idle') drawStatic(); });
  el('pMetro').addEventListener('change', e => { P.metro = e.target.checked; });

  el('btnOrigSnap').addEventListener('click', () => {
    Object.assign(P, { bpm:120, beatsPerSeg:2, stepFps:8, zoomRatio:0.55, zoomTo:0.20, jitter:2, corner:'alt', border:'none' });
    el('pBpm').value=120; el('pBeats').value=2; el('pStep').value=8;
    el('pZoomRatio').value=0.55; el('pZoom').value=0.20; el('pJitter').value=2; el('pCorner').value='alt';
    el('borderRow').querySelectorAll('.chip').forEach(b => b.classList.toggle('on', b.dataset.border === 'none'));
    syncLabels(); drawStatic(); C.toast('已恢复原片顿挫参数', 'ok');
  });

  el('bpmNudge').querySelectorAll('.mini').forEach(btn => btn.addEventListener('click', () => {
    const a = btn.dataset.nudge;
    if (a==='-1') P.bpm=C.clamp(P.bpm-1,70,175);
    else if (a==='+1') P.bpm=C.clamp(P.bpm+1,70,175);
    else if (a==='half') P.bpm=C.clamp(Math.round(P.bpm/2),70,175);
    else if (a==='double') P.bpm=C.clamp(Math.round(P.bpm*2),70,175);
    el('pBpm').value = P.bpm; syncLabels();
  }));

  let taps = [];
  el('btnTap').addEventListener('click', () => {
    const now = performance.now();
    if (taps.length && now - taps[taps.length-1] > 2000) taps = [];
    taps.push(now); if (taps.length > 6) taps.shift();
    if (taps.length >= 2){
      let sum = 0; for (let i=1;i<taps.length;i++) sum += taps[i]-taps[i-1];
      P.bpm = C.clamp(Math.round(60000 / (sum / (taps.length-1))), 70, 175);
      el('pBpm').value = P.bpm; syncLabels(); C.toast(`测得速度：${P.bpm} BPM`);
    } else C.toast('继续按节拍点击…');
  });

  el('borderRow').querySelectorAll('.chip').forEach(btn => btn.addEventListener('click', () => {
    P.border = btn.dataset.border;
    el('borderRow').querySelectorAll('.chip').forEach(b => b.classList.toggle('on', b === btn));
    if (mode === 'idle') drawStatic();
  }));

  el('posGrid').querySelectorAll('.chip').forEach(btn => btn.addEventListener('click', () => {
    const s = segs[curIdx]; if (!s) return;
    const [px, py] = btn.dataset.pos.split(',').map(Number);
    s.posMode = 'custom'; s.nx = px; s.ny = py;
    renderSlots(); updateCurPosChips(); drawStatic();
  }));
  el('btnPosAuto').addEventListener('click', () => { const s=segs[curIdx]; if(!s) return; s.posMode='auto'; renderSlots(); updateCurPosChips(); drawStatic(); });
  el('btnMoveUp').addEventListener('click', () => { if(curIdx<=0) return; [segs[curIdx-1],segs[curIdx]]=[segs[curIdx],segs[curIdx-1]]; curIdx--; renderSlots(); updateCur(); drawStatic(); });
  el('btnMoveDown').addEventListener('click', () => { if(curIdx<0||curIdx>=segs.length-1) return; [segs[curIdx+1],segs[curIdx]]=[segs[curIdx],segs[curIdx+1]]; curIdx++; renderSlots(); updateCur(); drawStatic(); });
  el('btnCurDel').addEventListener('click', () => removeSeg(curIdx));
  el('pIn').addEventListener('input', e => {
    const s = segs[curIdx]; if (!s || s.type !== 'video') return;
    s.inPoint = parseFloat(e.target.value); el('vIn').textContent = s.inPoint.toFixed(2) + 's';
    C.seekTo(s.el, s.inPoint).then(() => { if (mode === 'idle') drawStatic(); });
  });

  // 画布拖拽小窗
  let dragging = false, offX = 0, offY = 0;
  function coords(e){
    const r = cv.getBoundingClientRect();
    const cx = e.touches ? e.touches[0].clientX : e.clientX;
    const cy = e.touches ? e.touches[0].clientY : e.clientY;
    return { x: (cx - r.left) * (SIZE.W / r.width), y: (cy - r.top) * (SIZE.H / r.height) };
  }
  function editIdx(){ return (curIdx >= 0 && curIdx < segs.length) ? curIdx : segs.length - 1; }
  function onDown(e){
    if (mode !== 'idle' || !segs.length) return;
    const idx = editIdx();
    if (idx === 0 && (!P.loop || segs.length < 2)) return;
    const pt = coords(e);
    const [nx, ny] = getSegNormPos(idx, segs);
    const { rx, ry, tw, th } = insetRectIn(SIZE.W, SIZE.H, P.zoomTo, P.margin, nx, ny);
    const pad = Math.max(18, SIZE.W * 0.02);
    if (pt.x >= rx-pad && pt.x <= rx+tw+pad && pt.y >= ry-pad && pt.y <= ry+th+pad){
      e.preventDefault();
      if (curIdx !== idx){ curIdx = idx; renderSlots(); updateCur(); }
      dragging = true; offX = pt.x - rx; offY = pt.y - ry; cv.classList.add('dragging');
    }
  }
  function onMove(e){
    if (!dragging) return; e.preventDefault();
    const s = segs[editIdx()]; if (!s) return;
    const pt = coords(e);
    const tw = SIZE.W * P.zoomTo, th = SIZE.H * P.zoomTo;
    const mx = SIZE.W * P.margin, my = SIZE.H * P.margin;
    s.posMode = 'custom';
    s.nx = (C.clamp(pt.x - offX, mx, SIZE.W - mx - tw) - mx) / Math.max(1, SIZE.W - 2*mx - tw);
    s.ny = (C.clamp(pt.y - offY, my, SIZE.H - my - th) - my) / Math.max(1, SIZE.H - 2*my - th);
    drawStatic();
  }
  function onUp(){ if (!dragging) return; dragging = false; cv.classList.remove('dragging'); renderSlots(); updateCurPosChips(); }
  cv.addEventListener('mousedown', onDown); window.addEventListener('mousemove', onMove); window.addEventListener('mouseup', onUp);
  cv.addEventListener('touchstart', onDown, { passive: false }); window.addEventListener('touchmove', onMove, { passive: false }); window.addEventListener('touchend', onUp);

  // 时间轴拖动
  const wrap = el('timelineWrap'); let scrubbing = false;
  function seekByEvent(e){
    if (!segs.length || mode === 'recording') return;
    if (mode === 'playing') stop();
    const r = wrap.getBoundingClientRect();
    const cx = e.touches ? e.touches[0].clientX : e.clientX;
    const pct = C.clamp((cx - r.left) / r.width, 0, 1);
    const T = totalDur(); playTime = pct * T;
    el('bar').style.width = (pct * 100).toFixed(2) + '%';
    el('barThumb').style.left = (pct * 100).toFixed(2) + '%';
    el('tc').textContent = `${C.fmt(playTime)} / ${C.fmt(T)}`;
    drawAt(Math.min(playTime, Math.max(0, T - 0.001)));
  }
  wrap.addEventListener('mousedown', e => { scrubbing = true; seekByEvent(e); });
  window.addEventListener('mousemove', e => { if (scrubbing) seekByEvent(e); });
  window.addEventListener('mouseup', () => { scrubbing = false; });

  // 波形拖动
  const waveWrap = el('waveWrap'); let wDrag = false, wStartX = 0, wStartOff = 0;
  waveWrap.addEventListener('mousedown', e => { if (!bgmBuffer) return; wDrag = true; wStartX = e.clientX; wStartOff = P.bgmOffset; });
  window.addEventListener('mousemove', e => {
    if (!wDrag || !bgmBuffer) return;
    P.bgmOffset = C.clamp(wStartOff - (e.clientX - wStartX) * 0.03, 0, Math.max(0, bgmBuffer.duration - 1));
    el('pBgmOff').value = P.bgmOffset.toFixed(2); syncLabels();
  });
  window.addEventListener('mouseup', () => { wDrag = false; });

  // 拖放文件
  const dz = el('dz');
  root.addEventListener('dragover', e => { if (e.dataTransfer && Array.from(e.dataTransfer.types||[]).includes('Files')){ e.preventDefault(); dz.classList.add('over'); } });
  root.addEventListener('dragleave', e => { if (!e.relatedTarget || !root.contains(e.relatedTarget)) dz.classList.remove('over'); });
  root.addEventListener('drop', e => {
    dz.classList.remove('over');
    if (e.dataTransfer && !(e.dataTransfer.getData('text/plain')||'').startsWith('droste:') && e.dataTransfer.files && e.dataTransfer.files.length){
      e.preventDefault();
      const files = Array.from(e.dataTransfer.files);
      const audioFile = files.find(f => f.type.startsWith('audio/') || /\.(mp3|wav|m4a|flac|ogg|aac)$/i.test(f.name||''));
      if (audioFile) handleBgmUpload(audioFile);
      const mediaFiles = files.filter(f => f !== audioFile);
      if (mediaFiles.length) addFiles(mediaFiles);
    }
  });

  el('btnPlay').addEventListener('click', () => { if (mode === 'playing') stop(); else if (mode === 'idle') startPlayback(false); });
  el('btnExport').addEventListener('click', () => { if (mode === 'idle') startPlayback(true); });

  applySize(); renderSlots(); syncLabels();
}

function renderHomePreview(g, W, H, t){
  const scenes = window.DemoAssets.getScenes().map(d => ({ el: d.canvas, posMode: 'auto', nx: 0.04, ny: 0.46 }));
  drawSceneAt(g, scenes, W, H, t, {
    segDur: 1.0, zoomRatio: 0.55, zoomTo: 0.21, margin: 0.05, loop: true, stepFps: 8, border: 'none', jitter: 1.4
  });
}

window.TplDroste = {
  mount,
  activate(){ applySize(); updateTop(); drawStatic(); },
  deactivate(){ stop(); },
  togglePlay(){ if (mode === 'playing') stop(); else if (mode === 'idle') startPlayback(false); },
  loadDemo(){ loadDemoAssets(false); },
  renderHomePreview
};
})();
